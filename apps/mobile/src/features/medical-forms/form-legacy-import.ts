import type { FileStorageAdapter } from '../../data/local/files/file-storage-adapter';
import type { FormDefinitionRecord, FormQuestionRecord } from '../../data/local/forms/form-types';
import {
  areAnswersEqual,
  normalizeFormQuestionsRecords,
  validateFormQuestionsRecords,
} from '../../data/local/forms/form-validation';
import type { SqlConnection } from '../../data/local/core/sql';
import { getPatientDraftDirectory, isValidDraftPayload, withDraftLock } from './form-draft-storage';
import type { MedicalFormDraft } from './medical-form-types';
import { computeSha256 } from '../../utils/crypto';
export { computeSha256 };

export type ImportLegacyResult = {
  imported: number;
  cleaned: number;
  pendingCleanups: number;
  errors: number;
};

export async function importLegacyDrafts(
  patientId: string,
  database: SqlConnection,
  adapter: FileStorageAdapter,
  baseDirResolver?: (p: string) => string,
  newId: () => string = () => {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return 'gen-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  },
  now: () => string = () => new Date().toISOString(),
): Promise<ImportLegacyResult> {
  const result: ImportLegacyResult = {
    imported: 0,
    cleaned: 0,
    pendingCleanups: 0,
    errors: 0,
  };

  const baseDir = baseDirResolver
    ? baseDirResolver(patientId)
    : getPatientDraftDirectory(patientId).uri;

  const dirExists = adapter.directoryExists
    ? await adapter.directoryExists(baseDir)
    : await adapter.exists(baseDir);

  // Si no existe la carpeta antigua, no hay nada que importar (y no se crea).
  const files = dirExists ? await adapter.listDirectory(baseDir) : [];
  const normalizedBaseDir = baseDir.replace(/\\/g, '/');
  const sep = normalizedBaseDir.endsWith('/') ? '' : '/';

  // Nombre base de cada borrador (por ejemplo, form-qlq30-muestra_v1.0)
  const baseNames = new Set<string>();
  for (const fileUri of files) {
    const normalizedUri = fileUri.replace(/\\/g, '/');
    const lastSlash = normalizedUri.lastIndexOf('/');
    const fileName = lastSlash >= 0 ? normalizedUri.slice(lastSlash + 1) : normalizedUri;
    if (fileName.endsWith('.json')) {
      baseNames.add(fileName.slice(0, -5));
    } else if (fileName.endsWith('.bak')) {
      baseNames.add(fileName.slice(0, -4));
    }
  }

  for (const baseName of baseNames) {
    const jsonPath = `${normalizedBaseDir}${sep}${baseName}.json`;
    const bakPath = `${normalizedBaseDir}${sep}${baseName}.bak`;
    const relativeFileName = `${baseName}.json`;

    await withDraftLock(jsonPath, async () => {
      // 1. Se leen los archivos sin cambiar nada (fuera de la transacción SQL)
      const jsonExists = await adapter.exists(jsonPath);
      const bakExists = await adapter.exists(bakPath);

      let jsonRaw: string | null = null;
      let jsonSha256: string | null = null;
      let jsonValid = false;
      if (jsonExists) {
        try {
          jsonRaw = await adapter.readText(jsonPath);
          jsonSha256 = await computeSha256(jsonRaw);
          jsonValid = isValidDraftPayload(jsonRaw, patientId);
        } catch {
          jsonValid = false;
        }
      }

      let bakRaw: string | null = null;
      let bakSha256: string | null = null;
      let bakValid = false;
      if (bakExists) {
        try {
          bakRaw = await adapter.readText(bakPath);
          bakSha256 = await computeSha256(bakRaw);
          bakValid = isValidDraftPayload(bakRaw, patientId);
        } catch {
          bakValid = false;
        }
      }

      // 2. ¿Ya se había intentado importar? (tabla importacion_formularios_legacy)
      const existingImport = await database.first<{
        estado: string;
        huella_sha256: string;
        huella_bak_sha256: string | null;
        destino_tipo: string;
        destino_id: string | null;
      }>(
        `SELECT estado, huella_sha256, huella_bak_sha256, destino_tipo, destino_id
         FROM importacion_formularios_legacy
         WHERE paciente_id = ? AND archivo_relativo = ?`,
        [patientId, relativeFileName],
      );

      if (existingImport?.estado === 'importado') {
        // Ya se importó y se limpió del todo
        return;
      }

      if (existingImport?.estado === 'revision_requerida') {
        // Queda en revision_requerida hasta que alguien lo resuelva: no se vuelve a importar,
        // no crea entregas nuevas, el archivo se conserva y sigue contando en el aviso de pendientes.
        result.errors++;
        return;
      }

      // Si ya tiene su respuesta confirmada en la base, una nueva importación automática
      // nunca debe crear otra entrega ni repetirla en la cola.
      if (existingImport?.destino_tipo === 'respuesta' && existingImport?.destino_id) {
        if (existingImport.estado !== 'limpieza_pendiente') {
          result.errors++;
          return;
        }
      }

      if (existingImport?.estado === 'limpieza_pendiente') {
        const jsonHashMismatch =
          jsonExists &&
          Boolean(jsonSha256) &&
          Boolean(existingImport.huella_sha256) &&
          jsonSha256 !== existingImport.huella_sha256;

        const bakHashMismatch =
          bakExists &&
          Boolean(bakSha256) &&
          Boolean(existingImport.huella_bak_sha256) &&
          bakSha256 !== existingImport.huella_bak_sha256;

        if (jsonHashMismatch || bakHashMismatch) {
          const motivo = jsonHashMismatch
            ? 'El contenido del archivo JSON cambió tras el commit: huella modificada'
            : 'El contenido del archivo .bak cambió tras el commit: huella modificada';

          await database.run(
            `UPDATE importacion_formularios_legacy
             SET estado = 'revision_requerida', ultimo_error = ?
             WHERE paciente_id = ? AND archivo_relativo = ?`,
            [motivo, patientId, relativeFileName],
          );
          result.errors++;
          return;
        }

        // Solo se reintenta borrar los archivos (sin volver a crear entregas ni cola)
        let cleanedJson = true;
        let cleanedBak = true;

        if (jsonExists) {
          if (
            jsonRaw &&
            jsonSha256 &&
            existingImport.huella_sha256 &&
            jsonSha256 === existingImport.huella_sha256
          ) {
            try {
              const deleted = await adapter.deleteFile(jsonPath);
              const stillExists = await adapter.exists(jsonPath);
              cleanedJson = deleted && !stillExists;
            } catch {
              cleanedJson = false;
            }
          } else {
            cleanedJson = false;
          }
        }

        if (bakExists) {
          if (
            bakRaw &&
            bakSha256 &&
            existingImport.huella_bak_sha256 &&
            bakSha256 === existingImport.huella_bak_sha256
          ) {
            try {
              const deleted = await adapter.deleteFile(bakPath);
              const stillExists = await adapter.exists(bakPath);
              cleanedBak = deleted && !stillExists;
            } catch {
              cleanedBak = false;
            }
          } else {
            cleanedBak = false;
          }
        }

        if (cleanedJson && cleanedBak) {
          await database.run(
            `UPDATE importacion_formularios_legacy
             SET estado = 'importado', ultimo_error = NULL
             WHERE paciente_id = ? AND archivo_relativo = ?`,
            [patientId, relativeFileName],
          );
          result.cleaned++;
        } else {
          result.pendingCleanups++;
        }
        return;
      }

      // Si ninguno de los dos archivos sirve
      if (!jsonValid && !bakValid) {
        await database.run(
          `INSERT INTO importacion_formularios_legacy (
            paciente_id, archivo_relativo, huella_sha256, huella_bak_sha256,
            destino_tipo, destino_id, estado, fecha_importacion, ultimo_error
          ) VALUES (?, ?, ?, ?, 'invalido', NULL, 'revision_requerida', ?, ?)
          ON CONFLICT (paciente_id, archivo_relativo) DO UPDATE SET
            estado = 'revision_requerida',
            ultimo_error = excluded.ultimo_error`,
          [
            patientId,
            relativeFileName,
            jsonSha256 ?? bakSha256 ?? '0',
            bakSha256,
            now(),
            'Archivo JSON y respaldo .bak inválidos o corruptos',
          ],
        );
        result.errors++;
        return;
      }

      // Se usa el archivo válido (primero el .json, si no el .bak)
      const selectedRaw = jsonValid && jsonRaw ? jsonRaw : bakRaw!;
      const selectedSha256 = jsonValid && jsonSha256 ? jsonSha256 : bakSha256!;
      const parsed: MedicalFormDraft = JSON.parse(selectedRaw);

      // El formulario debe existir en SQLite
      const formDef = await database.first<FormDefinitionRecord>(
        'SELECT * FROM formulario_cache WHERE formulario_id = ? AND version = ?',
        [parsed.formularioId, parsed.version],
      );

      if (!formDef) {
        await database.run(
          `INSERT INTO importacion_formularios_legacy (
            paciente_id, archivo_relativo, huella_sha256, huella_bak_sha256,
            destino_tipo, destino_id, estado, fecha_importacion, ultimo_error
          ) VALUES (?, ?, ?, ?, 'invalido', NULL, 'revision_requerida', ?, ?)
          ON CONFLICT (paciente_id, archivo_relativo) DO UPDATE SET
            estado = 'revision_requerida',
            ultimo_error = excluded.ultimo_error`,
          [
            patientId,
            relativeFileName,
            selectedSha256,
            bakSha256,
            now(),
            `Definición no encontrada para formulario '${parsed.formularioId}' v${parsed.version}`,
          ],
        );
        result.errors++;
        return;
      }

      // Se traen las preguntas para validar y ordenar las respuestas
      const questions = await database.all<FormQuestionRecord>(
        'SELECT * FROM pregunta_cache WHERE formulario_id = ? AND version = ?',
        [parsed.formularioId, parsed.version],
      );

      // Si el formulario antiguo estaba completo, se validan sus respuestas
      if (parsed.completado) {
        const validation = validateFormQuestionsRecords(questions, parsed.respuestas);
        if (!validation.isValid) {
          const firstError = Object.values(validation.errors)[0];
          await database.run(
            `INSERT INTO importacion_formularios_legacy (
              paciente_id, archivo_relativo, huella_sha256, huella_bak_sha256,
              destino_tipo, destino_id, estado, fecha_importacion, ultimo_error
            ) VALUES (?, ?, ?, ?, 'invalido', NULL, 'revision_requerida', ?, ?)
            ON CONFLICT (paciente_id, archivo_relativo) DO UPDATE SET
              estado = 'revision_requerida',
              ultimo_error = excluded.ultimo_error`,
            [
              patientId,
              relativeFileName,
              selectedSha256,
              bakSha256,
              now(),
              `Entrega completada con respuestas inválidas: ${firstError}`,
            ],
          );
          result.errors++;
          return;
        }
      } else {
        // En un borrador incompleto, todas sus preguntas deben existir en el formulario. Si no, el
        // archivo se conserva en vez de ordenarlo, para no perder datos sin avisar.
        // En un borrador sí puede haber preguntas obligatorias sin responder.
        const knownQuestionIds = new Set(questions.map((q) => q.pregunta_id));
        const unknownKeys = Object.keys(parsed.respuestas ?? {}).filter(
          (key) => !knownQuestionIds.has(key),
        );
        if (unknownKeys.length > 0) {
          const firstUnknown = unknownKeys[0];
          await database.run(
            `INSERT INTO importacion_formularios_legacy (
              paciente_id, archivo_relativo, huella_sha256, huella_bak_sha256,
              destino_tipo, destino_id, estado, fecha_importacion, ultimo_error
            ) VALUES (?, ?, ?, ?, 'invalido', NULL, 'revision_requerida', ?, ?)
            ON CONFLICT (paciente_id, archivo_relativo) DO UPDATE SET
              estado = 'revision_requerida',
              ultimo_error = excluded.ultimo_error`,
            [
              patientId,
              relativeFileName,
              selectedSha256,
              bakSha256,
              now(),
              `Borrador con respuestas ajenas a la definición: la clave '${firstUnknown}' no pertenece al cuestionario`,
            ],
          );
          result.errors++;
          return;
        }
      }

      // Se ordenan las respuestas y se quitan las opcionales vacías, como en el resto de la app
      const normalizedAnswers =
        questions.length > 0
          ? normalizeFormQuestionsRecords(questions, parsed.respuestas)
          : parsed.respuestas;

      // ¿Ya hay un borrador en SQLite?
      const sqliteDraft = await database.first<{
        entrega_id: string;
        respuestas_json: string;
      }>(
        'SELECT entrega_id, respuestas_json FROM borrador_formulario WHERE paciente_id = ? AND formulario_id = ? AND version = ? AND periodo_clave = ?',
        [patientId, parsed.formularioId, parsed.version, 'legacy'],
      );

      // Si ya hay uno en SQLite, se comparan antes de saltarlo o limpiarlo
      if (!parsed.completado && sqliteDraft) {
        let sqliteAnswers: Record<string, unknown> | null;
        try {
          sqliteAnswers = JSON.parse(sqliteDraft.respuestas_json);
        } catch {
          sqliteAnswers = null;
        }

        const isIdentical = areAnswersEqual(sqliteAnswers, normalizedAnswers);
        if (!isIdentical) {
          // Las respuestas son distintas: se conserva el archivo y queda para revisión
          await database.run(
            `INSERT INTO importacion_formularios_legacy (
              paciente_id, archivo_relativo, huella_sha256, huella_bak_sha256,
              destino_tipo, destino_id, estado, fecha_importacion, ultimo_error
            ) VALUES (?, ?, ?, ?, 'borrador', ?, 'revision_requerida', ?, ?)
            ON CONFLICT (paciente_id, archivo_relativo) DO UPDATE SET
              estado = 'revision_requerida',
              ultimo_error = excluded.ultimo_error`,
            [
              patientId,
              relativeFileName,
              selectedSha256,
              bakSha256,
              sqliteDraft.entrega_id,
              now(),
              'Conflicto: borrador existente en SQLite con respuestas diferentes',
            ],
          );
          result.errors++;
          return;
        }
      }

      const timestamp = now();
      let destinoTipo: 'borrador' | 'respuesta' = 'borrador';
      let destinoId: string = parsed.formularioId;

      // 3. Una transacción SQL solo para este borrador o respuesta
      await database.transaction(async (tx) => {
        if (parsed.completado) {
          destinoTipo = 'respuesta';
          const deliveryId = newId();
          destinoId = deliveryId;
          const queueId = newId();

          // Se guarda en respuesta_formulario
          await tx.run(
            `INSERT INTO respuesta_formulario (
              id, paciente_id, formulario_id, version, respuestas_json, fecha_confirmacion, creado_localmente_en
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
              deliveryId,
              patientId,
              parsed.formularioId,
              parsed.version,
              JSON.stringify(normalizedAnswers),
              parsed.guardadoEn,
              timestamp,
            ],
          );

          // Se agrega a la cola de envío
          await tx.run(
            `INSERT INTO cola_envio (
              id, paciente_id, tipo_entidad, registro_id, payload_json, estado, creado_en, actualizado_en
            ) VALUES (?, ?, 'respuesta_formulario', ?, ?, 'pendiente', ?, ?)`,
            [
              queueId,
              patientId,
              deliveryId,
              JSON.stringify({
                schemaVersion: 1,
                entity: 'respuesta_formulario',
                record: {
                  id: deliveryId,
                  paciente_id: patientId,
                  formulario_id: parsed.formularioId,
                  version: parsed.version,
                  respuestas: normalizedAnswers,
                  fecha_confirmacion: parsed.guardadoEn,
                },
              }),
              timestamp,
              timestamp,
            ],
          );
        } else {
          destinoTipo = 'borrador';
          if (!sqliteDraft) {
            const deliveryId = newId();
            destinoId = deliveryId;
            await tx.run(
              `INSERT INTO borrador_formulario (
                paciente_id, formulario_id, version, periodo_clave, entrega_id, respuestas_json, guardado_en, version_payload
              ) VALUES (?, ?, ?, 'legacy', ?, ?, ?, 1)`,
              [
                patientId,
                parsed.formularioId,
                parsed.version,
                deliveryId,
                JSON.stringify(normalizedAnswers),
                parsed.guardadoEn,
              ],
            );
          } else {
            destinoId = sqliteDraft.entrega_id;
          }
        }

        // En la misma transacción queda anotado como limpieza_pendiente
        await tx.run(
          `INSERT INTO importacion_formularios_legacy (
            paciente_id, archivo_relativo, huella_sha256, huella_bak_sha256,
            destino_tipo, destino_id, estado, fecha_importacion, ultimo_error
          ) VALUES (?, ?, ?, ?, ?, ?, 'limpieza_pendiente', ?, NULL)
          ON CONFLICT (paciente_id, archivo_relativo) DO UPDATE SET
            huella_sha256 = excluded.huella_sha256,
            huella_bak_sha256 = excluded.huella_bak_sha256,
            destino_tipo = excluded.destino_tipo,
            destino_id = excluded.destino_id,
            estado = 'limpieza_pendiente',
            fecha_importacion = excluded.fecha_importacion,
            ultimo_error = NULL`,
          [
            patientId,
            relativeFileName,
            jsonSha256 ?? selectedSha256,
            bakSha256,
            destinoTipo,
            destinoId,
            timestamp,
          ],
        );
      });

      result.imported++;

      // 4. Después de confirmar en la base, se borran los archivos, revisando antes su hash
      let cleanJsonOk = true;
      let cleanBakOk = true;

      if (jsonExists && (await adapter.exists(jsonPath))) {
        try {
          const currentRaw = await adapter.readText(jsonPath);
          const currentSha = await computeSha256(currentRaw);
          if (currentSha === jsonSha256) {
            const deleted = await adapter.deleteFile(jsonPath);
            const stillExists = await adapter.exists(jsonPath);
            cleanJsonOk = deleted && !stillExists;
          } else {
            cleanJsonOk = false;
          }
        } catch {
          cleanJsonOk = false;
        }
      }

      if (bakExists && (await adapter.exists(bakPath))) {
        try {
          const currentBakRaw = await adapter.readText(bakPath);
          const currentBakSha = await computeSha256(currentBakRaw);
          if (currentBakSha === bakSha256) {
            const deleted = await adapter.deleteFile(bakPath);
            const stillExists = await adapter.exists(bakPath);
            cleanBakOk = deleted && !stillExists;
          } else {
            cleanBakOk = false;
          }
        } catch {
          cleanBakOk = false;
        }
      }

      if (cleanJsonOk && cleanBakOk) {
        await database.run(
          `UPDATE importacion_formularios_legacy
           SET estado = 'importado', ultimo_error = NULL
           WHERE paciente_id = ? AND archivo_relativo = ?`,
          [patientId, relativeFileName],
        );
        result.cleaned++;
      } else {
        result.pendingCleanups++;
      }
    });
  }

  return result;
}

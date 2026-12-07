import { validateConditionIntegrity } from '../../../services/forms/form-conditions';
import type { SqlConnection } from '../core/sql';
import {
  type FormDefinitionRecord,
  type FormQuestionRecord,
  type MedicalFormBundle,
  VersionInmutableError,
} from './form-types';

export type Clock = () => string;

function normalizeConfig(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  return JSON.stringify(raw);
}

export async function ingestMedicalFormBundle(
  connection: SqlConnection,
  bundle: MedicalFormBundle,
  now: Clock = () => new Date().toISOString(),
): Promise<void> {
  const timestamp = now();
  const forms = bundle.formularios ?? [];
  const assignments = bundle.asignaciones ?? [];

  // 1. Primero se revisa que los formularios estén bien armados
  for (const form of forms) {
    validateConditionIntegrity(form);
  }

  // 2. Se guardan los formularios y preguntas; uno que ya existe no puede cambiar
  for (const form of forms) {
    const existing = await connection.first<FormDefinitionRecord>(
      'SELECT * FROM formulario_cache WHERE formulario_id = ? AND version = ?',
      [form.formularioId, form.version],
    );

    if (existing) {
      // El formulario guardado debe ser igual al que llega
      const sameTitle = existing.titulo === form.titulo;
      const sameDesc = existing.descripcion === form.descripcion;
      const sameDuration = existing.duracion_estimada_min === form.duracionEstimadaMin;
      const sameConfig = existing.configuracion_json === normalizeConfig(form.configuracion);

      if (!sameTitle || !sameDesc || !sameDuration || !sameConfig) {
        throw new VersionInmutableError(
          `La versión '${form.version}' del formulario '${form.formularioId}' ya existe con una definición diferente.`,
        );
      }

      // Las preguntas guardadas deben ser iguales a las que llegan
      const existingQuestions = await connection.all<FormQuestionRecord>(
        'SELECT * FROM pregunta_cache WHERE formulario_id = ? AND version = ? ORDER BY orden ASC',
        [form.formularioId, form.version],
      );

      if (existingQuestions.length !== form.preguntas.length) {
        throw new VersionInmutableError(
          `La versión '${form.version}' del formulario '${form.formularioId}' difiere en la cantidad de preguntas.`,
        );
      }

      for (const q of form.preguntas) {
        const match = existingQuestions.find((eq) => eq.pregunta_id === q.preguntaId);
        if (!match) {
          throw new VersionInmutableError(
            `La versión '${form.version}' del formulario '${form.formularioId}' no coincide en la pregunta '${q.preguntaId}'.`,
          );
        }
        const sameText = match.texto === q.texto;
        const sameType = match.tipo === q.tipo;
        const sameOrder = match.orden === q.orden;
        const sameRequired = match.requerida === (q.requerida ? 1 : 0);
        const sameQConfig = match.configuracion_json === normalizeConfig(q.configuracion);

        if (!sameText || !sameType || !sameOrder || !sameRequired || !sameQConfig) {
          throw new VersionInmutableError(
            `El contenido de la pregunta '${q.preguntaId}' en la versión '${form.version}' del formulario '${form.formularioId}' difiere del existente.`,
          );
        }
      }
    } else {
      // Formulario nuevo
      await connection.run(
        `INSERT INTO formulario_cache (
          formulario_id, version, titulo, descripcion, duracion_estimada_min, configuracion_json, retirado, obtenido_en
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
        [
          form.formularioId,
          form.version,
          form.titulo,
          form.descripcion,
          form.duracionEstimadaMin,
          normalizeConfig(form.configuracion),
          timestamp,
        ],
      );

      // Sus preguntas
      for (const q of form.preguntas) {
        await connection.run(
          `INSERT INTO pregunta_cache (
            formulario_id, version, pregunta_id, texto, descripcion, tipo, orden, requerida, configuracion_json, retirado
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          [
            form.formularioId,
            form.version,
            q.preguntaId,
            q.texto,
            q.descripcion ?? null,
            q.tipo,
            q.orden,
            q.requerida ? 1 : 0,
            normalizeConfig(q.configuracion),
          ],
        );
      }
    }
  }

  // 3. Asignaciones de formularios al paciente
  for (const a of assignments) {
    const existingAssign = await connection.first<{ estado_conocido: string }>(
      'SELECT estado_conocido FROM formulario_asignacion_cache WHERE paciente_id = ? AND formulario_id = ? AND version = ?',
      [a.pacienteId, a.formularioId, a.version],
    );

    if (existingAssign) {
      // Si el lote trae un estado nuevo, se actualiza
      if (a.estado && a.estado !== existingAssign.estado_conocido) {
        await connection.run(
          `UPDATE formulario_asignacion_cache
           SET estado_conocido = ?, obtenido_en = ?
           WHERE paciente_id = ? AND formulario_id = ? AND version = ?`,
          [a.estado, timestamp, a.pacienteId, a.formularioId, a.version],
        );
      }
    } else {
      // Asignación nueva (queda 'activa' si no se indica otra cosa)
      await connection.run(
        `INSERT INTO formulario_asignacion_cache (
          paciente_id, formulario_id, version, estado_conocido, asignacion_origen_id, obtenido_en
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [
          a.pacienteId,
          a.formularioId,
          a.version,
          a.estado ?? 'activa',
          a.asignacionOrigenId ?? null,
          timestamp,
        ],
      );
    }
  }
}

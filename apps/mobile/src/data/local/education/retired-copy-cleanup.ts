import type { SqlConnection } from '../core/sql';
import { ExpoFileStorageAdapter, type FileStorageAdapter } from '../files/file-storage-adapter';
import { isPathInPatientMediaDirectory } from '../files/educational-storage';
import { assertSafeId, withPatientResourceLock } from '../files/resource-storage';

const defaultExpoAdapter = new ExpoFileStorageAdapter();

export interface CleanupResult {
  processed: number;
  deleted: number;
  failed: number;
  errors: Array<{ contentId: string; error: string }>;
}

/**
 * Borra del teléfono las copias antiguas en Markdown que ya no se usan (retiradas).
 * Si algo falla, se puede reintentar más tarde sin perder nada:
 * 1. Toma el candado de archivos del paciente (withPatientResourceLock).
 * 2. Busca las filas retiradas del paciente (retirado_en IS NOT NULL).
 * 3. Con el candado tomado, vuelve a leer cada fila para confirmar que sigue retirada y con la
 *    misma ruta (si ya se reemplazó por una imagen activa, no se toca).
 * 4. Revisa que la ruta esté dentro de la carpeta del paciente.
 * 5. Si el archivo existe, intenta borrarlo.
 * 6. Si no se puede borrar, la fila se queda en SQLite con el error en ultimo_error_retiro.
 * 7. Si se borró o ya no estaba, borra la fila de SQLite (solo si sigue igual).
 */
export async function cleanupRetiredEducationalCopies(
  database: SqlConnection,
  patientId: string,
  options?: {
    adapter?: FileStorageAdapter;
    baseDirResolver?: (pacienteId: string) => string;
  },
): Promise<CleanupResult> {
  assertSafeId(patientId, 'pacienteId');

  const adapter = options?.adapter ?? defaultExpoAdapter;

  return withPatientResourceLock(patientId, async () => {
    const retiredRows = await database.all<{
      paciente_id: string;
      contenido_id: string;
      ruta_local: string | null;
      formato: string;
      retirado_en: string | null;
      ultimo_error_retiro: string | null;
    }>(
      `SELECT paciente_id, contenido_id, ruta_local, formato, retirado_en, ultimo_error_retiro
       FROM descarga
       WHERE paciente_id = ? AND retirado_en IS NOT NULL`,
      [patientId],
    );

    let processed = 0;
    let deleted = 0;
    let failed = 0;
    const errors: Array<{ contentId: string; error: string }> = [];

    for (const row of retiredRows) {
      processed++;

      // Se vuelve a leer la fila con el candado tomado, para confirmar que sigue retirada y con la misma ruta
      const freshRow = await database.first<{
        paciente_id: string;
        contenido_id: string;
        ruta_local: string | null;
        formato: string;
        retirado_en: string | null;
        ultimo_error_retiro: string | null;
      }>(
        `SELECT paciente_id, contenido_id, ruta_local, formato, retirado_en, ultimo_error_retiro
         FROM descarga
         WHERE paciente_id = ? AND contenido_id = ?`,
        [patientId, row.contenido_id],
      );

      if (!freshRow || freshRow.retirado_en === null || freshRow.ruta_local !== row.ruta_local) {
        // La copia se reemplazó por una imagen activa o ya no está retirada con esa ruta: se salta
        continue;
      }

      const rutaLocal = row.ruta_local;

      // Si la fila no tiene ruta, solo se borra el registro de SQLite
      if (!rutaLocal) {
        await database.run(
          `DELETE FROM descarga
           WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local IS NULL`,
          [patientId, row.contenido_id],
        );
        deleted++;
        continue;
      }

      // La ruta debe estar dentro de la carpeta del paciente
      const isPathSafe = isPathInPatientMediaDirectory(
        rutaLocal,
        patientId,
        row.contenido_id,
        options?.baseDirResolver,
        { allowLegacy: true },
      );

      if (!isPathSafe) {
        const errorMsg = 'Ruta de archivo no pertenece al directorio seguro del paciente.';
        await database.run(
          `UPDATE descarga
           SET ultimo_error_retiro = ?
           WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
          [errorMsg, patientId, row.contenido_id, rutaLocal],
        );
        failed++;
        errors.push({ contentId: row.contenido_id, error: errorMsg });
        continue;
      }

      // ¿El archivo existe?
      let fileExists: boolean;
      try {
        fileExists = await adapter.exists(rutaLocal);
      } catch (err) {
        const errorMsg = `Error al consultar existencia del archivo: ${err instanceof Error ? err.message : String(err)}`;
        await database.run(
          `UPDATE descarga
           SET ultimo_error_retiro = ?
           WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
          [errorMsg, patientId, row.contenido_id, rutaLocal],
        );
        failed++;
        errors.push({ contentId: row.contenido_id, error: errorMsg });
        continue;
      }

      if (fileExists) {
        let deleteOk: boolean;
        try {
          deleteOk = await adapter.deleteFile(rutaLocal);
        } catch (err) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          await database.run(
            `UPDATE descarga
             SET ultimo_error_retiro = ?
             WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
            [errorMsg, patientId, row.contenido_id, rutaLocal],
          );
          failed++;
          errors.push({ contentId: row.contenido_id, error: errorMsg });
          continue;
        }

        if (deleteOk === false) {
          const errorMsg =
            'El adaptador de almacenamiento devolvió false al intentar eliminar el archivo.';
          await database.run(
            `UPDATE descarga
             SET ultimo_error_retiro = ?
             WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
            [errorMsg, patientId, row.contenido_id, rutaLocal],
          );
          failed++;
          errors.push({ contentId: row.contenido_id, error: errorMsg });
          continue;
        }

        // Se confirma que el archivo ya no está
        let stillExists: boolean;
        try {
          stillExists = await adapter.exists(rutaLocal);
        } catch (err) {
          const errorMsg = `Error al confirmar ausencia del archivo tras eliminación: ${err instanceof Error ? err.message : String(err)}`;
          await database.run(
            `UPDATE descarga
             SET ultimo_error_retiro = ?
             WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
            [errorMsg, patientId, row.contenido_id, rutaLocal],
          );
          failed++;
          errors.push({ contentId: row.contenido_id, error: errorMsg });
          continue;
        }

        if (stillExists) {
          const errorMsg = 'El archivo físico sigue existiendo tras el intento de eliminación.';
          await database.run(
            `UPDATE descarga
             SET ultimo_error_retiro = ?
             WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
            [errorMsg, patientId, row.contenido_id, rutaLocal],
          );
          failed++;
          errors.push({ contentId: row.contenido_id, error: errorMsg });
          continue;
        }
      }

      // El archivo se borró (o ya no estaba): se borra la fila de SQLite
      await database.run(
        `DELETE FROM descarga
         WHERE paciente_id = ? AND contenido_id = ? AND retirado_en IS NOT NULL AND ruta_local = ?`,
        [patientId, row.contenido_id, rutaLocal],
      );
      deleted++;
    }

    return {
      processed,
      deleted,
      failed,
      errors,
    };
  });
}

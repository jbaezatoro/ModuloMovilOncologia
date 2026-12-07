import { randomUUID } from 'node:crypto';
import type { SqlConnection } from '../core/sql';

/**
 * Inserta un síntoma en texto libre con su entrada en la cola de envío, como los guardaba la
 * versión anterior de la app (ese registro ya no existe). Sirve para probar que la migración, la
 * sincronización y los reportes siguen tratando bien ese historial.
 */
export async function insertLegacySymptom(
  database: SqlConnection,
  patientId: string,
  description: string,
  options: { id?: string; queueId?: string; timestamp?: string } = {},
): Promise<string> {
  const id = options.id ?? randomUUID();
  const queueId = options.queueId ?? randomUUID();
  const timestamp = options.timestamp ?? new Date().toISOString();
  await database.transaction(async (tx) => {
    await tx.run(
      `INSERT INTO sintomas (
        id, paciente_id, fecha_registro, descripcion, creado_localmente_en
      ) VALUES (?, ?, ?, ?, ?)`,
      [id, patientId, timestamp, description, timestamp],
    );
    await tx.run(
      `INSERT INTO cola_envio (
        id, paciente_id, tipo_entidad, registro_id, payload_json,
        estado, creado_en, actualizado_en
      ) VALUES (?, ?, 'sintomas', ?, ?, 'pendiente', ?, ?)`,
      [
        queueId,
        patientId,
        id,
        JSON.stringify({
          schemaVersion: 1,
          entity: 'sintomas',
          record: {
            id,
            paciente_id: patientId,
            fecha_registro: timestamp,
            descripcion: description,
          },
        }),
        timestamp,
        timestamp,
      ],
    );
  });
  return id;
}

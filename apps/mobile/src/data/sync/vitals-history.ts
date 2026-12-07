import {
  VITALS_HISTORY_DEFAULT_LIMIT,
  VITALS_HISTORY_PATH,
} from '@quimiocare/contracts/vitals-history';
import type { SqlConnection } from '../local/core/sql';

type Request = (service: 'clinical', path: string) => Promise<{ status: number; body: unknown }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const integerOrNull = (v: unknown) =>
  v === null || v === undefined ? null : Number.isInteger(v) ? (v as number) : NaN;
const numberOrNull = (v: unknown) =>
  v === null || v === undefined ? null : typeof v === 'number' && Number.isFinite(v) ? v : NaN;
const instant = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** Convierte un signo vital del servidor en fila local, null si los datos no tienen sentido. */
function localRow(value: unknown, patientId: string, now: string) {
  if (!object(value) || typeof value.id !== 'string' || !UUID.test(value.id)) return null;
  if (!instant(value.fecha_registro)) return null;
  const row = {
    id: value.id.toLowerCase(),
    paciente_id: patientId,
    fecha_registro: new Date(Date.parse(value.fecha_registro as string)).toISOString(),
    presion_sistolica: integerOrNull(value.presion_arterial_sistolica),
    presion_diastolica: integerOrNull(value.presion_arterial_diastolica),
    pulso: integerOrNull(value.pulso),
    temperatura: numberOrNull(value.temperatura),
    saturacion_o2: integerOrNull(value.saturacion_oxigeno),
    dolor_ena: integerOrNull(value.dolor_ena),
    creado_localmente_en: now,
    fecha_subida: instant(value.fecha_subida) ? (value.fecha_subida as string) : now,
  };
  return Object.values(row).some((v) => Number.isNaN(v)) ? null : row;
}

/**
 * C-17: baja los signos vitales que el servidor ya tiene del paciente,
 * incluidos los enviados desde otro teléfono de la misma cuenta, y guarda los que faltan como
 * «enviados». Nunca pisa un registro local: si el UUID ya existe se salta, y si la fila no cumple
 * las reglas de la base local tampoco se guarda. Devuelve cuántos registros nuevos agregó.
 */
export async function pullVitalsHistory(
  request: Request,
  db: SqlConnection,
  patientId: string,
  now = () => new Date().toISOString(),
): Promise<number> {
  const response = await request(
    'clinical',
    `${VITALS_HISTORY_PATH}?limit=${VITALS_HISTORY_DEFAULT_LIMIT}`,
  );
  if (response.status !== 200 || !object(response.body) || !Array.isArray(response.body.signos))
    throw new Error('Historial de signos no disponible.');
  const at = now();
  const rows = response.body.signos
    .map((value) => localRow(value, patientId, at))
    .filter((row) => row !== null);
  if (!rows.length) return 0;
  let added = 0;
  await db.transaction(async (tx) => {
    for (const row of rows) {
      const before = await tx.first<{ n: number }>(
        'SELECT count(*) AS n FROM signos_vitales WHERE id = ?',
        [row.id],
      );
      if (before?.n) continue;
      // OR IGNORE también salta las filas que no cumplen las reglas CHECK de la tabla.
      await tx.run(
        `INSERT OR IGNORE INTO signos_vitales (
           id, paciente_id, fecha_registro, presion_sistolica, presion_diastolica, pulso,
           temperatura, saturacion_o2, dolor_ena, creado_localmente_en, fecha_subida
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id,
          row.paciente_id,
          row.fecha_registro,
          row.presion_sistolica,
          row.presion_diastolica,
          row.pulso,
          row.temperatura,
          row.saturacion_o2,
          row.dolor_ena,
          row.creado_localmente_en,
          row.fecha_subida,
        ],
      );
      const after = await tx.first<{ n: number }>(
        'SELECT count(*) AS n FROM signos_vitales WHERE id = ?',
        [row.id],
      );
      if (after?.n) added++;
    }
  });
  return added;
}

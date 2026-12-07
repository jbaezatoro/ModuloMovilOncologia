import type { SqlConnection } from '../local/core/sql';
import {
  canonical,
  type ClinicalCommand,
  type ClinicalKind,
  type ClinicalScope,
} from './clinical-command';
import { storedSessionPause } from './session-pause';

/** Código guardado cuando el paciente decide no reenviar un registro apartado. */
export const KEPT_ON_PHONE = 'CONSERVADO_EN_TELEFONO';

/** Estado que ve el paciente: separa «guardado solo en el teléfono» de «rechazado por el servidor». */
export const KEPT_VISIBLE_STATUS = 'conservado_local';

/** Parte de una consulta SQL que calcula ese estado para el registro con id `idColumn`. */
export function visibleCommandStatusSql(idColumn: string): string {
  return `(SELECT CASE WHEN status='rechazado' AND CASE WHEN json_valid(error_json) THEN json_extract(error_json,'$.code') END='${KEPT_ON_PHONE}' THEN '${KEPT_VISIBLE_STATUS}' ELSE status END FROM qc_clinical_command WHERE id=${idColumn})`;
}

export interface SetAsideRecord {
  id: string;
  kind: ClinicalKind;
  capturedAt: string;
  code: string;
}

function errorCode(raw: string | null): string {
  try {
    const value: unknown = JSON.parse(raw ?? 'null');
    if (value && typeof value === 'object' && 'code' in value && typeof value.code === 'string')
      return value.code;
  } catch {
    /* Si el motivo guardado está dañado, se muestra como «sin clasificar», el registro no se pierde. */
  }
  return 'ERROR_NO_CLASIFICADO';
}

/** Un registro está «aparte» cuando se pausó por un error técnico, no por la sesión. */
export function isSetAside(command: Pick<ClinicalCommand, 'status' | 'error_json'>): boolean {
  return command.status === 'pausado' && storedSessionPause(command.error_json) === null;
}

/** Marca que indica «guardado solo en este teléfono» en un registro rechazado. */
export function isKeptOnPhone(command: Pick<ClinicalCommand, 'status' | 'error_json'>): boolean {
  return command.status === 'rechazado' && errorCode(command.error_json) === KEPT_ON_PHONE;
}

/** Registros que quedaron aparte, del paciente y entorno actuales (sin datos clínicos). */
export async function listSetAside(
  connection: Pick<SqlConnection, 'all'>,
  scope: ClinicalScope,
): Promise<SetAsideRecord[]> {
  const rows = await connection.all<ClinicalCommand>(
    `SELECT * FROM qc_clinical_command WHERE owner=? AND environment=? AND status='pausado' ORDER BY captured_at, id`,
    [scope.owner, scope.environment],
  );
  return rows.filter(isSetAside).map((row) => ({
    id: row.id,
    kind: row.kind,
    capturedAt: row.captured_at,
    code: errorCode(row.error_json),
  }));
}

async function ownedSetAside(tx: SqlConnection, scope: ClinicalScope, id: string) {
  const row = await tx.first<ClinicalCommand>(
    'SELECT * FROM qc_clinical_command WHERE id=? AND owner=? AND environment=?',
    [id, scope.owner, scope.environment],
  );
  if (!row || !isSetAside(row)) throw new Error('El registro ya no está apartado.');
  return row;
}

/**
 * Vuelve a poner el registro en la cola de PowerSync con el mismo UUID, fecha y contenido. Como el
 * servidor reconoce el UUID, si el registro ya había llegado no se duplica.
 */
export async function retrySetAside(
  connection: SqlConnection,
  scope: ClinicalScope,
  id: string,
  now = new Date().toISOString(),
): Promise<void> {
  await connection.transaction(async (tx) => {
    const row = await ownedSetAside(tx, scope, id);
    await tx.run(
      `UPDATE qc_clinical_command SET status='pendiente', error_json=NULL, updated_at=? WHERE id=? AND owner=?`,
      [now, row.id, scope.owner],
    );
    const table = row.kind === 'signos' ? 'qc_upload_signos' : 'qc_upload_epro';
    await tx.run(
      `INSERT INTO ${table}(id, owner, environment, captured_at, payload_json, legacy_queue_id) VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, row.owner, row.environment, row.captured_at, row.payload_json, row.legacy_queue_id],
    );
  });
}

/** Vuelve a intentar todos los registros que quedaron aparte, del paciente y entorno actuales. */
export async function retryAllSetAside(
  connection: SqlConnection,
  scope: ClinicalScope,
  now = new Date().toISOString(),
): Promise<number> {
  const records = await listSetAside(connection, scope);
  for (const record of records) await retrySetAside(connection, scope, record.id, now);
  return records.length;
}

/** El paciente decide no volver a enviarlo: queda en el historial como «no enviado», sin borrarse. */
export async function keepSetAsideOnPhone(
  connection: SqlConnection,
  scope: ClinicalScope,
  id: string,
  now = new Date().toISOString(),
): Promise<void> {
  await connection.transaction(async (tx) => {
    const row = await ownedSetAside(tx, scope, id);
    await tx.run(
      `UPDATE qc_clinical_command SET status='rechazado', error_json=?, updated_at=? WHERE id=? AND owner=?`,
      [
        canonical({ code: KEPT_ON_PHONE, previo: errorCode(row.error_json) }),
        now,
        row.id,
        scope.owner,
      ],
    );
  });
}

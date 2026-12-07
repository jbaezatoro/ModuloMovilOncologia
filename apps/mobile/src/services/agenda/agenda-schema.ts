import { migrations, type Migration } from '../../data/local/migrations';

/** Primera versión de la base con las tablas de la agenda compartida (migración 13). */
export const MIN_AGENDA_SCHEMA = 13;

/**
 * Con la app cerrada, la tarea de avisos abre la base sin migrarla, así que solo acepta versiones
 * que esta app conoce: desde la de la agenda compartida hasta la última. Una base más nueva (por
 * ejemplo, si se instaló un APK más antiguo encima) se rechaza para no leer tablas que no entiende.
 */
export function isSupportedAgendaSchema(
  version: number,
  available: readonly Migration[] = migrations,
): boolean {
  const latest = available.at(-1)?.version ?? 0;
  return Number.isInteger(version) && version >= MIN_AGENDA_SCHEMA && version <= latest;
}

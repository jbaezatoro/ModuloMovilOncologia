import { scopedClinicalDirectory } from '../../data/sync/file-protection';
import { Directory, Paths } from 'expo-file-system';

import { assertSafeId, AsyncMutex } from '../../data/local/files/resource-storage';

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

const draftMutexes = new Map<string, AsyncMutex>();

function getDraftMutex(draftPath: string): AsyncMutex {
  const key = normalizePath(draftPath);
  let mutex = draftMutexes.get(key);
  if (!mutex) {
    mutex = new AsyncMutex();
    draftMutexes.set(key, mutex);
  }
  return mutex;
}

export function withDraftLock<T>(draftPath: string, task: () => Promise<T>): Promise<T> {
  return getDraftMutex(draftPath).runExclusive(task);
}

/**
 * Dice si un texto es un borrador válido: JSON legible, del paciente, formulario y versión
 * esperados, y con la forma completa de MedicalFormDraft (respuestas como objeto con valores
 * permitidos, «completado» verdadero o falso, y una fecha válida).
 */
export function isValidDraftPayload(
  content: string,
  expectedPatientId?: string,
  expectedFormId?: string,
  expectedVersion?: string,
): boolean {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return false;
    }

    const rec = parsed as Record<string, unknown>;

    // Los ids y la versión deben ser textos no vacíos
    if (typeof rec.formularioId !== 'string' || rec.formularioId.trim().length === 0) return false;
    if (typeof rec.version !== 'string' || rec.version.trim().length === 0) return false;
    if (typeof rec.pacienteId !== 'string' || rec.pacienteId.trim().length === 0) return false;

    // «completado» debe ser verdadero o falso
    if (typeof rec.completado !== 'boolean') return false;

    // La fecha de guardado debe ser válida
    if (
      typeof rec.guardadoEn !== 'string' ||
      rec.guardadoEn.trim().length === 0 ||
      isNaN(Date.parse(rec.guardadoEn))
    ) {
      return false;
    }

    // Las respuestas deben ser un objeto (no null ni una lista)
    if (!rec.respuestas || typeof rec.respuestas !== 'object' || Array.isArray(rec.respuestas)) {
      return false;
    }

    // Se revisa cada respuesta
    for (const [key, val] of Object.entries(rec.respuestas as Record<string, unknown>)) {
      if (typeof key !== 'string') return false;
      const isString = typeof val === 'string';
      const isNumber = typeof val === 'number';
      const isStringArray = Array.isArray(val) && val.every((item) => typeof item === 'string');
      if (!isString && !isNumber && !isStringArray) {
        return false;
      }
    }

    // Si se pidió un paciente, formulario o versión, deben coincidir
    if (expectedPatientId && rec.pacienteId !== expectedPatientId) return false;
    if (expectedFormId && rec.formularioId !== expectedFormId) return false;
    if (expectedVersion && rec.version !== expectedVersion) return false;

    return true;
  } catch {
    return false;
  }
}

export function getPatientDraftDirectory(pacienteId: string): Directory {
  assertSafeId(pacienteId, 'pacienteId');
  const scoped = scopedClinicalDirectory('formularios_locales', pacienteId);
  return scoped
    ? new Directory(scoped, 'borradores')
    : new Directory(Paths.document, 'formularios_locales', pacienteId, 'borradores');
}

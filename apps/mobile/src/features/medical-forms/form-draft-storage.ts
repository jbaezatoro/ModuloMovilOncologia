import { scopedClinicalDirectory } from '../../data/sync/file-protection';
import { Directory, Paths } from 'expo-file-system';

import {
  ExpoFileStorageAdapter,
  type FileStorageAdapter,
} from '../../data/local/files/file-storage-adapter';
import {
  assertSafeId,
  assertSafeVersion,
  AsyncMutex,
} from '../../data/local/files/resource-storage';
import type { MedicalFormDraft } from './medical-form-types';

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/');
}

/**
 * Borradores que se están guardando ahora (sus temporales y respaldos),
 * para que una limpieza al mismo tiempo no los borre ni los toque.
 */
const activeDraftWrites = new Set<string>();

export function registerActiveDraftWrite(fileUriOrUris: string | string[]): () => void {
  const uris = (Array.isArray(fileUriOrUris) ? fileUriOrUris : [fileUriOrUris]).map(normalizePath);
  for (const u of uris) {
    activeDraftWrites.add(u);
  }
  return () => {
    for (const u of uris) {
      activeDraftWrites.delete(u);
    }
  };
}

export function isDraftWriteInFlight(fileUri: string): boolean {
  return activeDraftWrites.has(normalizePath(fileUri));
}

const draftMutexes = new Map<string, AsyncMutex>();

export function getDraftMutex(draftPath: string): AsyncMutex {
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

const defaultExpoAdapter = new ExpoFileStorageAdapter();

export function getPatientDraftDirectory(pacienteId: string): Directory {
  assertSafeId(pacienteId, 'pacienteId');
  const scoped = scopedClinicalDirectory('formularios_locales', pacienteId);
  return scoped
    ? new Directory(scoped, 'borradores')
    : new Directory(Paths.document, 'formularios_locales', pacienteId, 'borradores');
}

export function getDraftFileName(formularioId: string, version: string): string {
  assertSafeId(formularioId, 'formularioId');
  assertSafeVersion(version, 'version');
  return `${formularioId}_v${version}.json`;
}

/**
 * Guarda o actualiza el borrador de un cuestionario sin riesgo de perder el anterior:
 * 1. Toma el candado de ese borrador (withDraftLock) y lo anota en activeDraftWrites,
 *    para que una limpieza no lo toque mientras tanto.
 * 2. Escribe un archivo temporal .tmp.
 * 3. Si ya existe el .json, lo copia como respaldo .bak.
 * 4. Reemplaza el .json con el .tmp.
 * 5. Si resultó, borra el .bak.
 * 6. Si falló, devuelve el .bak a .json para no perder el borrador anterior.
 */
export async function saveFormDraft(
  draft: MedicalFormDraft,
  adapter: FileStorageAdapter = defaultExpoAdapter,
  baseDirResolver?: (pacienteId: string) => string,
): Promise<void> {
  assertSafeId(draft.pacienteId, 'pacienteId');
  assertSafeId(draft.formularioId, 'formularioId');
  assertSafeVersion(draft.version, 'version');

  const baseDir = baseDirResolver
    ? baseDirResolver(draft.pacienteId)
    : getPatientDraftDirectory(draft.pacienteId).uri;

  await adapter.ensureDirectory(baseDir);

  const baseName = `${draft.formularioId}_v${draft.version}`;
  const sep = baseDir.endsWith('/') ? '' : '/';
  const targetPath = `${baseDir}${sep}${baseName}.json`;
  const bakPath = `${baseDir}${sep}${baseName}.bak`;
  const tmpPath = `${baseDir}${sep}${baseName}.${Date.now()}_${Math.random().toString(36).slice(2, 6)}.tmp`;

  return withDraftLock(targetPath, async () => {
    // Se anotan el temporal, el respaldo y el final, para que nadie más los toque mientras tanto
    const unregister = registerActiveDraftWrite([tmpPath, bakPath, targetPath]);

    try {
      const payload = JSON.stringify(draft, null, 2);

      // 1. Se escribe el temporal
      await adapter.writeText(tmpPath, payload);

      const targetAlreadyExists = await adapter.exists(targetPath);

      // 2. Si el .json ya existe, se respalda en .bak
      if (targetAlreadyExists) {
        // Si no se puede respaldar, se detiene para no arriesgar el borrador anterior
        await adapter.moveFile(targetPath, bakPath, { overwrite: true });
      }

      // 3. Se reemplaza el .json con el .tmp
      try {
        await adapter.moveFile(tmpPath, targetPath, { overwrite: true });
        // 4. Resultó: se borra el respaldo
        if (await adapter.exists(bakPath)) {
          await adapter.deleteFile(bakPath);
        }
      } catch (moveError) {
        // 5. Falló: se devuelve el respaldo, si había
        if (await adapter.exists(bakPath)) {
          try {
            await adapter.moveFile(bakPath, targetPath, { overwrite: true });
          } catch {
            // Tampoco se pudo devolver el respaldo
          }
        }
        if (await adapter.exists(tmpPath)) {
          await adapter.deleteFile(tmpPath);
        }
        throw moveError;
      }
    } finally {
      unregister();
    }
  });
}

/**
 * Busca respaldos (.bak) que quedaron sueltos porque la app se cerró a mitad de guardar, y los
 * recupera si el .json no existe o está dañado. Toma el candado de cada borrador (withDraftLock)
 * para no chocar con un guardado en curso.
 */
export async function recoverOrphanDraftBackups(
  baseDir: string,
  adapter: FileStorageAdapter = defaultExpoAdapter,
): Promise<number> {
  const dirExists = adapter.directoryExists
    ? await adapter.directoryExists(baseDir)
    : await adapter.exists(baseDir);
  if (!dirExists) return 0;
  let recovered = 0;
  try {
    const files = await adapter.listDirectory(baseDir);
    for (const fileUri of files) {
      if (fileUri.endsWith('.bak') && !isDraftWriteInFlight(fileUri)) {
        const correspondingJson = fileUri.slice(0, -4) + '.json';
        await withDraftLock(correspondingJson, async () => {
          if (isDraftWriteInFlight(fileUri)) return;

          const jsonExists = await adapter.exists(correspondingJson);

          let jsonValid = false;
          if (jsonExists) {
            try {
              const jsonRaw = await adapter.readText(correspondingJson);
              jsonValid = isValidDraftPayload(jsonRaw);
            } catch {
              jsonValid = false;
            }
          }

          // Si el .json falta o está dañado y el .bak está bien, se recupera el .bak
          if (!jsonExists || !jsonValid) {
            try {
              const bakRaw = await adapter.readText(fileUri);
              if (isValidDraftPayload(bakRaw)) {
                await adapter.moveFile(fileUri, correspondingJson, { overwrite: true });
                recovered++;
              } else {
                // Si los dos están dañados, se borra el .bak porque no sirve
                await adapter.deleteFile(fileUri).catch(() => false);
              }
            } catch {
              // Se sigue con el siguiente
            }
          } else {
            // El .json está bien, así que el .bak sobra y se puede borrar
            await adapter.deleteFile(fileUri).catch(() => false);
          }
        });
      }
    }
  } catch {
    // Si algo falla, no se hace nada más
  }
  return recovered;
}

/**
 * Lee el borrador guardado de un paciente, formulario y versión.
 * Si el .json falta o está dañado pero hay un .bak válido, primero lo recupera.
 */
export async function loadFormDraft(
  pacienteId: string,
  formularioId: string,
  version: string,
  adapter: FileStorageAdapter = defaultExpoAdapter,
  baseDirResolver?: (pacienteId: string) => string,
): Promise<MedicalFormDraft | null> {
  assertSafeId(pacienteId, 'pacienteId');
  assertSafeId(formularioId, 'formularioId');
  assertSafeVersion(version, 'version');

  const baseDir = baseDirResolver
    ? baseDirResolver(pacienteId)
    : getPatientDraftDirectory(pacienteId).uri;

  const sep = baseDir.endsWith('/') ? '' : '/';
  const targetPath = `${baseDir}${sep}${getDraftFileName(formularioId, version)}`;
  const bakPath = `${baseDir}${sep}${formularioId}_v${version}.bak`;

  return withDraftLock(targetPath, async () => {
    let jsonValid = false;
    let loadedDraft: MedicalFormDraft | null = null;

    if (await adapter.exists(targetPath)) {
      try {
        const raw = await adapter.readText(targetPath);
        if (isValidDraftPayload(raw, pacienteId, formularioId, version)) {
          jsonValid = true;
          loadedDraft = JSON.parse(raw) as MedicalFormDraft;
        }
      } catch {
        jsonValid = false;
      }
    }

    // Si el .json falta o está dañado y hay un .bak, se intenta recuperar
    if (!jsonValid && (await adapter.exists(bakPath))) {
      try {
        const bakRaw = await adapter.readText(bakPath);
        if (isValidDraftPayload(bakRaw, pacienteId, formularioId, version)) {
          await adapter.moveFile(bakPath, targetPath, { overwrite: true });
          return JSON.parse(bakRaw) as MedicalFormDraft;
        }
      } catch {
        // Si falla, se sigue sin borrador
      }
    }

    if (jsonValid && loadedDraft) {
      if ((await adapter.exists(bakPath)) && !isDraftWriteInFlight(bakPath)) {
        await adapter.deleteFile(bakPath).catch(() => false);
      }
      return loadedDraft;
    }

    return null;
  });
}

/**
 * Borra el borrador del teléfono (el .json y el .bak si quedó).
 * Solo cuenta como borrado si se pudieron borrar los dos.
 */
export async function deleteFormDraft(
  pacienteId: string,
  formularioId: string,
  version: string,
  adapter: FileStorageAdapter = defaultExpoAdapter,
  baseDirResolver?: (pacienteId: string) => string,
): Promise<boolean> {
  assertSafeId(pacienteId, 'pacienteId');
  assertSafeId(formularioId, 'formularioId');
  assertSafeVersion(version, 'version');

  const baseDir = baseDirResolver
    ? baseDirResolver(pacienteId)
    : getPatientDraftDirectory(pacienteId).uri;

  const sep = baseDir.endsWith('/') ? '' : '/';
  const targetPath = `${baseDir}${sep}${getDraftFileName(formularioId, version)}`;
  const bakPath = `${baseDir}${sep}${formularioId}_v${version}.bak`;

  return withDraftLock(targetPath, async () => {
    let success = true;
    if (await adapter.exists(targetPath)) {
      const deletedJson = await adapter.deleteFile(targetPath);
      if (!deletedJson) {
        success = false;
      }
    }
    if (await adapter.exists(bakPath)) {
      const deletedBak = await adapter.deleteFile(bakPath).catch(() => false);
      if (!deletedBak) {
        success = false;
      }
    }
    return success;
  });
}

/**
 * Lista los borradores guardados del paciente. Antes recupera los respaldos sueltos y borra los
 * temporales abandonados, salvo los de guardados que están en curso.
 */
export async function listPatientDrafts(
  pacienteId: string,
  adapter: FileStorageAdapter = defaultExpoAdapter,
  baseDirResolver?: (pacienteId: string) => string,
): Promise<MedicalFormDraft[]> {
  assertSafeId(pacienteId, 'pacienteId');

  const baseDir = baseDirResolver
    ? baseDirResolver(pacienteId)
    : getPatientDraftDirectory(pacienteId).uri;

  const dirExists = adapter.directoryExists
    ? await adapter.directoryExists(baseDir)
    : await adapter.exists(baseDir);

  if (!dirExists) return [];

  // Paso 1: se recuperan los respaldos sueltos antes de listar o limpiar
  await recoverOrphanDraftBackups(baseDir, adapter);

  const drafts: MedicalFormDraft[] = [];
  try {
    const files = await adapter.listDirectory(baseDir);
    for (const fileUri of files) {
      // Se borran los .tmp abandonados (no los que se están escribiendo)
      if (fileUri.endsWith('.tmp')) {
        if (!isDraftWriteInFlight(fileUri)) {
          await adapter.deleteFile(fileUri).catch(() => false);
        }
        continue;
      }
      if (fileUri.endsWith('.json')) {
        try {
          const raw = await adapter.readText(fileUri);
          if (isValidDraftPayload(raw, pacienteId)) {
            drafts.push(JSON.parse(raw) as MedicalFormDraft);
          }
        } catch {
          // JSON dañado: se salta
        }
      }
    }
  } catch {
    return [];
  }
  return drafts;
}

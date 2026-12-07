import type { SqlConnection } from '../../data/local/core/sql';
import type { EducationalResource } from '../../data/local/education/education-types';
import { resourceFileExists } from '../../data/local/files/resource-storage';
import type { PatientRepository } from '../../data/local/repository';
import {
  getEducationalCatalogReader,
  type EducationalCatalogReader,
} from './educational-catalog-service';
import {
  downloadAndSaveInfographic,
  verifiedLocalImageCopy,
  enforceEducationStorageQuota,
} from './infographic-storage-service';
import { canRestoreEvictedCopies } from './education-storage-limits';
import { devWarn } from '../../services/diagnostics/dev-warn';

export interface BulkDownloadProgress {
  current: number;
  total: number;
  percent: number;
  currentTitle: string;
  downloaded?: number;
  failed?: number;
}

export interface BulkDownloadErrorItem {
  resourceId: string;
  title: string;
  message: string;
}

export interface BulkDownloadResult {
  total: number;
  downloaded: number;
  skipped: number;
  failed: number;
  pendingResources: EducationalResource[];
  errors: BulkDownloadErrorItem[];
  cancelled: boolean;
  alreadyUpToDate: boolean;
  message: string;
}

export interface RunBulkDownloadOptions {
  patientId: string;
  repository: PatientRepository;
  database: SqlConnection;
  catalogReader?: EducationalCatalogReader;
  signal?: AbortSignal;
  onProgress?: (progress: BulkDownloadProgress) => void;
}

export interface ActiveBulkDownloadSession {
  patientId: string;
  promise: Promise<BulkDownloadResult>;
  cancel: () => void;
  isCancelled: () => boolean;
  getProgress: () => BulkDownloadProgress | null;
  subscribe: (onProgress: (progress: BulkDownloadProgress) => void) => () => void;
}

interface ActiveDownloadInternalEntry extends ActiveBulkDownloadSession {
  abortController: AbortController;
  lastProgress: BulkDownloadProgress | null;
  progressListeners: Set<(progress: BulkDownloadProgress) => void>;
}

const activeDownloadsByPatient = new Map<string, ActiveDownloadInternalEntry>();

export function getActiveBulkDownload(patientId: string): ActiveBulkDownloadSession | undefined {
  return activeDownloadsByPatient.get(patientId);
}

export function cancelActiveBulkDownload(patientId: string): boolean {
  const session = activeDownloadsByPatient.get(patientId);
  if (session) {
    session.cancel();
    return true;
  }
  return false;
}

export function resetActiveBulkDownloadsForTesting(): void {
  activeDownloadsByPatient.clear();
}

/**
 * Descarga todas las infografías del catálogo para el paciente actual.
 * Baja una a la vez, salta las que ya están al día y las que no se pueden descargar, y nunca
 * corre dos descargas masivas a la vez para el mismo paciente. Se puede cancelar sin dejar
 * archivos sueltos. Si dos pantallas la piden, comparten la misma descarga: ambas ven el
 * avance y cualquiera la puede cancelar.
 */
export function runBulkInfographicDownload(
  options: RunBulkDownloadOptions,
): Promise<BulkDownloadResult> {
  const { patientId } = options;

  const existingSession = activeDownloadsByPatient.get(patientId);
  if (existingSession) {
    // Agrega pasos de limpieza a la descarga compartida sin que aparezca un error
    // «no manejado» si la descarga falla.
    const attachCleanup = (cleanup: () => void) => {
      existingSession.promise
        .then(
          () => {
            try {
              cleanup();
            } catch {
              // si la limpieza falla, no importa
            }
          },
          () => {
            try {
              cleanup();
            } catch {
              // si la limpieza falla, no importa
            }
          },
        )
        .catch(() => {});
    };

    // Si ya hay una descarga en curso para este paciente:
    // 1. La segunda pantalla también puede cancelarla
    if (options.signal) {
      if (options.signal.aborted) {
        existingSession.cancel();
      } else {
        const onAbort = () => existingSession.cancel();
        options.signal.addEventListener('abort', onAbort, { once: true });
        attachCleanup(() => {
          options.signal?.removeEventListener('abort', onAbort);
        });
      }
    }

    // 2. La segunda pantalla también recibe el avance
    if (options.onProgress) {
      const unsubscribe = existingSession.subscribe(options.onProgress);
      attachCleanup(unsubscribe);
    }

    return existingSession.promise;
  }

  const internalController = new AbortController();
  const progressListeners = new Set<(progress: BulkDownloadProgress) => void>();
  if (options.onProgress) {
    progressListeners.add(options.onProgress);
  }

  let currentProgress: BulkDownloadProgress | null = null;

  const notifyProgress = (progress: BulkDownloadProgress) => {
    currentProgress = progress;
    for (const listener of progressListeners) {
      try {
        listener(progress);
      } catch {
        // Si falla una pantalla al mostrar el avance, la descarga sigue
      }
    }
  };

  const cancel = () => {
    internalController.abort();
  };

  if (options.signal) {
    if (options.signal.aborted) {
      internalController.abort();
    } else {
      const onAbort = () => cancel();
      options.signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  const executionPromise: Promise<BulkDownloadResult> = executeBulkDownload({
    ...options,
    signal: internalController.signal,
    onProgress: notifyProgress,
  }).finally(() => {
    activeDownloadsByPatient.delete(patientId);
  });

  const sessionEntry: ActiveDownloadInternalEntry = {
    patientId,
    abortController: internalController,
    promise: executionPromise,
    lastProgress: null,
    progressListeners,
    cancel,
    isCancelled: () => internalController.signal.aborted,
    getProgress: () => currentProgress,
    subscribe: (listener: (progress: BulkDownloadProgress) => void) => {
      progressListeners.add(listener);
      if (currentProgress) {
        try {
          listener(currentProgress);
        } catch {
          // Si falla una pantalla, se sigue con las demás
        }
      }
      return () => {
        progressListeners.delete(listener);
      };
    },
  };

  // Se marca como en curso antes del primer await, para que otra llamada la vea
  activeDownloadsByPatient.set(patientId, sessionEntry);

  return executionPromise;
}

async function executeBulkDownload(options: RunBulkDownloadOptions): Promise<BulkDownloadResult> {
  const {
    patientId,
    repository,
    database,
    catalogReader = getEducationalCatalogReader(),
    signal,
    onProgress,
  } = options;

  // 1. Todos los recursos del catálogo
  const allResources = await catalogReader.getAllResources();

  // 2. Solo las infografías (no videos ni guías de texto)
  const infographics = allResources.filter((r) => r.type === 'infografia');

  if (infographics.length === 0) {
    return {
      total: 0,
      downloaded: 0,
      skipped: 0,
      failed: 0,
      pendingResources: [],
      errors: [],
      cancelled: false,
      alreadyUpToDate: true,
      message: 'No hay infografías disponibles para descargar en el catálogo.',
    };
  }

  // 3. Copias que el paciente ya tiene, según SQLite
  const existingCopies = await repository.education.listLocalCopies();
  const copyMap = new Map(existingCopies.map((c) => [c.contentId, c]));

  // 4. Cuáles hay que bajar: las que no están en el disco o tienen una versión vieja
  const pendingToDownload: EducationalResource[] = [];
  let alreadyPresentCount = 0;
  const restoreEvicted = canRestoreEvictedCopies(
    infographics.length,
    existingCopies.filter((copy) => !copy.retiradoEn),
  );

  for (const resource of infographics) {
    const copy = copyMap.get(resource.id);
    const physicallyPresent =
      copy && copy.rutaRelativa
        ? resourceFileExists(patientId, resource.id, copy.rutaRelativa)
        : false;

    const verified =
      copy && resource.asset?.type === 'remote'
        ? await verifiedLocalImageCopy(copy, patientId)
        : copy;
    const versionLocal = copy?.metadataLocal?.versionOrigen;
    if (copy?.metadataLocal?.expulsado_cuota && !restoreEvicted) {
      alreadyPresentCount++;
      continue;
    }

    const isUpToDate =
      physicallyPresent &&
      verified?.estado !== 'error' &&
      Boolean(versionLocal) &&
      versionLocal === resource.version;

    if (isUpToDate) {
      alreadyPresentCount++;
    } else {
      pendingToDownload.push(resource);
    }
  }

  // Si ya están todas y al día
  if (pendingToDownload.length === 0) {
    return {
      total: infographics.length,
      downloaded: 0,
      skipped: alreadyPresentCount,
      failed: 0,
      pendingResources: [],
      errors: [],
      cancelled: false,
      alreadyUpToDate: true,
      message: 'Todas las infografías ya están disponibles sin conexión.',
    };
  }

  const totalToDownload = pendingToDownload.length;
  let downloadedCount = 0;
  let failedCount = 0;
  const errors: BulkDownloadErrorItem[] = [];
  const failedResources: EducationalResource[] = [];

  // 5. Se bajan una por una, informando el avance y revisando si se canceló
  for (let i = 0; i < totalToDownload; i++) {
    if (signal?.aborted) {
      const unattempted = pendingToDownload.slice(i);
      const pending = [...failedResources, ...unattempted];
      return {
        total: totalToDownload,
        downloaded: downloadedCount,
        skipped: alreadyPresentCount,
        failed: failedCount,
        pendingResources: pending,
        errors,
        cancelled: true,
        alreadyUpToDate: false,
        message:
          downloadedCount > 0
            ? `Descarga cancelada. Se conservaron ${downloadedCount} infografía${downloadedCount === 1 ? '' : 's'} completada${downloadedCount === 1 ? '' : 's'}.`
            : 'Descarga cancelada.',
      };
    }

    const currentResource = pendingToDownload[i];
    const currentNumber = i + 1;
    // Porcentaje según cuántas ya se procesaron antes de esta
    const startPercent = Math.round((i / totalToDownload) * 100);

    onProgress?.({
      current: currentNumber,
      total: totalToDownload,
      percent: startPercent,
      currentTitle: currentResource.title,
      downloaded: downloadedCount,
      failed: failedCount,
    });

    try {
      const existingCopy = copyMap.get(currentResource.id);
      await downloadAndSaveInfographic({
        resource: currentResource,
        signal,
        patientId,
        repository,
        database,
        localCopy: existingCopy,
      });

      downloadedCount++;
    } catch (err) {
      failedCount++;
      const errorMessage =
        err instanceof Error ? err.message : 'Error inesperado al descargar la infografía.';
      errors.push({
        resourceId: currentResource.id,
        title: currentResource.title,
        message: errorMessage,
      });
      failedResources.push(currentResource);
    } finally {
      // El porcentaje cuenta todas las procesadas, hayan resultado o no. Así siempre avanza,
      // nunca retrocede cuando una falla y llega al 100 % al terminar.
      const processedCount = i + 1;
      const endPercent = Math.round((processedCount / totalToDownload) * 100);

      onProgress?.({
        current: currentNumber,
        total: totalToDownload,
        percent: endPercent,
        currentTitle: currentResource.title,
        downloaded: downloadedCount,
        failed: failedCount,
      });
    }
  }

  if (signal?.aborted) {
    return {
      total: totalToDownload,
      downloaded: downloadedCount,
      skipped: alreadyPresentCount,
      failed: failedCount,
      pendingResources: failedResources,
      errors,
      cancelled: true,
      alreadyUpToDate: false,
      message:
        downloadedCount > 0
          ? `Descarga cancelada. Se conservaron ${downloadedCount} infografía${downloadedCount === 1 ? '' : 's'} completada${downloadedCount === 1 ? '' : 's'}.`
          : 'Descarga cancelada.',
    };
  }

  try {
    await enforceEducationStorageQuota({ patientId, repository, database });
  } catch (err) {
    devWarn('[runBulkInfographicDownload] Falló regulación de cuota:', err);
  }

  let message: string;
  if (failedCount === 0) {
    message = `${downloadedCount} infografía${downloadedCount === 1 ? '' : 's'} guardada${downloadedCount === 1 ? '' : 's'} para ver sin conexión.`;
  } else if (downloadedCount > 0) {
    message = `Se guardaron ${downloadedCount} de ${totalToDownload} infografías. ${failedCount} pendiente${failedCount === 1 ? '' : 's'}.`;
  } else {
    message = `No se pudieron guardar las ${failedCount} infografía${failedCount === 1 ? '' : 's'}.`;
  }

  return {
    total: totalToDownload,
    downloaded: downloadedCount,
    skipped: alreadyPresentCount,
    failed: failedCount,
    pendingResources: failedResources,
    errors,
    cancelled: false,
    alreadyUpToDate: false,
    message,
  };
}

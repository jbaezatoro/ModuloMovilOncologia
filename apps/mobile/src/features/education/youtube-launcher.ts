import * as Network from 'expo-network';

import { launchYouTubeVideo, parseYouTubeVideoId } from '../../data/local/education/youtube';
import type { AppRepository } from '../../data/local/repository';

export interface ExecuteYouTubeLaunchOptions {
  openVideo?: (videoId: string) => Promise<{ success: boolean; error?: string }>;
  resourceId: string;
  youtubeVideoId?: string | null;
  version: string;
  patientId: string | null;
  repository: AppRepository | null;
  runSave?: <T>(fn: () => Promise<T>) => Promise<T>;
  onPersistenceError?: (err: unknown) => void;
  expectedPatientId?: string | null;
  getCurrentPatientId?: () => string | null;
  expectedEpoch?: number;
  getCurrentEpoch?: () => number;
}

export interface ExecuteYouTubeLaunchResult {
  success: boolean;
  openedVia?: 'app' | 'web';
  error?: string;
  isOffline?: boolean;
}

let lastLaunchTimestamp = 0;
const LAUNCH_DEBOUNCE_MS = 1000;

export function resetYouTubeLaunchDebounceForTesting(): void {
  lastLaunchTimestamp = 0;
}

/**
 * Abre un video educativo de YouTube, revisando antes que haya internet y evitando el doble toque.
 * Abrir el video y anotarlo en SQLite son pasos separados. Antes de anotar, se revisa que el
 * paciente y la sesión sigan siendo los mismos.
 */
export async function executeYouTubeLaunch(
  options: ExecuteYouTubeLaunchOptions,
): Promise<ExecuteYouTubeLaunchResult> {
  const now = Date.now();
  if (now - lastLaunchTimestamp < LAUNCH_DEBOUNCE_MS) {
    return { success: false, error: 'Apertura en curso…' };
  }
  lastLaunchTimestamp = now;

  // 1. ¿Hay internet?
  try {
    const netInfo = await Network.getNetworkStateAsync();
    const isOffline = netInfo.isConnected === false || netInfo.isInternetReachable === false;
    if (isOffline) {
      return {
        success: false,
        isOffline: true,
        error:
          'Este video requiere conexión a internet para reproducirse. Por favor, revisa tu conexión de datos o Wi-Fi.',
      };
    }
  } catch {
    // Si no se puede saber (emulador o pruebas), se abre igual
  }

  // 2. Un video real del catálogo se abre en su dirección real, aunque la cuenta sea sintética.
  const videoId = options.youtubeVideoId ? parseYouTubeVideoId(options.youtubeVideoId) : null;
  if (!videoId)
    return { success: false, error: 'Este video no tiene un enlace de YouTube válido.' };
  const result = await (options.openVideo ?? launchYouTubeVideo)(videoId);

  // 3. Si se abrió y el paciente sigue siendo el mismo, se anota en SQLite
  if (result.success && options.patientId && options.repository) {
    const expectedPatientId = options.expectedPatientId ?? options.patientId;
    const currentPatientId = options.getCurrentPatientId
      ? options.getCurrentPatientId()
      : options.patientId;

    if (expectedPatientId && currentPatientId !== expectedPatientId) {
      return result;
    }

    if (
      options.expectedEpoch !== undefined &&
      typeof options.getCurrentEpoch === 'function' &&
      options.getCurrentEpoch() !== options.expectedEpoch
    ) {
      return result;
    }

    const targetRepository = options.repository;

    const persistTask = async () => {
      const activePatientId = options.getCurrentPatientId
        ? options.getCurrentPatientId()
        : options.patientId;
      if (expectedPatientId && activePatientId !== expectedPatientId) {
        return;
      }
      if (
        options.expectedEpoch !== undefined &&
        typeof options.getCurrentEpoch === 'function' &&
        options.getCurrentEpoch() !== options.expectedEpoch
      ) {
        return;
      }

      await targetRepository.education.recordYouTubeInteraction({
        contentId: options.resourceId,
        youtubeVideoId: videoId,
        versionOrigen: options.version,
      });
    };

    const taskPromise = options.runSave ? options.runSave(persistTask) : persistTask();
    taskPromise.catch((err) => {
      if (typeof options.onPersistenceError === 'function') {
        options.onPersistenceError(err);
      }
    });
  }

  return result;
}

import type { SqlConnection } from '../data/local/core/sql';
import {
  ALLOWED_NOTIFICATION_DESTINATIONS,
  type NotificationJobPayload,
} from '../data/local/reminders/reminder-types';
import type { NotificationCoordinator } from '../services/reminders/notification-coordinator';
import type { SessionAdapter } from '../services/session/session-adapter';
import type { AssistantAdapter } from '../services/assistant/assistant-adapter';
import { AssistantController } from '../services/assistant/assistant-controller';
import { cancelActiveBulkDownload } from '../features/education/bulk-download-coordinator';
import { devWarn } from '../services/diagnostics/dev-warn';

export type CloseReason = 'change_patient' | 'manual_close' | 'session_required';

export type TeardownResult = {
  success: boolean;
  cancelledPatientId: string | null;
  pendingNotificationsCount: number;
  /** Operaciones que no alcanzaron a terminar en el tiempo de espera, el cierre siguió igual. */
  unfinishedOperations: number;
  error?: string;
};

/** Lo más que espera el cierre a que terminen las operaciones en curso antes de borrar la sesión. */
export const DRAIN_TIMEOUT_MS = 10_000;

export type NotificationOpenStatus =
  | 'navigated'
  | 'duplicate'
  | 'pending_saved'
  | 'discarded'
  | 'transient_failure';

export interface NotificationOpenResult {
  status: NotificationOpenStatus;
  navigated: boolean;
  error?: unknown;
}

export interface PendingNotificationIntent {
  id: number;
  payload: NotificationJobPayload;
  dedupeKey: string;
  epoch: number;
}

export interface RouterAdapter {
  replace: (route: string) => void;
  push: (route: string) => void;
}

export interface PatientContextManagerOptions {
  database?: SqlConnection | null;
  coordinator?: NotificationCoordinator | null;
  sessionAdapter: SessionAdapter;
  assistantAdapter: AssistantAdapter;
  router: RouterAdapter;
  newId?: () => string;
  onStateChange?: () => void;
  cancelNotifications?: () => Promise<void>;
}

export class PatientContextManager {
  private database: SqlConnection | null = null;
  private coordinator: NotificationCoordinator | null = null;
  public readonly sessionAdapter: SessionAdapter;
  public readonly assistantAdapter: AssistantAdapter;
  private router: RouterAdapter;
  private newId: () => string;
  private onStateChange?: () => void;
  private cancelNotifications?: () => Promise<void>;

  private patientId: string | null = null;
  private contextEpoch = 0;
  private activeOperations = 0;
  private drainResolvers = new Set<() => void>();
  private activeTeardownPromise: Promise<TeardownResult> | null = null;
  private isClosing = false;
  private selecting = false;

  private nextNotificationAttemptToken = 0;
  private nextNotificationIntentId = 0;
  private inFlightNotifications = new Map<string, number>();
  private completedNotifications = new Set<string>();
  private pendingNotificationIntent: PendingNotificationIntent | null = null;

  public readonly assistantController: AssistantController;

  constructor(options: PatientContextManagerOptions) {
    this.database = options.database ?? null;
    this.coordinator = options.coordinator ?? null;
    this.sessionAdapter = options.sessionAdapter;
    this.assistantAdapter = options.assistantAdapter;
    this.router = options.router;
    this.newId = options.newId ?? (() => 'uuid-' + Math.random().toString(36).slice(2, 9));
    this.onStateChange = options.onStateChange;
    this.cancelNotifications = options.cancelNotifications;

    this.assistantController = new AssistantController(
      this.assistantAdapter,
      this.patientId,
      () => {
        void this.closeActiveContext('session_required');
      },
      this.newId,
    );
  }

  setDatabase(database: SqlConnection | null): void {
    this.database = database;
  }

  setCoordinator(coordinator: NotificationCoordinator | null): void {
    this.coordinator = coordinator;
  }

  setRouter(router: RouterAdapter): void {
    this.router = router;
  }

  changePatient(): void {
    void this.closeActiveContext('change_patient');
  }

  getPatientId(): string | null {
    return this.patientId;
  }

  getContextEpoch(): number {
    return this.contextEpoch;
  }

  getIsClosing(): boolean {
    return this.isClosing;
  }

  getActiveOperations(): number {
    return this.activeOperations;
  }

  getActiveTeardownPromise(): Promise<TeardownResult> | null {
    return this.activeTeardownPromise;
  }

  getPendingNotificationIntent(): PendingNotificationIntent | null {
    return this.pendingNotificationIntent;
  }

  clearPendingNotificationIntent(): void {
    this.pendingNotificationIntent = null;
  }

  getInFlightNotifications(): Set<string> {
    return new Set(this.inFlightNotifications.keys());
  }

  getCompletedNotifications(): Set<string> {
    return this.completedNotifications;
  }

  private notify(): void {
    this.onStateChange?.();
  }

  async trackOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.isClosing) {
      throw new Error('Operación rechazada: el contexto se encuentra en proceso de cierre.');
    }
    this.activeOperations += 1;
    try {
      return await operation();
    } finally {
      this.activeOperations -= 1;
      if (this.activeOperations === 0) {
        this.drainResolvers.forEach((resolve) => resolve());
        this.drainResolvers.clear();
      }
    }
  }

  closeActiveContext(reason: CloseReason = 'manual_close'): Promise<TeardownResult> {
    if (this.activeTeardownPromise) {
      return this.activeTeardownPromise;
    }

    // --- FASE 1: CAMBIO INMEDIATO (menos de 1 segundo) ---
    // La app deja de mostrar al paciente que sale y lo redirige, sin esperar nada.
    this.contextEpoch += 1;
    const currentEpoch = this.contextEpoch;
    const outgoingPatientId = this.patientId;
    const outgoingCoordinator = this.coordinator;
    this.isClosing = true;
    this.patientId = null;
    this.sessionAdapter.cancelRequests?.();

    // Se cancela al tiro cualquier descarga masiva del paciente que sale: termina el archivo
    // que está bajando y no empieza los siguientes. Así el cierre no espera toda la cola,
    // y funciona aunque la pantalla de Educación ya no esté abierta.
    if (outgoingPatientId) {
      cancelActiveBulkDownload(outgoingPatientId);
    }

    // Se descarta la respuesta pendiente del asistente y se limpia su memoria
    this.assistantController.abort();
    this.assistantController.setContext(null, this.contextEpoch);

    // Se olvidan los avisos tocados que estaban pendientes y la lista de duplicados
    this.pendingNotificationIntent = null;
    this.inFlightNotifications.clear();
    this.completedNotifications.clear();

    this.notify();

    // Se redirige al tiro, según por qué se cerró la sesión
    if (reason === 'session_required') {
      this.router.replace('/acceso?motivo=sesion_requerida');
    } else {
      this.router.replace('/acceso');
    }

    // --- FASE 2: CIERRE ORDENADO EN SEGUNDO PLANO ---
    // Se espera a que terminen las escrituras en curso y luego se limpia todo.
    let resolveTeardown!: (res: TeardownResult) => void;
    const teardownPromise = new Promise<TeardownResult>((resolve) => {
      resolveTeardown = resolve;
    });
    this.activeTeardownPromise = teardownPromise;

    queueMicrotask(() => {
      void (async () => {
        let cancelSuccess = true;
        let pendingCount = 0;
        let teardownError: string | undefined;
        let unfinishedOperations = 0;

        try {
          // 1. Se espera a que terminen las operaciones en curso, sin cortarlas a la mitad, pero con
          // un límite: una operación pegada no puede impedir que se borren las credenciales. Sus
          // peticiones ya se cancelaron en la fase 1 y la base se cierra al final.
          if (this.activeOperations > 0) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            let resolveDrain!: () => void;
            const drained = new Promise<void>((resolve) => {
              resolveDrain = resolve;
              this.drainResolvers.add(resolve);
            });
            const timedOut = new Promise<void>((resolve) => {
              timer = setTimeout(resolve, DRAIN_TIMEOUT_MS);
            });
            await Promise.race([drained, timedOut]);
            clearTimeout(timer);
            this.drainResolvers.delete(resolveDrain);
            unfinishedOperations = this.activeOperations;
          }

          // 2. Se cancelan los avisos programados en el teléfono para el paciente que sale
          if (this.cancelNotifications) {
            await this.cancelNotifications().catch(() => undefined);
          }
          if (outgoingCoordinator && outgoingPatientId) {
            try {
              const cancelResult =
                await outgoingCoordinator.cancelPatientSchedule(outgoingPatientId);
              cancelSuccess = cancelResult.success && cancelResult.pendingCount === 0;
              pendingCount = cancelResult.pendingCount;
              if (!cancelSuccess) {
                devWarn(
                  `[Teardown] Quedan ${pendingCount} cancelaciones pendientes para paciente saliente.`,
                );
              }
            } catch (cancelErr) {
              cancelSuccess = false;
              pendingCount = -1;
              teardownError = cancelErr instanceof Error ? cancelErr.message : String(cancelErr);
              devWarn('[Teardown] Excepción en cancelación de agenda nativa:', cancelErr);
            }
          }

          // 3. Se borra la identidad de la sesión
          try {
            await this.sessionAdapter.logout();
          } catch (sessionErr) {
            cancelSuccess = false;
            teardownError =
              'No se pudo conservar el cierre de sesión; reintenta antes de cambiar de cuenta.';
            devWarn('[Teardown] No se pudo completar el cierre de sesión.');
            void sessionErr;
          }
        } catch (err) {
          cancelSuccess = false;
          teardownError = err instanceof Error ? err.message : String(err);
          devWarn('[Teardown] Excepción en drenaje seguro:', err);
        } finally {
          const result: TeardownResult = {
            success: cancelSuccess,
            cancelledPatientId: outgoingPatientId,
            pendingNotificationsCount: pendingCount,
            unfinishedOperations,
            error: teardownError,
          };

          if (this.activeTeardownPromise === teardownPromise) {
            this.activeTeardownPromise = null;
          }
          if (this.contextEpoch === currentEpoch) {
            this.isClosing = false;
            this.notify();
          }

          resolveTeardown(result);
        }
      })();
    });

    return teardownPromise;
  }

  async restoreSession(): Promise<void> {
    const result = await this.sessionAdapter.restore?.();
    if (result?.success && result.user)
      this.activateUser(result.user.localPatientId ?? result.user.id, false);
  }
  private activateUser(id: string, navigate = true) {
    this.contextEpoch += 1;
    this.patientId = id;
    this.assistantController.setContext(id, this.contextEpoch);
    this.notify();
    if (navigate) this.router.replace('/(tabs)');
  }
  async authenticate(): Promise<void> {
    if (this.selecting) throw new Error('Ya hay un acceso en curso.');
    this.selecting = true;
    try {
      if (this.patientId) await this.closeActiveContext('manual_close');
      if (this.activeTeardownPromise) await this.activeTeardownPromise;
      const result = await this.sessionAdapter.login({});
      if (!result.success || !result.user)
        throw new Error(result.error ?? 'No se pudo autenticar la cuenta.');
      this.activateUser(result.user.localPatientId ?? result.user.id);
    } finally {
      this.selecting = false;
    }
  }
  async processPendingNotificationIntent(): Promise<NotificationOpenResult> {
    const pending = this.pendingNotificationIntent;
    if (!pending) {
      return { status: 'discarded', navigated: false };
    }
    if (!this.patientId || pending.payload.pacienteId !== this.patientId || this.isClosing) {
      return { status: 'pending_saved', navigated: false };
    }
    return this.handleNotificationOpen(pending.payload, pending.dedupeKey, pending.id);
  }

  async handleNotificationOpen(
    payload: NotificationJobPayload,
    dedupeKey?: string,
    targetIntentId?: number,
  ): Promise<NotificationOpenResult> {
    let attemptToken: number | null = null;

    // 1. Si este aviso ya se abrió o se está abriendo, es un duplicado
    if (dedupeKey) {
      if (this.completedNotifications.has(dedupeKey) || this.inFlightNotifications.has(dedupeKey)) {
        return { status: 'duplicate', navigated: false };
      }
      attemptToken = ++this.nextNotificationAttemptToken;
      // Se anota que este intento está en curso ANTES de cualquier await, para que otro
      // toque del mismo aviso lo vea como duplicado
      this.inFlightNotifications.set(dedupeKey, attemptToken);
    }

    let navigatedSuccessfully = false;
    let status: NotificationOpenStatus = 'discarded';
    const startEpoch = this.contextEpoch;
    const currentId = this.patientId;

    try {
      // Si la sesión se está cerrando, no hay paciente activo o el aviso es de otro paciente
      if (this.isClosing || !currentId || currentId !== payload.pacienteId) {
        if (dedupeKey && !this.isClosing && this.contextEpoch === startEpoch) {
          this.pendingNotificationIntent = {
            id: ++this.nextNotificationIntentId,
            payload,
            dedupeKey,
            epoch: startEpoch,
          };
          status = 'pending_saved';
          return { status, navigated: false };
        }
        status = 'discarded';
        return { status, navigated: false };
      }

      if (!this.database) {
        // Que la base todavía no esté abierta es algo pasajero: se puede reintentar
        status = 'transient_failure';
        return { status, navigated: false };
      }

      let row: {
        id: string;
        paciente_id: string;
        recordatorio_id: string;
        revision: number;
        tipo: string;
      } | null = null;

      try {
        row = await this.database.first<{
          id: string;
          paciente_id: string;
          recordatorio_id: string;
          revision: number;
          tipo: string;
        }>(
          'SELECT id, paciente_id, recordatorio_id, revision, tipo FROM notificacion_local WHERE id = ? AND paciente_id = ?',
          [payload.notificacionId, currentId],
        );
      } catch (dbErr) {
        status = 'transient_failure';
        return { status, navigated: false, error: dbErr };
      }

      // Mientras se consultaba, ¿cambió el paciente o empezó un cierre?
      if (this.patientId !== currentId || this.contextEpoch !== startEpoch || this.isClosing) {
        status = 'discarded';
        return { status, navigated: false };
      }

      if (!row) {
        status = 'discarded';
        return { status, navigated: false };
      }

      if (
        row.recordatorio_id !== payload.recordatorioId ||
        row.revision !== payload.revision ||
        row.tipo !== payload.tipo
      ) {
        status = 'discarded';
        return { status, navigated: false };
      }

      try {
        await this.database.run(
          'UPDATE notificacion_local SET abierta_en = ? WHERE id = ? AND paciente_id = ? AND abierta_en IS NULL',
          [new Date().toISOString(), payload.notificacionId, currentId],
        );
      } catch (dbErr) {
        status = 'transient_failure';
        return { status, navigated: false, error: dbErr };
      }

      // Se vuelve a revisar después de escribir en SQLite
      if (this.patientId !== currentId || this.contextEpoch !== startEpoch || this.isClosing) {
        status = 'discarded';
        return { status, navigated: false };
      }

      if (ALLOWED_NOTIFICATION_DESTINATIONS.has(payload.destino)) {
        this.router.push(payload.destino);
        navigatedSuccessfully = true;
        status = 'navigated';
        return { status, navigated: true };
      }

      status = 'discarded';
      return { status, navigated: false };
    } catch (unexpectedErr) {
      devWarn('Fallo inesperado al procesar apertura de notificación:', unexpectedErr);
      status = 'transient_failure';
      return { status, navigated: false, error: unexpectedErr };
    } finally {
      // 1. Se quita la marca «en curso» solo si sigue siendo la de este intento (otro más nuevo
      // pudo haberla reemplazado)
      if (dedupeKey && attemptToken !== null) {
        if (this.inFlightNotifications.get(dedupeKey) === attemptToken) {
          this.inFlightNotifications.delete(dedupeKey);
        }
        // 2. Se marca como abierto solo si navegó bien y el paciente sigue siendo el mismo
        if (
          navigatedSuccessfully &&
          this.contextEpoch === startEpoch &&
          this.patientId === currentId
        ) {
          this.completedNotifications.add(dedupeKey);
        }
      }

      // 3. Qué hacer con el aviso pendiente:
      if (dedupeKey) {
        const isContextStillValid =
          !this.isClosing &&
          this.contextEpoch === startEpoch &&
          this.patientId === payload.pacienteId;

        if (status === 'transient_failure' && isContextStillValid) {
          // Si hubo un error pasajero y el paciente sigue siendo el mismo, el aviso
          // queda guardado como pendiente para reintentarlo después.
          const existingId =
            this.pendingNotificationIntent?.dedupeKey === dedupeKey
              ? this.pendingNotificationIntent.id
              : ++this.nextNotificationIntentId;
          this.pendingNotificationIntent = {
            id: existingId,
            payload,
            dedupeKey,
            epoch: startEpoch,
          };
        } else if (
          status === 'navigated' &&
          isContextStillValid &&
          this.pendingNotificationIntent?.dedupeKey === dedupeKey
        ) {
          // Si se abrió bien, se borra el aviso pendiente
          this.pendingNotificationIntent = null;
        } else if (
          status === 'discarded' &&
          isContextStillValid &&
          this.pendingNotificationIntent?.dedupeKey === dedupeKey
        ) {
          // Si este intento descartó el aviso para siempre, se borra el pendiente,
          // pero solo si no lo reemplazó otro aviso más nuevo.
          const isTargetIntentStillActive =
            targetIntentId !== undefined
              ? this.pendingNotificationIntent.id === targetIntentId
              : this.pendingNotificationIntent.epoch === startEpoch;

          if (isTargetIntentStillActive) {
            this.pendingNotificationIntent = null;
          }
        }
      }
    }
  }
}

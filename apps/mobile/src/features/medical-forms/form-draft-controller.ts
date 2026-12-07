import type { FormAnswerValue } from '../../data/local/forms/form-types';

export interface FormDraftIdentity {
  formId: string;
  version: string;
  periodoClave: string;
  deliveryId: string;
}

export interface FormDraftControllerOptions {
  identity: FormDraftIdentity;
  onSave: (
    identity: { formId: string; version: string; periodoClave: string },
    answers: Record<string, FormAnswerValue>,
    currentSection?: string | null,
  ) => Promise<void>;
  onConfirm: (
    identity: FormDraftIdentity,
    answers: Record<string, FormAnswerValue>,
  ) => Promise<string>;
  onSaveSuccess?: () => void;
  onSaveError?: (error: unknown) => void;
  debounceMs?: number;
}

/**
 * Va guardando el borrador de un formulario mientras el paciente responde. Asegura que:
 * 1. Al escribir texto, espera una pausa corta (300 a 500 ms) antes de guardar (debounce).
 * 2. Nunca hay dos escrituras a la vez en SQLite: van una detrás de otra.
 * 3. Antes de enviar, espera a que termine cualquier guardado en curso. Después de enviar o
 *    descartar, cualquier guardado pendiente se cancela, para no volver a crear el borrador.
 */
export class FormDraftController {
  private readonly identity: FormDraftIdentity;
  private readonly onSave: FormDraftControllerOptions['onSave'];
  private readonly onConfirm: FormDraftControllerOptions['onConfirm'];
  private readonly onSaveSuccess?: () => void;
  private readonly onSaveError?: (error: unknown) => void;
  private readonly debounceMs: number;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPayload: {
    answers: Record<string, FormAnswerValue>;
    currentSection?: string | null;
  } | null = null;

  private inFlightPromise: Promise<void> | null = null;
  private lastSaveError: unknown = null;
  private isConfirmed = false;
  private isDisposed = false;

  constructor(options: FormDraftControllerOptions) {
    this.identity = options.identity;
    this.onSave = options.onSave;
    this.onConfirm = options.onConfirm;
    this.onSaveSuccess = options.onSaveSuccess;
    this.onSaveError = options.onSaveError;
    this.debounceMs = options.debounceMs ?? 400;
  }

  /**
   * Pide guardar el borrador.
   * Con immediate en true (por ejemplo, al cambiar de sección o salir) se guarda de inmediato.
   * Si no, se espera una pausa en la escritura (debounce).
   */
  queueSave(
    answers: Record<string, FormAnswerValue>,
    currentSection?: string | null,
    immediate = false,
  ): void {
    if (this.isConfirmed || this.isDisposed) {
      return;
    }

    this.pendingPayload = { answers, currentSection };
    this.lastSaveError = null;

    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (immediate) {
      void this.executePendingSave();
    } else {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.executePendingSave();
      }, this.debounceMs);
    }
  }

  /**
   * Hace el guardado pendiente, después de que termine el que esté en curso.
   */
  private async executePendingSave(): Promise<void> {
    if (this.isConfirmed || this.isDisposed) {
      this.pendingPayload = null;
      return;
    }

    if (!this.pendingPayload) {
      return;
    }

    // Si ya se está guardando, este guardado queda en fila para después
    if (this.inFlightPromise) {
      try {
        await this.inFlightPromise;
      } catch {
        // el error lo maneja el guardado en curso
      }
      if (this.isConfirmed || this.isDisposed) {
        this.pendingPayload = null;
        return;
      }
      return this.executePendingSave();
    }

    const current = this.pendingPayload;
    this.pendingPayload = null;

    const saveOperation = async () => {
      try {
        await this.onSave(
          {
            formId: this.identity.formId,
            version: this.identity.version,
            periodoClave: this.identity.periodoClave,
          },
          current.answers,
          current.currentSection,
        );
        this.lastSaveError = null;
        if (!this.isDisposed) {
          this.onSaveSuccess?.();
        }
      } catch (error) {
        this.lastSaveError = error;
        if (!this.pendingPayload) {
          this.pendingPayload = current;
        }
        if (!this.isDisposed) {
          this.onSaveError?.(error);
        }
        throw error;
      } finally {
        this.inFlightPromise = null;
      }
    };

    this.inFlightPromise = saveOperation();
    try {
      await this.inFlightPromise;
    } catch {
      // No se lanza aquí para no romper el temporizador. El error queda en lastSaveError
    }

    // Si mientras se guardaba llegó otro cambio, se guarda también
    if (this.pendingPayload && !this.isConfirmed && !this.isDisposed && !this.lastSaveError) {
      await this.executePendingSave();
    }
  }

  /**
   * Guarda al tiro todo lo pendiente y espera a que termine.
   * Si el guardado falla, lanza el error para no salir de la pantalla con datos sin guardar.
   */
  async flush(): Promise<void> {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.pendingPayload) {
      await this.executePendingSave();
    }

    if (this.inFlightPromise) {
      try {
        await this.inFlightPromise;
      } catch {
        // el error se revisa más abajo
      }
    }

    if (this.lastSaveError) {
      const err = this.lastSaveError;
      throw err;
    }
  }

  /**
   * Envía el formulario del día.
   * Cancela los guardados en espera, espera a que termine el que está en curso y llama a
   * onConfirm. Desde ahí ya no se guarda más el borrador.
   */
  async confirm(answers: Record<string, FormAnswerValue>): Promise<string> {
    if (this.isConfirmed) {
      throw new Error('El seguimiento ya ha sido confirmado previamente.');
    }
    if (this.isDisposed) {
      throw new Error('El controlador ha sido destruido.');
    }

    // Se cancelan los guardados en espera y se espera el que está en curso
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingPayload = null;

    if (this.inFlightPromise) {
      await this.inFlightPromise;
    }

    this.isConfirmed = true;

    try {
      const deliveryId = await this.onConfirm(this.identity, answers);
      return deliveryId;
    } catch (error) {
      // Si el envío falló, se puede reintentar mientras exista el borrador
      this.isConfirmed = false;
      throw error;
    }
  }

  /**
   * Apaga el controlador: cancela los temporizadores y descarta lo que no se alcanzó a guardar.
   */
  dispose(): void {
    this.isDisposed = true;
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingPayload = null;
  }

  getStatus(): { isConfirmed: boolean; isDisposed: boolean; hasPending: boolean } {
    return {
      isConfirmed: this.isConfirmed,
      isDisposed: this.isDisposed,
      hasPending:
        this.pendingPayload !== null ||
        this.debounceTimer !== null ||
        this.inFlightPromise !== null ||
        this.lastSaveError !== null,
    };
  }
}

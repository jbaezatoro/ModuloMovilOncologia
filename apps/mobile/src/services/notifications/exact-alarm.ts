/**
 * Permiso de alarmas exactas de Android («Alarmas y recordatorios»).
 *
 * expo-notifications solo programa alarmas exactas si Android lo permite. Si no, quedan inexactas
 * y el ahorro de batería (Doze) puede atrasarlas. Desde Android 14 ese permiso (SCHEDULE_EXACT_ALARM)
 * viene negado al instalar y el paciente lo debe dar en los ajustes.
 * Este archivo no usa código nativo, para poder probarlo. La versión real está en `exact-alarm-native.ts`.
 */
export interface ExactAlarmNativeModule {
  canScheduleExactAlarms(): boolean;
  openExactAlarmSettings(): Promise<void>;
}

export interface ExactAlarmService {
  /** true si el sistema permite alarmas exactas (o si no aplica: iOS, Android 11 o anterior). */
  allowed(): boolean;
  /** Abre la pantalla «Alarmas y recordatorios» de QuimioCare. */
  openSettings(): Promise<void>;
  /**
   * Devuelve true una sola vez, cuando el permiso pasó de negado a dado desde la consulta anterior.
   * La primera llamada solo anota el estado inicial.
   */
  consumeGrant(): boolean;
}

export function createExactAlarmService(native: ExactAlarmNativeModule | null): ExactAlarmService {
  let last: boolean | null = null;
  const allowed = () => {
    if (!native) return true;
    try {
      return native.canScheduleExactAlarms();
    } catch {
      return true;
    }
  };
  return {
    allowed,
    async openSettings() {
      if (native) await native.openExactAlarmSettings();
    },
    consumeGrant() {
      const current = allowed();
      const granted = last === false && current;
      last = current;
      return granted;
    },
  };
}

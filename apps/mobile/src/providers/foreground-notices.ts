import * as Notifications from 'expo-notifications';

// Decide si se muestra un aviso que llega con la app abierta. LocalDataProvider le indica cómo
// leer las preferencias del paciente activo, si no hay paciente, los avisos se muestran.
let checkForegroundNoticesEnabled: () => Promise<boolean> = async () => true;

export function setForegroundNoticesCheck(check: () => Promise<boolean>): void {
  checkForegroundNoticesEnabled = check;
}

export function resetForegroundNoticesCheck(): void {
  checkForegroundNoticesEnabled = async () => true;
}

export function foregroundNoticesAllowed(): Promise<boolean> {
  return checkForegroundNoticesEnabled().catch(() => true);
}

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => {
      const allowed = await foregroundNoticesAllowed();
      return {
        shouldShowBanner: allowed,
        shouldShowList: allowed,
        shouldPlaySound: allowed,
        shouldSetBadge: false,
      };
    },
  });
} catch {
  // En pruebas o sin módulo nativo no hay nada que configurar
}

import type { NotificationJobPayload } from '../../data/local/reminders/reminder-types';

export interface NotificationPermissionState {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
  channelStatus: 'ok' | 'blocked' | 'missing';
}

export interface ScheduledNotificationItem {
  nativeId: string;
  triggerDateUtc: string;
  payload: NotificationJobPayload | null;
}

export interface NotificationScheduleJob {
  triggerDateUtc: string;
  title: string;
  body: string;
  payload: NotificationJobPayload;
}

export interface LocalNotificationAdapter {
  getPermissionState(): Promise<NotificationPermissionState>;
  requestPermission(): Promise<NotificationPermissionState>;
  listScheduled(): Promise<readonly ScheduledNotificationItem[]>;
  schedule(job: NotificationScheduleJob): Promise<{ nativeId: string }>;
  cancel(nativeId: string): Promise<void>;
}

/**
 * Versión falsa de las notificaciones, en memoria, para las pruebas.
 */
export class FakeNotificationAdapter implements LocalNotificationAdapter {
  public permission: NotificationPermissionState = {
    status: 'granted',
    canAskAgain: true,
    channelStatus: 'ok',
  };

  public scheduled = new Map<string, ScheduledNotificationItem>();
  public shouldFailSchedule = false;
  public shouldFailCancel = false;
  public shouldFailList = false;
  private nextId = 1;

  async getPermissionState(): Promise<NotificationPermissionState> {
    return { ...this.permission };
  }

  async requestPermission(): Promise<NotificationPermissionState> {
    return { ...this.permission };
  }

  async listScheduled(): Promise<readonly ScheduledNotificationItem[]> {
    if (this.shouldFailList) {
      throw new Error('Error simulado al consultar notificaciones en el sistema operativo');
    }
    return Array.from(this.scheduled.values());
  }

  failScheduleAfterCount?: number;
  private scheduleCount = 0;

  async schedule(job: NotificationScheduleJob): Promise<{ nativeId: string }> {
    if (this.shouldFailSchedule) {
      throw new Error('Error simulado al programar notificación en el sistema operativo');
    }
    if (
      this.failScheduleAfterCount !== undefined &&
      this.scheduleCount >= this.failScheduleAfterCount
    ) {
      throw new Error('Error simulado al superar el cupo de programaciones');
    }
    this.scheduleCount++;
    const nativeId = `fake-native-${this.nextId++}`;
    const item: ScheduledNotificationItem = {
      nativeId,
      triggerDateUtc: job.triggerDateUtc,
      payload: { ...job.payload },
    };
    this.scheduled.set(nativeId, item);
    return { nativeId };
  }

  failCancelForNativeIds?: Set<string>;

  async cancel(nativeId: string): Promise<void> {
    if (this.shouldFailCancel || this.failCancelForNativeIds?.has(nativeId)) {
      throw new Error(`Error simulado al cancelar notificación ${nativeId}`);
    }
    this.scheduled.delete(nativeId);
  }
}

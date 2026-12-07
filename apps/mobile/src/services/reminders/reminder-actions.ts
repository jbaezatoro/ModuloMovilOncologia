import type {
  ReminderActivationIntent,
  ReminderRule,
  ReminderStatusSnapshot,
  SaveReminderInput,
  SaveRuleWithActivationResult,
} from '../../data/local/reminders/reminder-types';
import type {
  LocalNotificationAdapter,
  NotificationPermissionState,
} from '../notifications/notification-adapter';
import type { CoordinatorResult } from './notification-coordinator';
import { classifyReminderStatus, type NoUpcomingReason } from './reminder-status';

export type ReminderActionOutcome =
  | {
      kind: 'scheduled';
      rule: ReminderRule;
      coordinatorResult: CoordinatorResult;
    }
  | {
      kind: 'saved_pending_scheduling';
      rule: ReminderRule;
      reason: 'contexto_anterior' | 'cancelacion_regla_previa' | 'programacion_parcial';
      coordinatorResult: CoordinatorResult;
    }
  | {
      kind: 'saved_no_upcoming';
      rule: ReminderRule;
      reason: NoUpcomingReason;
      coordinatorResult: CoordinatorResult;
    }
  | {
      kind: 'saved_disabled';
      rule: ReminderRule;
      coordinatorResult: CoordinatorResult | null;
    }
  | {
      kind: 'saved_permission_denied';
      rule: ReminderRule;
      permissionState: NotificationPermissionState;
    }
  | {
      kind: 'saved_preferences_paused';
      rule: ReminderRule;
      otherEnabledRulesCount: number;
    }
  | {
      kind: 'saved_scheduling_failed';
      rule: ReminderRule;
      coordinatorResult: CoordinatorResult | null;
    }
  | {
      kind: 'context_changed';
    };

export interface ReminderActionsRepositoryPort {
  saveRuleWithActivationIntent: (
    input: SaveReminderInput,
    intent: ReminderActivationIntent,
  ) => Promise<SaveRuleWithActivationResult>;
  getReminderStatusSnapshot: (nowIso?: string) => Promise<ReminderStatusSnapshot>;
}

export interface SaveReminderWithActivationParams {
  patientId: string;
  contextEpoch: number;
  isContextActive?: (patientId: string, contextEpoch: number) => boolean;
  input: SaveReminderInput;
  intent: ReminderActivationIntent;
  remindersRepository: ReminderActionsRepositoryPort;
  notificationAdapter: Pick<LocalNotificationAdapter, 'getPermissionState' | 'requestPermission'>;
  reconcileReminders: (patientId: string) => Promise<CoordinatorResult | null>;
  bumpRemindersRevision?: () => void;
  nowIso?: () => string;
}

/**
 * Guarda un recordatorio paso a paso: pide permisos si hace falta, decide si se activan los
 * avisos en general, reprograma los avisos del teléfono y, en tres momentos, revisa que el
 * paciente y la sesión (`patientId`, `contextEpoch`) no hayan cambiado.
 */
export async function saveReminderWithActivation(
  params: SaveReminderWithActivationParams,
): Promise<ReminderActionOutcome> {
  const {
    patientId,
    contextEpoch,
    isContextActive = () => true,
    input,
    intent,
    remindersRepository,
    notificationAdapter,
    reconcileReminders,
    bumpRemindersRevision,
    nowIso = () => new Date().toISOString(),
  } = params;

  const checkContext = () => isContextActive(patientId, contextEpoch);

  if (!checkContext()) {
    return { kind: 'context_changed' };
  }

  // ¿El recordatorio queda activado?
  const targetHabilitado =
    intent === 'save_and_activate' || intent === 'save_and_resume_all'
      ? true
      : intent === 'save_disabled'
        ? false
        : Boolean(input.habilitado);

  let permissionState: NotificationPermissionState = {
    status: 'granted',
    canAskAgain: true,
    channelStatus: 'ok',
  };

  if (targetHabilitado) {
    permissionState = await notificationAdapter.getPermissionState();
    // En una edición normal (keep_existing) no se pide permiso. Solo se revisa si el teléfono
    // puede mostrar avisos.
    if (
      intent !== 'keep_existing' &&
      permissionState.status !== 'granted' &&
      permissionState.canAskAgain
    ) {
      permissionState = await notificationAdapter.requestPermission();
    }

    // Revisión 1: al volver del diálogo de permiso
    if (!checkContext()) {
      return { kind: 'context_changed' };
    }
  }

  // Revisión 2: justo antes de escribir en SQLite
  if (!checkContext()) {
    return { kind: 'context_changed' };
  }

  const permissionGranted =
    permissionState.status === 'granted' && permissionState.channelStatus !== 'blocked';

  // Si se quería activar los avisos pero el permiso se negó o el canal está bloqueado, se deja
  // la preferencia general como estaba (keep_existing) para no quitar una pausa activa.
  const effectiveIntent: ReminderActivationIntent =
    targetHabilitado && !permissionGranted && intent !== 'keep_existing' ? 'keep_existing' : intent;

  const saveResult = await remindersRepository.saveRuleWithActivationIntent(
    {
      ...input,
      habilitado: targetHabilitado,
    },
    effectiveIntent,
  );
  bumpRemindersRevision?.();

  // Después de escribir, se revisa que el paciente no haya cambiado
  if (!checkContext()) {
    return { kind: 'context_changed' };
  }

  if (!targetHabilitado) {
    const coordinatorResult = await reconcileReminders(patientId);
    bumpRemindersRevision?.();
    if (!checkContext()) {
      return { kind: 'context_changed' };
    }
    return {
      kind: 'saved_disabled',
      rule: saveResult.rule,
      coordinatorResult,
    };
  }

  if (!permissionGranted) {
    return {
      kind: 'saved_permission_denied',
      rule: saveResult.rule,
      permissionState,
    };
  }

  if (saveResult.pausedByGeneralPreference) {
    return {
      kind: 'saved_preferences_paused',
      rule: saveResult.rule,
      otherEnabledRulesCount: saveResult.otherEnabledRulesCount,
    };
  }

  const coordinatorResult = await reconcileReminders(patientId);
  bumpRemindersRevision?.();

  // Revisión 3: antes de calcular y devolver el resultado
  if (!checkContext()) {
    return { kind: 'context_changed' };
  }

  if (!coordinatorResult || coordinatorResult.status === 'error') {
    return {
      kind: 'saved_scheduling_failed',
      rule: saveResult.rule,
      coordinatorResult,
    };
  }

  if (coordinatorResult.status === 'programacion_pendiente') {
    return {
      kind: 'saved_pending_scheduling',
      rule: saveResult.rule,
      reason: coordinatorResult.motivoPendiente ?? 'programacion_parcial',
      coordinatorResult,
    };
  }

  // Se mira solo el recordatorio recién guardado (rule.id y rule.revision) para saber si quedó
  // con un aviso futuro confirmado (`scheduled`) o en otro estado: sin avisos próximos
  // (`saved_no_upcoming`), pendiente (`saved_pending_scheduling`) o con error (`saved_scheduling_failed`).
  const currentNow = nowIso();
  const snapshot = await remindersRepository.getReminderStatusSnapshot(currentNow);
  if (!checkContext()) {
    return { kind: 'context_changed' };
  }

  const evaluation = classifyReminderStatus(snapshot, {
    ruleId: saveResult.rule.id,
    permissionState,
    coordinatorResult,
    coordinatorInFlight: false,
  });

  if (evaluation.status === 'scheduled') {
    return {
      kind: 'scheduled',
      rule: saveResult.rule,
      coordinatorResult,
    };
  }

  if (evaluation.status === 'no_upcoming') {
    return {
      kind: 'saved_no_upcoming',
      rule: saveResult.rule,
      reason: evaluation.noUpcomingReason ?? 'starts_after_window',
      coordinatorResult,
    };
  }

  if (evaluation.status === 'pending_scheduling') {
    return {
      kind: 'saved_pending_scheduling',
      rule: saveResult.rule,
      reason: coordinatorResult.motivoPendiente ?? 'programacion_parcial',
      coordinatorResult,
    };
  }

  return {
    kind: 'saved_scheduling_failed',
    rule: saveResult.rule,
    coordinatorResult,
  };
}

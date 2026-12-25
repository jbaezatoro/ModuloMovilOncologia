import { AppIcon as Feather } from '../../components/AppIcon';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Screen } from '../../components/Screen';
import {
  BodyText,
  DetailRow,
  EmptyState,
  InfoCard,
  SectionTitle,
  StatusPill,
  VisualButton,
} from '../../components/Visual';
import type {
  NotificationItem,
  ReminderStatusSnapshot,
} from '../../data/local/reminders/reminder-types';
import { formatDate } from '../../data/local/repository';
import { useFocusedValue } from '../../hooks/use-local-query';
import { useLocalData } from '../../providers/LocalDataProvider';
import { RemindersRevisionContext } from '../../providers/QueryRevision';
import { useAppTheme } from '../../providers/ThemeProvider';
import {
  classifyReminderStatus,
  resolveDeviceAvailability,
  type ReminderDeviceAvailability,
} from '../../services/reminders/reminder-status';
import { theme } from '../../theme';

type TrayTab = 'proximos' | 'actividad';

interface UpcomingItem {
  id: string;
  ruleId: string;
  tipo: 'registro_vitales' | 'medicacion' | 'cuestionario_diario';
  medicamentoId: string | null;
  medicamentoNombre?: string;
  fechaPrevistaUtc: string;
  zonaHoraria?: string | null;
}

/** Aviso que ya llegó, venga de la agenda compartida o de los recordatorios antiguos. */
interface ActivityItem {
  id: string;
  tipo: UpcomingItem['tipo'] | null;
  titulo?: string | null;
  fechaPrevistaUtc: string;
  recibidaObservadaEn: string | null;
  abiertaEn: string | null;
  error: string | null;
}

const SHARED_KINDS = {
  signos: 'registro_vitales',
  epro: 'cuestionario_diario',
  medicacion: 'medicacion',
} as const;

const lastActivity = (item: ActivityItem) =>
  Math.max(Date.parse(item.recibidaObservadaEn ?? '') || 0, Date.parse(item.abiertaEn ?? '') || 0);

/** Nombre, icono y acción de cada tipo de aviso; el botón lleva a donde se responde. */
const NOTICE_KINDS = {
  registro_vitales: {
    title: 'Signos vitales',
    icon: 'activity',
    action: 'Registrar signos vitales',
    href: '/vitales/registrar',
  },
  cuestionario_diario: {
    title: 'Cuestionario diario',
    icon: 'clipboard',
    action: 'Responder cuestionario',
    href: '/formulario',
  },
  medicacion: {
    title: 'Mis medicamentos',
    icon: 'calendar',
    action: 'Consultar medicamentos',
    href: '/perfil/medicacion',
  },
} as const;

export function NoticesTrayScreen() {
  const { theme: appTheme } = useAppTheme();
  const styles = useStyles();
  const { repository, notificationAdapter, patientId, sharedAgenda } = useLocalData();

  const [activeTab, setActiveTab] = useState<TrayTab>('proximos');
  const [limit, setLimit] = useState(25);
  const [showTechDetails, setShowTechDetails] = useState(false);

  // 1. Pestaña «Próximos»: se calcula con la misma lectura y clasificación que el resto de la app
  const loadUpcoming = useCallback(async (): Promise<{
    items: UpcomingItem[];
    snapshot: ReminderStatusSnapshot | null;
    deviceAvailability: ReminderDeviceAvailability;
  }> => {
    if (!repository?.reminders?.getReminderStatusSnapshot) {
      return { items: [], snapshot: null, deviceAvailability: 'available' };
    }
    const nowIso = new Date().toISOString();
    const snap = await repository.reminders.getReminderStatusSnapshot(nowIso);
    if (!snap) return { items: [], snapshot: null, deviceAvailability: 'available' };

    let permissionState = null;
    if (notificationAdapter) {
      permissionState = await notificationAdapter.getPermissionState();
    }
    const deviceAvailability = resolveDeviceAvailability(permissionState, null);

    if (snap.preferences && !snap.preferences.enabled) {
      return { items: [], snapshot: snap, deviceAvailability };
    }

    const activeRules = snap.rules.filter((r) => r.eliminadoEl === null && r.habilitado);
    const upcomingList: UpcomingItem[] = [];

    // Si hay agenda compartida, sus avisos
    if (sharedAgenda) {
      try {
        const cached = await sharedAgenda.read();
        const now = new Date();
        const activeShared = cached.rules.filter((r) => r.activo);

        for (const rule of activeShared) {
          for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
            const targetDate = new Date(now);
            targetDate.setDate(now.getDate() + dayOffset);
            const jsDay = targetDate.getDay();
            const dayOfWeek = jsDay === 0 ? 7 : jsDay;

            if (rule.dias_semana.includes(dayOfWeek)) {
              const y = targetDate.getFullYear();
              const m = String(targetDate.getMonth() + 1).padStart(2, '0');
              const d = String(targetDate.getDate()).padStart(2, '0');
              const dateStr = `${y}-${m}-${d}`;

              for (const hora of rule.horas) {
                const slotIso = `${dateStr}T${hora}:00`;
                const slotDate = new Date(slotIso);
                if (slotDate.getTime() >= now.getTime() - 30 * 60 * 1000) {
                  upcomingList.push({
                    id: `agenda-${rule.id}-${dateStr}-${hora}`,
                    ruleId: rule.id,
                    tipo:
                      rule.tipo === 'signos'
                        ? 'registro_vitales'
                        : rule.tipo === 'epro'
                          ? 'cuestionario_diario'
                          : 'medicacion',
                    medicamentoId: rule.medicamento_paciente_id ?? null,
                    medicamentoNombre: rule.titulo,
                    fechaPrevistaUtc: slotDate.toISOString(),
                    zonaHoraria: 'America/Santiago',
                  });
                }
              }
            }
          }
        }
      } catch {
        // Si falla, se sigue con los recordatorios antiguos
      }
    }

    for (const rule of activeRules) {
      const evalRes = classifyReminderStatus(snap, {
        ruleId: rule.id,
        permissionState,
      });
      if (evalRes.status === 'scheduled' && evalRes.fechaPrevistaUtc) {
        const med =
          rule.tipo === 'medicacion' && rule.medicamentoId
            ? snap.medications.find((m) => m.id === rule.medicamentoId)
            : undefined;

        upcomingList.push({
          id: evalRes.notificationId ?? `eval-${rule.id}`,
          ruleId: rule.id,
          tipo: rule.tipo,
          medicamentoId: rule.medicamentoId,
          medicamentoNombre: med?.nombre,
          fechaPrevistaUtc: evalRes.fechaPrevistaUtc,
          zonaHoraria: evalRes.zonaHoraria,
        });
      }
    }

    upcomingList.sort(
      (a, b) =>
        a.fechaPrevistaUtc.localeCompare(b.fechaPrevistaUtc) || a.ruleId.localeCompare(b.ruleId),
    );

    return { items: upcomingList, snapshot: snap, deviceAvailability };
  }, [repository, notificationAdapter]);

  const {
    value: upcomingData,
    loading: loadingUpcoming,
    error: errorUpcoming,
    refresh: refreshUpcoming,
  } = useFocusedValue(
    loadUpcoming,
    {
      items: [] as UpcomingItem[],
      snapshot: null as ReminderStatusSnapshot | null,
      deviceAvailability: 'available' as ReminderDeviceAvailability,
    },
    {
      queryKey: `${patientId ?? 'default'}:reminders:upcoming`,
      context: RemindersRevisionContext,
    },
  );

  // 2. Pestaña «Actividad»: del más reciente al más antiguo (por hora de apertura o, si no, de recepción)
  const loadActivity = useCallback(async (): Promise<ActivityItem[]> => {
    const legacy: ActivityItem[] = repository?.reminders?.listNotifications
      ? await repository.reminders.listNotifications({
          limit,
          soloObservadas: true,
          orderBy: 'actividad_reciente',
        })
      : [];
    if (!sharedAgenda) return legacy;
    const shared = (await sharedAgenda.repository.activity(limit)).map(
      (item): ActivityItem => ({
        id: item.id,
        tipo: item.tipo && SHARED_KINDS[item.tipo],
        titulo: item.titulo,
        fechaPrevistaUtc: item.programadoEn,
        recibidaObservadaEn: item.recibidoEn,
        abiertaEn: item.abiertoEn,
        error: null,
      }),
    );
    return [...shared, ...legacy].sort((a, b) => lastActivity(b) - lastActivity(a)).slice(0, limit);
  }, [repository, sharedAgenda, limit]);

  const {
    value: activityItems,
    loading: loadingActivity,
    error: errorActivity,
    refresh: refreshActivity,
  } = useFocusedValue(loadActivity, [] as ActivityItem[], {
    queryKey: `${patientId ?? 'default'}:reminders:activity:${limit}`,
    context: RemindersRevisionContext,
  });

  // 3. Avisos técnicos y cancelaciones, para la sección de detalles
  const loadCancellations = useCallback(async (): Promise<NotificationItem[]> => {
    if (!repository?.reminders?.listNotifications || !showTechDetails) return [];
    return repository.reminders.listNotifications({
      limit: 25,
      estado: 'cancelada',
    });
  }, [repository, showTechDetails]);

  const { value: cancelledItems } = useFocusedValue(loadCancellations, [] as NotificationItem[], {
    queryKey: `${patientId ?? 'default'}:reminders:cancellations`,
    context: RemindersRevisionContext,
  });

  const getActivityBadge = (item: ActivityItem) => {
    if (item.abiertaEn) {
      return <StatusPill>Abierto</StatusPill>;
    }
    if (item.recibidaObservadaEn) {
      return <StatusPill>Recibido</StatusPill>;
    }
    return <StatusPill>Sin confirmar</StatusPill>;
  };

  return (
    <Screen mascotPose="recordatorio" title="Bandeja de avisos">
      <InfoCard>
        <SectionTitle>Tus avisos</SectionTitle>
        <BodyText>
          {activeTab === 'proximos'
            ? 'Estos son los próximos avisos programados según tus horarios.'
            : 'Avisos que llegaron a este teléfono. Que aparezca aquí no significa que lo hayas leído.'}
        </BodyText>
      </InfoCard>

      {/* Pestañas «Próximos» y «Actividad» (48 de alto como mínimo, para tocarlas fácil) */}
      <View style={styles.filterRow} accessibilityRole="tablist">
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'proximos' }}
          accessibilityLabel="Ver próximos avisos"
          onPress={() => setActiveTab('proximos')}
          style={[styles.filterPill, activeTab === 'proximos' && styles.filterPillSelected]}
        >
          <Text style={[styles.filterText, activeTab === 'proximos' && styles.filterTextSelected]}>
            Próximos
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeTab === 'actividad' }}
          accessibilityLabel="Ver actividad"
          onPress={() => setActiveTab('actividad')}
          style={[styles.filterPill, activeTab === 'actividad' && styles.filterPillSelected]}
        >
          <Text style={[styles.filterText, activeTab === 'actividad' && styles.filterTextSelected]}>
            Actividad
          </Text>
        </Pressable>
      </View>

      {/* VISTA 1: PRÓXIMOS */}
      {activeTab === 'proximos' ? (
        <>
          {upcomingData.snapshot && !upcomingData.snapshot.preferences.enabled ? (
            <InfoCard>
              <View style={styles.alertHeader}>
                <Feather name="bell-off" size={20} color={appTheme.colors.warning} />
                <Text style={[styles.heading, { color: appTheme.colors.warning }]}>
                  Avisos en pausa
                </Text>
              </View>
              <BodyText>
                Tus avisos generales están en pausa. Tus horarios se conservan listos en este
                dispositivo.
              </BodyText>
            </InfoCard>
          ) : null}

          {upcomingData.deviceAvailability === 'channel_blocked' ? (
            <InfoCard>
              <View style={styles.alertHeader}>
                <Feather name="alert-triangle" size={20} color={appTheme.colors.error} />
                <Text style={[styles.heading, { color: appTheme.colors.error }]}>
                  Avisos bloqueados
                </Text>
              </View>
              <BodyText>
                Los recordatorios de QuimioCare están bloqueados en los Ajustes de Android.
                Actívalos para recibir avisos.
              </BodyText>
              <VisualButton
                label="Abrir Ajustes de Android"
                secondary
                onPress={() => {
                  void Linking.openSettings();
                }}
              />
            </InfoCard>
          ) : upcomingData.deviceAvailability === 'permission_blocked' ? (
            <InfoCard>
              <View style={styles.alertHeader}>
                <Feather name="alert-triangle" size={20} color={appTheme.colors.error} />
                <Text style={[styles.heading, { color: appTheme.colors.error }]}>
                  Permiso bloqueado
                </Text>
              </View>
              <BodyText>
                Las notificaciones están bloqueadas en los Ajustes de Android. Actívalas para
                recibir estos avisos.
              </BodyText>
              <VisualButton
                label="Abrir Ajustes de Android"
                secondary
                onPress={() => {
                  void Linking.openSettings();
                }}
              />
            </InfoCard>
          ) : upcomingData.deviceAvailability === 'permission_required' ? (
            <InfoCard>
              <View style={styles.alertHeader}>
                <Feather name="alert-circle" size={20} color={appTheme.colors.warning} />
                <Text style={[styles.heading, { color: appTheme.colors.warning }]}>
                  Permiso de notificaciones pendiente
                </Text>
              </View>
              <BodyText>
                QuimioCare necesita tu autorización para mostrar recordatorios en este teléfono.
              </BodyText>
              <VisualButton
                label="Habilitar notificaciones"
                secondary
                onPress={async () => {
                  if (notificationAdapter) {
                    try {
                      await notificationAdapter.requestPermission();
                      refreshUpcoming();
                    } catch {
                      void Linking.openSettings();
                    }
                  } else {
                    void Linking.openSettings();
                  }
                }}
              />
            </InfoCard>
          ) : null}

          {errorUpcoming ? (
            <InfoCard>
              <View style={styles.alertHeader}>
                <Feather name="alert-circle" size={20} color={appTheme.colors.error} />
                <Text style={[styles.heading, { color: appTheme.colors.error }]}>
                  No se pudieron cargar los avisos
                </Text>
              </View>
              <BodyText>No pudimos leer tus avisos. Vuelve a intentarlo.</BodyText>
              <VisualButton label="Reintentar" secondary onPress={refreshUpcoming} />
            </InfoCard>
          ) : loadingUpcoming && upcomingData.items.length === 0 ? (
            <InfoCard>
              <BodyText>Cargando avisos…</BodyText>
            </InfoCard>
          ) : upcomingData.items.length === 0 ? (
            <EmptyState
              icon="bell-off"
              title="Sin avisos en esta vista"
              description="No hay avisos programados próximamente. Puedes revisar y configurar tus horarios en Recordatorios."
            />
          ) : (
            <View style={styles.listContainer}>
              {upcomingData.items.map((item) => {
                const kind = NOTICE_KINDS[item.tipo];
                const title =
                  item.tipo === 'registro_vitales'
                    ? kind.title
                    : (item.medicamentoNombre ?? kind.title);

                return (
                  <InfoCard key={item.id}>
                    <View style={styles.cardHeader}>
                      <View style={styles.typeBadge}>
                        <Feather name={kind.icon} size={18} color={appTheme.colors.primary} />
                        <Text style={styles.typeText}>{title}</Text>
                      </View>
                      <StatusPill>Programado</StatusPill>
                    </View>

                    <DetailRow label="Fecha y hora" value={formatDate(item.fechaPrevistaUtc)} />

                    <View style={styles.cardActions}>
                      <VisualButton
                        label={kind.action}
                        secondary
                        onPress={() => router.push(kind.href)}
                      />
                    </View>
                  </InfoCard>
                );
              })}
            </View>
          )}
        </>
      ) : null}

      {/* VISTA 2: ACTIVIDAD */}
      {activeTab === 'actividad' ? (
        <>
          {errorActivity ? (
            <InfoCard>
              <View style={styles.alertHeader}>
                <Feather name="alert-circle" size={20} color={appTheme.colors.error} />
                <Text style={[styles.heading, { color: appTheme.colors.error }]}>
                  No se pudo cargar la actividad
                </Text>
              </View>
              <BodyText>No pudimos leer el historial. Vuelve a intentarlo.</BodyText>
              <VisualButton label="Reintentar" secondary onPress={refreshActivity} />
            </InfoCard>
          ) : loadingActivity && activityItems.length === 0 ? (
            <InfoCard>
              <BodyText>Cargando actividad…</BodyText>
            </InfoCard>
          ) : activityItems.length === 0 ? (
            <EmptyState
              icon="clock"
              title="Sin avisos en esta vista"
              description="Todavía no han llegado avisos a este teléfono."
            />
          ) : (
            <View style={styles.listContainer}>
              {activityItems.map((item) => {
                const kind = item.tipo ? NOTICE_KINDS[item.tipo] : null;
                return (
                  <InfoCard key={item.id}>
                    <View style={styles.cardHeader}>
                      <View style={styles.typeBadge}>
                        <Feather
                          name={kind?.icon ?? 'clock'}
                          size={18}
                          color={appTheme.colors.primary}
                        />
                        <Text style={styles.typeText}>
                          {item.titulo ?? kind?.title ?? 'Recordatorio'}
                        </Text>
                      </View>
                      {getActivityBadge(item)}
                    </View>

                    <DetailRow label="Fecha y hora" value={formatDate(item.fechaPrevistaUtc)} />

                    {item.recibidaObservadaEn ? (
                      <DetailRow label="Recibido el" value={formatDate(item.recibidaObservadaEn)} />
                    ) : null}

                    {item.abiertaEn ? (
                      <DetailRow label="Abierto el" value={formatDate(item.abiertaEn)} />
                    ) : null}

                    {item.error ? (
                      <DetailRow label="Problema" value="No se pudo programar" />
                    ) : null}

                    {kind ? (
                      <View style={styles.cardActions}>
                        <VisualButton
                          label={kind.action}
                          secondary
                          onPress={() => router.push(kind.href)}
                        />
                      </View>
                    ) : null}
                  </InfoCard>
                );
              })}

              {activityItems.length >= limit ? (
                <VisualButton
                  label="Cargar más avisos"
                  secondary
                  onPress={() => setLimit((prev) => prev + 25)}
                />
              ) : null}
            </View>
          )}
        </>
      ) : null}

      {/* DETALLES DE AVISOS Y CANCELACIONES */}
      <InfoCard>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            showTechDetails ? 'Ocultar avisos cancelados' : 'Ver avisos cancelados'
          }
          accessibilityState={{ expanded: showTechDetails }}
          onPress={() => setShowTechDetails((prev) => !prev)}
          style={styles.detailsToggle}
        >
          <Text style={styles.detailsToggleText}>
            {showTechDetails ? 'Ocultar avisos cancelados' : 'Ver avisos cancelados'}
          </Text>
          <Feather
            name={showTechDetails ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={appTheme.colors.primary}
          />
        </Pressable>

        {showTechDetails ? (
          <View style={styles.techDetailsContainer}>
            <BodyText>
              Avisos que se cancelaron porque cambió el horario o terminó la pauta:
            </BodyText>
            {cancelledItems.length === 0 ? (
              <BodyText style={{ color: appTheme.colors.secondary, fontStyle: 'italic' }}>
                No hay avisos cancelados registrados.
              </BodyText>
            ) : (
              cancelledItems.map((item) => (
                <View key={item.id} style={styles.cancelledRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.typeText}>
                      {item.tipo === 'registro_vitales' ? 'Signos vitales' : 'Medicación'}
                    </Text>
                    <Text style={styles.cancelledSubtext}>
                      Previsto: {formatDate(item.fechaPrevistaUtc)}
                    </Text>
                  </View>
                  <StatusPill>Cancelado</StatusPill>
                </View>
              ))
            )}
          </View>
        ) : null}
      </InfoCard>

      <VisualButton label="Gestionar recordatorios" onPress={() => router.push('/recordatorios')} />
    </Screen>
  );
}

function useStyles() {
  const { theme: appTheme } = useAppTheme();
  const colors = appTheme.colors;

  return StyleSheet.create({
    heading: {
      fontSize: 16,
      fontWeight: '700',
      color: colors.text,
    },
    filterRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: theme.spacing.sm,
      marginVertical: theme.spacing.xs,
    },
    filterPill: {
      paddingHorizontal: theme.spacing.md,
      paddingVertical: theme.spacing.xs,
      borderRadius: 999,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      minHeight: 48,
      minWidth: 48,
      justifyContent: 'center',
      alignItems: 'center',
    },
    filterPillSelected: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    filterText: {
      fontSize: 14,
      fontWeight: '700',
      color: colors.text,
    },
    filterTextSelected: {
      color: colors.onPrimary,
    },
    listContainer: {
      gap: theme.spacing.md,
    },
    cardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: theme.spacing.xs,
      marginBottom: theme.spacing.xs,
    },
    typeBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.xs,
    },
    typeText: {
      fontSize: 15,
      fontWeight: '700',
      color: colors.text,
    },
    cardActions: {
      marginTop: theme.spacing.xs,
    },
    alertHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.sm,
      marginBottom: 4,
    },
    detailsToggle: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    detailsToggleText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.primary,
    },
    techDetailsContainer: {
      gap: theme.spacing.sm,
      marginTop: theme.spacing.xs,
    },
    cancelledRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: theme.spacing.xs,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      gap: theme.spacing.sm,
    },
    cancelledSubtext: {
      fontSize: 13,
      color: colors.secondary,
      marginTop: 2,
    },
  });
}

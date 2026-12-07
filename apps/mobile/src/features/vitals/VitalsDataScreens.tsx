import { AppIcon as Feather } from '../../components/AppIcon';
import { WeeklyVitalsChart } from './WeeklyVitalsChart';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  type TextInput,
  View,
} from 'react-native';

import { Screen } from '../../components/Screen';
import { PatientFieldRow } from '../../components/PatientLayout';
import {
  BodyText,
  ChoiceChip,
  DetailRow,
  EmptyState,
  FeedbackBanner,
  InfoCard,
  SectionTitle,
  StatusPill,
  VisualButton,
  VisualField,
} from '../../components/Visual';
import {
  formatDate,
  formatVital,
  sinceDays,
  type VitalWithSyncRecord,
} from '../../data/local/repository';
import { validateVitalInput, type VitalInput } from '../../data/local/validation';
import { useFocusedList, useFocusedValue } from '../../hooks/use-local-query';
import { pullVitalsHistory } from '../../data/sync/vitals-history';
import { useCivilDay } from '../../hooks/use-civil-day';
import { ClinicalRevisionContext } from '../../providers/QueryRevision';
import { useLocalData } from '../../providers/LocalDataProvider';
import { useAppTheme } from '../../providers/ThemeProvider';
import { theme } from '../../theme';
import { clearHomeScrollToTop } from '../home/home-scroll-signal';
import {
  formatRecordTime,
  formatVitalCardAccessibilityLabel,
  formatVitalsSummary,
  getSyncStatusLabel,
  groupVitalsByDay,
} from './vitals-formatters';

const initialValues: VitalInput = {
  temperature: '',
  systolic: '',
  diastolic: '',
  pulse: '',
  saturation: '',
  pain: '',
};

function RecordCard({ item }: { item: VitalWithSyncRecord }) {
  const { theme: appTheme } = useAppTheme();
  const styles = useStyles();
  // «Hoy» y «Ayer» que lee TalkBack se actualizan cuando cambia el día.
  const day = useCivilDay();
  const nowIso = useMemo(() => (day ? new Date().toISOString() : ''), [day]);
  const syncLabel = getSyncStatusLabel(item);
  const time = formatRecordTime(item.fecha_registro);
  const summary = formatVitalsSummary(item);
  const accessibilityLabel = formatVitalCardAccessibilityLabel(item, nowIso);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() => router.push({ pathname: '/vitales/detalle', params: { id: item.id } })}
      style={styles.record}
    >
      <View style={styles.row}>
        <Text style={styles.recordTitle}>{time}</Text>
        <Feather name="chevron-right" size={20} color={appTheme.colors.text} />
      </View>
      <Text style={styles.summaryText}>{summary}</Text>
      <StatusPill>{syncLabel}</StatusPill>
    </Pressable>
  );
}

export function VitalsDataScreen() {
  const { repository, patientId, identitySession, clinicalStore } = useLocalData();
  const { theme: appTheme } = useAppTheme();
  const [days, setDays] = useState<7 | 30 | 90>(7);
  const styles = useStyles();

  // Consulta aparte para el gráfico (todo el período, hasta 500 mediciones)
  const chartLoad = useCallback(
    () => (repository ? repository.vitals(sinceDays(days), 500, 0) : Promise.resolve([])),
    [repository, days],
  );
  const { value: chartRecords, refresh: refreshChart } = useFocusedValue(
    chartLoad,
    [] as VitalWithSyncRecord[],
    {
      queryKey: `${patientId ?? 'default'}:vitals:chart:${days}`,
      context: ClinicalRevisionContext,
    },
  );

  // Lista de 10 registros por página
  const load = useCallback(
    (offset: number) =>
      repository ? repository.vitals(sinceDays(days), 10, offset) : Promise.resolve([]),
    [repository, days],
  );
  const list = useFocusedList(load, {
    queryKey: `${patientId ?? 'default'}:vitals:list:${days}`,
    context: ClinicalRevisionContext,
    pageSize: 10,
  });

  // C-17: agrega los signos que el equipo médico ya recibió desde otros teléfonos de la cuenta.
  const [refreshing, setRefreshing] = useState(false);
  // refresh cambia en cada render: se guarda en una ref para no repetir la descarga.
  const refreshViews = useRef(() => {});
  refreshViews.current = () => {
    list.refresh();
    refreshChart();
  };
  const pullFromServer = useCallback(async () => {
    if (!identitySession || !clinicalStore || clinicalStore.closed) return;
    const added = await pullVitalsHistory(
      (service, path) => identitySession.request(service, path),
      clinicalStore.connection,
      clinicalStore.scope.localPatientId,
    ).catch(() => 0);
    if (added) refreshViews.current();
  }, [identitySession, clinicalStore]);
  useFocusEffect(
    useCallback(() => {
      void pullFromServer();
    }, [pullFromServer]),
  );
  const pullToRefresh = useCallback(() => {
    setRefreshing(true);
    void pullFromServer().finally(() => {
      refreshViews.current();
      setRefreshing(false);
    });
  }, [pullFromServer]);

  const day = useCivilDay();
  const sections = useMemo(
    () => (day ? groupVitalsByDay(list.items, new Date().toISOString()) : []),
    [list.items, day],
  );

  return (
    <Screen mascotPose="resumen" isRoot title="Historial de signos vitales" scroll={false}>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <RecordCard item={item} />}
        renderSectionHeader={({ section: { title } }) => (
          <View style={styles.sectionHeaderContainer}>
            <Text accessibilityRole="header" style={styles.sectionHeaderTitle}>
              {title}
            </Text>
          </View>
        )}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pullToRefresh}
            colors={[appTheme.colors.primary]}
            tintColor={appTheme.colors.primary}
            accessibilityLabel="Actualizar historial"
          />
        }
        ListHeaderComponent={
          <View style={styles.stack}>
            <View style={styles.headerButtons}>
              <VisualButton
                label="Registrar signos vitales"
                size="large"
                icon={<Feather name="activity" size={22} color={appTheme.colors.onPrimary} />}
                disabled={!repository}
                onPress={() => router.push('/vitales/registrar')}
              />
              <VisualButton
                label="Ver reportes"
                size="large"
                secondary
                icon={<Feather name="file-text" size={22} color={appTheme.colors.text} />}
                onPress={() => router.push('/vitales/reportes')}
              />
            </View>
            <View style={styles.chips}>
              {([7, 30, 90] as const).map((period) => (
                <ChoiceChip
                  key={period}
                  label={`${period} días`}
                  selected={days === period}
                  onPress={() => setDays(period)}
                />
              ))}
            </View>
            <WeeklyVitalsChart records={chartRecords ?? []} days={days} />
            <BodyText>
              Ves tus mediciones de este teléfono y las que tu equipo médico ya recibió desde tus
              otros teléfonos.
            </BodyText>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            icon={list.error ? 'alert-circle' : list.loading ? 'clock' : 'activity'}
            title={
              list.error
                ? 'No se pudo leer el historial'
                : list.loading
                  ? 'Cargando registros'
                  : 'Todavía no hay registros'
            }
            description={
              list.error
                ? 'Vuelve a intentar abrir tus registros.'
                : 'Las mediciones aparecerán aquí después de guardarlas.'
            }
          />
        }
        ListFooterComponent={
          <View style={styles.stack}>
            {list.error ? (
              <VisualButton label="Reintentar" secondary onPress={list.refresh} />
            ) : null}
            {list.hasMore ? (
              <VisualButton
                label={list.loadingMore ? 'Cargando…' : 'Cargar más'}
                secondary
                disabled={list.loadingMore}
                onPress={() => void list.loadMore()}
              />
            ) : null}
          </View>
        }
      />
    </Screen>
  );
}

export function RegisterVitalsDataScreen() {
  const { repository, runSave, saving, isClosing, clinicalStore } = useLocalData();
  const navigation = useNavigation();
  const [values, setValues] = useState<VitalInput>(initialValues);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof VitalInput, string>>>({});
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [showSuccessPopup, setShowSuccessPopup] = useState(false);

  useEffect(() => {
    if (!showSuccessPopup) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void AccessibilityInfo.isScreenReaderEnabled().then((screenReaderActive) => {
      if (!screenReaderActive) {
        timer = setTimeout(() => {
          setShowSuccessPopup(false);
          if (router.canGoBack()) {
            router.back();
          } else {
            router.replace('/');
          }
        }, 1200);
      }
    });
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [showSuccessPopup]);
  const [savedRecord, setSavedRecord] = useState<{ id: string; summary: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const bypassPreventRemoveRef = useRef(false);

  const tempRef = useRef<TextInput>(null);
  const sysRef = useRef<TextInput>(null);
  const diaRef = useRef<TextInput>(null);
  const pulseRef = useRef<TextInput>(null);
  const satRef = useRef<TextInput>(null);
  const painRef = useRef<TextInput>(null);

  const { theme: appTheme } = useAppTheme();
  const styles = useStyles();
  const busy = submitting || saving;

  const isDirty =
    values.temperature.trim().length > 0 ||
    values.systolic.trim().length > 0 ||
    values.diastolic.trim().length > 0 ||
    values.pulse.trim().length > 0 ||
    values.saturation.trim().length > 0 ||
    values.pain.trim().length > 0;

  const shouldPreventRemove = isDirty && !isClosing && !bypassPreventRemoveRef.current;

  usePreventRemove(shouldPreventRemove, ({ data }) => {
    Alert.alert(
      '¿Descartar cambios?',
      'Tienes datos ingresados sin guardar en este formulario.',
      [
        {
          text: 'Seguir editando',
          style: 'cancel',
          onPress: () => {
            clearHomeScrollToTop();
          },
        },
        {
          text: 'Salir sin guardar',
          style: 'destructive',
          onPress: () => {
            bypassPreventRemoveRef.current = true;
            if (data?.action && typeof navigation?.dispatch === 'function') {
              navigation.dispatch(data.action);
            } else {
              router.back();
            }
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          clearHomeScrollToTop();
        },
      },
    );
  });

  const handleChange = (field: keyof VitalInput, text: string) => {
    let sanitized = text;
    if (field === 'temperature') {
      if (/^[0-9.,]*$/.test(text)) {
        const sepMatch = text.match(/[.,]/);
        if (sepMatch && sepMatch.index !== undefined) {
          const parts = text.split(/[.,]/);
          const intPart = parts[0].slice(0, 2);
          const decPart = (parts[1] ?? '').slice(0, 1);
          sanitized = intPart + sepMatch[0] + decPart;
        } else {
          sanitized = text.slice(0, 2);
        }
      }
    } else if (field === 'pain') {
      if (/^\d*$/.test(text)) {
        sanitized = text.slice(0, 2);
      }
    } else {
      if (/^\d*$/.test(text)) {
        sanitized = text.slice(0, 3);
      }
    }
    const next = { ...values, [field]: sanitized };
    setValues(next);
    setFieldErrors(validateVitalInput(next).errors);
    if (generalError) {
      setGeneralError(null);
    }
  };

  async function save() {
    if (busy || !repository) return;
    setGeneralError(null);

    const validation = validateVitalInput(values);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setGeneralError(validation.generalError ?? null);

      if (validation.errors.temperature) tempRef.current?.focus();
      else if (validation.errors.systolic) sysRef.current?.focus();
      else if (validation.errors.diastolic) diaRef.current?.focus();
      else if (validation.errors.pulse) pulseRef.current?.focus();
      else if (validation.errors.saturation) satRef.current?.focus();
      else if (validation.errors.pain) painRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const createdId = await runSave(() => repository.createVitals(validation.values));
      const summary = formatVitalsSummary(validation.values);
      setSavedRecord({ id: createdId, summary });
      setValues(initialValues);
      setFieldErrors({});
      setGeneralError(null);
      bypassPreventRemoveRef.current = true;
      setShowSuccessPopup(true);

      // Se envía al servidor en segundo plano, sin hacer esperar al paciente
      void (async () => {
        try {
          if (clinicalStore?.triggerPendingUpload) {
            await clinicalStore.triggerPendingUpload();
          } else {
            await clinicalStore?.resume('session');
          }
        } catch {
          // Si falla, el registro sigue guardado en la cola de envío
        }
      })();
    } catch {
      setGeneralError('No se pudo guardar en este dispositivo. Intenta nuevamente.');
    } finally {
      setSubmitting(false);
    }
  }

  const bottomAction = (
    <View style={styles.bottomActionStack}>
      <VisualButton
        label={busy ? 'Guardando…' : 'Guardar registro'}
        disabled={busy || !repository || (isDirty && !validateVitalInput(values).valid)}
        onPress={() => void save()}
      />
    </View>
  );

  return (
    <Screen mascotPose="registro" title="Registrar signos vitales" bottomAction={bottomAction}>
      <SectionTitle>Anota lo que hayas medido.</SectionTitle>
      <BodyText>
        Registra tu dolor de 0 a 10. Puedes dejar en blanco las otras mediciones que no tengas.
      </BodyText>

      <Modal
        visible={showSuccessPopup}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowSuccessPopup(false);
          if (router.canGoBack()) router.back();
          else router.replace('/');
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.popupCard} accessibilityViewIsModal accessibilityLiveRegion="polite">
            <Feather name="check-circle" size={44} color={appTheme.colors.success} />
            <Text style={styles.popupTitle}>Guardado en este dispositivo</Text>
            <Text style={styles.popupMessage}>Los datos fueron almacenados en tu dispositivo.</Text>
            <VisualButton
              label="Cerrar"
              onPress={() => {
                setShowSuccessPopup(false);
                if (router.canGoBack()) router.back();
                else router.replace('/');
              }}
            />
          </View>
        </View>
      </Modal>

      {savedRecord ? (
        <FeedbackBanner
          variant="success"
          title="Medición guardada en este dispositivo"
          message={savedRecord.summary}
          actionLabel="Ver registro"
          onAction={() =>
            router.push({ pathname: '/vitales/detalle', params: { id: savedRecord.id } })
          }
        />
      ) : null}

      <VisualField
        label="Temperatura corporal (°C)"
        value={values.temperature}
        onChangeText={(t) => handleChange('temperature', t)}
        keyboardType="decimal-pad"
        placeholder="Ej.: 36,8"
        helperText="Entrada de 30,0 a 45,0 °C; máximo un decimal. No indica normalidad."
        maxLength={6}
        errorText={fieldErrors.temperature}
        inputRef={tempRef}
        returnKeyType="next"
        onSubmitEditing={() => sysRef.current?.focus()}
        editableValueStyle
      />

      <SectionTitle>Presión arterial</SectionTitle>
      <PatientFieldRow>
        <VisualField
          label="Presión sistólica (mmHg)"
          value={values.systolic}
          onChangeText={(s) => handleChange('systolic', s)}
          keyboardType="number-pad"
          helperText="Valor superior del tensiómetro: 40 a 300"
          errorText={fieldErrors.systolic}
          inputRef={sysRef}
          returnKeyType="next"
          onSubmitEditing={() => diaRef.current?.focus()}
          editableValueStyle
        />
        <VisualField
          label="Presión diastólica (mmHg)"
          value={values.diastolic}
          onChangeText={(d) => handleChange('diastolic', d)}
          keyboardType="number-pad"
          helperText="Valor inferior del tensiómetro: 30 a 200"
          errorText={fieldErrors.diastolic}
          inputRef={diaRef}
          returnKeyType="next"
          onSubmitEditing={() => pulseRef.current?.focus()}
          editableValueStyle
        />
      </PatientFieldRow>
      <PatientFieldRow>
        <VisualField
          label="Pulso (lpm)"
          value={values.pulse}
          onChangeText={(p) => handleChange('pulse', p)}
          keyboardType="number-pad"
          helperText="30 a 250 latidos por minuto"
          errorText={fieldErrors.pulse}
          inputRef={pulseRef}
          returnKeyType="next"
          onSubmitEditing={() => satRef.current?.focus()}
          editableValueStyle
        />

        <VisualField
          label="Saturación de oxígeno (%)"
          value={values.saturation}
          onChangeText={(s) => handleChange('saturation', s)}
          keyboardType="number-pad"
          helperText="50 a 100 %"
          errorText={fieldErrors.saturation}
          inputRef={satRef}
          returnKeyType="done"
          editableValueStyle
        />
      </PatientFieldRow>

      <VisualField
        label="Dolor ENA (0 a 10)"
        value={values.pain}
        onChangeText={(text) => handleChange('pain', text)}
        keyboardType="number-pad"
        maxLength={3}
        helperText="Obligatorio: 0 = sin dolor; 10 = máximo dolor imaginable."
        errorText={fieldErrors.pain}
        inputRef={painRef}
        editableValueStyle
      />

      {generalError ? (
        <Text accessibilityRole="alert" style={styles.generalError}>
          {generalError}
        </Text>
      ) : null}
    </Screen>
  );
}

export function VitalDataDetailScreen() {
  const { repository } = useLocalData();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const load = useCallback(
    () => (repository && id ? repository.vital(id) : Promise.resolve(null)),
    [repository, id],
  );
  const { patientId } = useLocalData();
  const {
    value: record,
    loading,
    error,
    refresh,
  } = useFocusedValue(load, null as VitalWithSyncRecord | null, {
    queryKey: `${patientId ?? 'default'}:vitals:${id ?? 'none'}`,
    context: ClinicalRevisionContext,
  });

  const syncLabel = record ? getSyncStatusLabel(record) : 'Guardado en este dispositivo';

  return (
    <Screen mascotPose="resumen" title="Detalle del registro">
      {loading ? (
        <BodyText>Cargando registro…</BodyText>
      ) : error ? (
        <>
          <BodyText>No se pudo abrir el registro guardado.</BodyText>
          <VisualButton label="Reintentar" onPress={refresh} />
        </>
      ) : !record ? (
        <EmptyState
          icon="alert-circle"
          title="Registro no encontrado"
          description="No encontramos esta medición entre tus registros. Vuelve al historial."
        />
      ) : (
        <>
          <InfoCard>
            <SectionTitle>
              {`${formatDate(record.fecha_registro)} · ${formatRecordTime(record.fecha_registro)}`}
            </SectionTitle>
            <DetailRow label="Temperatura corporal" value={formatVital(record.temperatura, '°C')} />
            <DetailRow
              label="Presión arterial"
              value={
                record.presion_sistolica !== null && record.presion_diastolica !== null
                  ? `${record.presion_sistolica}/${record.presion_diastolica} mmHg`
                  : record.presion_sistolica !== null
                    ? `Sistólica: ${record.presion_sistolica} mmHg`
                    : record.presion_diastolica !== null
                      ? `Diastólica: ${record.presion_diastolica} mmHg`
                      : 'Sin registro'
              }
            />
            {record.presion_sistolica !== null ? (
              <DetailRow label="Presión sistólica" value={`${record.presion_sistolica} mmHg`} />
            ) : null}
            {record.presion_diastolica !== null ? (
              <DetailRow label="Presión diastólica" value={`${record.presion_diastolica} mmHg`} />
            ) : null}
            <DetailRow label="Pulso / Frecuencia" value={formatVital(record.pulso, 'lpm')} />
            <DetailRow
              label="Saturación de oxígeno"
              value={formatVital(record.saturacion_o2, '%')}
            />
            <DetailRow
              label="Dolor (Escala ENA)"
              value={
                record.dolor_ena == null
                  ? 'Sin registro'
                  : `${record.dolor_ena} de 10${record.dolor_ena === 0 ? ' (sin dolor)' : ''}`
              }
            />
            <DetailRow
              label="Sincronización"
              value={
                record.fecha_subida
                  ? `Enviado el ${formatDate(record.fecha_subida)}`
                  : 'Pendiente de envío al médico'
              }
            />
          </InfoCard>
          <StatusPill>{syncLabel}</StatusPill>
          <BodyText>
            El estado de envío indica si se recibió tu registro. Esto no significa que tu equipo de
            salud ya lo haya revisado.
          </BodyText>
        </>
      )}
    </Screen>
  );
}

function useStyles() {
  const { theme: appTheme } = useAppTheme();
  return StyleSheet.create({
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    popupCard: {
      width: '100%',
      maxWidth: 360,
      backgroundColor: appTheme.colors.surface,
      borderRadius: 16,
      padding: 24,
      alignItems: 'center',
      gap: 12,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 12,
      elevation: 5,
    },
    popupTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      color: appTheme.colors.text,
      textAlign: 'center',
    },
    popupMessage: {
      fontSize: 14,
      color: appTheme.colors.secondary,
      textAlign: 'center',
      marginBottom: 8,
    },
    list: { flexGrow: 1, gap: theme.spacing.md, paddingBottom: theme.spacing.xl },
    stack: { gap: theme.spacing.md },
    headerButtons: { gap: theme.spacing.sm },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
    sectionHeaderContainer: {
      paddingVertical: theme.spacing.xs,
      backgroundColor: appTheme.colors.background,
    },
    sectionHeaderTitle: {
      fontSize: 18,
      fontWeight: '700',
      color: appTheme.colors.text,
    },
    record: {
      minHeight: 100,
      gap: theme.spacing.sm,
      padding: theme.spacing.md,
      borderRadius: theme.radius.md,
      backgroundColor: appTheme.colors.surface,
    },
    row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    recordTitle: { fontSize: 17, fontWeight: '700', color: appTheme.colors.text },
    summaryText: { fontSize: 14, color: appTheme.colors.secondary, lineHeight: 20 },
    bottomActionStack: { gap: theme.spacing.sm },
    generalError: { fontSize: 14, color: appTheme.colors.error, fontWeight: '600' },
  });
}

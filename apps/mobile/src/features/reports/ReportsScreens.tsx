import { AppIcon as Feather } from '../../components/AppIcon';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Screen } from '../../components/Screen';
import { DetailsDisclosure } from '../../components/DetailsDisclosure';
import {
  BodyText,
  ChoiceChip,
  DetailRow,
  EmptyState,
  InfoCard,
  SectionTitle,
  StatusPill,
  VisualButton,
} from '../../components/Visual';
import {
  deletePatientReport,
  getPatientReportDirectory,
  getPatientReportList,
  shareReportFile,
  type PatientReportItem,
  type ReportFileFormat,
} from '../../data/local/files/report-storage';
import type { ReportData } from '../../data/local/reports/report-types';
import { formatDate } from '../../data/local/repository';
import { useFocusedValue } from '../../hooks/use-local-query';
import { useLocalData } from '../../providers/LocalDataProvider';
import { ClinicalRevisionContext } from '../../providers/QueryRevision';
import { useAppTheme } from '../../providers/ThemeProvider';
import { theme } from '../../theme';
import { generateAndPersistReportPdf } from './report-pdf';
import { startPdfJob } from './pdf-generation-jobs';
import { generateAndPersistReportXlsx } from './report-xlsx';
import { captureShareContext, confirmIdentifiedShare } from './share-notice';
import { useIdentity } from '../access/SessionScreens';

interface SavedReportCardProps {
  report: PatientReportItem;
  saving: boolean;
  onOpen: () => void;
  onShare: () => void;
  onDelete: () => void;
}

function SavedReportCard({ report, saving, onOpen, onShare, onDelete }: SavedReportCardProps) {
  const { theme: appTheme } = useAppTheme();
  const styles = createStyles(appTheme.colors);
  const [expanded, setExpanded] = useState(false);

  const sizeKb = report.sizeBytes ? (report.sizeBytes / 1024).toFixed(1) : null;
  const formattedDate = report.generatedAt ? formatDate(report.generatedAt) : 'Reciente';
  const isPdf = report.format === 'pdf';
  const title = report.periodDays
    ? `Reporte ${isPdf ? 'PDF' : 'Excel'} de ${report.periodDays} días`
    : isPdf
      ? 'Reporte PDF'
      : 'Reporte Excel';

  const handleToggleDetails = () => {
    const next = !expanded;
    setExpanded(next);
    AccessibilityInfo.announceForAccessibility(
      next ? 'Detalles del archivo mostrados' : 'Detalles del archivo ocultos',
    );
  };

  return (
    <InfoCard>
      <View style={styles.cardHeader}>
        <Feather
          name={isPdf ? 'file-text' : 'grid'}
          size={24}
          color={appTheme.colors.primary}
          accessible={false}
        />
        <View style={styles.cardHeaderCopy}>
          <Text style={styles.cardTitle}>{title}</Text>
          <BodyText>Generado el {formattedDate}</BodyText>
        </View>
        <StatusPill>{isPdf ? 'PDF' : 'Excel'}</StatusPill>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? 'Ocultar detalles del archivo' : 'Ver detalles del archivo'}
        accessibilityState={{ expanded }}
        onPress={handleToggleDetails}
        style={styles.detailsToggle}
      >
        <Text style={styles.detailsToggleText}>Detalles del archivo</Text>
        <Feather
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={appTheme.colors.primary}
          accessible={false}
        />
      </Pressable>

      {expanded ? (
        <View style={styles.techDetailsContainer}>
          <DetailRow label="Archivo" value={report.filename} layout="vertical" />
          <DetailRow label="Tamaño" value={sizeKb ? `${sizeKb} KB` : 'No disponible'} />
          <DetailRow label="Formato" value={isPdf ? 'Documento PDF' : 'Planilla Excel (.xlsx)'} />
        </View>
      ) : null}

      <View style={styles.reportActions}>
        <VisualButton label={isPdf ? 'Ver reporte PDF' : 'Ver planilla Excel'} onPress={onOpen} />
        <VisualButton
          label={isPdf ? 'Compartir PDF' : 'Compartir Excel'}
          secondary
          onPress={onShare}
        />
        <VisualButton label="Eliminar reporte" secondary disabled={saving} onPress={onDelete} />
      </View>
    </InfoCard>
  );
}

export function ReportsScreen() {
  const { theme: appTheme } = useAppTheme();
  const styles = createStyles(appTheme.colors);
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [selectedFormat, setSelectedFormat] = useState<ReportFileFormat>('pdf');
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const isFocusedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      return () => {
        isFocusedRef.current = false;
      };
    }, []),
  );

  const { repository, patientId, runSave, saving, manager } = useLocalData();
  const { snapshot: identitySnapshot } = useIdentity();

  const loadData = useCallback(async () => {
    if (!repository) return null;
    return repository.reports.getReportData(days);
  }, [repository, days]);

  const {
    value: reportData,
    loading: loadingData,
    error,
    refresh: refreshData,
  } = useFocusedValue(loadData, null as ReportData | null, {
    queryKey: `${patientId ?? 'default'}:reports:data:${days}`,
    context: ClinicalRevisionContext,
  });

  const loadExistingReports = useCallback(async () => {
    if (!patientId) return [];
    return getPatientReportList(patientId);
  }, [patientId]);

  const {
    value: savedReports,
    loading: loadingReports,
    error: errorReports,
    refresh: refreshReports,
  } = useFocusedValue(loadExistingReports, [] as PatientReportItem[]);

  const existingForPeriodAndFormat = savedReports.find(
    (r) => r.periodDays === days && r.format === selectedFormat,
  );

  // Los seguimientos ePRO también van en el reporte (auditoría ff82035, hallazgo #3).
  const eproCount = reportData?.epro?.length ?? 0;
  const hasClinicalData =
    reportData &&
    (reportData.summary.vitalsCount > 0 || reportData.summary.symptomsCount > 0 || eproCount > 0);

  async function handleGenerateAndOpen() {
    if (!repository || !patientId || saving || !reportData || !hasClinicalData) return;
    const targetDays = days;
    const targetFormat = selectedFormat;
    const activePatient = manager?.getPatientId?.() ?? patientId;
    const activeEpoch = manager?.getContextEpoch?.() ?? 0;

    setReportFeedback(null);
    setReportError(null);

    let failedStage: 'datos' | 'serializacion' | 'persistencia' | 'navegacion' = 'datos';
    try {
      await runSave(async () => {
        // 1. Datos: se leen en el momento de confirmar
        failedStage = 'datos';
        const freshData = await repository.reports.getReportData(targetDays);
        if (
          freshData.summary.vitalsCount === 0 &&
          freshData.summary.symptomsCount === 0 &&
          (freshData.epro?.length ?? 0) === 0
        ) {
          throw new Error('No hay registros clínicos en el período para generar el reporte.');
        }

        const patientRut =
          identitySnapshot?.identity?.profile?.rut || freshData.profile?.rut || null;
        const patientName =
          identitySnapshot?.identity?.profile?.nombre ||
          identitySnapshot?.identity?.user?.name ||
          freshData.profile?.nombre ||
          'Paciente';
        const augmentedProfile = freshData.profile
          ? {
              ...freshData.profile,
              rut: patientRut ?? freshData.profile.rut,
              nombre: patientName ?? freshData.profile.nombre,
            }
          : {
              paciente_id: activePatient,
              nombre: patientName,
              email: identitySnapshot?.identity?.profile?.email ?? null,
              rut: patientRut,
              obtenido_en: new Date().toISOString(),
            };
        const augmentedData = {
          ...freshData,
          profile: augmentedProfile,
        };

        if (patientRut && typeof repository.saveProfile === 'function') {
          void repository
            .saveProfile({
              nombre: patientName,
              email: augmentedProfile.email,
              rut: patientRut,
            })
            .catch(() => {});
        }

        const checkPatientBefore = manager?.getPatientId?.() ?? patientId;
        const checkEpochBefore = manager?.getContextEpoch?.() ?? 0;
        if (checkPatientBefore !== activePatient || checkEpochBefore !== activeEpoch) {
          return;
        }

        if (targetFormat === 'pdf') {
          // PDF: el visor se abre de inmediato y carga pdf.js mientras el reporte se crea y se guarda
          // cifrado; cuando termina, lo muestra.
          const job = startPdfJob(activePatient, () => generateAndPersistReportPdf(augmentedData));
          failedStage = 'navegacion';
          router.push({
            pathname: '/reportes/visor-pdf' as never,
            params: { jobId: job.id, periodDays: String(targetDays) },
          });
          failedStage = 'persistencia';
          await job.promise;
          if (
            !isMountedRef.current ||
            (manager?.getPatientId?.() ?? patientId) !== activePatient ||
            (manager?.getContextEpoch?.() ?? 0) !== activeEpoch
          ) {
            return;
          }
          refreshReports();
          setReportFeedback('Archivo guardado en este teléfono. Puedes abrirlo o compartirlo.');
          return;
        }

        // 2. Se arma el archivo y se guarda cifrado
        failedStage = 'persistencia';
        const res = await generateAndPersistReportXlsx(augmentedData);

        const checkPatientAfter = manager?.getPatientId?.() ?? patientId;
        const checkEpochAfter = manager?.getContextEpoch?.() ?? 0;
        if (
          !isMountedRef.current ||
          !isFocusedRef.current ||
          checkPatientAfter !== activePatient ||
          checkEpochAfter !== activeEpoch
        ) {
          return;
        }

        // 3. Se actualiza la lista y se avisa que se guardó (sin abrir «Compartir»)
        refreshReports();
        setReportFeedback('Archivo guardado en este teléfono. Puedes abrirlo o compartirlo.');

        // 4. Se abre el visor
        failedStage = 'navegacion';
        router.push({
          pathname: '/reportes/visor-xlsx' as never,
          params: {
            uri: res.persistentUri,
            filename: res.filename,
            periodDays: String(targetDays),
          },
        });
      });
    } catch (err) {
      // Con PDF el visor está encima y también muestra el error, aquí queda para cuando el paciente vuelva.
      if (
        !isMountedRef.current ||
        (!isFocusedRef.current && targetFormat !== 'pdf') ||
        (manager?.getContextEpoch?.() ?? 0) !== activeEpoch
      ) {
        return;
      }
      const formatLabel = targetFormat === 'pdf' ? 'PDF' : 'Excel';
      const detail = err instanceof Error ? err.message : '';
      if (failedStage === 'datos') {
        setReportError(
          detail || 'No se pudieron consultar los registros clínicos para generar el reporte.',
        );
      } else if (failedStage === 'navegacion') {
        setReportError(
          `El reporte ${formatLabel} se guardó en este teléfono, pero no se pudo abrir el visor automáticamente.`,
        );
      } else {
        setReportError(
          `No se pudo guardar el reporte en formato ${formatLabel} en este dispositivo.`,
        );
      }
    }
  }

  async function handleShareSavedReport(report: PatientReportItem) {
    const activePatient = manager?.getPatientId?.() ?? patientId;
    const activeEpoch = manager?.getContextEpoch?.() ?? 0;
    if (!activePatient || saving) return;
    if (!(await confirmIdentifiedShare(captureShareContext(manager, patientId)))) return;

    setReportFeedback(null);
    setReportError(null);

    try {
      const dir = getPatientReportDirectory(activePatient);
      const targetUri = report.uri || `${dir.uri}/${report.filename}`;
      const result = await shareReportFile(targetUri, report.format);
      if (
        !isMountedRef.current ||
        !isFocusedRef.current ||
        (manager?.getContextEpoch?.() ?? 0) !== activeEpoch
      ) {
        return;
      }
      if (result === 'shared_sheet_opened') {
        setReportFeedback('Hoja de compartir del sistema abierta. El reporte sigue guardado.');
      } else {
        setReportFeedback(
          'No se completó el envío externo. Tu archivo sigue guardado en este teléfono.',
        );
      }
    } catch {
      if (!isMountedRef.current || !isFocusedRef.current) return;
      setReportFeedback(
        'No se pudo abrir la hoja de compartir. Tu archivo sigue guardado en este teléfono.',
      );
    }
  }

  async function handleDeleteReport(
    filename: string,
    expectedPatientId?: string,
    expectedEpoch?: number,
  ) {
    const activePatient = manager?.getPatientId?.() ?? patientId;
    const activeEpoch = manager?.getContextEpoch?.() ?? 0;

    if (
      !activePatient ||
      saving ||
      !isMountedRef.current ||
      !isFocusedRef.current ||
      (expectedPatientId && activePatient !== expectedPatientId) ||
      (expectedEpoch !== undefined && activeEpoch !== expectedEpoch)
    ) {
      return;
    }

    setReportFeedback(null);
    setReportError(null);
    try {
      const ok = await runSave(async () => {
        const checkPatient = manager?.getPatientId?.() ?? patientId;
        const checkEpoch = manager?.getContextEpoch?.() ?? 0;
        if (
          checkPatient !== activePatient ||
          (expectedEpoch !== undefined && checkEpoch !== expectedEpoch)
        ) {
          return false;
        }
        return deletePatientReport(activePatient, filename);
      });
      if (
        !isMountedRef.current ||
        !isFocusedRef.current ||
        (manager?.getContextEpoch?.() ?? 0) !== activeEpoch
      ) {
        return;
      }
      if (ok) {
        setReportFeedback('Reporte eliminado de este teléfono.');
      } else {
        setReportError('No se pudo encontrar el archivo del reporte para eliminarlo.');
      }
      refreshReports();
    } catch {
      if (!isMountedRef.current || !isFocusedRef.current) return;
      setReportError('Error al eliminar el reporte del dispositivo.');
    }
  }

  function confirmDeleteReport(filename: string) {
    const dialogPatientId = manager?.getPatientId?.() ?? patientId;
    const dialogEpoch = manager?.getContextEpoch?.() ?? 0;

    Alert.alert(
      '¿Eliminar este reporte?',
      'Se eliminará el archivo de este dispositivo. Tus mediciones y síntomas se conservarán.',
      [
        {
          text: 'Cancelar',
          style: 'cancel',
        },
        {
          text: 'Eliminar reporte',
          style: 'destructive',
          onPress: () => {
            const currentPatientId = manager?.getPatientId?.() ?? patientId;
            const currentEpoch = manager?.getContextEpoch?.() ?? 0;
            // Si el paciente o la sesión cambiaron con el diálogo abierto, se cancela
            if (
              !isMountedRef.current ||
              !isFocusedRef.current ||
              currentPatientId !== dialogPatientId ||
              currentEpoch !== dialogEpoch ||
              !dialogPatientId
            ) {
              return;
            }
            void handleDeleteReport(filename, dialogPatientId, dialogEpoch);
          },
        },
      ],
      { cancelable: true },
    );
  }

  return (
    <Screen mascotPose="resumen" title="Mis reportes">
      <BodyText>Crea un resumen de tus mediciones y síntomas para compartirlo.</BodyText>
      <InfoCard>
        <SectionTitle>Generar nuevo informe</SectionTitle>
        <SectionTitle>Período</SectionTitle>
        <View style={styles.chips}>
          {([7, 30, 90] as const).map((item) => (
            <ChoiceChip
              key={item}
              label={`${item} días`}
              selected={days === item}
              disabled={saving || loadingData}
              onPress={() => {
                if (saving) return;
                setDays(item);
                setReportFeedback(null);
                setReportError(null);
              }}
            />
          ))}
        </View>

        <SectionTitle>Formato del archivo</SectionTitle>
        <View style={styles.chips}>
          <ChoiceChip
            label="PDF (Documento)"
            selected={selectedFormat === 'pdf'}
            disabled={saving || loadingData}
            onPress={() => {
              if (saving) return;
              setSelectedFormat('pdf');
              setReportFeedback(null);
              setReportError(null);
            }}
          />
          <ChoiceChip
            label="Excel (.xlsx)"
            selected={selectedFormat === 'xlsx'}
            disabled={saving || loadingData}
            onPress={() => {
              if (saving) return;
              setSelectedFormat('xlsx');
              setReportFeedback(null);
              setReportError(null);
            }}
          />
        </View>
      </InfoCard>

      {error ? (
        <>
          <EmptyState
            icon="alert-circle"
            title="Error al consultar mediciones"
            description="No se pudieron cargar los datos de evolución clínica en este dispositivo."
          />
          <VisualButton label="Reintentar" secondary onPress={refreshData} />
        </>
      ) : (
        <>
          <InfoCard>
            <DetailsDisclosure title="Ver resumen del período">
              <SectionTitle>Resumen de datos clínicos en el período</SectionTitle>
              <DetailRow
                label="Signos vitales registrados"
                value={
                  loadingData
                    ? 'Calculando…'
                    : `${reportData?.summary.vitalsCount ?? 0} ${
                        (reportData?.summary.vitalsCount ?? 0) === 1 ? 'registro' : 'registros'
                      }`
                }
              />
              <DetailRow
                label="Seguimientos ePRO registrados"
                value={
                  loadingData
                    ? 'Calculando…'
                    : `${eproCount} ${eproCount === 1 ? 'seguimiento' : 'seguimientos'}`
                }
              />
              <DetailRow
                label="Dolor ENA prom."
                value={
                  loadingData
                    ? 'Calculando…'
                    : reportData?.summary.avgPain != null
                      ? `${reportData.summary.avgPain.toLocaleString('es-CL')} / 10`
                      : 'Sin registro'
                }
              />
              {reportData?.summary.avgTemperature !== null &&
              reportData?.summary.avgTemperature !== undefined ? (
                <DetailRow
                  label="Temperatura prom."
                  value={`${reportData.summary.avgTemperature.toLocaleString('es-CL')} °C`}
                />
              ) : null}
              {reportData?.summary.avgPulse !== null &&
              reportData?.summary.avgPulse !== undefined ? (
                <DetailRow
                  label="Pulso prom."
                  value={`${reportData.summary.avgPulse.toLocaleString('es-CL')} lpm`}
                />
              ) : null}
              <StatusPill>Guardado en este teléfono</StatusPill>

              {existingForPeriodAndFormat ? (
                <BodyText>
                  Ya existe un reporte {selectedFormat.toUpperCase()} guardado para los últimos{' '}
                  {days} días (
                  {existingForPeriodAndFormat.generatedAt
                    ? formatDate(existingForPeriodAndFormat.generatedAt)
                    : 'reciente'}
                  ). Al generar uno nuevo se actualizará de forma segura.
                </BodyText>
              ) : null}
            </DetailsDisclosure>
            {reportFeedback ? <StatusPill>{reportFeedback}</StatusPill> : null}
            {reportError ? <Text style={styles.errorText}>{reportError}</Text> : null}
          </InfoCard>

          {!loadingData && !hasClinicalData ? (
            <InfoCard>
              <BodyText>
                No hay signos vitales ni seguimientos registrados en los últimos {days} días. Para
                generar un reporte se requiere al menos un registro de signos vitales o un
                seguimiento.
              </BodyText>
              <VisualButton
                label="Registrar signos vitales"
                onPress={() => router.push('/vitales/registrar')}
              />
            </InfoCard>
          ) : (
            <VisualButton
              label={
                saving
                  ? `Generando ${selectedFormat.toUpperCase()}…`
                  : existingForPeriodAndFormat
                    ? `Actualizar y abrir ${selectedFormat.toUpperCase()}`
                    : `Generar y abrir ${selectedFormat.toUpperCase()}`
              }
              disabled={loadingData || saving || !hasClinicalData}
              onPress={handleGenerateAndOpen}
            />
          )}
        </>
      )}

      <SectionTitle>Reportes guardados en el dispositivo</SectionTitle>
      <BodyText>Abre un informe para leerlo aquí. Solo se comparte cuando tú lo decides.</BodyText>
      {loadingReports ? (
        <BodyText>Cargando reportes guardados…</BodyText>
      ) : errorReports ? (
        <InfoCard>
          <EmptyState
            icon="alert-circle"
            title="Error al cargar reportes guardados"
            description="No se pudieron abrir tus informes guardados."
          />
          <VisualButton label="Reintentar lectura" secondary onPress={refreshReports} />
        </InfoCard>
      ) : savedReports.length === 0 ? (
        <InfoCard>
          <BodyText>No hay reportes generados previamente en este dispositivo.</BodyText>
        </InfoCard>
      ) : (
        savedReports.map((report) => (
          <SavedReportCard
            key={report.filename}
            report={report}
            saving={saving}
            onOpen={() => {
              const route =
                report.format === 'pdf' ? '/reportes/visor-pdf' : '/reportes/visor-xlsx';
              router.push({
                pathname: route as never,
                params: {
                  uri: report.uri,
                  filename: report.filename,
                  periodDays: String(report.periodDays ?? 30),
                },
              });
            }}
            onShare={() => {
              void handleShareSavedReport(report);
            }}
            onDelete={() => confirmDeleteReport(report.filename)}
          />
        ))
      )}
    </Screen>
  );
}

function createStyles(colors: ReturnType<typeof useAppTheme>['theme']['colors']) {
  return StyleSheet.create({
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing.sm },
    errorText: {
      fontSize: 14,
      color: colors.error,
      marginTop: theme.spacing.xs,
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.md,
      marginBottom: theme.spacing.xs,
    },
    cardHeaderCopy: { flex: 1, gap: 2 },
    cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
    reportActions: { gap: theme.spacing.sm, marginTop: theme.spacing.sm },
    detailsToggle: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: theme.spacing.xs,
    },
    detailsToggleText: {
      fontSize: 14,
      fontWeight: '600',
      color: colors.primary,
    },
    techDetailsContainer: {
      gap: theme.spacing.xs,
      marginTop: theme.spacing.xs,
      marginBottom: theme.spacing.xs,
    },
  });
}

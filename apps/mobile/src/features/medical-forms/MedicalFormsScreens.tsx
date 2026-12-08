import { FormsRevisionContext } from '../../providers/QueryRevision';
import { clinicalStatusLabel } from '../../data/sync/visible-status';
import { AppIcon as Feather } from '../../components/AppIcon';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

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
import {
  type FullFormDefinition,
  type FormSubmissionDetail,
} from '../../data/local/forms/form-repository';
import { formatDate } from '../../data/local/repository';
import { useLocalData } from '../../providers/LocalDataProvider';
import { useAppTheme } from '../../providers/ThemeProvider';
import { theme } from '../../theme';
import { computeVisibleQuestions } from '../../services/forms/form-conditions';
import type { QuestionConfiguration } from '../../data/local/forms/form-types';
import type { MedicalFormDefinition } from './medical-form-types';
import { formatFormAnswer } from './form-answer-formatter';

export function toMedicalFormDefinition(fullDef: FullFormDefinition): MedicalFormDefinition {
  return {
    id: fullDef.formulario_id,
    titulo: fullDef.titulo,
    descripcion: fullDef.descripcion,
    version: fullDef.version,
    duracionEstimadaMin: fullDef.duracion_estimada_min,
    preguntas: fullDef.preguntas.map((q) => ({
      id: q.pregunta_id,
      pregunta: q.texto,
      descripcion: q.descripcion ?? undefined,
      tipo: q.tipo,
      opciones: q.configuracion?.opciones,
      minEtiqueta: q.configuracion?.minEtiqueta,
      maxEtiqueta: q.configuracion?.maxEtiqueta,
      requerida: q.requerida === 1,
    })),
  };
}

export function MedicalFormSubmissionsScreen() {
  const dataRevision = useContext(FormsRevisionContext);
  const { theme: appTheme } = useAppTheme();
  const styles = createStyles(appTheme.colors);
  const { repository, patientId } = useLocalData();

  const [submissions, setSubmissions] = useState<
    Array<{
      id: string;
      formulario_id: string;
      version: string;
      titulo: string;
      duracion_estimada_min: number;
      fecha_confirmacion: string;
      estado_envio: string | null;
    }>
  >([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);

  const fetchBatch = useCallback(
    async (offset: number) => {
      if (!repository || !patientId) return [];
      return repository.listSubmissions(undefined, 10, offset);
    },
    [repository, patientId],
  );

  useEffect(() => {
    let mounted = true;
    setLoadingInitial(true);
    setHistoryError(null);
    fetchBatch(0)
      .then((items) => {
        if (!mounted) return;
        setSubmissions(items);
        setHasMore(items.length === 10);
      })
      .catch((err) => {
        if (!mounted) return;
        setHistoryError(
          err instanceof Error ? err.message : 'Error al consultar el historial de evaluaciones.',
        );
      })
      .finally(() => {
        if (mounted) setLoadingInitial(false);
      });
    return () => {
      mounted = false;
    };
  }, [fetchBatch, historyAttempt, dataRevision]);

  async function handleLoadMore() {
    if (!repository || !patientId || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const nextBatch = await fetchBatch(submissions.length);
      setSubmissions((prev) => [...prev, ...nextBatch]);
      setHasMore(nextBatch.length === 10);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : 'Error al cargar más evaluaciones del historial.',
      );
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <Screen mascotPose="resumen" title="Historial de evaluaciones">
      <BodyText>Tus evaluaciones guardadas en este teléfono.</BodyText>

      {historyError ? (
        <InfoCard>
          <EmptyState
            icon="alert-circle"
            title="Error al consultar historial"
            description={historyError}
          />
          <View style={{ marginTop: theme.spacing.sm }}>
            <VisualButton
              label="Reintentar consulta"
              onPress={() => setHistoryAttempt((a) => a + 1)}
            />
          </View>
        </InfoCard>
      ) : null}

      {loadingInitial ? (
        <InfoCard>
          <StatusPill>Consultando historial…</StatusPill>
          <BodyText>Cargando evaluaciones previas registradas en este dispositivo…</BodyText>
        </InfoCard>
      ) : null}

      {!loadingInitial && !historyError && submissions.length === 0 ? (
        <InfoCard>
          <EmptyState
            icon="clipboard"
            title="Sin evaluaciones confirmadas"
            description="Las evaluaciones que completes y confirmes se listarán aquí."
          />
        </InfoCard>
      ) : null}

      {submissions.map((sub) => (
        <InfoCard key={sub.id}>
          <View style={styles.cardHeader}>
            <Feather name="check-circle" size={24} color={appTheme.colors.primary} />
            <View style={styles.cardHeaderCopy}>
              <Text style={styles.cardTitle}>{sub.titulo}</Text>
              <BodyText>
                Versión {sub.version} · Confirmado: {formatDate(sub.fecha_confirmacion)}
              </BodyText>
            </View>
          </View>

          <View style={styles.pillRow}>
            <StatusPill>{clinicalStatusLabel(sub.estado_envio)}</StatusPill>
          </View>

          <VisualButton
            label="Ver respuestas"
            secondary
            onPress={() => router.push(`/formulario/entrega?id=${encodeURIComponent(sub.id)}`)}
          />
        </InfoCard>
      ))}

      {hasMore ? (
        <View style={styles.actions}>
          <VisualButton
            label={loadingMore ? 'Cargando evaluaciones…' : 'Cargar evaluaciones anteriores'}
            secondary
            disabled={loadingMore}
            onPress={handleLoadMore}
          />
        </View>
      ) : null}
    </Screen>
  );
}

export function MedicalFormSubmissionDetailScreen() {
  const dataRevision = useContext(FormsRevisionContext);
  const { theme: appTheme } = useAppTheme();
  const styles = createStyles(appTheme.colors);
  const { repository, patientId } = useLocalData();
  const { id } = useLocalSearchParams<{ id?: string }>();

  const [submission, setSubmission] = useState<FormSubmissionDetail | null>(null);
  const [formDef, setFormDef] = useState<FullFormDefinition | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!repository || !patientId || !id) return;
    let mounted = true;

    async function load() {
      setLoading(true);
      const sub = await repository!.getSubmission(id!);
      if (!mounted) return;
      setSubmission(sub);

      if (sub) {
        const def = await repository!.getFormDefinition(sub.formulario_id, sub.version);
        if (!mounted) return;
        setFormDef(def);
      }
      setLoading(false);
    }

    void load();
    return () => {
      mounted = false;
    };
  }, [repository, patientId, id, dataRevision]);

  const medicalForm = useMemo(() => (formDef ? toMedicalFormDefinition(formDef) : null), [formDef]);

  const visibleQuestions = useMemo(() => {
    if (!formDef || !submission || !medicalForm) return [];
    const visibleIds = computeVisibleQuestions(
      formDef.preguntas.map((q) => ({
        preguntaId: q.pregunta_id,
        configuracion: q.configuracion as QuestionConfiguration,
      })),
      submission.respuestas,
    );
    return medicalForm.preguntas.filter(
      (q) =>
        visibleIds.has(q.id) ||
        (submission.respuestas[q.id] !== undefined && submission.respuestas[q.id] !== ''),
    );
  }, [formDef, medicalForm, submission]);

  if (loading) {
    return (
      <Screen title="Detalle de evaluación">
        <InfoCard>
          <BodyText>Cargando respuestas registradas…</BodyText>
        </InfoCard>
      </Screen>
    );
  }

  if (!submission || !formDef || !medicalForm) {
    return (
      <Screen mascotPose="apoyo" title="Evaluación no encontrada">
        <EmptyState
          icon="alert-circle"
          title="Registro no disponible"
          description="No se encontró la entrega solicitada para este paciente."
        />
      </Screen>
    );
  }

  return (
    <Screen mascotPose="confirmacion" title={`Entrega: ${submission.titulo}`}>
      <InfoCard>
        <StatusPill>{clinicalStatusLabel(submission.estado_envio)}</StatusPill>
        <DetailRow
          label="Fecha de confirmación"
          value={formatDate(submission.fecha_confirmacion)}
        />
        {submission.fecha_seguimiento ? (
          <DetailRow
            label="Fecha de seguimiento"
            value={formatDate(submission.fecha_seguimiento)}
          />
        ) : null}
        {submission.ventana_desde ? (
          <DetailRow label="Ventana evaluada" value="Últimas 24 horas" />
        ) : null}
      </InfoCard>

      <SectionTitle>Respuestas registradas</SectionTitle>

      {visibleQuestions.length === 0 ? (
        <InfoCard>
          <BodyText>No hay respuestas registradas en esta entrega.</BodyText>
        </InfoCard>
      ) : (
        visibleQuestions.map((q, idx) => {
          const val = submission.respuestas[q.id];
          const qDef = formDef.preguntas.find((p) => p.pregunta_id === q.id);
          const formatted = formatFormAnswer(
            {
              tipo: q.tipo,
              obligatoria: q.requerida ?? (qDef ? qDef.requerida === 1 : false),
              configuracion: qDef?.configuracion as QuestionConfiguration | undefined,
              opciones: q.opciones,
            },
            val,
          );

          return (
            <InfoCard key={q.id}>
              <Text style={styles.questionNumber}>
                Pregunta {idx + 1} de {visibleQuestions.length}
              </Text>
              <Text style={styles.questionTitle}>{q.pregunta}</Text>
              <View style={styles.answerBlock}>
                <Text style={styles.answerLabel}>Tu respuesta:</Text>
                {formatted.items && formatted.items.length > 0 ? (
                  <View style={styles.answerList}>
                    {formatted.items.map((item, itemIdx) => (
                      <View key={itemIdx} style={styles.answerListItem}>
                        <Text style={styles.answerBullet}>•</Text>
                        <Text style={[styles.answerValueText, styles.answerListText]}>{item}</Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text
                    style={[
                      styles.answerValueText,
                      formatted.isUnanswered && styles.answerUnanswered,
                    ]}
                  >
                    {formatted.text}
                  </Text>
                )}
                {formatted.scaleContext ? (
                  <Text style={styles.scaleContextText}>{formatted.scaleContext}</Text>
                ) : null}
              </View>
            </InfoCard>
          );
        })
      )}

      <View style={styles.secondaryMetaCard}>
        <Text style={styles.secondaryMetaText}>Versión del cuestionario: {submission.version}</Text>
      </View>

      <View style={styles.actions}>
        <VisualButton
          label="Volver al historial"
          onPress={() => router.replace('/formulario/historial')}
        />
      </View>
    </Screen>
  );
}

function createStyles(colors: ReturnType<typeof useAppTheme>['theme']['colors']) {
  return StyleSheet.create({
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.md,
      marginBottom: theme.spacing.xs,
    },
    cardHeaderCopy: { flex: 1, gap: 2 },
    cardTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
    pillRow: { marginVertical: theme.spacing.xs },
    questionNumber: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.primary,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
    },
    questionTitle: {
      fontSize: 16,
      fontWeight: '600',
      color: colors.text,
      marginVertical: theme.spacing.xs,
    },
    actions: {
      gap: theme.spacing.sm,
      marginTop: theme.spacing.sm,
      marginBottom: theme.spacing.lg,
    },
    answerBlock: {
      marginTop: theme.spacing.xs,
      paddingTop: theme.spacing.xs,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      gap: 4,
    },
    answerLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.secondary,
    },
    answerValueText: {
      fontSize: 15,
      fontWeight: '600',
      color: colors.text,
      textAlign: 'left',
      lineHeight: 22,
    },
    answerUnanswered: {
      fontWeight: '400',
      color: colors.secondary,
      fontStyle: 'italic',
    },
    answerList: {
      gap: 6,
      marginTop: 2,
    },
    answerListItem: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: theme.spacing.xs,
    },
    answerListText: {
      flex: 1,
      minWidth: 0,
    },
    answerBullet: {
      fontSize: 15,
      lineHeight: 22,
      color: colors.primary,
      fontWeight: '700',
    },
    scaleContextText: {
      fontSize: 12,
      color: colors.secondary,
      marginTop: 2,
    },
    secondaryMetaCard: {
      marginTop: theme.spacing.xs,
      padding: theme.spacing.sm,
      borderRadius: theme.radius.sm,
      backgroundColor: colors.mutedSurface,
      alignItems: 'center',
    },
    secondaryMetaText: {
      fontSize: 12,
      color: colors.secondary,
    },
  });
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, View, type ScrollView } from 'react-native';
import * as Crypto from 'expo-crypto';
import { Screen } from '../../components/Screen';
import {
  BodyText,
  ChoiceChip,
  InfoCard,
  SectionTitle,
  StatusPill,
  VisualButton,
  VisualField,
} from '../../components/Visual';
import { useLocalData } from '../../providers/LocalDataProvider';
import { useProfileIdentity } from '../profile/IdentityProfileScreens';
import { getCivilPartsInTimeZone } from '../../services/reminders/reminder-status';
import type { UkonsGrade } from './ukons/ukons-definition';
import {
  evaluateUkons,
  TEMPERATURE_MAX,
  TEMPERATURE_MIN,
  type UkonsInput,
  type UkonsOutcome,
  type UkonsResult,
  type YesNoUnknown,
} from './ukons/ukons-engine';
import {
  patientOptionText,
  UKONS_ATTRIBUTION,
  UKONS_MASKED_FEVER_TEXT,
  UKONS_NEUTROPENIA_TEXT,
  UKONS_OUTCOME_TEXT,
  UKONS_PATIENT_PROBLEMS,
} from './ukons/ukons-patient';
import { createUkonsRepository, type UkonsHistoryItem } from './ukons/ukons-repository';

type Step = 'intro' | 'basics' | 'problems' | 'grades' | 'result';
const COLOR_LABEL = { G: 'Verde', A: 'Ámbar', R: 'Rojo' } as const;
const OUTCOME_PILL: Record<UkonsOutcome, string> = {
  emergency: 'Urgencia · SAMU 131',
  red: 'Rojo · evaluación lo antes posible',
  amber: 'Ámbar · contacto en 24 horas',
  green: 'Verde · autocuidado',
};
const YES_NO_UNKNOWN = [
  ['yes', 'Sí'],
  ['no', 'No'],
  ['unknown', 'No sé'],
] as const;

/** Temperatura escrita por la persona: 36, 36,5 o 36.5. Devuelve null si no es un número válido. */
export function parseTemperature(text: string): number | null {
  const value = text.trim().replace(',', '.');
  if (!/^\d{2}(\.\d)?$/.test(value)) return null;
  const n = Number(value);
  return n >= TEMPERATURE_MIN && n <= TEMPERATURE_MAX ? n : null;
}

function civil(iso: string) {
  const p = getCivilPartsInTimeZone(iso, 'America/Santiago');
  return `${String(p.day).padStart(2, '0')}-${String(p.month).padStart(2, '0')}-${p.year} ${p.hourMinute}`;
}

/**
 * Lo que respondió el paciente sobre la fiebre. Con tratamiento, el malestar general basta para dar
 * rojo: se nombra para que una temperatura normal no parezca el motivo.
 */
function feverReason(temperature: number | null, unwell: YesNoUnknown | null): string {
  if (temperature === null)
    return unwell === 'unknown'
      ? 'Sin temperatura medida y sin saber si hay malestar general'
      : 'Malestar general sin temperatura medida';
  const measured = `Temperatura ${String(temperature).replace('.', ',')} °C`;
  return unwell === 'yes' ? `${measured} y malestar general` : measured;
}

/** Al cambiar de paciente o de entorno, la evaluación en curso se descarta por completo. */
export function TriageScreen() {
  const { patientId, clinicalStore } = useLocalData();
  return <UkonsTriage key={`${patientId}:${clinicalStore?.scope.environment ?? ''}`} />;
}

function UkonsTriage() {
  const {
    database,
    patientId,
    clinicalStore,
    runSave,
    isClosing,
    repository: records,
  } = useLocalData();
  const { identity } = useProfileIdentity();
  const repository = useMemo(
    () =>
      database && patientId && clinicalStore?.scope.environment
        ? createUkonsRepository(database, {
            patientId,
            environment: clinicalStore.scope.environment,
          })
        : null,
    [database, patientId, clinicalStore?.scope.environment],
  );
  const [step, setStep] = useState<Step>('intro');
  const [temperatureText, setTemperatureText] = useState('');
  const [prefilledAt, setPrefilledAt] = useState<string | null>(null);
  const [noThermometer, setNoThermometer] = useState(false);
  const [tsac, setTsac] = useState<YesNoUnknown | null>(identity?.treatment ? 'yes' : null);
  const [immunotherapy, setImmunotherapy] = useState<YesNoUnknown | null>(null);
  const [unwell, setUnwell] = useState<YesNoUnknown | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [grades, setGrades] = useState<Record<string, UkonsGrade>>({});
  const [diarrheaPersists, setDiarrheaPersists] = useState<YesNoUnknown | null>(null);
  const [vitals, setVitals] = useState<{
    at: string;
    sat: number | null;
    pulse: number | null;
    sys: number | null;
    dia: number | null;
  } | null>(null);
  const [saved, setSaved] = useState<UkonsResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<UkonsHistoryItem[] | null>(null);
  const identityRef = useRef(Crypto.randomUUID());
  const previous = useRef<string | null>(null);

  // «recibe tratamiento» viene marcado si la ficha tiene un tratamiento activo (se puede corregir).
  const hasTreatment = Boolean(identity?.treatment);
  useEffect(() => {
    if (hasTreatment) setTsac((old) => old ?? 'yes');
  }, [hasTreatment]);
  // Si hay una temperatura anotada hace menos de 1 hora, se sugiere. Los demás signos
  // vitales solo se muestran como referencia en el resultado.
  useEffect(() => {
    let live = true;
    void records
      ?.latestVital?.()
      .then((v) => {
        if (!live || !v) return;
        setVitals({
          at: v.fecha_registro,
          sat: v.saturacion_o2 ?? null,
          pulse: v.pulso ?? null,
          sys: v.presion_sistolica ?? null,
          dia: v.presion_diastolica ?? null,
        });
        const age = Date.now() - Date.parse(v.fecha_registro);
        if (v.temperatura != null && age >= 0 && age <= 3600000) {
          setTemperatureText(String(v.temperatura).replace('.', ','));
          setPrefilledAt(v.fecha_registro);
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [records]);

  const temperature = noThermometer ? null : parseTemperature(temperatureText);
  const onTsac = tsac !== 'no';
  const input: UkonsInput | null = useMemo(() => {
    if (tsac === null || immunotherapy === null) return null;
    if (!noThermometer && temperature === null) return null;
    if (onTsac && unwell === null) return null;
    const chosen = Object.fromEntries(
      selected.filter((id) => grades[id]).map((id) => [id, grades[id]!]),
    );
    return {
      tsac: onTsac,
      immunotherapy,
      temperature,
      unwell: unwell ?? 'no',
      grades: chosen,
      diarrheaPersists: diarrheaPersists === 'yes',
    };
  }, [
    tsac,
    immunotherapy,
    noThermometer,
    temperature,
    onTsac,
    unwell,
    selected,
    grades,
    diarrheaPersists,
  ]);
  const live = useMemo(() => (input ? evaluateUkons(input) : null), [input]);
  // Todos los pasos usan el mismo ScrollView. Al cambiar de paso
  // se vuelve arriba (primero el título y el aviso), y si aparece una urgencia se sube hasta ella.
  const scrollRef = useRef<ScrollView | null>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [step]);
  const emergencyNow = live?.outcome === 'emergency' && step === 'grades';
  useEffect(() => {
    if (emergencyNow) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [emergencyNow]);
  const allGraded = selected.every((id) => grades[id]);
  const needsDiarrheaAnswer = grades.diarrea === 2 && diarrheaPersists === null;

  const edited = useCallback(() => {
    setSaved(null);
    setError(null);
    identityRef.current = Crypto.randomUUID();
  }, []);

  async function call(url: string) {
    try {
      await Linking.openURL(url);
    } catch {
      setError('No se pudo abrir el marcador. Usa otro teléfono o pide ayuda a alguien cerca.');
    }
  }
  async function showResult() {
    if (!input) return;
    setStep('result');
    if (!repository || saved || isClosing) return;
    const id = identityRef.current;
    setBusy(true);
    try {
      const result = await runSave(() =>
        repository.save(id, input, new Date().toISOString(), previous.current),
      );
      previous.current = id;
      setSaved(result ?? evaluateUkons(input));
    } catch {
      setError('No se pudo guardar esta evaluación en el teléfono. El resultado sigue visible.');
    } finally {
      setBusy(false);
    }
  }
  async function loadHistory() {
    if (!repository || busy) return;
    setBusy(true);
    try {
      setHistory(await repository.history());
    } catch {
      setError('No se pudo leer el historial. Tus evaluaciones siguen guardadas.');
    } finally {
      setBusy(false);
    }
  }
  function restart() {
    setStep('basics');
    setSelected([]);
    setGrades({});
    setDiarrheaPersists(null);
    previous.current = null;
    edited();
  }

  const header = (
    <View style={{ marginBottom: 8, alignItems: 'flex-start', gap: 6 }}>
      <StatusPill>Orientación de síntomas · UKONS</StatusPill>
      {/* Aviso visible en todas las pantallas de la orientación. */}
      <BodyText style={{ fontSize: 14 }}>
        Orientación de apoyo: no entrega diagnósticos y no reemplaza la atención de tu equipo de
        salud. La app no avisa a ningún profesional.
      </BodyText>
    </View>
  );
  const attribution = <BodyText style={{ fontSize: 13 }}>{UKONS_ATTRIBUTION}</BodyText>;
  const contacts = (
    <InfoCard>
      <SectionTitle>Contactos de ayuda</SectionTitle>
      <BodyText>SAMU: 131. Salud Responde: 600 360 7777, todos los días a toda hora.</BodyText>
      <VisualButton label="Llamar al SAMU 131" onPress={() => void call('tel:131')} />
      <VisualButton
        label="Llamar a Salud Responde"
        secondary
        onPress={() => void call('tel:6003607777')}
      />
      <BodyText style={{ fontSize: 13 }}>
        Los botones abren el marcador; la app no confirma que se haya hecho la llamada.
      </BodyText>
    </InfoCard>
  );
  const emergencyBanner =
    live?.outcome === 'emergency' && step !== 'result' ? (
      // TalkBack anuncia el aviso apenas aparece, aunque el foco esté en otra opción.
      <View testID="ukons-urgencia-anuncio" accessibilityLiveRegion="assertive">
        <InfoCard testID="ukons-urgencia">
          <StatusPill variant="danger">Urgencia</StatusPill>
          <SectionTitle>{UKONS_OUTCOME_TEXT.emergency.title}</SectionTitle>
          <BodyText>{UKONS_OUTCOME_TEXT.emergency.message}</BodyText>
          <VisualButton label="Llamar al SAMU 131" onPress={() => void call('tel:131')} />
        </InfoCard>
      </View>
    ) : null;
  const chips = (
    question: string,
    value: YesNoUnknown | null,
    set: (v: YesNoUnknown) => void,
    options: readonly (readonly [YesNoUnknown, string])[] = YES_NO_UNKNOWN,
  ) => (
    <View style={{ gap: 6 }}>
      <BodyText>{question}</BodyText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {options.map(([v, label]) => (
          <ChoiceChip
            key={v}
            label={label}
            accessibilityLabel={`${label}: ${question}`}
            selected={value === v}
            onPress={() => {
              edited();
              set(v);
            }}
          />
        ))}
      </View>
    </View>
  );

  if (step === 'intro')
    return (
      <Screen scrollRef={scrollRef} title="Orientación de síntomas" mascotPose="resumen">
        {header}
        <InfoCard>
          <SectionTitle>¿Cómo te sientes?</SectionTitle>
          <BodyText>
            Te preguntaremos tu temperatura y qué síntomas tienes. Al final te diremos qué hacer:
            cuidarte en casa, contactar a tu equipo hoy, que te evalúen lo antes posible o llamar al
            SAMU 131.
          </BodyText>
          <BodyText>
            Si en este momento te falta mucho el aire, tienes dolor en el pecho, un sangrado que no
            se detiene o alguien no despierta, llama ya al SAMU 131.
          </BodyText>
          <VisualButton label="Comenzar" disabled={isClosing} onPress={() => setStep('basics')} />
        </InfoCard>
        <SectionTitle>Mis evaluaciones anteriores</SectionTitle>
        {history === null ? (
          <VisualButton
            label="Ver mis evaluaciones anteriores"
            secondary
            disabled={busy || !repository}
            onPress={() => void loadHistory()}
          />
        ) : history.length === 0 ? (
          <BodyText>Aún no hay evaluaciones guardadas en este teléfono.</BodyText>
        ) : (
          history.map((h) => (
            <InfoCard key={h.id}>
              <StatusPill
                variant={h.outcome === 'green' || h.outcome === 'amber' ? 'default' : 'danger'}
              >
                {OUTCOME_PILL[h.outcome]}
              </StatusPill>
              <BodyText>{`${civil(h.createdAt)} hrs · ${UKONS_OUTCOME_TEXT[h.outcome].title}`}</BodyText>
            </InfoCard>
          ))
        )}
        {contacts}
        {attribution}
        {error ? <BodyText>{error}</BodyText> : null}
      </Screen>
    );

  if (step === 'basics') {
    const temperatureError =
      !noThermometer && temperatureText.trim() && temperature === null
        ? 'Escribe la temperatura con un decimal como máximo, entre 30,0 y 45,0 °C.'
        : undefined;
    return (
      <Screen scrollRef={scrollRef} title="Tu temperatura y tratamiento" mascotPose="resumen">
        {header}
        <InfoCard>
          <SectionTitle>Temperatura</SectionTitle>
          <VisualField
            label="Temperatura medida ahora (°C)"
            value={noThermometer ? '' : temperatureText}
            editable={!noThermometer}
            keyboardType="decimal-pad"
            placeholder="Ej.: 36,8"
            maxLength={4}
            helperText={
              prefilledAt
                ? `Usamos tu temperatura registrada el ${civil(prefilledAt)} hrs. Si te la volviste a medir, cámbiala.`
                : undefined
            }
            errorText={temperatureError}
            onChangeText={(v) => {
              edited();
              setPrefilledAt(null);
              setTemperatureText(v);
            }}
          />
          <ChoiceChip
            label="No puedo medirla ahora"
            selected={noThermometer}
            onPress={() => {
              edited();
              setNoThermometer((v) => !v);
            }}
          />
          {onTsac ? <BodyText style={{ fontSize: 14 }}>{UKONS_MASKED_FEVER_TEXT}</BodyText> : null}
        </InfoCard>
        <InfoCard>
          {chips(
            '¿Estás recibiendo quimioterapia u otro tratamiento contra el cáncer, o lo recibiste en las últimas 8 semanas?',
            tsac,
            setTsac,
          )}
          {chips(
            '¿Recibes o has recibido inmunoterapia (por ejemplo, pembrolizumab o nivolumab)?',
            immunotherapy,
            setImmunotherapy,
          )}
          {onTsac
            ? chips(
                '¿Tienes malestar general, escalofríos o te sientes como si te fueras a enfermar?',
                unwell,
                setUnwell,
              )
            : null}
        </InfoCard>
        {emergencyBanner}
        <VisualButton label="Continuar" disabled={!input} onPress={() => setStep('problems')} />
        <VisualButton label="Volver" secondary onPress={() => setStep('intro')} />
        {attribution}
      </Screen>
    );
  }

  if (step === 'problems')
    return (
      <Screen scrollRef={scrollRef} title="¿Qué te está pasando?" mascotPose="resumen">
        {header}
        <InfoCard>
          <BodyText>
            Marca todos los problemas que tengas ahora y que sean nuevos o estén peores que lo
            habitual para ti.
          </BodyText>
          <View style={{ gap: 8 }}>
            {UKONS_PATIENT_PROBLEMS.map((p) => (
              <ChoiceChip
                key={p.id}
                label={p.title}
                selected={selected.includes(p.id)}
                onPress={() => {
                  edited();
                  setSelected((old) =>
                    old.includes(p.id) ? old.filter((x) => x !== p.id) : [...old, p.id],
                  );
                  if (selected.includes(p.id))
                    setGrades((old) => {
                      const next = { ...old };
                      delete next[p.id];
                      return next;
                    });
                }}
              />
            ))}
          </View>
        </InfoCard>
        <VisualButton
          label={selected.length ? 'Continuar' : 'No tengo ninguno de estos problemas'}
          onPress={() => (selected.length ? setStep('grades') : void showResult())}
        />
        <VisualButton label="Volver" secondary onPress={() => setStep('basics')} />
        {attribution}
      </Screen>
    );

  if (step === 'grades')
    return (
      <Screen scrollRef={scrollRef} title="¿Cuánto te afecta?" mascotPose="resumen">
        {header}
        {emergencyBanner}
        {UKONS_PATIENT_PROBLEMS.filter((p) => selected.includes(p.id)).map((p) => (
          <InfoCard key={p.id}>
            <SectionTitle>{p.title}</SectionTitle>
            {p.hint ? <BodyText style={{ fontSize: 14 }}>{p.hint}</BodyText> : null}
            <BodyText>Elige la opción que mejor te describe:</BodyText>
            <View style={{ gap: 8 }}>
              {p.options.map((o) => (
                <ChoiceChip
                  key={o.grade}
                  label={o.text}
                  accessibilityLabel={`${p.title}: ${o.text}`}
                  selected={grades[p.id] === o.grade}
                  onPress={() => {
                    edited();
                    setGrades((old) => ({ ...old, [p.id]: o.grade }));
                  }}
                />
              ))}
            </View>
            {p.id === 'diarrea' && grades.diarrea === 2
              ? chips(
                  '¿La diarrea sigue después de tomar el antidiarreico que te indicó tu equipo?',
                  diarrheaPersists,
                  setDiarrheaPersists,
                  [
                    ['yes', 'Sí, sigue'],
                    ['no', 'No'],
                    ['unknown', 'No me indicaron uno'],
                  ],
                )
              : null}
          </InfoCard>
        ))}
        <VisualButton
          label="Ver qué hacer"
          disabled={!allGraded || needsDiarrheaAnswer || busy}
          onPress={() => void showResult()}
        />
        <VisualButton label="Volver" secondary onPress={() => setStep('problems')} />
        {attribution}
      </Screen>
    );

  const result = saved ?? live;
  if (!result) return null;
  const text = UKONS_OUTCOME_TEXT[result.outcome];
  const neutropenia = result.findings.some((f) => f.note === 'neutropenia');
  return (
    <Screen scrollRef={scrollRef} title="Qué hacer ahora" mascotPose="resumen">
      {header}
      <InfoCard testID="ukons-resultado">
        <StatusPill
          variant={result.outcome === 'green' || result.outcome === 'amber' ? 'default' : 'danger'}
        >
          {OUTCOME_PILL[result.outcome]}
        </StatusPill>
        <SectionTitle>{text.title}</SectionTitle>
        <BodyText>{text.message}</BodyText>
        {neutropenia ? <BodyText>{UKONS_NEUTROPENIA_TEXT}</BodyText> : null}
        {result.outcome === 'emergency' || result.outcome === 'red' ? (
          <VisualButton label="Llamar al SAMU 131" onPress={() => void call('tel:131')} />
        ) : null}
        {result.temperatureMissing ? (
          <BodyText>Mídete la temperatura apenas puedas y vuelve a hacer esta evaluación.</BodyText>
        ) : null}
        <BodyText style={{ fontSize: 14 }}>
          {busy
            ? 'Guardando en este teléfono…'
            : saved
              ? 'Evaluación guardada en este teléfono.'
              : ''}
        </BodyText>
      </InfoCard>
      {result.findings.length ? (
        <InfoCard>
          <SectionTitle>Lo que indicaste</SectionTitle>
          {result.findings.map((f) => (
            <BodyText key={f.problem}>
              {`${COLOR_LABEL[f.color]} · ${
                f.problem.startsWith('fiebre')
                  ? feverReason(temperature, f.problem === 'fiebre_con_tsac' ? unwell : null)
                  : `${UKONS_PATIENT_PROBLEMS.find((p) => p.id === f.problem)?.title}: ${patientOptionText(f.problem, f.grade)}`
              }${f.note === 'immunotherapy' ? ' (sube a rojo por la inmunoterapia)' : f.note === 'antidiarrheal' ? ' (sube a rojo porque sigue tras el antidiarreico)' : ''}`}
            </BodyText>
          ))}
        </InfoCard>
      ) : null}
      {vitals ? (
        <InfoCard>
          <SectionTitle>Tus últimos signos vitales</SectionTitle>
          <BodyText>
            {`Registrados el ${civil(vitals.at)} hrs: ${
              [
                vitals.sat != null ? `saturación ${vitals.sat} %` : null,
                vitals.pulse != null ? `pulso ${vitals.pulse} por minuto` : null,
                vitals.sys != null && vitals.dia != null
                  ? `presión ${vitals.sys}/${vitals.dia} mmHg`
                  : null,
              ]
                .filter(Boolean)
                .join(', ') || 'sin saturación, pulso ni presión'
            }.`}
          </BodyText>
          <BodyText style={{ fontSize: 14 }}>
            Se muestran como referencia para tu equipo; no cambian este resultado.
          </BodyText>
        </InfoCard>
      ) : null}
      {contacts}
      <VisualButton
        label="Revisar mis respuestas"
        secondary
        onPress={() => setStep(selected.length ? 'grades' : 'problems')}
      />
      <VisualButton label="Hacer otra evaluación" secondary onPress={restart} />
      {attribution}
      {error ? <BodyText>{error}</BodyText> : null}
    </Screen>
  );
}

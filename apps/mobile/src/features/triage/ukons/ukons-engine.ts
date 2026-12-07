import {
  UKONS_DEFINITION,
  UKONS_PROBLEMS,
  ukonsProblem,
  type UkonsColor,
  type UkonsGrade,
} from './ukons-definition';

/**
 * Reglas de la UKONS Triage Tool v3, sin cambios:
 * - todo verde = autocuidado; 1 ámbar = revisión dentro de 24 h; 2 o más ámbar = rojo;
 *   rojo = evaluación presencial lo antes posible; celda «999» = urgencia (en Chile, SAMU 131).
 * - Fiebre CON TSAC: ≥ 37,5 °C, < 36,0 °C o malestar general = rojo (vía de neutropenia).
 * - Fiebre SIN TSAC: 36,0–37,4 verde; < 36,0 o > 37,4 hasta 38,0 ámbar (37,5 exacto: ámbar, D6);
 *   > 38,0 rojo.
 * - Fatiga y diarrea de grado 2 (ámbar) suben a rojo con inmunoterapia (o si no se sabe: prudencia);
 *   la diarrea también si persiste después del antidiarreico indicado.
 */
export type UkonsOutcome = 'green' | 'amber' | 'red' | 'emergency';
export type YesNoUnknown = 'yes' | 'no' | 'unknown';

export interface UkonsInput {
  /** Recibe tratamiento sistémico anticáncer (o lo recibió en las últimas 6 a 8 semanas). */
  tsac: boolean;
  /** Recibe o ha recibido inhibidores de puntos de control inmunitario. */
  immunotherapy: YesNoUnknown;
  /** Temperatura medida en °C, o null si no se pudo medir. */
  temperature: number | null;
  /** Malestar general (escalofríos, sentirse enfermo). Con TSAC es criterio de fiebre. */
  unwell: YesNoUnknown;
  /** Grado elegido por problema; los que no aparecen se consideran grado 0. */
  grades: Readonly<Record<string, UkonsGrade>>;
  /** La diarrea persiste después del antidiarreico indicado para el esquema. */
  diarrheaPersists?: boolean;
}

export interface UkonsFinding {
  problem: string;
  grade: UkonsGrade;
  color: UkonsColor;
  urgent: boolean;
  /** Motivo de un cambio respecto del color de la celda o de un cálculo por temperatura. */
  note?: 'immunotherapy' | 'antidiarrheal' | 'neutropenia' | 'temperature';
}

export interface UkonsResult {
  definition: typeof UKONS_DEFINITION;
  outcome: UkonsOutcome;
  amberCount: number;
  findings: UkonsFinding[];
  /** Solo hay hallazgos verdes, pero sin temperatura medida: se aconseja medirla. */
  temperatureMissing: boolean;
}

export const TEMPERATURE_MIN = 30;
export const TEMPERATURE_MAX = 45;

function validTemperature(t: number | null) {
  if (t === null) return;
  if (!Number.isFinite(t) || t < TEMPERATURE_MIN || t > TEMPERATURE_MAX)
    throw new Error('Temperatura fuera del rango de registro (30,0 a 45,0 °C).');
  if (Math.abs(t * 10 - Math.round(t * 10)) > 1e-6)
    throw new Error('La temperatura admite un decimal.');
}

/** Grado de fiebre por temperatura en décimas, para no depender de comas flotantes. */
function feverWithTsac(t: number | null, unwell: YesNoUnknown): UkonsFinding | null {
  const tenths = t === null ? null : Math.round(t * 10);
  const abnormal = tenths !== null && (tenths >= 375 || tenths < 360);
  // Sin temperatura y sin saber si hay malestar: prudencia, igual que «hay malestar».
  if (abnormal || unwell === 'yes' || (tenths === null && unwell === 'unknown'))
    return { problem: 'fiebre_con_tsac', grade: 4, color: 'R', urgent: false, note: 'neutropenia' };
  return tenths === null
    ? null
    : { problem: 'fiebre_con_tsac', grade: 0, color: 'G', urgent: false, note: 'temperature' };
}

function feverWithoutTsac(t: number | null): UkonsFinding | null {
  if (t === null) return null;
  const tenths = Math.round(t * 10);
  const grade: UkonsGrade =
    tenths > 400 ? 4 : tenths > 380 ? 3 : tenths < 360 || tenths > 374 ? 2 : 0;
  return {
    problem: 'fiebre_sin_tsac',
    grade,
    color: ukonsProblem('fiebre_sin_tsac').colors[grade],
    urgent: false,
    note: 'temperature',
  };
}

export function evaluateUkons(input: UkonsInput): UkonsResult {
  validTemperature(input.temperature);
  const findings: UkonsFinding[] = [];
  for (const [id, grade] of Object.entries(input.grades)) {
    const problem = ukonsProblem(id);
    if (problem.byTemperature) throw new Error('La fiebre se evalúa con la temperatura.');
    if (![0, 1, 2, 3, 4].includes(grade)) throw new Error('Grado UKONS inválido.');
    if (grade === 0) continue;
    let color = problem.colors[grade];
    let note: UkonsFinding['note'];
    const ici = input.immunotherapy !== 'no';
    if (color === 'A' && grade === 2 && (id === 'fatiga' || id === 'diarrea') && ici) {
      color = 'R';
      note = 'immunotherapy';
    }
    if (color === 'A' && grade === 2 && id === 'diarrea' && input.diarrheaPersists) {
      color = 'R';
      note = note ?? 'antidiarrheal';
    }
    // Sin claves undefined: así lo que se guarda queda escrito siempre de la misma forma.
    findings.push({
      problem: id,
      grade,
      color,
      urgent: problem.urgent.includes(grade),
      ...(note ? { note } : {}),
    });
  }
  const fever = input.tsac
    ? feverWithTsac(input.temperature, input.unwell)
    : feverWithoutTsac(input.temperature);
  if (fever) findings.unshift(fever);
  const amberCount = findings.filter((f) => f.color === 'A').length;
  const outcome: UkonsOutcome = findings.some((f) => f.urgent)
    ? 'emergency'
    : findings.some((f) => f.color === 'R') || amberCount >= 2
      ? 'red'
      : amberCount === 1
        ? 'amber'
        : 'green';
  // Siempre el mismo orden al mostrar y guardar: primero lo más grave, después el orden del póster.
  const weight = (f: UkonsFinding) =>
    f.urgent ? 0 : f.color === 'R' ? 1 : f.color === 'A' ? 2 : 3;
  const row = (f: UkonsFinding) => UKONS_PROBLEMS.findIndex((p) => p.id === f.problem);
  findings.sort((a, b) => weight(a) - weight(b) || row(a) - row(b));
  return {
    definition: UKONS_DEFINITION,
    outcome,
    amberCount,
    findings,
    temperatureMissing: input.temperature === null,
  };
}

/**
 * UKONS Triage Tool, versión 3 (2024), traducida al español para QuimioCare.
 * © P. Jones et al./UKONS. Prototipo académico: no consta una licencia escrita de UKONS.
 *
 * Cada problema tiene grados 0 a 4 y cada grado un color exactamente como en el póster:
 * G verde, A ámbar, R rojo. `urgent` marca las celdas que en el original indican llamar al 999
 * (en Chile, SAMU 131) o acudir de urgencia al Servicio de Urgencia. Los textos son los de la
 * herramienta traducida (para profesionales). La versión para pacientes se agrega en la pantalla.
 * Fiebre CON y SIN tratamiento sistémico anticáncer (TSAC) no se eligen por grado: se calculan
 * con la temperatura (ver ukons-engine.ts).
 */
export type UkonsColor = 'G' | 'A' | 'R';
export type UkonsGrade = 0 | 1 | 2 | 3 | 4;

export const UKONS_DEFINITION = {
  id: 'ukons-triage-v3-es',
  version: '3.0.0-es.1',
  source: 'UKONS Triage Tool, versión 3 (2024). © P. Jones et al./UKONS.',
} as const;

export interface UkonsProblem {
  id: string;
  row: number;
  title: string;
  /** Color de los grados 0 a 4. */
  colors: readonly [UkonsColor, UkonsColor, UkonsColor, UkonsColor, UkonsColor];
  /** Grados cuya celda indica llamar al 999 / acudir de urgencia al Servicio de Urgencia. */
  urgent: readonly UkonsGrade[];
  /** Texto de cada grado 0 a 4 en la herramienta traducida. */
  grades: readonly [string, string, string, string, string];
  /** Se calcula con la temperatura, no se elige por grado. */
  byTemperature?: true;
}

const URG = 'Indicar llamar al 999: evaluación urgente en el Servicio de Urgencia.';

export const UKONS_PROBLEMS: readonly UkonsProblem[] = [
  {
    id: 'disnea',
    row: 1,
    title: 'Disnea (falta de aire)',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [4],
    grades: [
      'Ninguna o sin cambios respecto de lo habitual.',
      'Disnea de inicio reciente con esfuerzo moderado.',
      'Disnea de inicio reciente con esfuerzo mínimo.',
      'Disnea en reposo.',
      'Síntomas que amenazan la vida. ' + URG,
    ],
  },
  {
    id: 'dolor_toracico',
    row: 2,
    title: 'Dolor torácico',
    colors: ['G', 'R', 'R', 'R', 'R'],
    urgent: [1, 2, 3, 4],
    grades: [
      'Ninguno.',
      ...Array<string>(4).fill(
        'Indicar acudir de URGENCIA al Servicio de Urgencia para evaluación médica: 999. Suspender el TSAC oral e intravenoso hasta que lo revise el equipo de oncología o de hematología.',
      ),
    ] as unknown as UkonsProblem['grades'],
  },
  {
    id: 'sangrado',
    row: 3,
    title: 'Sangrado/hematomas',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [2, 3, 4],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Leve, autolimitado, controlado con medidas conservadoras. Localizado: un solo hematoma en una sola zona.',
      ...Array<string>(3).fill(
        'Sangrado que no se autolimita y/o hematomas en varios sitios o uno extenso. ' + URG,
      ),
    ] as unknown as UkonsProblem['grades'],
  },
  {
    id: 'conciencia',
    row: 4,
    title: 'Alteración de conciencia/cognitiva',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [3, 4],
    grades: [
      'Ninguna o sin cambios respecto de lo habitual.',
      'Desorientación leve que no interfiere con las actividades de la vida diaria. Leve disminución del nivel de alerta.',
      'Deterioro cognitivo y/o desorientación moderados que limitan las actividades de la vida diaria.',
      'Deterioro cognitivo grave y/o confusión grave que limita gravemente las actividades de la vida diaria. Nivel de conciencia alterado. ' +
        URG,
      'Consecuencias que amenazan la vida. Pérdida de conciencia/no despierta. ' + URG,
    ],
  },
  {
    id: 'fiebre_con_tsac',
    row: 5,
    title: 'Fiebre CON TSAC',
    byTemperature: true,
    colors: ['G', 'R', 'R', 'R', 'R'],
    urgent: [],
    grades: [
      'Normal: 36,0 a 37,4 °C.',
      ...Array<string>(4).fill(
        'Si la temperatura es de 37,5 °C o más, o menor de 36,0 °C, o hay malestar general: evaluación urgente y revisión clínica. Seguir la vía de neutropenia.',
      ),
    ] as unknown as UkonsProblem['grades'],
  },
  {
    id: 'infeccion',
    row: 6,
    title: 'Infección',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [4],
    grades: [
      'Ninguna.',
      'Signos localizados de infección; por lo demás, buen estado general.',
      'Signos de infección y malestar general.',
      'Signos de infección sintomática grave.',
      'Sepsis que amenaza la vida. ' + URG,
    ],
  },
  {
    id: 'fiebre_sin_tsac',
    row: 7,
    title: 'Fiebre SIN TSAC',
    byTemperature: true,
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Normal: 36,0 a 37,4 °C.',
      'Normal: 36,0 a 37,4 °C.',
      'Menos de 36,0 °C, o más de 37,5 °C hasta 38,0 °C.',
      'Más de 38,0 °C hasta 40,0 °C.',
      'Más de 40,0 °C.',
    ],
  },
  {
    id: 'fatiga',
    row: 8,
    title: 'Fatiga/estado funcional',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Sin cambios respecto de lo habitual.',
      'Fatiga que se alivia con el reposo; limitado en actividades extenuantes, pero camina y puede realizar trabajos livianos.',
      'Fatiga que no se alivia con el reposo; camina y puede cuidarse por sí mismo, pero no puede realizar ninguna actividad laboral. Si recibe o ha recibido inhibidores de puntos de control inmunitario, escalar a ROJO.',
      'Fatiga que no se alivia con el reposo; solo puede cuidarse por sí mismo de forma limitada; pasa más del 50 % de las horas de vigilia en cama o en un sillón.',
      'Totalmente incapacitado. No puede realizar ningún autocuidado. Completamente confinado a la cama o a un sillón.',
    ],
  },
  {
    id: 'ojos',
    row: 9,
    title: 'Problemas oculares',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Síntomas leves que no interfieren con la función.',
      ...Array<string>(3).fill(
        'Síntomas moderados a graves que interfieren con la función y/o cualquier alteración de la visión.',
      ),
    ] as unknown as UkonsProblem['grades'],
  },
  {
    id: 'mucositis',
    row: 10,
    title: 'Mucositis/boca',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguna o sin cambios respecto de lo habitual.',
      'Úlceras indoloras y/o eritema, molestia leve, pero puede comer y beber con normalidad.',
      'Úlceras dolorosas y/o eritema, molestia leve, pero puede comer y beber con normalidad.',
      'Eritema doloroso, dificultad para comer y beber.',
      'Dolor importante, ingesta mínima y/o disminución de la diuresis.',
    ],
  },
  {
    id: 'anorexia',
    row: 11,
    title: 'Anorexia (falta de apetito)',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [4],
    grades: [
      'Ninguna o sin cambios respecto de lo habitual.',
      'Pérdida de apetito sin cambios en los hábitos de alimentación.',
      'Ingesta oral alterada sin pérdida de peso importante ni desnutrición.',
      'Ingesta oral alterada asociada a pérdida de peso importante/desnutrición.',
      'Síntomas que amenazan la vida. ' + URG,
    ],
  },
  {
    id: 'nauseas',
    row: 12,
    title: 'Náuseas',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguna.',
      'Puede comer y beber en cantidad razonable.',
      'Puede comer y beber, pero la ingesta ha disminuido de forma importante.',
      'Sin ingesta significativa.',
      'Sin ingesta significativa.',
    ],
  },
  {
    id: 'vomitos',
    row: 13,
    title: 'Vómitos',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno.',
      '1 a 2 episodios en 24 horas.',
      '3 a 5 episodios en 24 horas.',
      '6 a 10 episodios en 24 horas.',
      'Más de 10 episodios en 24 horas.',
    ],
  },
  {
    id: 'diarrea',
    row: 14,
    title: 'Diarrea',
    colors: ['G', 'A', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Sin cambios respecto de lo habitual.',
      'Aumento de hasta 3 deposiciones al día sobre lo habitual antes del tratamiento, o aumento leve del débito habitual de la ostomía.',
      'Aumento de hasta 4 a 6 episodios al día, aumento moderado del débito habitual de la ostomía, deposiciones nocturnas o cólicos moderados. Si persiste después del antidiarreico indicado o si recibe o ha recibido inhibidores de puntos de control inmunitario, escalar a ROJO.',
      'Aumento de hasta 7 a 9 episodios al día, aumento importante del débito habitual de la ostomía, o incontinencia/cólicos intensos/diarrea con mucosidad o sangre.',
      'Aumento de más de 10 episodios al día o diarrea con abundante sangre.',
    ],
  },
  {
    id: 'estrenimiento',
    row: 15,
    title: 'Estreñimiento',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Leve: sin deposiciones durante 24 horas más de lo habitual antes del tratamiento.',
      'Moderado: sin deposiciones durante 48 horas más de lo habitual antes del tratamiento.',
      'Grave: sin deposiciones durante 72 horas más de lo habitual antes del tratamiento.',
      'Sin deposiciones durante más de 96 horas: considerar íleo paralítico.',
    ],
  },
  {
    id: 'urinario',
    row: 16,
    title: 'Urinario',
    colors: ['G', 'A', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Síntomas leves. Aumento mínimo de la frecuencia, urgencia, disuria o nicturia. Leve disminución de la diuresis.',
      'Síntomas moderados. Aumento moderado de la frecuencia, urgencia, disuria o nicturia. Disminución moderada de la diuresis.',
      'Síntomas graves. Posible obstrucción/retención, incontinencia nueva, hematuria nueva o en aumento, disminución importante de la diuresis.',
      'Diuresis escasa o nula.',
    ],
  },
  {
    id: 'piel',
    row: 17,
    title: 'Piel',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Erupción/cambios en la piel en menos del 10 % de la SCT, con o sin picazón o enrojecimiento, sin dolor.',
      'Erupción/cambios en la piel en el 10 al 30 % de la SCT. Erupción/cambios que limitan las actividades habituales de la vida diaria. Con o sin enrojecimiento doloroso o hinchazón.',
      'Erupción en más del 30 % de la SCT, con o sin síntomas asociados; limita las actividades de autocuidado. Sangrado espontáneo o signos de infección asociada, descamación húmeda, ulceración, ampollas y dolor intenso.',
      'Erupción en más del 30 % de la SCT, con o sin síntomas asociados; limita las actividades de autocuidado. Sangrado espontáneo o signos de infección asociada, descamación húmeda, ulceración, ampollas y dolor intenso.',
    ],
  },
  {
    id: 'dolor',
    row: 18,
    title: 'Dolor',
    colors: ['G', 'G', 'A', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Dolor leve que no interfiere con las actividades diarias.',
      'Dolor moderado que interfiere con las actividades diarias.',
      'Dolor intenso que interfiere con las actividades diarias.',
      'Dolor intenso e incapacitante.',
    ],
  },
  {
    id: 'neurologico',
    row: 19,
    title: 'Neurosensitivo/motor',
    colors: ['G', 'A', 'R', 'R', 'R'],
    urgent: [],
    grades: [
      'Ninguno o sin cambios respecto de lo habitual.',
      'Parestesia leve, debilidad subjetiva. Sin pérdida de función.',
      'Pérdida sensitiva leve o moderada, parestesia moderada, debilidad leve sin pérdida de función.',
      'Pérdida sensitiva, parestesia o debilidad graves que interfieren con la función.',
      'Parálisis.',
    ],
  },
];

export type UkonsProblemId = (typeof UKONS_PROBLEMS)[number]['id'];
export const UKONS_GRADED_PROBLEMS = UKONS_PROBLEMS.filter((p) => !p.byTemperature);
export function ukonsProblem(id: string): UkonsProblem {
  const problem = UKONS_PROBLEMS.find((p) => p.id === id);
  if (!problem) throw new Error('Problema UKONS desconocido.');
  return problem;
}

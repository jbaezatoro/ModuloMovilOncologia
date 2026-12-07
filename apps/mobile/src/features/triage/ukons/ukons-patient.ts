import type { UkonsGrade, UkonsProblemId } from './ukons-definition';
import type { UkonsOutcome } from './ukons-engine';

/**
 * Versión para pacientes de la UKONS Triage Tool v3, aprobada por el enfermero guía.
 * Cada opción corresponde a una celda del póster: se conserva su número de grado y, por lo tanto,
 * su color. Cuando varios grados comparten el mismo texto en el original (por ejemplo, dolor
 * torácico 1 a 4), se ofrece una sola opción con el primer grado de ese tramo. Los números de la
 * herramienta (episodios, días, porcentajes, temperaturas) se mantienen.
 */
export interface UkonsPatientOption {
  grade: Exclude<UkonsGrade, 0>;
  text: string;
}
export interface UkonsPatientProblem {
  id: UkonsProblemId;
  title: string;
  hint?: string;
  options: readonly UkonsPatientOption[];
}

export const UKONS_PATIENT_PROBLEMS: readonly UkonsPatientProblem[] = [
  {
    id: 'disnea',
    title: 'Falta de aire',
    hint: 'Si además tienes dolor o presión en el pecho, marca también «Dolor o presión en el pecho».',
    options: [
      {
        grade: 1,
        text: 'Me falta el aire con esfuerzos moderados (por ejemplo, subir una escalera) y es algo nuevo.',
      },
      {
        grade: 2,
        text: 'Me falta el aire con esfuerzos mínimos (por ejemplo, vestirme o caminar dentro de la casa) y es algo nuevo.',
      },
      { grade: 3, text: 'Me falta el aire estando en reposo.' },
      { grade: 4, text: 'Me ahogo: siento que mi vida corre peligro.' },
    ],
  },
  {
    id: 'dolor_toracico',
    title: 'Dolor o presión en el pecho',
    options: [{ grade: 1, text: 'Tengo dolor u opresión en el pecho.' }],
  },
  {
    id: 'sangrado',
    title: 'Sangrado o moretones',
    options: [
      {
        grade: 1,
        text: 'Sangrado leve que se detiene solo o con medidas simples, como presionar; o un solo moretón en una sola zona.',
      },
      {
        grade: 2,
        text: 'Sangrado que no se detiene, o moretones en varias partes del cuerpo o uno muy grande.',
      },
    ],
  },
  {
    id: 'conciencia',
    title: 'Confusión o somnolencia',
    hint: 'Si estás ayudando a otra persona, responde por lo que observas en ella.',
    options: [
      {
        grade: 1,
        text: 'Algo desorientado o menos alerta de lo normal, pero puede hacer sus actividades diarias.',
      },
      { grade: 2, text: 'Confusión o desorientación moderada que limita sus actividades diarias.' },
      {
        grade: 3,
        text: 'Confusión grave que impide casi todas sus actividades, o le cuesta mantenerse despierto.',
      },
      { grade: 4, text: 'Perdió el conocimiento o no despierta.' },
    ],
  },
  {
    id: 'infeccion',
    title: 'Signos de infección',
    hint: 'Por ejemplo: zona roja, hinchada, caliente o con pus; ardor al orinar; tos con flema; escalofríos o tiritones.',
    options: [
      {
        grade: 1,
        text: 'Tengo signos de infección en una zona, pero por lo demás me siento bien.',
      },
      { grade: 2, text: 'Tengo signos de infección y además me siento mal en general.' },
      { grade: 3, text: 'Tengo signos de infección con síntomas graves.' },
      { grade: 4, text: 'Me siento gravemente enfermo, como si mi vida corriera peligro.' },
    ],
  },
  {
    id: 'fatiga',
    title: 'Cansancio',
    options: [
      {
        grade: 1,
        text: 'Cansancio que mejora al descansar; solo me limita en esfuerzos grandes, pero camino y puedo hacer tareas livianas.',
      },
      {
        grade: 2,
        text: 'Cansancio que no mejora al descansar; camino y me cuido solo, pero no puedo trabajar ni hacer mis tareas habituales.',
      },
      {
        grade: 3,
        text: 'Cansancio que no mejora al descansar; necesito ayuda para cuidarme y paso más de la mitad del día en cama o en un sillón.',
      },
      {
        grade: 4,
        text: 'No puedo cuidarme solo en nada y estoy todo el día en cama o en un sillón.',
      },
    ],
  },
  {
    id: 'ojos',
    title: 'Problemas en los ojos',
    options: [
      { grade: 1, text: 'Molestias leves en los ojos que no me impiden hacer mis cosas.' },
      {
        grade: 2,
        text: 'Molestias en los ojos que me impiden hacer mis cosas, o cualquier cambio en la visión.',
      },
    ],
  },
  {
    id: 'mucositis',
    title: 'Molestias en la boca',
    options: [
      {
        grade: 1,
        text: 'Llagas o enrojecimiento en la boca que no duelen; como y bebo con normalidad.',
      },
      {
        grade: 2,
        text: 'Llagas o enrojecimiento en la boca que duelen, pero como y bebo con normalidad.',
      },
      { grade: 3, text: 'La boca me duele y me cuesta comer y beber.' },
      {
        grade: 4,
        text: 'Dolor fuerte en la boca: casi no como ni bebo, u orino menos de lo habitual.',
      },
    ],
  },
  {
    id: 'anorexia',
    title: 'Falta de apetito',
    options: [
      { grade: 1, text: 'Tengo menos apetito, pero sigo comiendo como siempre.' },
      { grade: 2, text: 'Como menos que antes, pero no he bajado mucho de peso.' },
      { grade: 3, text: 'Como menos que antes y he bajado bastante de peso.' },
      { grade: 4, text: 'Casi no puedo comer ni beber y me siento gravemente mal.' },
    ],
  },
  {
    id: 'nauseas',
    title: 'Náuseas',
    options: [
      { grade: 1, text: 'Tengo náuseas, pero como y bebo una cantidad razonable.' },
      { grade: 2, text: 'Tengo náuseas y como y bebo bastante menos de lo habitual.' },
      { grade: 3, text: 'Por las náuseas casi no como ni bebo.' },
    ],
  },
  {
    id: 'vomitos',
    title: 'Vómitos',
    options: [
      { grade: 1, text: '1 a 2 vómitos en las últimas 24 horas.' },
      { grade: 2, text: '3 a 5 vómitos en las últimas 24 horas.' },
      { grade: 3, text: '6 a 10 vómitos en las últimas 24 horas.' },
      { grade: 4, text: 'Más de 10 vómitos en las últimas 24 horas.' },
    ],
  },
  {
    id: 'diarrea',
    title: 'Diarrea',
    hint: 'Cuenta las deposiciones de más respecto de lo que tenías antes del tratamiento.',
    options: [
      {
        grade: 1,
        text: 'Hasta 3 deposiciones más al día, o un poco más de contenido en la bolsa de ostomía.',
      },
      {
        grade: 2,
        text: '4 a 6 deposiciones más al día, bastante más contenido en la ostomía, deposiciones en la noche o cólicos moderados.',
      },
      {
        grade: 3,
        text: '7 a 9 deposiciones más al día, mucho más contenido en la ostomía, no alcanzo a llegar al baño, cólicos fuertes, o deposiciones con mucosidad o sangre.',
      },
      { grade: 4, text: '10 o más deposiciones más al día, o diarrea con mucha sangre.' },
    ],
  },
  {
    id: 'estrenimiento',
    title: 'Estreñimiento',
    hint: 'Compara con lo que era normal para ti antes del tratamiento.',
    options: [
      { grade: 1, text: 'Llevo 1 día más de lo habitual sin hacer deposiciones.' },
      { grade: 2, text: 'Llevo 2 días más de lo habitual sin hacer deposiciones.' },
      { grade: 3, text: 'Llevo 3 días más de lo habitual sin hacer deposiciones.' },
      { grade: 4, text: 'Llevo más de 4 días sin hacer deposiciones.' },
    ],
  },
  {
    id: 'urinario',
    title: 'Molestias al orinar',
    options: [
      {
        grade: 1,
        text: 'Molestias leves: orino un poco más seguido o con urgencia, ardor, me levanto de noche a orinar, u orino algo menos.',
      },
      {
        grade: 2,
        text: 'Molestias moderadas: orino bastante más seguido o con urgencia, ardor, me levanto varias veces de noche, u orino claramente menos.',
      },
      {
        grade: 3,
        text: 'Molestias graves: no puedo orinar bien o se me retiene, se me escapa la orina (es nuevo), tengo sangre en la orina (nueva o en aumento) u orino mucho menos.',
      },
      { grade: 4, text: 'Casi no orino o no orino nada.' },
    ],
  },
  {
    id: 'piel',
    title: 'Problemas en la piel',
    hint: 'Como referencia, un brazo completo es cerca del 10 % de la piel del cuerpo.',
    options: [
      {
        grade: 1,
        text: 'Erupción o cambios en menos del 10 % de la piel, con o sin picazón o enrojecimiento, sin dolor.',
      },
      {
        grade: 2,
        text: 'Erupción o cambios en el 10 a 30 % de la piel, o que me limitan en mis actividades diarias, con o sin enrojecimiento doloroso o hinchazón.',
      },
      {
        grade: 3,
        text: 'Erupción en más del 30 % de la piel que me impide cuidarme, o con sangrado, pus o signos de infección, piel en carne viva, úlceras, ampollas o dolor intenso.',
      },
    ],
  },
  {
    id: 'dolor',
    title: 'Dolor',
    hint: 'Si el dolor es en el pecho, marca «Dolor o presión en el pecho».',
    options: [
      { grade: 1, text: 'Dolor leve que no me impide hacer mis actividades diarias.' },
      { grade: 2, text: 'Dolor moderado que interfiere con mis actividades diarias.' },
      { grade: 3, text: 'Dolor intenso que interfiere con mis actividades diarias.' },
      { grade: 4, text: 'Dolor intenso que me incapacita.' },
    ],
  },
  {
    id: 'neurologico',
    title: 'Hormigueo, adormecimiento o debilidad',
    options: [
      { grade: 1, text: 'Hormigueo leve o sensación de debilidad, sin perder ninguna función.' },
      {
        grade: 2,
        text: 'Pérdida leve o moderada de sensibilidad, hormigueo moderado o debilidad leve, sin perder ninguna función.',
      },
      {
        grade: 3,
        text: 'Pérdida de sensibilidad, hormigueo o debilidad graves que me impiden hacer cosas, como caminar o tomar objetos.',
      },
      { grade: 4, text: 'No puedo mover una parte del cuerpo (parálisis).' },
    ],
  },
];

/** Qué hacer según el resultado (D2, aprobada): en Chile, SAMU 131 y Salud Responde. */
export const UKONS_OUTCOME_TEXT: Record<UkonsOutcome, { title: string; message: string }> = {
  emergency: {
    title: 'Llama ahora al SAMU 131',
    message:
      'Lo que indicaste necesita atención urgente en un Servicio de Urgencia. Llama al SAMU 131 o pide a alguien que lo haga por ti. No esperes a terminar la evaluación ni a otra medición.',
  },
  red: {
    title: 'Necesitas que te evalúen lo antes posible',
    message:
      'Contacta ahora a tu equipo tratante por el canal que te indicaron. Si no responden, acude a un Servicio de Urgencia e informa que estás en tratamiento contra el cáncer. Si empeoras, llama al SAMU 131.',
  },
  amber: {
    title: 'Contacta a tu equipo tratante hoy',
    message:
      'Necesitas que tu equipo te revise dentro de las próximas 24 horas. Si no puedes comunicarte, llama a Salud Responde (600 360 7777). Si aparece algo nuevo o empeoras, vuelve a hacer esta evaluación o busca atención urgente.',
  },
  green: {
    title: 'Puedes cuidarte en casa',
    message:
      'Sigue las indicaciones de tu equipo tratante. Si aparece algo nuevo o empeoras, vuelve a hacer esta evaluación.',
  },
};

export const UKONS_NEUTROPENIA_TEXT =
  'Con quimioterapia, una temperatura de 37,5 °C o más, menor de 36,0 °C o un malestar general pueden ser señal de una infección grave. Necesitas evaluación urgente.';
export const UKONS_MASKED_FEVER_TEXT =
  'Si tomaste paracetamol u otros analgésicos, corticoides, o estás deshidratado, puedes tener una infección aunque la temperatura sea normal.';
// No consta una licencia escrita de UKONS: la atribución no afirma autorización.
export const UKONS_ATTRIBUTION =
  'Basado en la UKONS Triage Tool v3 (2024) © P. Jones et al./UKONS. Prototipo académico.';

export function patientOptionText(id: string, grade: UkonsGrade): string | null {
  const problem = UKONS_PATIENT_PROBLEMS.find((p) => p.id === id);
  const options = [...(problem?.options ?? [])].sort((a, b) => b.grade - a.grade);
  return options.find((o) => o.grade <= grade)?.text ?? null;
}

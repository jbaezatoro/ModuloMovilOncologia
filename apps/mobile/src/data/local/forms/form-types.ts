export type MedicalFormQuestionType = 'single_choice' | 'multiple_choice' | 'scale_0_10' | 'text';

export const SUPPORTED_QUESTION_TYPES: readonly MedicalFormQuestionType[] = [
  'single_choice',
  'multiple_choice',
  'scale_0_10',
  'text',
] as const;

export type FormAnswerValue = string | number | string[];

export class VersionInmutableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VersionInmutableError';
  }
}

export class TipoPreguntaNoSoportadoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TipoPreguntaNoSoportadoError';
  }
}

export class ConflictoEntregaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictoEntregaError';
  }
}

export class DefinicionIncompatibleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DefinicionIncompatibleError';
  }
}

export class CondicionInvalidaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CondicionInvalidaError';
  }
}

export type FormCondition =
  | { op: 'eq'; questionId: string; value: string }
  | { op: 'in'; questionId: string; values: string[] }
  | { op: 'all'; conditions: FormCondition[] };

export type FormSection = {
  id: string;
  titulo: string;
  orden: number;
  descripcion?: string;
};

export type FormPeriodicity = 'daily' | 'standalone';

export type FormConfiguration = {
  secciones?: FormSection[];
  periodicidad?: FormPeriodicity;
  schemaVersion?: number;
  [key: string]: unknown;
};

export type QuestionConfiguration = {
  sectionId?: string;
  sourceCode?: string;
  visibleWhen?: FormCondition;
  opciones?: MedicalFormChoice[];
  maxLength?: number;
  minEtiqueta?: string;
  maxEtiqueta?: string;
  [key: string]: unknown;
};

export type FormDefinitionRecord = {
  formulario_id: string;
  version: string;
  titulo: string;
  descripcion: string;
  duracion_estimada_min: number;
  configuracion_json: string | null;
  retirado: number;
  obtenido_en: string;
};

export type FormQuestionRecord = {
  formulario_id: string;
  version: string;
  pregunta_id: string;
  texto: string;
  descripcion: string | null;
  tipo: MedicalFormQuestionType;
  orden: number;
  requerida: number;
  configuracion_json: string | null;
  retirado: number;
};

export type FormDraftRecord = {
  paciente_id: string;
  formulario_id: string;
  version: string;
  periodo_clave: string;
  fecha_seguimiento: string | null;
  zona_horaria: string | null;
  iniciado_en: string | null;
  ventana_desde: string | null;
  ventana_hasta: string | null;
  paso_actual: string | null;
  entrega_id: string;
  respuestas_json: string;
  guardado_en: string;
  version_payload: number;
};

export type FormSubmissionRecord = {
  id: string;
  paciente_id: string;
  formulario_id: string;
  version: string;
  respuestas_json: string;
  fecha_confirmacion: string;
  creado_localmente_en: string;
  fecha_seguimiento: string | null;
  zona_horaria: string | null;
  iniciado_en: string | null;
  ventana_desde: string | null;
  ventana_hasta: string | null;
};

export type DailyFormStatus = {
  hasSubmittedToday: boolean;
  hasActiveDraft: boolean;
  hasOlderDraft: boolean;
  activeDraft: FormDraftRecord | null;
  olderDraft: FormDraftRecord | null;
  lastSubmission: FormSubmissionRecord | null;
  todayTrackingDate: string;
};

export type DailyDraftData = {
  formId: string;
  version: string;
  periodoClave: string;
  entregaId: string;
  fechaSeguimiento: string;
  zonaHoraria: string;
  iniciadoEn: string;
  ventanaDesde: string;
  ventanaHasta: string;
  pasoActual: string | null;
  respuestas: Record<string, FormAnswerValue>;
  guardadoEn: string;
};

export type MedicalFormChoice = {
  valor: string;
  etiqueta: string;
  esExcluyente?: boolean;
};

export type MedicalFormBundleQuestion = {
  preguntaId: string;
  texto: string;
  descripcion?: string;
  tipo: string;
  orden: number;
  requerida?: boolean;
  configuracion?: QuestionConfiguration;
};

export type MedicalFormBundleItem = {
  formularioId: string;
  version: string;
  titulo: string;
  descripcion: string;
  duracionEstimadaMin: number;
  configuracion?: FormConfiguration;
  preguntas: MedicalFormBundleQuestion[];
};

export type MedicalFormAssignmentItem = {
  pacienteId: string;
  formularioId: string;
  version: string;
  estado?: 'activa' | 'retirada';
  asignacionOrigenId?: string;
};

export type MedicalFormBundle = {
  formularios?: MedicalFormBundleItem[];
  asignaciones?: MedicalFormAssignmentItem[];
};

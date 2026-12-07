import { computeVisibleQuestions } from '../../../services/forms/form-conditions';
import type {
  FormAnswerValue,
  FormCondition,
  FormQuestionRecord,
  MedicalFormQuestionType,
  QuestionConfiguration,
} from './form-types';

export type ValidatableQuestion = {
  id: string;
  texto?: string;
  tipo: MedicalFormQuestionType;
  requerida?: boolean;
  opciones?: Array<{ valor: string; etiqueta: string; esExcluyente?: boolean }>;
  maxLength?: number;
  visibleWhen?: FormCondition;
  sectionId?: string;
  min?: number;
  max?: number;
  minEtiqueta?: string;
  maxEtiqueta?: string;
};

export type ValidatableForm = {
  id: string;
  titulo?: string;
  preguntas: ValidatableQuestion[];
};

export type AnswerValidationResult = {
  isValid: boolean;
  errors: Record<string, string>;
};

/**
 * Revisa una respuesta según el tipo y la configuración de su pregunta.
 */
export function validateQuestionValue(
  question: ValidatableQuestion,
  value: FormAnswerValue,
): string | null {
  switch (question.tipo) {
    case 'single_choice': {
      if (typeof value !== 'string') {
        return 'El valor debe ser una opción válida.';
      }
      if (question.opciones && question.opciones.length > 0) {
        const validValues = question.opciones.map((o) => o.valor);
        if (!validValues.includes(value)) {
          return 'La opción seleccionada no es válida.';
        }
      }
      return null;
    }

    case 'multiple_choice': {
      if (!Array.isArray(value)) {
        return 'El valor debe ser una lista de opciones.';
      }
      const validOptions = question.opciones ?? [];
      const validValues = validOptions.map((o) => o.valor);

      for (const item of value) {
        if (typeof item !== 'string' || (validValues.length > 0 && !validValues.includes(item))) {
          return 'La opción seleccionada no es válida.';
        }
      }

      // Una opción excluyente (esExcluyente) no puede ir junto a otras
      const exclusiveOptions = validOptions.filter((o) => o.esExcluyente);
      for (const excl of exclusiveOptions) {
        if (value.includes(excl.valor) && value.length > 1) {
          return `La opción «${excl.etiqueta}» no puede combinarse con otras opciones.`;
        }
      }

      // Formularios antiguos: 'ninguna' se trata como excluyente aunque no esté marcada
      if (exclusiveOptions.length === 0 && value.includes('ninguna') && value.length > 1) {
        return 'La opción «Ninguna» no puede combinarse con otras opciones.';
      }

      return null;
    }

    case 'scale_0_10': {
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return 'Debes seleccionar un valor entero en la escala.';
      }
      const min = question.min ?? 0;
      const max = question.max ?? 10;
      if (value < min || value > max) {
        return `El valor debe encontrarse entre ${min} y ${max}.`;
      }
      return null;
    }

    case 'text': {
      if (typeof value !== 'string') {
        return 'El texto ingresado no es válido.';
      }
      if (question.maxLength !== undefined && value.length > question.maxLength) {
        return `El texto no puede superar los ${question.maxLength} caracteres.`;
      }
      return null;
    }

    default:
      return null;
  }
}

/**
 * Revisa todas las respuestas de un formulario clínico:
 * - No acepta respuestas a preguntas que no están en el formulario.
 * - Solo exige las preguntas obligatorias que están visibles.
 * - Con rejectHiddenAnswers, tampoco acepta respuestas a preguntas ocultas.
 * - Cada respuesta debe tener el tipo y los valores correctos.
 */
export function validateFormAnswers(
  form: ValidatableForm,
  answers: Record<string, FormAnswerValue>,
  options?: { rejectHiddenAnswers?: boolean },
): AnswerValidationResult {
  const errors: Record<string, string> = {};
  const validQuestionMap = new Map<string, ValidatableQuestion>();
  for (const q of form.preguntas) {
    validQuestionMap.set(q.id, q);
  }

  // 1. No se aceptan preguntas que no son del formulario
  for (const key of Object.keys(answers)) {
    if (!validQuestionMap.has(key)) {
      errors[key] = `La clave '${key}' no pertenece a la definición de este cuestionario.`;
    }
  }

  // Qué preguntas se ven según lo respondido
  const visibleQuestionIds = computeVisibleQuestions(
    form.preguntas.map((q) => ({
      preguntaId: q.id,
      configuracion: { visibleWhen: q.visibleWhen },
    })),
    answers,
  );

  // 2. Se revisa cada pregunta del formulario
  for (const question of form.preguntas) {
    const isVisible = visibleQuestionIds.has(question.id);
    const value = answers[question.id];
    const isPresent = value !== undefined && value !== null;

    // ¿La respuesta cuenta como vacía para este tipo de pregunta?
    const isBlankText = typeof value === 'string' && value.trim().length === 0;
    const isEmptyArray = Array.isArray(value) && value.length === 0;

    if (!isVisible) {
      if (options?.rejectHiddenAnswers && isPresent && !isBlankText && !isEmptyArray) {
        errors[question.id] =
          `La pregunta '${question.id}' está oculta por sus condiciones y no debe contener respuestas.`;
      }
      continue;
    }

    if (question.requerida) {
      if (!isPresent) {
        errors[question.id] = 'Esta pregunta es obligatoria.';
        continue;
      }
      if (isBlankText && question.tipo === 'text') {
        errors[question.id] = 'Esta pregunta es obligatoria.';
        continue;
      }
      if (isEmptyArray && question.tipo === 'multiple_choice') {
        errors[question.id] = 'Debes seleccionar al menos una opción.';
        continue;
      }
    } else {
      // Opcional y sin responder
      if (!isPresent) {
        continue;
      }
      // Opcional con texto en blanco o sin opciones marcadas
      if (question.tipo === 'text' && isBlankText) {
        continue;
      }
      if (question.tipo === 'multiple_choice' && isEmptyArray) {
        continue;
      }
    }

    // 3. Toda respuesta que venga debe tener el tipo y valores correctos
    const typeError = validateQuestionValue(question, value);
    if (typeError) {
      errors[question.id] = typeError;
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Ordena las respuestas antes de guardarlas: quita las opcionales vacías y ordena las
 * selecciones múltiples.
 */
export function normalizeFormAnswers(
  form: ValidatableForm,
  answers: Record<string, FormAnswerValue>,
  options?: { onlyVisible?: boolean },
): Record<string, FormAnswerValue> {
  const result: Record<string, FormAnswerValue> = {};
  const questionMap = new Map<string, ValidatableQuestion>();
  for (const q of form.preguntas) {
    questionMap.set(q.id, q);
  }

  const visibleQuestionIds = computeVisibleQuestions(
    form.preguntas.map((q) => ({
      preguntaId: q.id,
      configuracion: { visibleWhen: q.visibleWhen },
    })),
    answers,
  );

  for (const [key, value] of Object.entries(answers)) {
    const q = questionMap.get(key);
    if (!q) continue;

    if (options?.onlyVisible && !visibleQuestionIds.has(key)) {
      continue;
    }

    if (value === undefined || value === null) continue;

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length === 0 && !q.requerida) continue;
      result[key] = q.tipo === 'text' ? trimmed : value;
    } else if (Array.isArray(value)) {
      if (value.length === 0 && !q.requerida) continue;
      result[key] = [...value].sort();
    } else {
      result[key] = value;
    }
  }

  return result;
}

/**
 * Convierte las filas de `pregunta_cache` al formato que usa la validación.
 */
export function toValidatableQuestions(questions: FormQuestionRecord[]): ValidatableQuestion[] {
  return questions.map((q) => {
    let configuracion: QuestionConfiguration | null = null;

    if (q.configuracion_json) {
      try {
        configuracion = JSON.parse(q.configuracion_json);
      } catch {
        configuracion = null;
      }
    }

    return {
      id: q.pregunta_id,
      texto: q.texto,
      tipo: q.tipo,
      requerida: q.requerida === 1,
      opciones: configuracion?.opciones,
      maxLength: configuracion?.maxLength,
      visibleWhen: configuracion?.visibleWhen,
      sectionId: configuracion?.sectionId,
      min: typeof configuracion?.min === 'number' ? configuracion.min : undefined,
      max: typeof configuracion?.max === 'number' ? configuracion.max : undefined,
      minEtiqueta: configuracion?.minEtiqueta,
      maxEtiqueta: configuracion?.maxEtiqueta,
    };
  });
}

/**
 * Convierte las filas de `pregunta_cache` y valida las respuestas con ellas.
 */
export function validateFormQuestionsRecords(
  questions: FormQuestionRecord[],
  answers: Record<string, FormAnswerValue>,
): AnswerValidationResult {
  return validateFormAnswers(
    {
      id: questions[0]?.formulario_id ?? '',
      preguntas: toValidatableQuestions(questions),
    },
    answers,
  );
}

/**
 * Ordena las respuestas usando las filas de `pregunta_cache`.
 */
export function normalizeFormQuestionsRecords(
  questions: FormQuestionRecord[],
  answers: Record<string, FormAnswerValue>,
  options?: { onlyVisible?: boolean },
): Record<string, FormAnswerValue> {
  return normalizeFormAnswers(
    {
      id: questions[0]?.formulario_id ?? '',
      preguntas: toValidatableQuestions(questions),
    },
    answers,
    options,
  );
}

/**
 * Dice si dos grupos de respuestas dicen lo mismo. Antes de comparar quita los valores vacíos,
 * recorta los espacios de los textos y ordena las selecciones.
 */
export function areAnswersEqual(
  a: Record<string, unknown> | null | undefined,
  b: Record<string, unknown> | null | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;

  const normalize = (obj: Record<string, unknown>) => {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      const val = obj[key];
      if (val === undefined || val === null) {
        continue;
      }
      if (typeof val === 'string') {
        const trimmed = val.trim();
        if (trimmed.length > 0) {
          result[key] = trimmed;
        }
      } else if (Array.isArray(val)) {
        const filtered = val
          .filter(
            (v) => v !== undefined && v !== null && (typeof v !== 'string' || v.trim().length > 0),
          )
          .map((v) => (typeof v === 'string' ? v.trim() : v))
          .sort();
        if (filtered.length > 0) {
          result[key] = filtered;
        }
      } else {
        result[key] = val;
      }
    }
    return result;
  };

  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}

/**
 * Marca o desmarca una opción de selección múltiple, respetando las excluyentes (esExcluyente):
 * - Al marcar una excluyente, se desmarcan todas las demás.
 * - Al marcar otra opción, se desmarca la excluyente si estaba marcada.
 */
export function toggleMultipleChoiceValue(
  currentValues: string[],
  targetValue: string,
  options?: Array<{ valor: string; etiqueta: string; esExcluyente?: boolean }>,
): string[] {
  const targetOption = options?.find((o) => o.valor === targetValue);
  const isTargetExclusive = targetOption?.esExcluyente ?? targetValue === 'ninguna';

  if (currentValues.includes(targetValue)) {
    return currentValues.filter((v) => v !== targetValue);
  }

  if (isTargetExclusive) {
    return [targetValue];
  }

  const exclusiveValues = new Set(
    (options ?? []).filter((o) => o.esExcluyente || o.valor === 'ninguna').map((o) => o.valor),
  );

  const cleanValues = currentValues.filter((v) => !exclusiveValues.has(v));
  return [...cleanValues, targetValue].sort();
}

import { formatCivilDateDisplay } from '../../services/reminders/reminder-status';

/** Nombres completos de los parámetros que el servidor envía sin tildes. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  numero_ciclos: 'Número de ciclos',
  via_administracion: 'Vía de administración',
  fecha_proximo_ciclo: 'Fecha del próximo ciclo',
};

/** Solo cambia cómo se muestra el tratamiento, los valores del contrato y los datos guardados no cambian. */
export function readableTreatmentText(value: string): string {
  const text = formatCivilDateDisplay(value.replace(/_/g, ' ').replace(/\s+/g, ' ').trim());
  if (!text) return 'Sin registro';
  // Siglas como «mFOLFOX6» empiezan en minúscula a propósito.
  return /^\p{Ll}\p{Lu}/u.test(text)
    ? text
    : text.charAt(0).toLocaleUpperCase('es') + text.slice(1);
}

export function treatmentFieldLabel(name: string): string {
  return FIELD_LABELS[name.trim()] ?? readableTreatmentText(name);
}

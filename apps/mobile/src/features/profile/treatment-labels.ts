/** Solo cambia cómo se muestra el tratamiento, los valores del contrato y los datos guardados no cambian. */
export function readableTreatmentText(value: string): string {
  const text = value.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return text ? text.charAt(0).toLocaleUpperCase('es') + text.slice(1) : 'Sin registro';
}

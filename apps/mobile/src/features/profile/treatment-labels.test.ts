import { expect, it } from 'vitest';
import { readableTreatmentText, treatmentFieldLabel } from './treatment-labels';
it('presents treatment identifiers as words without modifying stored values', () => {
  expect(readableTreatmentText('en_curso')).toBe('En curso');
  expect(readableTreatmentText('tratamiento_adyuvante')).toBe('Tratamiento adyuvante');
  expect(readableTreatmentText(' __peso__actual ')).toBe('Peso actual');
  expect(readableTreatmentText('HER2 positivo')).toBe('HER2 positivo');
});
it('muestra los parámetros del tratamiento con tildes y nombres completos', () => {
  expect(treatmentFieldLabel('numero_ciclos')).toBe('Número de ciclos');
  expect(treatmentFieldLabel('via_administracion')).toBe('Vía de administración');
  expect(treatmentFieldLabel('fecha_proximo_ciclo')).toBe('Fecha del próximo ciclo');
  expect(treatmentFieldLabel('ciclo_actual')).toBe('Ciclo actual');
});
it('conserva la escritura del esquema y muestra las fechas como día-mes-año', () => {
  expect(readableTreatmentText('mFOLFOX6 (oxaliplatino)')).toBe('mFOLFOX6 (oxaliplatino)');
  expect(readableTreatmentText('2026-10-25')).toBe('25-10-2026');
});

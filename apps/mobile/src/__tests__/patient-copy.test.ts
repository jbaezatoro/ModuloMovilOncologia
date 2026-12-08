import { describe, expect, test } from 'vitest';
import { MULTIMEDIA_AND_EDUCATION_COPY, getReportPeriodText } from '../content/patient-copy';

// Palabras técnicas que nunca deben aparecer en un texto que vea el paciente.
const PROHIBITED_TECHNICAL_TERMS = [
  'OAuth',
  'PowerSync',
  'SQLite',
  'SheetJS',
  'FileCipher',
  'lease',
  'HTTP 403',
  'upstream',
  'downstream',
];

describe('patient-copy: textos en lenguaje claro para pacientes', () => {
  test('los textos de videos y podcasts no contienen jerga técnica', () => {
    for (const [key, text] of Object.entries(MULTIMEDIA_AND_EDUCATION_COPY)) {
      for (const term of PROHIBITED_TECHNICAL_TERMS) {
        expect(new RegExp(`\\b${term}\\b`, 'i').test(text), `${key} contiene «${term}»`).toBe(
          false,
        );
      }
    }
  });

  test('getReportPeriodText resuelve textos amigables para períodos de reporte', () => {
    expect(getReportPeriodText(7)).toBe('Últimos 7 días');
    expect(getReportPeriodText(30)).toBe('Últimos 30 días');
    expect(getReportPeriodText(90)).toBe('Últimos 90 días');
  });
});

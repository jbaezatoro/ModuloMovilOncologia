import { describe, expect, it } from 'vitest';

import { isValidCivilDate } from './reminder-date-utils';
import { formatCivilDateDisplay } from './reminder-status';

describe('reminder-date-utils (fechas civiles)', () => {
  it('T-14: valida fechas civiles reales incluyendo años bisiestos y rechaza fechas inexistentes', () => {
    expect(isValidCivilDate('2026-10-16')).toBe(true);
    expect(isValidCivilDate('2028-02-29')).toBe(true); // 2028 es bisiesto
    expect(isValidCivilDate('2026-02-29')).toBe(false); // 2026 no es bisiesto
    expect(isValidCivilDate('2026-02-30')).toBe(false);
    expect(isValidCivilDate('2026-13-01')).toBe(false);
    expect(isValidCivilDate('16-10-2026')).toBe(false);
  });

  it('formatea fechas civiles de inicio y fin sin desplazar días en zona horaria de Chile (America/Santiago)', () => {
    // 2026-10-17 en America/Santiago (UTC-3) no debe convertirse a 16-10-2026, 21:00
    expect(formatCivilDateDisplay('2026-10-17')).toBe('17/10/2026');
    expect(formatCivilDateDisplay('2026-10-01')).toBe('01/10/2026');
    expect(formatCivilDateDisplay('2026-12-31')).toBe('31/12/2026');
    expect(formatCivilDateDisplay('2027-01-01')).toBe('01/01/2027');

    // Las fechas con otro formato se devuelven tal cual
    expect(formatCivilDateDisplay('no-es-fecha')).toBe('no-es-fecha');
  });
});

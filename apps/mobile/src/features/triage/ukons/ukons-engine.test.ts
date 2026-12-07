import { describe, expect, it } from 'vitest';
import { UKONS_GRADED_PROBLEMS, UKONS_PROBLEMS, type UkonsGrade } from './ukons-definition';
import { evaluateUkons, type UkonsInput } from './ukons-engine';

// Matriz del póster A3 de UKONS v3, fila por fila y grados 0 a 4, verificada sobre la traducción.
// Se escribe aparte para no comparar la definición consigo misma.
const POSTER = [
  'GARRR',
  'GRRRR',
  'GARRR',
  'GARRR',
  'GRRRR',
  'GARRR',
  'GGARR',
  'GGARR',
  'GARRR',
  'GGARR',
  'GGARR',
  'GGARR',
  'GGARR',
  'GAARR',
  'GGARR',
  'GAARR',
  'GARRR',
  'GGARR',
  'GARRR',
];
// Celdas que en el original indican llamar al 999 o acudir de urgencia (fila: grados).
const URGENT: Record<number, number[]> = {
  1: [4],
  2: [1, 2, 3, 4],
  3: [2, 3, 4],
  4: [3, 4],
  6: [4],
  11: [4],
};

const base: UkonsInput = {
  tsac: true,
  immunotherapy: 'no',
  temperature: 36.6,
  unwell: 'no',
  grades: {},
};
const run = (over: Partial<UkonsInput>) => evaluateUkons({ ...base, ...over });

describe('Definición UKONS v3', () => {
  it('tiene las 19 filas del póster, en orden, con sus colores y celdas urgentes', () => {
    expect(UKONS_PROBLEMS.map((p) => p.row)).toEqual(Array.from({ length: 19 }, (_, i) => i + 1));
    expect(UKONS_PROBLEMS.map((p) => p.colors.join(''))).toEqual(POSTER);
    for (const p of UKONS_PROBLEMS) expect([...p.urgent]).toEqual(URGENT[p.row] ?? []);
    expect(new Set(UKONS_PROBLEMS.map((p) => p.id)).size).toBe(19);
    expect(UKONS_GRADED_PROBLEMS.map((p) => p.row)).not.toContain(5);
    expect(UKONS_GRADED_PROBLEMS.map((p) => p.row)).not.toContain(7);
  });
});

describe('Motor UKONS: cada celda de los 17 problemas por grado', () => {
  for (const p of UKONS_GRADED_PROBLEMS)
    for (const grade of [0, 1, 2, 3, 4] as UkonsGrade[]) {
      const color = POSTER[p.row - 1]![grade];
      const urgent = (URGENT[p.row] ?? []).includes(grade);
      const expected =
        grade === 0 || color === 'G'
          ? 'green'
          : urgent
            ? 'emergency'
            : color === 'R'
              ? 'red'
              : 'amber';
      it(`fila ${p.row} (${p.title}), grado ${grade} → ${expected}`, () => {
        expect(run({ grades: { [p.id]: grade } }).outcome).toBe(expected);
      });
    }
});

describe('Reglas de combinación', () => {
  it('todo verde → autocuidado', () => {
    const r = run({ grades: { dolor: 1, nauseas: 1, vomitos: 1 } });
    expect(r.outcome).toBe('green');
    expect(r.amberCount).toBe(0);
  });
  it('un ámbar → revisión dentro de 24 h', () => {
    expect(run({ grades: { dolor: 2, nauseas: 1 } })).toMatchObject({
      outcome: 'amber',
      amberCount: 1,
    });
  });
  it('dos ámbar → rojo', () => {
    expect(run({ grades: { dolor: 2, vomitos: 2 } })).toMatchObject({
      outcome: 'red',
      amberCount: 2,
    });
  });
  it('una celda urgente manda sobre todo lo demás', () => {
    expect(run({ grades: { dolor: 3, disnea: 4 } }).outcome).toBe('emergency');
  });
  it('ordena primero lo urgente, luego rojo, ámbar y verde, y en cada nivel el orden del póster', () => {
    const r = run({ grades: { dolor: 1, vomitos: 2, piel: 2, sangrado: 3 } });
    expect(r.findings.map((f) => f.problem)).toEqual([
      'sangrado',
      'piel',
      'vomitos',
      'fiebre_con_tsac',
      'dolor',
    ]);
  });
  it('rechaza un problema desconocido, un grado inválido o elegir la fiebre por grado', () => {
    expect(() => run({ grades: { tos: 1 } as never })).toThrow();
    expect(() => run({ grades: { dolor: 5 } as never })).toThrow();
    expect(() => run({ grades: { fiebre_con_tsac: 2 } })).toThrow();
  });
});

describe('Fiebre CON TSAC (vía de neutropenia)', () => {
  it.each([
    [35.9, 'red'],
    [36.0, 'green'],
    [37.4, 'green'],
    [37.5, 'red'],
    [39.2, 'red'],
  ] as const)('%s °C → %s', (temperature, outcome) => {
    const r = run({ temperature });
    expect(r.outcome).toBe(outcome);
    if (outcome === 'red')
      expect(r.findings[0]).toMatchObject({ problem: 'fiebre_con_tsac', note: 'neutropenia' });
  });
  it('temperatura normal con malestar general → rojo', () => {
    expect(run({ temperature: 36.8, unwell: 'yes' }).outcome).toBe('red');
  });
  it('sin termómetro: malestar o «no sé» → rojo, sin malestar → sin hallazgo y se pide medir', () => {
    expect(run({ temperature: null, unwell: 'yes' }).outcome).toBe('red');
    expect(run({ temperature: null, unwell: 'unknown' }).outcome).toBe('red');
    const r = run({ temperature: null, unwell: 'no' });
    expect(r).toMatchObject({ outcome: 'green', temperatureMissing: true });
    expect(r.findings).toHaveLength(0);
  });
});

describe('Fiebre SIN TSAC', () => {
  it.each([
    [35.9, 'amber'],
    [36.0, 'green'],
    [37.4, 'green'],
    [37.5, 'amber'],
    [38.0, 'amber'],
    [38.1, 'red'],
    [40.0, 'red'],
    [40.1, 'red'],
  ] as const)('%s °C → %s', (temperature, outcome) => {
    expect(run({ tsac: false, temperature }).outcome).toBe(outcome);
  });
  it('40,1 °C es el grado 4 y 40,0 °C el grado 3', () => {
    expect(run({ tsac: false, temperature: 40.1 }).findings[0]!.grade).toBe(4);
    expect(run({ tsac: false, temperature: 40.0 }).findings[0]!.grade).toBe(3);
  });
  it('el malestar general no es criterio sin TSAC y sin temperatura no hay hallazgo de fiebre', () => {
    expect(run({ tsac: false, temperature: 36.5, unwell: 'yes' }).outcome).toBe('green');
    expect(run({ tsac: false, temperature: null, unwell: 'unknown' }).findings).toHaveLength(0);
  });
  it('una fiebre ámbar más otro ámbar → rojo', () => {
    expect(run({ tsac: false, temperature: 37.8, grades: { dolor: 2 } }).outcome).toBe('red');
  });
});

describe('Escalamientos de fatiga y diarrea', () => {
  it.each(['yes', 'unknown'] as const)(
    'inmunoterapia «%s»: fatiga y diarrea de grado 2 → rojo',
    (immunotherapy) => {
      for (const id of ['fatiga', 'diarrea']) {
        const r = run({ immunotherapy, grades: { [id]: 2 } });
        expect(r.outcome).toBe('red');
        expect(r.findings[0]).toMatchObject({ problem: id, color: 'R', note: 'immunotherapy' });
      }
    },
  );
  it('sin inmunoterapia siguen ámbar y la diarrea 1 no escala', () => {
    expect(run({ grades: { fatiga: 2 } }).outcome).toBe('amber');
    expect(run({ grades: { diarrea: 2 } }).outcome).toBe('amber');
    expect(run({ immunotherapy: 'yes', grades: { diarrea: 1 } }).outcome).toBe('amber');
  });
  it('diarrea de grado 2 que persiste tras el antidiarreico → rojo', () => {
    const r = run({ grades: { diarrea: 2 }, diarrheaPersists: true });
    expect(r.outcome).toBe('red');
    expect(r.findings[0]).toMatchObject({ note: 'antidiarrheal' });
  });
});

describe('Validación de la temperatura', () => {
  it.each([29.9, 45.1, Number.NaN, 36.55])('rechaza %s', (temperature) => {
    expect(() => run({ temperature })).toThrow();
  });
  it('acepta los extremos del registro de signos (30,0 y 45,0 °C)', () => {
    expect(run({ temperature: 30.0 }).outcome).toBe('red');
    expect(run({ temperature: 45.0 }).outcome).toBe('red');
  });
});

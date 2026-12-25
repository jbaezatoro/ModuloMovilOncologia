import { describe, expect, it } from 'vitest';
import { eproHomeDescription } from './epro-home-status';

type Hub = Exclude<Parameters<typeof eproHomeDescription>[0], null>;
const hub = (patch: Partial<Hub> = {}): Hub =>
  ({
    status: { completed_at: '2026-10-28T01:00:00Z' },
    current: {},
    drafts: [],
    captures: [],
    ...patch,
  }) as Hub;

describe('home status of the replicated global ePRO', () => {
  it('keeps a late submission on its original Chilean tracking day', () => {
    const state = hub({
      captures: [
        { context: { fechaSeguimiento: '2026-10-27' }, submittedAt: '2026-10-28T05:00:00Z' },
      ] as Hub['captures'],
    });
    expect(eproHomeDescription(state, new Date('2026-10-28T05:00:00Z'))).toBe(
      'Completa tu cuestionario diario de seguimiento.',
    );
    state.captures[0]!.context.fechaSeguimiento = '2026-10-28';
    expect(eproHomeDescription(state, new Date('2026-10-28T05:00:00Z'))).toContain(
      'Revisa su estado de envío',
    );
  });
  it('retains an old draft independently of a missing current definition', () => {
    const state = hub({
      current: null,
      drafts: [{ context: { fechaSeguimiento: '2026-10-27' } }] as Hub['drafts'],
    });
    expect(eproHomeDescription(state, new Date('2026-10-28T05:00:00Z'))).toContain(
      'fecha original',
    );
  });
  it('does not announce a ready questionnaire before a complete catalog', () => {
    expect(eproHomeDescription(hub({ status: null }), new Date('2026-10-28T05:00:00Z'))).toContain(
      'Conéctate a internet',
    );
    expect(eproHomeDescription(null)).toContain('no está disponible');
  });
  it('explica qué falta cuando el cuestionario todavía no puede llegar', () => {
    const now = new Date('2026-10-28T05:00:00Z');
    const empty = hub({ status: null, current: null });
    const session = (state: string, status = 'available') =>
      ({ state, identity: { clinicalStatus: status, treatmentStatus: status } }) as Parameters<
        typeof eproHomeDescription
      >[2];
    expect(eproHomeDescription(empty, now, session('terms_pending', 'missing'))).toBe(
      'Acepta los términos para recibir el cuestionario.',
    );
    expect(eproHomeDescription(empty, now, session('clinical_incomplete', 'missing'))).toBe(
      'Vincula tu tratamiento para recibir el cuestionario.',
    );
    // Si el servidor no respondió, no se puede afirmar que falte la vinculación.
    for (const other of [
      session('clinical_incomplete', 'unavailable'),
      session('context_ready'),
      { state: 'offline', identity: null } as unknown as Parameters<typeof eproHomeDescription>[2],
    ])
      expect(eproHomeDescription(empty, now, other)).toBe(
        'Conéctate a internet para recibir el cuestionario.',
      );
  });
  it('conserva el cuestionario ya recibido aunque falte aceptar los términos', () => {
    expect(
      eproHomeDescription(hub(), new Date('2026-10-28T05:00:00Z'), {
        state: 'terms_pending',
        identity: null,
      }),
    ).toBe('Completa tu cuestionario diario de seguimiento.');
  });
});

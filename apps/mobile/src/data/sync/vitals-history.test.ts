import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabase } from '../local/migrations';
import { createPatientRepository } from '../local/repository';
import {
  createSqliteTestHarness,
  ids,
  measured,
  patientA,
  validVitals,
} from '../local/testing/sqlite-test-harness';
import { pullVitalsHistory } from './vitals-history';
import { getSyncStatusLabel } from '../../features/vitals/vitals-formatters';

const harness = createSqliteTestHarness();
afterEach(() => harness.cleanup());

const remote = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  fecha_registro: '2026-11-30T21:28:56Z',
  presion_arterial_sistolica: 120,
  presion_arterial_diastolica: 80,
  pulso: 72,
  temperatura: 36.5,
  saturacion_oxigeno: 98,
  version_dolor: 1,
  dolor_ena: 0,
  fecha_subida: '2026-12-01T01:04:02Z',
  sincronizado: true,
  ...extra,
});
const OTHER_PHONE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

async function setup() {
  const db = harness.open();
  await migrateDatabase(db);
  // Con el hook clínico, el estado sale de los registros enviados, como en la app real.
  const repository = createPatientRepository(
    db,
    patientA,
    ids('11111111-1111-4111-8111-111111111111', 'q1'),
    () => measured,
    async () => undefined,
  );
  const paths: string[] = [];
  const respond = (status: number, body: unknown) => async (_service: 'clinical', path: string) => {
    paths.push(path);
    return { status, body };
  };
  return { db, repository, paths, respond };
}

// Prueba S07 con dos teléfonos (30-11-2026): el signo del S8 no aparecía en el historial del Redmi.
describe('historial de signos compartido entre teléfonos (C-17)', () => {
  it('agrega como enviado al médico el signo registrado en otro teléfono', async () => {
    const s = await setup();
    const added = await pullVitalsHistory(
      s.respond(200, { total: 1, signos: [remote(OTHER_PHONE)] }),
      s.db,
      patientA,
      () => '2026-12-01T02:00:00Z',
    );
    expect(added).toBe(1);
    expect(s.paths).toEqual(['/api/v1/pacientes/me/signos-vitales?limit=100']);
    const [row] = await s.repository.vitals('2026-11-01');
    expect(row).toMatchObject({
      id: OTHER_PHONE,
      paciente_id: patientA,
      presion_sistolica: 120,
      presion_diastolica: 80,
      pulso: 72,
      temperatura: 36.5,
      saturacion_o2: 98,
      dolor_ena: 0,
      fecha_subida: '2026-12-01T01:04:02Z',
      estado_envio: 'aceptado',
    });
    // El paciente ve la misma etiqueta que en los signos enviados desde este teléfono.
    expect(getSyncStatusLabel(row!)).toBe('Enviado al Médico');
    expect(await s.repository.pendingCount()).toBe(0);
  });

  it('no duplica ni reemplaza un registro que ya está en este teléfono', async () => {
    const s = await setup();
    await s.repository.createVitals(validVitals);
    const [local] = await s.repository.vitals('2020-01-01');
    const added = await pullVitalsHistory(
      s.respond(200, { total: 1, signos: [remote(local!.id, { pulso: 150 })] }),
      s.db,
      patientA,
    );
    expect(added).toBe(0);
    const rows = await s.repository.vitals('2020-01-01');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.pulso).toBe(local!.pulso);
    // Volver a consultar el mismo historial tampoco agrega nada.
    const again = s.respond(200, { total: 1, signos: [remote(OTHER_PHONE)] });
    expect(await pullVitalsHistory(again, s.db, patientA)).toBe(1);
    expect(await pullVitalsHistory(again, s.db, patientA)).toBe(0);
    expect(await s.repository.vitals('2020-01-01')).toHaveLength(2);
  });

  it('descarta registros incoherentes y no guarda nada si el servidor no responde 200', async () => {
    const s = await setup();
    const bad = [
      remote('no-es-uuid'),
      remote('2b1f4c1e-8d4f-4c55-9a0e-6c1a0f3d9b10', { fecha_registro: 'ayer' }),
      remote('3c2f4c1e-8d4f-4c55-9a0e-6c1a0f3d9b10', { pulso: 'setenta' }),
      // No cumple la regla local de saturación (entre 1 y 100).
      remote('4d3f4c1e-8d4f-4c55-9a0e-6c1a0f3d9b10', { saturacion_oxigeno: 150 }),
      'texto',
    ];
    expect(await pullVitalsHistory(s.respond(200, { total: 5, signos: bad }), s.db, patientA)).toBe(
      0,
    );
    await expect(pullVitalsHistory(s.respond(503, {}), s.db, patientA)).rejects.toThrow();
    await expect(pullVitalsHistory(s.respond(200, { total: 0 }), s.db, patientA)).rejects.toThrow();
    expect(await s.repository.vitals('2020-01-01')).toHaveLength(0);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { migrateDatabase, migrations } from '../../../data/local/migrations';
import { createSqliteTestHarness } from '../../../data/local/testing/sqlite-test-harness';
import { UKONS_DEFINITION } from './ukons-definition';
import type { UkonsInput } from './ukons-engine';
import { createUkonsRepository } from './ukons-repository';

const harness = createSqliteTestHarness();
afterEach(() => harness.cleanup());
const scope = { patientId: 'patient-a', environment: 'test' };
const input: UkonsInput = {
  tsac: true,
  immunotherapy: 'no',
  temperature: 36.6,
  unwell: 'no',
  grades: { dolor: 2 },
};

describe('Evaluaciones UKONS guardadas en el teléfono', () => {
  it('guarda la fotografía inmutable con el resultado recalculado y la lee en el historial', async () => {
    const db = harness.open();
    await migrateDatabase(db);
    const repo = createUkonsRepository(db, scope);
    const result = await repo.save('e1', input, '2026-12-01T18:00:00.000Z');
    expect(result.outcome).toBe('amber');
    const row = await db.first<Record<string, string>>(
      'SELECT definition_version, definition_status, mode FROM qc_orientation_snapshot WHERE id=?',
      ['e1'],
    );
    expect(row).toEqual({
      definition_version: UKONS_DEFINITION.version,
      definition_status: 'approved',
      mode: 'clinical',
    });
    await expect(
      db.run("UPDATE qc_orientation_snapshot SET snapshot_json='{}' WHERE id='e1'"),
    ).rejects.toThrow();
    const history = await repo.history();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ id: 'e1', outcome: 'amber' });
  });

  it('el reintento idéntico no duplica y otro contenido con el mismo id se rechaza', async () => {
    const db = harness.open();
    await migrateDatabase(db);
    const repo = createUkonsRepository(db, scope);
    await repo.save('e1', input, '2026-12-01T18:00:00.000Z');
    await repo.save('e1', input, '2026-12-01T18:00:00.000Z');
    await expect(
      repo.save('e1', { ...input, grades: { dolor: 3 } }, '2026-12-01T18:00:00.000Z'),
    ).rejects.toThrow();
    expect(await repo.history()).toHaveLength(1);
  });

  it('encadena una corrección a la anterior solo dentro del mismo paciente y entorno', async () => {
    const db = harness.open();
    await migrateDatabase(db);
    const repo = createUkonsRepository(db, scope);
    const other = createUkonsRepository(db, { ...scope, patientId: 'patient-b' });
    await repo.save('e1', input, '2026-12-01T18:00:00.000Z');
    await repo.save('e2', { ...input, grades: { dolor: 3 } }, '2026-12-01T18:01:00.000Z', 'e1');
    await expect(other.save('e3', input, '2026-12-01T18:02:00.000Z', 'e1')).rejects.toThrow();
    expect((await repo.history()).map((h) => [h.id, h.outcome])).toEqual([
      ['e2', 'red'],
      ['e1', 'amber'],
    ]);
    expect(await other.history()).toHaveLength(0);
  });

  it('la migración 21 borra las evaluaciones del triage anterior y la tabla del plan paliativo', async () => {
    const db = harness.open();
    await migrateDatabase(
      db,
      migrations.filter((m) => m.version <= 20),
    );
    await db.run(
      `INSERT INTO qc_orientation_snapshot (id,paciente_id,environment,definition_version,definition_status,mode,created_at,snapshot_json)
       VALUES ('old','patient-a','test','1.0.0','draft','synthetic','2026-11-20T10:00:00Z','{}')`,
    );
    await migrateDatabase(db);
    expect(await db.first('SELECT count(*) AS n FROM qc_orientation_snapshot')).toEqual({ n: 0 });
    expect(
      await db.first(
        "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('qc_palliative_plan_version','qc_palliative_no_overwrite')",
      ),
    ).toEqual({ n: 0 });
    expect(await db.first<{ user_version: number }>('PRAGMA user_version')).toEqual({
      user_version: 21,
    });
  });
});

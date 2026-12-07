import type { SqlConnection } from '../../../data/local/core/sql';
import { canonical } from '../../../data/sync/clinical-command';
import { UKONS_DEFINITION } from './ukons-definition';
import {
  evaluateUkons,
  type UkonsInput,
  type UkonsOutcome,
  type UkonsResult,
} from './ukons-engine';

export interface UkonsScope {
  patientId: string;
  environment: string;
}
export interface UkonsHistoryItem {
  id: string;
  createdAt: string;
  outcome: UkonsOutcome;
  result: UkonsResult;
}

const OUTCOMES: readonly UkonsOutcome[] = ['green', 'amber', 'red', 'emergency'];

/**
 * Evaluaciones UKONS guardadas solo en este teléfono, no se envían al servidor. Cada una es una
 * copia que no se puede cambiar (la tabla rechaza UPDATE), con las respuestas, el resultado y la
 * versión. El resultado se vuelve a calcular al guardar: nunca se usa uno armado por la pantalla.
 */
export function createUkonsRepository(db: SqlConnection, scope: UkonsScope) {
  if (!scope.patientId || !scope.environment)
    throw new Error('Falta el contexto de la evaluación.');
  const keys = [scope.patientId, scope.environment];
  return {
    async save(id: string, input: UkonsInput, createdAt: string, previousId: string | null = null) {
      if (!id || !Number.isFinite(Date.parse(createdAt)))
        throw new Error('Registro de evaluación inválido.');
      const result = evaluateUkons(input);
      const snapshot = canonical({ input, result });
      await db.transaction(async (tx) => {
        const old = await tx.first<{
          paciente_id: string;
          environment: string;
          snapshot_json: string;
        }>(
          'SELECT paciente_id, environment, snapshot_json FROM qc_orientation_snapshot WHERE id=?',
          [id],
        );
        if (old) {
          // Es el mismo guardado repetido, así que no pasa nada; cualquier otro choque es un error.
          if (old.paciente_id !== scope.patientId || old.environment !== scope.environment)
            throw new Error('La evaluación pertenece a otro contexto.');
          if (old.snapshot_json !== snapshot)
            throw new Error('La evaluación original no se sobrescribe.');
          return;
        }
        if (
          previousId &&
          !(await tx.first(
            'SELECT id FROM qc_orientation_snapshot WHERE id=? AND paciente_id=? AND environment=?',
            [previousId, ...keys],
          ))
        )
          throw new Error('El antecedente no pertenece a esta evaluación.');
        await tx.run(
          `INSERT INTO qc_orientation_snapshot
             (id, paciente_id, environment, definition_version, definition_status, mode, created_at, previous_id, snapshot_json)
           VALUES (?, ?, ?, ?, 'approved', 'clinical', ?, ?, ?)`,
          [id, ...keys, UKONS_DEFINITION.version, createdAt, previousId, snapshot],
        );
      });
      return result;
    },
    async history(limit = 20): Promise<UkonsHistoryItem[]> {
      const rows = await db.all<{ id: string; created_at: string; snapshot_json: string }>(
        `SELECT id, created_at, snapshot_json FROM qc_orientation_snapshot
         WHERE paciente_id=? AND environment=? AND definition_version=?
         ORDER BY created_at DESC, id DESC LIMIT ?`,
        [...keys, UKONS_DEFINITION.version, limit],
      );
      return rows.flatMap((row) => {
        try {
          const value = JSON.parse(row.snapshot_json) as { result?: UkonsResult };
          if (!value.result || !OUTCOMES.includes(value.result.outcome)) return [];
          return [
            {
              id: row.id,
              createdAt: row.created_at,
              outcome: value.result.outcome,
              result: value.result,
            },
          ];
        } catch {
          return [];
        }
      });
    },
  };
}

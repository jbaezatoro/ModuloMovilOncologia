import type { SqlConnection } from '../core/sql';
import type { Clock } from '../repository';
import { seedClinicalContextDemoInTransaction } from './clinical-context-seed';
import { seedMedicalFormsDemo } from './form-seed';

/**
 * Datos de demostración (pacientes A y B, tratamientos, cuestionarios, contexto clínico y
 * preferencias de avisos) para las pruebas. La aplicación no los usa: los datos reales llegan
 * desde el módulo clínico.
 */
export async function seedPatientContextIfEmpty(
  database: SqlConnection,
  patientAId: string,
  patientBId: string,
  now: Clock = () => new Date().toISOString(),
) {
  const timestamp = now();
  await database.transaction(async (tx) => {
    // Paciente A (demostración)
    await tx.run(
      `INSERT OR IGNORE INTO paciente_cache (
        paciente_id, nombre, email, rut, obtenido_en
      ) VALUES (?, ?, ?, ?, ?)`,
      [patientAId, 'Paciente A de Prueba', 'paciente.a@quimiocare.test', '12.345.678-9', timestamp],
    );
    await tx.run(
      `INSERT OR IGNORE INTO tratamiento_cache (
        id, paciente_id, tipo, estado, nombre, parametros_json, fecha_inicio, fecha_termino, obtenido_en
      ) VALUES (?, ?, 'quimioterapia', 'activo', ?, ?, ?, ?, ?)`,
      [
        'treat-demo-a',
        patientAId,
        'Tratamiento de quimioterapia (demostración)',
        JSON.stringify({
          ciclo_actual: 3,
          total_ciclos: 12,
          observaciones: 'Seguimiento de demostración sin evaluación clínica.',
        }),
        '2026-08-01',
        '2027-02-01',
        timestamp,
      ],
    );

    // Paciente B (demostración)
    await tx.run(
      `INSERT OR IGNORE INTO paciente_cache (
        paciente_id, nombre, email, rut, obtenido_en
      ) VALUES (?, ?, ?, ?, ?)`,
      [patientBId, 'Paciente B de Prueba', 'paciente.b@quimiocare.test', '15.876.543-2', timestamp],
    );
    await tx.run(
      `INSERT OR IGNORE INTO tratamiento_cache (
        id, paciente_id, tipo, estado, nombre, parametros_json, fecha_inicio, fecha_termino, obtenido_en
      ) VALUES (?, ?, 'quimioterapia', 'activo', ?, ?, ?, ?, ?)`,
      [
        'treat-demo-b',
        patientBId,
        'Tratamiento de quimioterapia (demostración)',
        JSON.stringify({
          ciclo_actual: 1,
          total_ciclos: 8,
          observaciones: 'Seguimiento de demostración sin evaluación clínica.',
        }),
        '2026-09-01',
        '2027-03-01',
        timestamp,
      ],
    );

    // Cuestionarios de ejemplo (si la migración 004 ya se aplicó)
    const hasForms = await tx.first<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'formulario_asignacion_cache'",
    );
    if (hasForms) {
      await seedMedicalFormsDemo(tx, patientAId, patientBId, now);
    }

    // Datos clínicos y consentimientos de ejemplo (si la migración 005 ya se aplicó)
    const hasClinicalContext = await tx.first<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ficha_clinica_cache'",
    );
    if (hasClinicalContext) {
      await seedClinicalContextDemoInTransaction(tx, patientAId, patientBId, now);
    }

    // Recordatorios y preferencias de ejemplo (si la migración 008 ya se aplicó)
    const hasReminders = await tx.first<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'preferencia_avisos'",
    );
    if (hasReminders) {
      // Los avisos parten apagados (habilitado = 0)
      await tx.run(
        `INSERT OR IGNORE INTO preferencia_avisos (paciente_id, habilitado, actualizado_el)
         VALUES (?, 0, ?)`,
        [patientAId, timestamp],
      );
      await tx.run(
        `INSERT OR IGNORE INTO preferencia_avisos (paciente_id, habilitado, actualizado_el)
         VALUES (?, 0, ?)`,
        [patientBId, timestamp],
      );

      // Recordatorio de ejemplo para el Paciente A (apagado: habilitado = 0)
      await tx.run(
        `INSERT OR IGNORE INTO recordatorio_local (
           id, paciente_id, tipo, medicamento_id, dias_semana, horas_minutos, zona_horaria,
           fecha_inicio, fecha_fin, habilitado, revision, eliminado_el, creado_el, actualizado_el
         ) VALUES (?, ?, 'registro_vitales', NULL, '[1,2,3,4,5,6,7]', '["09:00"]', 'America/Santiago', NULL, NULL, 0, 1, NULL, ?, ?)`,
        ['rule-template-vitales-a', patientAId, timestamp, timestamp],
      );
    }
  });
}

import { afterEach, describe, expect, it } from 'vitest';

import { migrateDatabase } from '../../data/local/migrations';
import { createReminderRepository } from '../../data/local/reminders/reminder-repository';
import { seedPatientContextIfEmpty } from '../../data/local/testing/seed-demo-patients';
import {
  createSqliteTestHarness,
  patientA,
  patientB,
} from '../../data/local/testing/sqlite-test-harness';
import { FakeNotificationAdapter } from '../notifications/notification-adapter';
import { NotificationCoordinator } from './notification-coordinator';

const harness = createSqliteTestHarness();
const { open } = harness;

afterEach(() => {
  harness.cleanup();
});

describe('NotificationCoordinator', () => {
  it('cancela trabajos nativos y retorna desactivada si las preferencias del paciente están deshabilitadas', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter);

    // Por defecto las preferencias están deshabilitadas
    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('desactivada');
    expect(res.programadasConfirmadas).toBe(0);
    expect(adapter.scheduled.size).toBe(0);
  });

  it('cancela trabajos y retorna permiso_denegado si el SO no tiene permiso concedido', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);

    const adapter = new FakeNotificationAdapter();
    adapter.permission = { status: 'denied', canAskAgain: false, channelStatus: 'ok' };
    const coordinator = new NotificationCoordinator(db, adapter);

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('permiso_denegado');
    expect(res.programadasConfirmadas).toBe(0);
    expect(adapter.scheduled.size).toBe(0);
  });

  it('programa ocurrencias deterministas con contenido genérico cuando preferencias y permisos están activos', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('programada');
    expect(res.programadasConfirmadas).toBeGreaterThan(0);
    expect(adapter.scheduled.size).toBe(res.programadasConfirmadas);

    // Verificar que los datos del aviso contienen notificacionId y revision
    const firstScheduled = Array.from(adapter.scheduled.values())[0];
    expect(firstScheduled.payload?.pacienteId).toBe(patientA);
    expect(firstScheduled.payload?.notificacionId).toBeDefined();
    expect(firstScheduled.payload?.revision).toBe(1);
    expect(firstScheduled.payload?.tipo).toBe('registro_vitales');
  });

  it('adopta trabajos nativos existentes que coinciden con el conjunto deseado sin duplicar', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // Primera puesta al día: programa los avisos
    await coordinator.reconcile(patientA);
    const count1 = adapter.scheduled.size;
    expect(count1).toBeGreaterThan(0);

    // Segunda, justo después: usa los que ya existen sin duplicar alarmas
    const res2 = await coordinator.reconcile(patientA);
    expect(res2.status).toBe('programada');
    expect(adapter.scheduled.size).toBe(count1);
  });

  it('rescheduleAll vuelve a programar todos los avisos con nuevos trabajos nativos conservando los UUID', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    await coordinator.reconcile(patientA);
    const before = Array.from(adapter.scheduled.values());
    expect(before.length).toBeGreaterThan(0);
    const nativeBefore = new Set(before.map((item) => item.nativeId));
    const notifIdsBefore = before.map((item) => item.payload?.notificacionId).sort();

    // Al conceder «Alarmas y recordatorios», los avisos ya programados (inexactos) se reemplazan.
    const res = await coordinator.rescheduleAll(patientA);
    expect(res.status).toBe('programada');

    const after = Array.from(adapter.scheduled.values());
    expect(after).toHaveLength(before.length);
    expect(after.some((item) => nativeBefore.has(item.nativeId))).toBe(false);
    expect(after.map((item) => item.payload?.notificacionId).sort()).toEqual(notifIdsBefore);

    const rows = await db.all<{ estado: string }>(
      "SELECT estado FROM notificacion_local WHERE paciente_id = ? AND estado IN ('pendiente', 'programada', 'cancelada')",
      [patientA],
    );
    expect(rows.every((row) => row.estado === 'programada')).toBe(true);
  });

  it('desempata duplicados en el SO conservando una sola notificación nativa', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    await coordinator.reconcile(patientA);

    // Simular que en Android se duplicó una notificación manualmente (2 trabajos con el mismo notificacionId)
    const existing = Array.from(adapter.scheduled.values())[0];
    adapter.scheduled.set('fake-duplicate-id', {
      nativeId: 'fake-duplicate-id',
      triggerDateUtc: existing.triggerDateUtc,
      payload: { ...existing.payload! },
    });
    expect(adapter.scheduled.size).toBeGreaterThan(1);

    // Al ponerse al día, debe encontrar el aviso repetido y cancelar el que sobra
    await coordinator.reconcile(patientA);

    const withSameNotifId = Array.from(adapter.scheduled.values()).filter(
      (s) => s.payload?.notificacionId === existing.payload?.notificacionId,
    );
    expect(withSameNotifId).toHaveLength(1);
  });

  it('pausa a B si A tiene cancelaciones pendientes, reintenta cancelaciones en la reconciliación y desbloquea a B', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repoA = createReminderRepository(db, patientA);
    await repoA.setPreferences(true);
    await repoA.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // Programar para A
    await coordinator.reconcile(patientA);
    expect(adapter.scheduled.size).toBeGreaterThan(0);

    // Simular que, al cambiar a B, Android no puede cancelar los avisos de A
    adapter.shouldFailCancel = true;
    const cancelRes = await coordinator.cancelPatientSchedule(patientA);
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.pendingCount).toBeGreaterThan(0);

    // Preparar B
    const repoB = createReminderRepository(db, patientB);
    await repoB.setPreferences(true);
    await repoB.saveRule({
      tipo: 'medicacion',
      medicamentoId: 'med-b-1',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['12:00'],
      habilitado: true,
    });

    // Poner al día a B mientras sigue fallando la cancelación de A: debe quedar en 'programacion_pendiente'
    const resBPause = await coordinator.reconcile(patientB);
    expect(resBPause.status).toBe('programacion_pendiente');

    // Ahora la cancelación de Android se recupera
    adapter.shouldFailCancel = false;

    // Al reintentar con B: primero cancela lo de A y después programa lo de B
    const resBSuccess = await coordinator.reconcile(patientB);
    expect(resBSuccess.status).toBe('programada');
    expect(resBSuccess.programadasConfirmadas).toBeGreaterThan(0);
    // Ninguna notificación en Android pertenece a A
    const allScheduled = Array.from(adapter.scheduled.values());
    expect(allScheduled.every((s) => s.payload?.pacienteId === patientB)).toBe(true);
  });

  it('reporta error y registra incidencia si falla la consulta de la agenda nativa (listScheduled)', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    adapter.shouldFailList = true;
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('programacion_pendiente');
    expect(res.motivoPendiente).toBe('contexto_anterior');
    expect(res.incidencias.length).toBeGreaterThan(0);
    expect(res.incidencias[0]).toContain('consultar notificaciones');
  });

  it('detecta agenda desaparecida en el SO y reprograma conservando UUIDs en lugar de confirmar falsamente', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // 1. Programar inicialmente
    const res1 = await coordinator.reconcile(patientA);
    expect(res1.status).toBe('programada');
    expect(adapter.scheduled.size).toBeGreaterThan(0);

    // Obtener los UUIDs de SQLite
    const rowsBefore = await db.all<{ id: string }>(
      'SELECT id FROM notificacion_local WHERE paciente_id = ? AND estado = ?',
      [patientA, 'programada'],
    );
    const originalIds = new Set(rowsBefore.map((r) => r.id));

    // 2. Simular vaciado repentino de la agenda en Android (reinicio o «forzar detención») conservando SQLite
    adapter.scheduled.clear();
    expect(adapter.scheduled.size).toBe(0);

    // 3. Reconciliar nuevamente: el coordinador no debe confirmar 14 si hay 0 en Android, debe reprogramar
    const res2 = await coordinator.reconcile(patientA);
    expect(res2.status).toBe('programada');
    expect(adapter.scheduled.size).toBe(res2.programadasConfirmadas);
    expect(adapter.scheduled.size).toBeGreaterThan(0);

    // Al reprogramar, los avisos deben mantener sus mismos UUID
    for (const item of adapter.scheduled.values()) {
      expect(originalIds.has(item.payload?.notificacionId ?? '')).toBe(true);
    }
  });

  it('retorna permiso_denegado si el canal de notificaciones está bloqueado (channelStatus: blocked)', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);

    const adapter = new FakeNotificationAdapter();
    adapter.permission = { status: 'granted', canAskAgain: true, channelStatus: 'blocked' };
    const coordinator = new NotificationCoordinator(db, adapter);

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('permiso_denegado');
  });

  it('transiciona ocurrencias pasadas no observadas a finalizada_sin_observacion', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    // 1. Poner al día el 10 de octubre de 2026
    const coord1 = new NotificationCoordinator(db, adapter, () => '2026-10-10T00:00:00Z');
    await coord1.reconcile(patientA);

    // 2. Adelantar el reloj al 13 de octubre de 2026 y volver a poner al día
    const coord2 = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coord2.reconcile(patientA);

    // 3. Revisar que los avisos de días pasados quedaron en 'finalizada_sin_observacion'
    const pastRows = await db.all<{ estado: string }>(
      "SELECT estado FROM notificacion_local WHERE paciente_id = ? AND fecha_prevista_utc < '2026-10-13T00:00:00Z'",
      [patientA],
    );
    expect(pastRows.length).toBeGreaterThan(0);
    expect(pastRows.every((r) => r.estado === 'finalizada_sin_observacion')).toBe(true);
  });

  it('conserva cancelacion_pendiente en SQLite si falla la cancelación al desactivar preferencias', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // 1. Programar
    await coordinator.reconcile(patientA);
    expect(adapter.scheduled.size).toBeGreaterThan(0);

    // 2. Desactivar preferencias en SQLite y hacer que falle la cancelación en Android
    await repo.setPreferences(false);
    adapter.shouldFailCancel = true;

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('programacion_pendiente');

    // Filas en SQLite deben estar como 'cancelacion_pendiente', no como 'cancelada'
    const pendingRows = await db.all<{ id: string }>(
      'SELECT id FROM notificacion_local WHERE paciente_id = ? AND estado = ?',
      [patientA, 'cancelacion_pendiente'],
    );
    expect(pendingRows.length).toBeGreaterThan(0);
  });

  it('desactivar una regla individual conserva cancelacion_pendiente en SQLite e informa incidencia si falla la cancelación nativa', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    const rule = await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // 1. Programar inicialmente
    const res1 = await coordinator.reconcile(patientA);
    expect(res1.status).toBe('programada');
    expect(adapter.scheduled.size).toBe(14);

    // 2. Desactivar la regla individual y hacer que falle la cancelación en Android
    await repo.saveRule({
      id: rule.id,
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: false,
    });
    adapter.shouldFailCancel = true;

    const res2 = await coordinator.reconcile(patientA);
    expect(res2.status).toBe('programacion_pendiente');
    expect(res2.motivoPendiente).toBe('cancelacion_regla_previa');
    expect(res2.incidencias.some((i) => i.includes('No se pudo cancelar el aviso obsoleto'))).toBe(
      true,
    );

    // Ocurrencias en SQLite deben pasar a 'cancelacion_pendiente'
    const pendingRows = await db.all<{ id: string }>(
      'SELECT id FROM notificacion_local WHERE paciente_id = ? AND estado = ?',
      [patientA, 'cancelacion_pendiente'],
    );
    expect(pendingRows.length).toBe(14);
  });

  it('editar horario de regla pospone la programación sustitutiva si falla la cancelación de la versión previa', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    const rule = await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // 1. Programar a las 09:00
    await coordinator.reconcile(patientA);
    expect(adapter.scheduled.size).toBe(14);

    // 2. Editar horario a las 15:00 y hacer fallar cancelaciones
    await repo.saveRule({
      id: rule.id,
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['15:00'],
      habilitado: true,
    });
    adapter.shouldFailCancel = true;

    const resEdit = await coordinator.reconcile(patientA);
    expect(resEdit.status).toBe('programacion_pendiente');
    expect(resEdit.motivoPendiente).toBe('cancelacion_regla_previa');

    // La programación sustitutiva debe posponerse: no se crean 14 avisos extra (quedan 14, no 28)
    expect(adapter.scheduled.size).toBe(14);
    expect(
      resEdit.incidencias.some((i) => i.includes('pospuesta hasta resolver la cancelación')),
    ).toBe(true);

    // Las filas anteriores quedan marcadas como cancelacion_pendiente
    const pendingRows = await db.all<{ id: string }>(
      'SELECT id FROM notificacion_local WHERE paciente_id = ? AND estado = ?',
      [patientA, 'cancelacion_pendiente'],
    );
    expect(pendingRows.length).toBe(14);
  });

  it('falla de cancelación al revocar permisos en el SO marca cancelacion_pendiente y reporta incidencia', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // 1. Programar con permisos concedidos
    await coordinator.reconcile(patientA);

    // 2. Revocar permisos en Android y hacer fallar cancelación
    adapter.permission = { status: 'denied', canAskAgain: true, channelStatus: 'ok' };
    adapter.shouldFailCancel = true;

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('permiso_denegado');
    expect(
      res.incidencias.some((i) => i.includes('Fallo al cancelar notificaciones en el SO')),
    ).toBe(true);

    const pendingRows = await db.all<{ id: string }>(
      'SELECT id FROM notificacion_local WHERE paciente_id = ? AND estado = ?',
      [patientA, 'cancelacion_pendiente'],
    );
    expect(pendingRows.length).toBe(14);
  });

  it('comprueba contexto activo continuo y rechaza reprogramación tardía de paciente inactivo', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repoA = createReminderRepository(db, patientA);
    await repoA.setPreferences(true);
    await repoA.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    // Simular que el paciente activo en la sesión es B
    const currentActive = patientB;
    const coordinator = new NotificationCoordinator(
      db,
      adapter,
      () => '2026-10-13T00:00:00Z',
      undefined,
      () => currentActive,
    );

    // Una tarea atrasada intenta poner al día al paciente A cuando el activo ya es B
    const resA = await coordinator.reconcile(patientA);
    expect(resA.status).toBe('desactivada');
    expect(resA.incidencias).toContain('Operación omitida por cambio de contexto activo.');

    // No se debe haber programado nada de A en Android
    expect(adapter.scheduled.size).toBe(0);
  });

  it('calcula la cobertura desde los trabajos confirmados cuando la programación es parcial', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    // Permitir exactamente 7 programaciones y hacer fallar las siguientes 7
    adapter.failScheduleAfterCount = 7;
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('programacion_pendiente');
    expect(res.motivoPendiente).toBe('programacion_parcial');
    expect(res.programadasConfirmadas).toBe(7);
    expect(res.totalDeseadas).toBe(14);

    // La fecha de cobertura debe corresponder a la 7ma ocurrencia confirmada (19 de octubre), no al fin de la ventana
    expect(res.cubiertoHastaIso).toBe('2026-10-19T12:00:00.000Z');
  });

  it('conserva cancelacion_pendiente y pausa a B si falla la cancelación parcial de duplicados nativos', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repoA = createReminderRepository(db, patientA);
    await repoA.setPreferences(true);
    await repoA.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // 1. Programar inicialmente para A
    await coordinator.reconcile(patientA);
    expect(adapter.scheduled.size).toBe(14);

    // Obtener la primera notificación de A
    const firstScheduled = Array.from(adapter.scheduled.values())[0];
    const notifId = firstScheduled.payload!.notificacionId;

    // Agregar un trabajo duplicado en Android con el mismo notificacionId
    const duplicateNativeId = 'fake-native-duplicate-1';
    adapter.scheduled.set(duplicateNativeId, {
      nativeId: duplicateNativeId,
      triggerDateUtc: firstScheduled.triggerDateUtc,
      payload: { ...firstScheduled.payload! },
    });

    // Configurar el adaptador para que falle al cancelar el duplicado
    adapter.failCancelForNativeIds = new Set([duplicateNativeId]);

    // Cambiar a B: cancelPatientSchedule(patientA)
    const cancelRes = await coordinator.cancelPatientSchedule(patientA);
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.pendingCount).toBeGreaterThan(0);

    // Verificar en SQLite que la fila de esa notificación permanece en cancelacion_pendiente
    const dbRow = await db.first<{ estado: string }>(
      'SELECT estado FROM notificacion_local WHERE id = ?',
      [notifId],
    );
    expect(dbRow?.estado).toBe('cancelacion_pendiente');

    // Preparar B
    const repoB = createReminderRepository(db, patientB);
    await repoB.setPreferences(true);
    await repoB.saveRule({
      tipo: 'medicacion',
      medicamentoId: 'med-b-1',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['12:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    // Intentar poner al día a B: debe quedar en pausa hasta resolver lo de A
    const resB = await coordinator.reconcile(patientB);
    expect(resB.status).toBe('programacion_pendiente');
    expect(resB.motivoPendiente).toBe('contexto_anterior');
    expect(resB.programadasConfirmadas).toBe(0);
  });

  it('resuelve en SQLite el trabajo en cancelacion_pendiente cuando ya no existe en el sistema nativo', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    const rule = await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const dummyNotifId = 'notif-pending-vanished-1';
    await repo.reserveOccurrence({
      id: dummyNotifId,
      recordatorioId: rule.id,
      revision: 1,
      tipo: 'registro_vitales',
      fechaPrevistaUtc: '2026-10-15T12:00:00.000Z',
      payload: {
        version: 1,
        notificacionId: dummyNotifId,
        revision: 1,
        pacienteId: patientA,
        recordatorioId: rule.id,
        tipo: 'registro_vitales',
        destino: '/vitales/registrar',
      },
    });

    // Marcar como cancelacion_pendiente con un id_nativo inventado
    await db.run(
      "UPDATE notificacion_local SET estado = 'cancelacion_pendiente', id_nativo = 'native-already-gone' WHERE id = ?",
      [dummyNotifId],
    );

    const adapter = new FakeNotificationAdapter();
    // Android no tiene trabajos agendados (0 trabajos)
    expect(adapter.scheduled.size).toBe(0);

    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // Ejecutar reintento de cancelaciones pendientes
    const retryRes = await coordinator.retryPendingCancellations();
    expect(retryRes.resolved).toBe(true);
    expect(retryRes.remainingCount).toBe(0);

    // La fila en SQLite debe haber pasado a 'cancelada'
    const updatedRow = await db.first<{ estado: string; id_nativo: string | null }>(
      'SELECT estado, id_nativo FROM notificacion_local WHERE id = ?',
      [dummyNotifId],
    );
    expect(updatedRow?.estado).toBe('cancelada');
    expect(updatedRow?.id_nativo).toBeNull();

    // Comprobar que no quedan filas en cancelacion_pendiente
    const pendingCount = await db.first<{ count: number }>(
      "SELECT count(*) as count FROM notificacion_local WHERE estado = 'cancelacion_pendiente'",
    );
    expect(pendingCount?.count).toBe(0);
  });

  it('rechaza programar cuando getActivePatientId devuelve null (ausencia de contexto activo)', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    // Proveedor que simula que todavía no se elige paciente (paciente activo = null)
    const coordinator = new NotificationCoordinator(
      db,
      adapter,
      () => '2026-10-13T00:00:00Z',
      undefined,
      () => null,
    );

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('desactivada');
    expect(res.incidencias[0]).toContain('Operación omitida por cambio de contexto activo');
    expect(adapter.scheduled.size).toBe(0);
  });

  it('detecta trabajos nativos ajenos en el SO sin fila en SQLite y pausa a B si falla su cancelación', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    // Preparar B con una regla activa
    const repoB = createReminderRepository(db, patientB);
    await repoB.setPreferences(true);
    await repoB.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    // Agregar un aviso nativo huérfano de A directamente en Android, sin fila en SQLite
    const orphanNativeId = 'native-orphan-a-1';
    adapter.scheduled.set(orphanNativeId, {
      nativeId: orphanNativeId,
      triggerDateUtc: '2026-10-15T12:00:00.000Z',
      payload: {
        version: 1,
        notificacionId: 'notif-orphan-a-1',
        revision: 1,
        pacienteId: patientA,
        recordatorioId: 'rec-orphan-a-1',
        tipo: 'registro_vitales',
        destino: '/vitales/registrar',
      },
    });

    // Hacer fallar la cancelación de ese aviso que quedó suelto
    adapter.failCancelForNativeIds = new Set([orphanNativeId]);

    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    // Intentar poner al día a B
    const resB = await coordinator.reconcile(patientB);
    expect(resB.status).toBe('programacion_pendiente');
    expect(resB.motivoPendiente).toBe('contexto_anterior');
    expect(resB.programadasConfirmadas).toBe(0);
    // B no debe tener programaciones
    expect(
      Array.from(adapter.scheduled.values()).some((j) => j.payload?.pacienteId === patientB),
    ).toBe(false);

    // Arreglar la cancelación en Android
    adapter.failCancelForNativeIds.clear();

    // Poner al día a B otra vez: ahora debe borrar el aviso de A y programar los de B
    const retryResB = await coordinator.reconcile(patientB);
    expect(retryResB.status).toBe('programada');
    expect(retryResB.programadasConfirmadas).toBe(14);
    // El aviso huérfano de A debe haber sido eliminado de Android
    expect(adapter.scheduled.has(orphanNativeId)).toBe(false);
  });

  it('persiste la pausa de programación tras reinicio en frío si persisten avisos pendientes del contexto anterior', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    // 1. Programar los avisos de A con el primer coordinador
    const repoA = createReminderRepository(db, patientA);
    await repoA.setPreferences(true);
    await repoA.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['09:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter1 = new FakeNotificationAdapter();
    const coordinator1 = new NotificationCoordinator(db, adapter1, () => '2026-10-13T00:00:00Z');
    await coordinator1.reconcile(patientA);
    expect(adapter1.scheduled.size).toBe(14);

    // Falla la cancelación de uno de los trabajos de A
    const firstJobA = Array.from(adapter1.scheduled.values())[0];
    adapter1.failCancelForNativeIds = new Set([firstJobA.nativeId]);
    await coordinator1.cancelPatientSchedule(patientA);

    // Preparar B en SQLite
    const repoB = createReminderRepository(db, patientB);
    await repoB.setPreferences(true);
    await repoB.saveRule({
      tipo: 'medicacion',
      medicamentoId: 'med-b-1',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['14:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    // 2. SIMULAR QUE LA APP SE ABRE DE CERO:
    // Se borran el coordinador y el proveedor React anteriores.
    // Se crea un adaptador nuevo (conservando los trabajos en Android) y una nueva instancia de coordinador.
    const adapter2 = new FakeNotificationAdapter();
    adapter2.scheduled = new Map(adapter1.scheduled);
    adapter2.failCancelForNativeIds = new Set([firstJobA.nativeId]);

    const coordinator2 = new NotificationCoordinator(db, adapter2, () => '2026-10-13T00:00:00Z');

    // Al partir con el paciente B, la puesta al día revisa SQLite y Android
    const coldResB = await coordinator2.reconcile(patientB);
    expect(coldResB.status).toBe('programacion_pendiente');
    expect(coldResB.motivoPendiente).toBe('contexto_anterior');
    expect(coldResB.programadasConfirmadas).toBe(0);

    // Una vez resuelto el fallo nativo en Android:
    adapter2.failCancelForNativeIds.clear();

    const resumedResB = await coordinator2.reconcile(patientB);
    expect(resumedResB.status).toBe('programada');
    expect(resumedResB.programadasConfirmadas).toBe(14);
    // Todos los trabajos en Android deben ser ahora exclusivamente de B
    for (const job of adapter2.scheduled.values()) {
      expect(job.payload?.pacienteId).toBe(patientB);
    }
  });

  it('pausa a B si ocurre una excepción al consultar listScheduled() durante la verificación de contexto anterior', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repoB = createReminderRepository(db, patientB);
    await repoB.setPreferences(true);
    await repoB.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    adapter.shouldFailList = true; // Simular fallo crítico de API nativa

    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    const resB = await coordinator.reconcile(patientB);

    expect(resB.status).toBe('programacion_pendiente');
    expect(resB.motivoPendiente).toBe('contexto_anterior');
    expect(resB.incidencias[0]).toContain(
      'Error simulado al consultar notificaciones en el sistema operativo',
    );
  });
});

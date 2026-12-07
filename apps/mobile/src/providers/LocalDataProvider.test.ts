import { describe, expect, it, vi } from 'vitest';

import type { SqlValue } from '../data/local/core/sql';
import { migrateDatabase } from '../data/local/migrations';
import { createReminderRepository } from '../data/local/reminders/reminder-repository';
import type { NotificationJobPayload } from '../data/local/reminders/reminder-types';
import { seedPatientContextIfEmpty } from '../data/local/testing/seed-demo-patients';
import {
  createSqliteTestHarness,
  patientA,
  patientB,
} from '../data/local/testing/sqlite-test-harness';
import { FakeNotificationAdapter } from '../services/notifications/notification-adapter';
import { NotificationCoordinator } from '../services/reminders/notification-coordinator';
import {
  ALLOWED_NOTIFICATION_DESTINATIONS,
  ALLOWED_REMINDER_TYPES,
  isValidNotificationPayload,
} from '../data/local/reminders/reminder-types';

const harness = createSqliteTestHarness();
const { open } = harness;

describe('LocalDataProvider Notification Processing', () => {
  it('valida correctamente los tipos acordados en el dominio y rechaza toma_medicamento', () => {
    expect(ALLOWED_REMINDER_TYPES.has('registro_vitales')).toBe(true);
    expect(ALLOWED_REMINDER_TYPES.has('medicacion')).toBe(true);
    // @ts-expect-error verificación deliberada de tipo obsoleto/incorrecto
    expect(ALLOWED_REMINDER_TYPES.has('toma_medicamento')).toBe(false);
    expect(ALLOWED_NOTIFICATION_DESTINATIONS.has('/vitales/registrar')).toBe(true);
    expect(ALLOWED_NOTIFICATION_DESTINATIONS.has('/perfil/medicacion')).toBe(true);

    const validVitales: NotificationJobPayload = {
      version: 1,
      notificacionId: 'notif-1',
      pacienteId: 'paciente-a',
      recordatorioId: 'rec-1',
      revision: 1,
      tipo: 'registro_vitales',
      destino: '/vitales/registrar',
    };
    expect(isValidNotificationPayload(validVitales)).toBe(true);

    const validMedicacion: NotificationJobPayload = {
      version: 1,
      notificacionId: 'notif-2',
      pacienteId: 'paciente-a',
      recordatorioId: 'rec-2',
      revision: 1,
      tipo: 'medicacion',
      medicamentoId: 'med-1',
      destino: '/perfil/medicacion',
    };
    expect(isValidNotificationPayload(validMedicacion)).toBe(true);

    // Aviso con el tipo antiguo incorrecto 'toma_medicamento' debe ser rechazado
    const invalidTipo = {
      ...validMedicacion,
      tipo: 'toma_medicamento',
    };
    expect(isValidNotificationPayload(invalidTipo)).toBe(false);

    // Aviso con destino no permitido
    const invalidDestino = {
      ...validVitales,
      destino: '/ruta/desconocida',
    };
    expect(isValidNotificationPayload(invalidDestino)).toBe(false);

    // Aviso sin revision o no entera
    expect(isValidNotificationPayload({ ...validVitales, revision: 0 })).toBe(false);
    expect(isValidNotificationPayload({ ...validVitales, revision: 1.5 })).toBe(false);
    expect(isValidNotificationPayload({ ...validVitales, recordatorioId: '' })).toBe(false);
  });

  it('procesa y valida payloads generados por el coordinador para ambos tipos (registro_vitales y medicacion)', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);

    // 1. Recordatorio de signos vitales
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    // 2. Recordatorio de un medicamento
    await repo.saveRule({
      tipo: 'medicacion',
      medicamentoId: 'med-a-1',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['14:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    const res = await coordinator.reconcile(patientA);
    expect(res.status).toBe('programada');
    expect(adapter.scheduled.size).toBe(28); // 14 de vitales + 14 de medicacion

    const scheduledJobs = Array.from(adapter.scheduled.values());
    const vitalesJobs = scheduledJobs.filter((j) => j.payload?.tipo === 'registro_vitales');
    const medicacionJobs = scheduledJobs.filter((j) => j.payload?.tipo === 'medicacion');

    expect(vitalesJobs.length).toBe(14);
    expect(medicacionJobs.length).toBe(14);

    // Ambos grupos de avisos deben pasar la validación rigurosa de isValidNotificationPayload
    for (const job of vitalesJobs) {
      expect(isValidNotificationPayload(job.payload)).toBe(true);
      expect(job.payload?.destino).toBe('/vitales/registrar');
    }

    for (const job of medicacionJobs) {
      expect(isValidNotificationPayload(job.payload)).toBe(true);
      expect(job.payload?.destino).toBe('/perfil/medicacion');
      expect(job.payload?.medicamentoId).toBe('med-a-1');
    }
  });

  it('valida la correspondencia de campos en SQLite antes de marcar una notificación como abierta', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    const rule = await repo.saveRule({
      tipo: 'medicacion',
      medicamentoId: 'med-a-1',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['12:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);

    const scheduled = Array.from(adapter.scheduled.values())[0];
    const payload = scheduled.payload!;

    // 1. Consulta exacta contra SQLite
    const row = await db.first<{
      id: string;
      paciente_id: string;
      recordatorio_id: string;
      revision: number;
      tipo: string;
      abierta_en: string | null;
    }>(
      'SELECT id, paciente_id, recordatorio_id, revision, tipo, abierta_en FROM notificacion_local WHERE id = ? AND paciente_id = ?',
      [payload.notificacionId, patientA],
    );

    expect(row).toBeDefined();
    expect(row?.recordatorio_id).toBe(rule.id);
    expect(row?.revision).toBe(1);
    expect(row?.tipo).toBe('medicacion');
    expect(row?.abierta_en).toBeNull();

    // 2. Simulación de apertura exitosa
    await db.run(
      'UPDATE notificacion_local SET abierta_en = ? WHERE id = ? AND paciente_id = ? AND abierta_en IS NULL',
      ['2026-10-13T12:05:00.000Z', payload.notificacionId, patientA],
    );

    const openedRow = await db.first<{ abierta_en: string | null }>(
      'SELECT abierta_en FROM notificacion_local WHERE id = ?',
      [payload.notificacionId],
    );
    expect(openedRow?.abierta_en).toBe('2026-10-13T12:05:00.000Z');
  });

  it('permite reintentar un evento en vuelo si ocurre un fallo transitorio de base de datos', async () => {
    const inFlight = new Set<string>();
    const completed = new Set<string>();
    const dedupeKey = 'notif-1:listener-1';

    // Función falsa que imita el flujo de handleNotificationOpen con try/finally
    let simulateDbError = true;
    let navigated = false;

    async function handleOpenMock(): Promise<boolean> {
      let success = false;
      try {
        if (simulateDbError) {
          throw new Error('SQLite disk I/O error transitorio');
        }
        navigated = true;
        success = true;
        return true;
      } catch {
        return false;
      } finally {
        inFlight.delete(dedupeKey);
        if (success) {
          completed.add(dedupeKey);
        }
      }
    }

    // 1er intento: Falla SQLite
    inFlight.add(dedupeKey);
    const firstRes = await handleOpenMock();
    expect(firstRes).toBe(false);
    expect(navigated).toBe(false);
    // La lista de avisos en curso debe quedar limpio
    expect(inFlight.has(dedupeKey)).toBe(false);
    // No debe estar marcado como completado
    expect(completed.has(dedupeKey)).toBe(false);

    // 2do intento: SQLite se recupera
    simulateDbError = false;
    expect(!completed.has(dedupeKey) && !inFlight.has(dedupeKey)).toBe(true);
    inFlight.add(dedupeKey);
    const secondRes = await handleOpenMock();
    expect(secondRes).toBe(true);
    expect(navigated).toBe(true);
    expect(inFlight.has(dedupeKey)).toBe(false);
    expect(completed.has(dedupeKey)).toBe(true);
  });

  it('conserva la intención con su dedupeKey original ante conmutación de paciente sin perder reintento', () => {
    let pendingIntent: { payload: NotificationJobPayload; dedupeKey: string } | null = null;
    const inFlight = new Set<string>();
    const completed = new Set<string>();

    const payloadA: NotificationJobPayload = {
      version: 1,
      notificacionId: 'notif-a-1',
      pacienteId: patientA,
      recordatorioId: 'rec-1',
      revision: 1,
      tipo: 'medicacion',
      destino: '/perfil/medicacion',
    };
    const originalKey = 'notif-a-1:cold-start';

    // Llega notificación de A mientras el paciente activo es B
    const activePatient = patientB;
    if (payloadA.pacienteId !== activePatient) {
      pendingIntent = { payload: payloadA, dedupeKey: originalKey };
      // En el finally de handleNotificationOpen:
      inFlight.delete(originalKey);
    }

    expect(pendingIntent).toBeDefined();
    expect(pendingIntent?.dedupeKey).toBe(originalKey);
    expect(inFlight.has(originalKey)).toBe(false);
    expect(completed.has(originalKey)).toBe(false);

    // Al seleccionar paciente A:
    const newActivePatient = patientA;
    if (newActivePatient === pendingIntent?.payload.pacienteId) {
      const keyToProcess = pendingIntent.dedupeKey;
      expect(keyToProcess).toBe(originalKey);
      expect(!completed.has(keyToProcess) && !inFlight.has(keyToProcess)).toBe(true);
    }
  });
});

import { PatientContextManager } from './patient-context-manager';
import { FakeSessionAdapter, signInAs } from '../services/session/testing/fake-session-adapter';
import { FakeAssistantAdapter } from '../services/assistant/fake-assistant-adapter';
import type { PatientRepository } from '../data/local/repository';
import type { SqlConnection } from '../data/local/core/sql';
import * as resourceStorage from '../data/local/files/resource-storage';
import * as storageService from '../features/education/infographic-storage-service';
import { runBulkInfographicDownload } from '../features/education/bulk-download-coordinator';
import type { EducationalCatalogReader } from '../features/education/educational-catalog-service';

describe('LocalDataProvider Context Teardown and Operation Tracking', () => {
  it('trackOperation protege el contador frente a excepciones síncronas y asíncronas', async () => {
    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };
    const manager = new PatientContextManager({
      sessionAdapter,
      assistantAdapter,
      router,
    });

    // 1. Error inmediato: la función falla antes de devolver una promesa
    await expect(
      manager.trackOperation(() => {
        throw new Error('Error síncrono inmediato');
      }),
    ).rejects.toThrow('Error síncrono inmediato');

    // El contador debe quedar en 0
    expect(manager.getActiveOperations()).toBe(0);

    // 2. Error después: la promesa falla
    await expect(
      manager.trackOperation(async () => {
        throw new Error('Error asíncrono');
      }),
    ).rejects.toThrow('Error asíncrono');

    expect(manager.getActiveOperations()).toBe(0);

    // 3. Operación exitosa
    const result = await manager.trackOperation(async () => 42);
    expect(result).toBe(42);
    expect(manager.getActiveOperations()).toBe(0);

    // 4. Rechazo mientras se cierra la sesión
    const teardownPromise = manager.closeActiveContext('manual_close');
    await expect(manager.trackOperation(async () => 'bloqueado')).rejects.toThrow(
      'Operación rechazada: el contexto se encuentra en proceso de cierre.',
    );
    expect(manager.getActiveOperations()).toBe(0);
    await teardownPromise;
  });

  it('una operación que nunca termina no impide cerrar la sesión: a los 10 s se borran las credenciales', async () => {
    vi.useFakeTimers();
    try {
      const sessionAdapter = new FakeSessionAdapter();
      const logout = vi.spyOn(sessionAdapter, 'logout');
      const manager = new PatientContextManager({
        sessionAdapter,
        assistantAdapter: new FakeAssistantAdapter(),
        router: { replace: () => undefined, push: () => undefined },
      });
      await signInAs(manager, sessionAdapter, patientA);
      void manager.trackOperation(() => new Promise<never>(() => undefined));
      let settled = false;
      const teardown = manager.closeActiveContext('manual_close').then((result) => {
        settled = true;
        return result;
      });
      await vi.advanceTimersByTimeAsync(9_000);
      expect(settled).toBe(false);
      expect(logout).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_500);
      const result = await teardown;
      expect(logout).toHaveBeenCalledTimes(1);
      expect(sessionAdapter.getCurrentUser()).toBeNull();
      expect(result.unfinishedOperations).toBe(1);
      expect(result.cancelledPatientId).toBe(patientA);
      expect(manager.getIsClosing()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('una operación que termina antes del límite se espera completa antes de cerrar', async () => {
    vi.useFakeTimers();
    try {
      const sessionAdapter = new FakeSessionAdapter();
      const logout = vi.spyOn(sessionAdapter, 'logout');
      const manager = new PatientContextManager({
        sessionAdapter,
        assistantAdapter: new FakeAssistantAdapter(),
        router: { replace: () => undefined, push: () => undefined },
      });
      await signInAs(manager, sessionAdapter, patientA);
      let saved = false;
      void manager.trackOperation(
        () =>
          new Promise<void>((resolve) =>
            setTimeout(() => {
              saved = true;
              resolve();
            }, 4_000),
          ),
      );
      const teardown = manager.closeActiveContext('manual_close');
      await vi.advanceTimersByTimeAsync(3_000);
      expect(logout).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_500);
      const result = await teardown;
      expect(saved).toBe(true);
      expect(logout).toHaveBeenCalledTimes(1);
      expect(result.unfinishedOperations).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('closeActiveContext realiza fase 1 en menos de 1 segundo, comparte la promesa y drena escrituras activas', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);
    expect(manager.getPatientId()).toBe(patientA);

    // Simular que el Paciente A está guardando algo
    let finishWrite!: () => void;
    const writePromise = new Promise<void>((resolve) => {
      finishWrite = resolve;
    });

    const writeTracker = manager.trackOperation(async () => {
      await writePromise;
      return 'guardado_completado';
    });

    expect(manager.getActiveOperations()).toBe(1);

    // Empezar a cerrar la sesión del paciente y medir la Fase 1
    const t0 = Date.now();
    const teardown1 = manager.closeActiveContext('manual_close');
    const phase1Duration = Date.now() - t0;

    // Fase 1 debe ejecutarse inmediatamente (< 100 ms << 1000 ms)
    expect(phase1Duration).toBeLessThan(100);
    expect(manager.getPatientId()).toBeNull();
    expect(manager.getContextEpoch()).toBe(2);

    // Las llamadas al mismo tiempo comparten la misma promesa
    const teardown2 = manager.closeActiveContext('manual_close');
    expect(teardown1).toBe(teardown2);

    // Finalizar la escritura en curso
    finishWrite();
    const writeResult = await writeTracker;
    expect(writeResult).toBe('guardado_completado');

    // Esperar a que termine el cierre
    const result = await teardown1;
    expect(result.success).toBe(true);
    expect(result.cancelledPatientId).toBe(patientA);
    expect(result.pendingNotificationsCount).toBe(0);
    expect(manager.getActiveOperations()).toBe(0);
    expect(manager.getIsClosing()).toBe(false);
    expect(sessionAdapter.getCurrentUser()).toBeNull();
  });

  it('cerrar contexto cancela la sesión de descarga en curso del paciente, drenando el primer archivo y evitando que comience el segundo', async () => {
    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };

    const manager = new PatientContextManager({
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    const catalog: EducationalCatalogReader = {
      async getCategories() {
        return [];
      },
      async getAllResources() {
        return [
          {
            id: 'info-d1',
            title: 'Infografía Uno',
            category: 1,
            categoryName: 'General',
            description: 'D1',
            type: 'infografia',
            version: '1.0.0',
          },
          {
            id: 'info-d2',
            title: 'Infografía Dos',
            category: 1,
            categoryName: 'General',
            description: 'D2',
            type: 'infografia',
            version: '1.0.0',
          },
        ];
      },
      async getResourcesByCategory() {
        return [];
      },
      async getResourceById() {
        return null;
      },
    };

    const mockRepo = {
      education: {
        listLocalCopies: async () => [],
      },
    } as unknown as PatientRepository;

    const mockDb = {} as unknown as SqlConnection;

    vi.spyOn(resourceStorage, 'resourceFileExists').mockReturnValue(false);

    let resolveFirstDownload!: () => void;
    let signalFirstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((r) => {
      signalFirstStarted = r;
    });
    const firstDownloadPromise = new Promise<void>((r) => {
      resolveFirstDownload = r;
    });

    const downloadSpy = vi
      .spyOn(storageService, 'downloadAndSaveInfographic')
      .mockImplementation(async ({ resource }) => {
        if (resource.id === 'info-d1') {
          signalFirstStarted();
          await firstDownloadPromise;
        }
      });

    // Iniciar descarga registrada en trackOperation
    const downloadPromise = manager.trackOperation(async () => {
      return await runBulkInfographicDownload({
        patientId: patientA,
        repository: mockRepo,
        database: mockDb,
        catalogReader: catalog,
      });
    });

    // Esperar a que el primer archivo esté efectivamente en curso
    await firstStartedPromise;
    expect(manager.getActiveOperations()).toBe(1);

    // Pedir cerrar la sesión del paciente mientras se guarda el primer archivo
    const teardownPromise = manager.closeActiveContext('change_patient');

    // Desbloquear el primer archivo para que termine su guardado
    resolveFirstDownload();

    // Esperar tanto la descarga como el cierre
    const [downloadResult, teardownResult] = await Promise.all([downloadPromise, teardownPromise]);

    // El resultado de la descarga debe reportar cancelación y 1 archivo guardado
    expect(downloadResult.cancelled).toBe(true);
    expect(downloadResult.downloaded).toBe(1);
    expect(downloadResult.pendingResources).toHaveLength(1);
    expect(downloadResult.pendingResources[0].id).toBe('info-d2');

    // El cierre terminó bien para el paciente saliente
    expect(teardownResult.success).toBe(true);
    expect(teardownResult.cancelledPatientId).toBe(patientA);
    expect(manager.getActiveOperations()).toBe(0);

    // Verificación crítica: el segundo archivo nunca comenzó
    expect(downloadSpy).toHaveBeenCalledTimes(1);
  });

  it('entrar con otra cuenta fuerza y espera el cierre del contexto previo antes de activar el nuevo', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);
    expect(manager.getPatientId()).toBe(patientA);

    let resolveActiveOperation!: () => void;
    const activeOperationPromise = new Promise<void>((resolve) => {
      resolveActiveOperation = resolve;
    });

    const activeOp = manager.trackOperation(async () => {
      await activeOperationPromise;
    });

    // Iniciar cambio hacia Paciente B mientras Paciente A tiene una operación en curso
    const selectPromise = signInAs(manager, sessionAdapter, patientB);

    // Mientras la operación de A está en curso, Paciente B no debe haber sido activado aún
    expect(manager.getPatientId()).toBeNull();
    expect(manager.getIsClosing()).toBe(true);

    // Concluir la operación de A
    resolveActiveOperation();
    await activeOp;
    await selectPromise;

    // Ahora el activo debe ser el Paciente B y la sesión de A se cerró bien
    expect(manager.getIsClosing()).toBe(false);
    expect(manager.getPatientId()).toBe(patientB);
    expect(sessionAdapter.getCurrentUser()?.id).toBe(patientB);
  });

  it('cierre provocado por session_required cancela la agenda nativa tras abrir SQLite', async () => {
    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter({ shouldSimulateSessionRequired: true });
    let replacedRoute = '';
    const router = {
      replace: (r: string) => {
        replacedRoute = r;
      },
      push: () => undefined,
    };

    // 1. Al principio coordinator es null (como en el primer render, antes de abrir SQLite)
    const manager = new PatientContextManager({
      database: null,
      coordinator: null,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    // 2. Después abre SQLite y se configura el NotificationCoordinator
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');

    manager.setDatabase(db);
    manager.setCoordinator(coordinator);

    // 3. Paciente A se activa y tiene recordatorios programados en SQLite y la agenda nativa
    await signInAs(manager, sessionAdapter, patientA);
    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const reconcileResult = await coordinator.reconcile(patientA, () => true);
    expect(reconcileResult.programadasConfirmadas).toBeGreaterThan(0);
    expect(adapter.scheduled.size).toBeGreaterThan(0);

    // 4. El asistente recibe un mensaje cuyo adaptador responde con session_required
    await manager.assistantController.send('Consulta que expirará la sesión');

    // Esperar microtareas para que el callback de session_required termine el cierre
    await new Promise((r) => setTimeout(r, 60));

    // 5. Revisar que la función actual llamó a closeActiveContext con el coordinador activo:
    // La agenda del paciente en el adaptador nativo debe quedar cancelada
    expect(adapter.scheduled.size).toBe(0);
    // El router se fue a la pantalla de «inicia sesión»
    expect(replacedRoute).toBe('/acceso?motivo=sesion_requerida');
    // La sesión del paciente dejó de valer
    expect(manager.getPatientId()).toBeNull();
    // La sesión fue cerrada
    expect(sessionAdapter.getCurrentUser()).toBeNull();
  });

  it('consulta tardía de handleNotificationOpen no recrea una intención si el contexto ya se cerró', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };

    const manager = new PatientContextManager({
      database: db,
      coordinator: null,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    const payloadA: NotificationJobPayload = {
      version: 1,
      notificacionId: 'notif-tardia-1',
      pacienteId: patientA,
      recordatorioId: 'rec-1',
      revision: 1,
      tipo: 'registro_vitales',
      destino: '/vitales/registrar',
    };

    // Interceptar temporalmente db.first para intercalar un cierre de contexto mientras la consulta SQLite está en curso
    const originalFirst = db.first.bind(db);
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      // Simular demora y llamar a closeActiveContext mientras se consulta SQLite
      await manager.closeActiveContext('manual_close');
      return originalFirst(sql, params);
    };

    const result = await manager.handleNotificationOpen(payloadA, 'dedupe-tardia');

    // La apertura debió ser rechazada
    expect(result.navigated).toBe(false);
    expect(result.status).toBe('discarded');
    // Y no debe haber recreado ninguna intención pendiente
    expect(manager.getPendingNotificationIntent()).toBeNull();
  });

  it('deduplicación previene aperturas duplicadas simultáneas y posteriores al éxito', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);
    const scheduledJobs = Array.from(adapter.scheduled.values());
    const payload = scheduledJobs[0].payload!;

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const pushedRoutes: string[] = [];
    const router = {
      replace: () => undefined,
      push: (route: string) => {
        pushedRoutes.push(route);
      },
    };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    const dedupeKey = `${payload.notificacionId}:test-channel`;

    // 1. Dos llamadas simultáneas con la misma clave
    const [res1, res2] = await Promise.all([
      manager.handleNotificationOpen(payload, dedupeKey),
      manager.handleNotificationOpen(payload, dedupeKey),
    ]);

    // Solo una debe abrir la pantalla y la otra se debe detectar como repetida
    const navigatedCount = [res1, res2].filter((r) => r.status === 'navigated').length;
    const duplicateCount = [res1, res2].filter((r) => r.status === 'duplicate').length;
    expect(navigatedCount).toBe(1);
    expect(duplicateCount).toBe(1);
    expect(pushedRoutes).toHaveLength(1);
    expect(pushedRoutes[0]).toBe('/vitales/registrar');

    // 2. Llamada posterior con la misma clave ya completada
    const res3 = await manager.handleNotificationOpen(payload, dedupeKey);
    expect(res3.status).toBe('duplicate');
    expect(res3.navigated).toBe(false);
    expect(pushedRoutes).toHaveLength(1); // Sigue siendo 1, no hubo segunda navegación
  });

  it('conserva la intención pendiente ante fallo transitorio de base de datos y la procesa en el reintento', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);
    const scheduledJobs = Array.from(adapter.scheduled.values());
    const payload = scheduledJobs[0].payload!;

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const pushedRoutes: string[] = [];
    const router = {
      replace: () => undefined,
      push: (route: string) => {
        pushedRoutes.push(route);
      },
    };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    const dedupeKey = `${payload.notificacionId}:test-channel`;

    // 1. Llega un aviso antes de elegir paciente: se guarda para abrirlo después
    const initialRes = await manager.handleNotificationOpen(payload, dedupeKey);
    expect(initialRes.status).toBe('pending_saved');
    expect(manager.getPendingNotificationIntent()).not.toBeNull();

    // 2. Simular fallo temporal en SQLite
    const originalFirst = db.first.bind(db);
    let simulateFailure = true;
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      if (simulateFailure) {
        throw new Error('SQLITE_BUSY: database is temporarily locked');
      }
      return originalFirst(sql, params);
    };

    // 3. Al elegir paciente, se abre su sesión
    await signInAs(manager, sessionAdapter, patientA);

    // 4. Intentar procesar la intención pendiente durante el error pasajero
    const failedAttempt = await manager.processPendingNotificationIntent();
    expect(failedAttempt.status).toBe('transient_failure');
    expect(failedAttempt.navigated).toBe(false);
    // Clave: la intención pendiente no debe haber sido eliminada ante error pasajero
    expect(manager.getPendingNotificationIntent()).not.toBeNull();
    expect(pushedRoutes).toHaveLength(0);

    // 5. Se resuelve el problema pasajero
    simulateFailure = false;

    // 6. El reintento abre bien el aviso guardado
    const retryAttempt = await manager.processPendingNotificationIntent();
    expect(retryAttempt.status).toBe('navigated');
    expect(retryAttempt.navigated).toBe(true);
    expect(pushedRoutes).toHaveLength(1);
    expect(pushedRoutes[0]).toBe('/vitales/registrar');
    // Como ya abrió la pantalla, el aviso guardado se borra
    expect(manager.getPendingNotificationIntent()).toBeNull();
  });

  it('guarda una nueva intención ante fallo transitorio SQL con paciente activo y la procesa en el reintento', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);
    const scheduledJobs = Array.from(adapter.scheduled.values());
    const payloadA = scheduledJobs[0].payload!;
    const dedupeKey = `${payloadA.notificacionId}:channel-1`;

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const pushedRoutes: string[] = [];
    const router = {
      replace: () => undefined,
      push: (route: string) => {
        pushedRoutes.push(route);
      },
    };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    // 1. Simular error pasajero en SQLite mientras el paciente A está activo
    let simulateFailure = true;
    const originalFirst = db.first.bind(db);
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      if (simulateFailure) {
        throw new Error('SQLITE_BUSY: locked');
      }
      return originalFirst(sql, params);
    };

    // Toque de notificación con paciente ya activo
    const failureRes = await manager.handleNotificationOpen(payloadA, dedupeKey);
    expect(failureRes.status).toBe('transient_failure');
    expect(failureRes.navigated).toBe(false);

    // Clave: la intención debe haber quedado guardada como pendiente a pesar de que el paciente ya estaba activo
    const pending = manager.getPendingNotificationIntent();
    expect(pending).not.toBeNull();
    expect(pending?.payload.notificacionId).toBe(payloadA.notificacionId);
    expect(pending?.dedupeKey).toBe(dedupeKey);
    expect(pushedRoutes).toHaveLength(0);

    // 2. Se resuelve el error pasajero
    simulateFailure = false;

    // 3. El reintento abre bien el aviso guardado
    const retryRes = await manager.processPendingNotificationIntent();
    expect(retryRes.status).toBe('navigated');
    expect(retryRes.navigated).toBe(true);
    expect(pushedRoutes).toEqual(['/vitales/registrar']);
    expect(manager.getPendingNotificationIntent()).toBeNull();
  });

  it('la finalización de un intento antiguo desfasado no libera la reserva de un nuevo intento con la misma clave', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);
    const scheduledJobs = Array.from(adapter.scheduled.values());
    const payloadA = scheduledJobs[0].payload!;
    const dedupeKey = `${payloadA.notificacionId}:channel-1`;

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const pushedRoutes: string[] = [];
    const router = {
      replace: () => undefined,
      push: (route: string) => {
        pushedRoutes.push(route);
      },
    };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    // Controlar la pausa de las dos consultas
    let resolveFirstQuery!: () => void;
    const firstQueryPromise = new Promise<void>((r) => {
      resolveFirstQuery = r;
    });

    let resolveSecondQuery!: () => void;
    const secondQueryPromise = new Promise<void>((r) => {
      resolveSecondQuery = r;
    });

    let queryCount = 0;
    const originalFirst = db.first.bind(db);
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      queryCount++;
      if (queryCount === 1) {
        // Pausar intento 1
        await firstQueryPromise;
      } else if (queryCount === 2) {
        // Pausar intento 2
        await secondQueryPromise;
      }
      return originalFirst(sql, params);
    };

    // 1. Iniciar intento 1 con paciente A activo
    const promiseAttempt1 = manager.handleNotificationOpen(payloadA, dedupeKey);

    // 2. Cambiar de paciente: cerrar A, elegir B, cerrar B y volver a A
    await manager.closeActiveContext('change_patient');
    await signInAs(manager, sessionAdapter, patientB);
    await manager.closeActiveContext('change_patient');
    await signInAs(manager, sessionAdapter, patientA);

    // 3. Iniciar intento 2 con la misma dedupeKey
    const promiseAttempt2 = manager.handleNotificationOpen(payloadA, dedupeKey);

    // Comprobar que la reserva del intento 2 está registrada en curso
    expect(manager.getInFlightNotifications().has(dedupeKey)).toBe(true);

    // 4. Terminar intento 1 antiguo
    resolveFirstQuery();
    const result1 = await promiseAttempt1;
    expect(result1.status).toBe('discarded');
    expect(result1.navigated).toBe(false);

    // Clave: la finalización del intento 1 no debe haber liberado la reserva del intento 2
    expect(manager.getInFlightNotifications().has(dedupeKey)).toBe(true);

    // 5. Un evento repetido llega mientras intento 2 sigue en curso -> debe detectarse como duplicado
    const duplicateAttempt = await manager.handleNotificationOpen(payloadA, dedupeKey);
    expect(duplicateAttempt.status).toBe('duplicate');
    expect(duplicateAttempt.navigated).toBe(false);

    // 6. Terminar intento 2
    resolveSecondQuery();
    const result2 = await promiseAttempt2;
    expect(result2.status).toBe('navigated');
    expect(result2.navigated).toBe(true);

    // Exactamente una sola navegación en total
    expect(pushedRoutes).toHaveLength(1);
    expect(pushedRoutes[0]).toBe('/vitales/registrar');
    expect(manager.getInFlightNotifications().has(dedupeKey)).toBe(false);
    expect(manager.getCompletedNotifications().has(dedupeKey)).toBe(true);
  });

  it('descarte definitivo por registro inexistente tras activar paciente elimina la intención conservada', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };

    const manager = new PatientContextManager({
      database: db,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    const payloadA: NotificationJobPayload = {
      version: 1,
      notificacionId: 'notif-inexistente-1',
      pacienteId: patientA,
      recordatorioId: 'rec-inexistente',
      revision: 1,
      tipo: 'registro_vitales',
      destino: '/vitales/registrar',
    };
    const dedupeKey = `${payloadA.notificacionId}:channel-1`;

    // 1. Llega un aviso antes de elegir paciente: se guarda como pending_saved
    const resSave = await manager.handleNotificationOpen(payloadA, dedupeKey);
    expect(resSave.status).toBe('pending_saved');
    expect(manager.getPendingNotificationIntent()).not.toBeNull();

    // 2. Al elegir paciente, se abre su sesión
    await signInAs(manager, sessionAdapter, patientA);

    // 3. Abrir el aviso guardado: en SQLite ese aviso no existe
    const resProcess = await manager.processPendingNotificationIntent();
    expect(resProcess.status).toBe('discarded');
    expect(resProcess.navigated).toBe(false);

    // Clave: la intención debe haber sido retirada tras el descarte definitivo
    expect(manager.getPendingNotificationIntent()).toBeNull();
  });

  it('descarte definitivo por revisión incompatible durante el reintento elimina la intención conservada', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);
    const scheduledJobs = Array.from(adapter.scheduled.values());
    const payloadA = scheduledJobs[0].payload!;
    const dedupeKey = `${payloadA.notificacionId}:channel-1`;

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const router = { replace: () => undefined, push: () => undefined };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    // 1. Simular error pasajero en primer intento
    let simulateFailure = true;
    const originalFirst = db.first.bind(db);
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      if (simulateFailure) {
        throw new Error('SQLITE_BUSY: locked');
      }
      return originalFirst(sql, params);
    };

    const firstRes = await manager.handleNotificationOpen(payloadA, dedupeKey);
    expect(firstRes.status).toBe('transient_failure');
    expect(manager.getPendingNotificationIntent()).not.toBeNull();

    // 2. SQLite vuelve a funcionar, pero el aviso cambió de versión (por ejemplo, se editó el recordatorio)
    simulateFailure = false;
    await db.run('UPDATE notificacion_local SET revision = 99 WHERE id = ?', [
      payloadA.notificacionId,
    ]);

    // 3. El reintento ve que la versión ya no coincide y descarta el aviso (discarded)
    const retryRes = await manager.processPendingNotificationIntent();
    expect(retryRes.status).toBe('discarded');
    expect(retryRes.navigated).toBe(false);

    // Clave: la intención debe haber sido retirada tras el descarte definitivo
    expect(manager.getPendingNotificationIntent()).toBeNull();
  });

  it('un intento antiguo desfasado no elimina una intención nueva guardada en un contexto posterior', async () => {
    const db = open();
    await migrateDatabase(db);
    await seedPatientContextIfEmpty(db, patientA, patientB);

    const repo = createReminderRepository(db, patientA);
    await repo.setPreferences(true);
    await repo.saveRule({
      tipo: 'registro_vitales',
      diasSemana: [1, 2, 3, 4, 5, 6, 7],
      horasMinutos: ['08:00'],
      zonaHoraria: 'America/Santiago',
      habilitado: true,
    });
    const adapter = new FakeNotificationAdapter();
    const coordinator = new NotificationCoordinator(db, adapter, () => '2026-10-13T00:00:00Z');
    await coordinator.reconcile(patientA);
    const scheduledJobs = Array.from(adapter.scheduled.values());
    const payloadA = scheduledJobs[0].payload!;
    const dedupeKeyOld = `${payloadA.notificacionId}:channel-old`;
    const dedupeKeyNew = `${payloadA.notificacionId}:channel-new`;

    const sessionAdapter = new FakeSessionAdapter();
    const assistantAdapter = new FakeAssistantAdapter();
    const pushedRoutes: string[] = [];
    const router = {
      replace: () => undefined,
      push: (route: string) => {
        pushedRoutes.push(route);
      },
    };

    const manager = new PatientContextManager({
      database: db,
      coordinator,
      sessionAdapter,
      assistantAdapter,
      router,
    });

    await signInAs(manager, sessionAdapter, patientA);

    // Pausar la consulta del intento 1 antiguo
    let resolveFirstQuery!: () => void;
    const firstQueryPromise = new Promise<void>((r) => {
      resolveFirstQuery = r;
    });

    let isFirstCall = true;
    const originalFirst = db.first.bind(db);
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      if (isFirstCall) {
        isFirstCall = false;
        await firstQueryPromise;
      }
      return originalFirst(sql, params);
    };

    // 1. El intento 1 parte con el paciente A (sesión número 1) y queda en pausa
    const promiseAttempt1 = manager.handleNotificationOpen(payloadA, dedupeKeyOld);

    // 2. Cambiar contexto: cerrar A (epoch 2), abrir B (epoch 3), cerrar B (epoch 4), volver a A (epoch 5)
    await manager.closeActiveContext('change_patient');
    await signInAs(manager, sessionAdapter, patientB);
    await manager.closeActiveContext('change_patient');
    await signInAs(manager, sessionAdapter, patientA);

    // 3. En contexto nuevo (epoch 5), simular error pasajero que guarda una nueva intención
    let simulateTransientFailure = true;
    db.first = async <T>(sql: string, params?: SqlValue[]): Promise<T | null> => {
      if (simulateTransientFailure) {
        throw new Error('SQLITE_BUSY: locked');
      }
      return originalFirst(sql, params);
    };

    const newIntentRes = await manager.handleNotificationOpen(payloadA, dedupeKeyNew);
    expect(newIntentRes.status).toBe('transient_failure');
    const newPendingIntent = manager.getPendingNotificationIntent();
    expect(newPendingIntent).not.toBeNull();
    expect(newPendingIntent?.dedupeKey).toBe(dedupeKeyNew);

    // 4. Reanudar intento 1 antiguo: termina con discarded debido al cambio de época
    resolveFirstQuery();
    const oldRes = await promiseAttempt1;
    expect(oldRes.status).toBe('discarded');

    // Clave: el descarte del intento 1 antiguo no debe haber borrado la intención nueva guardada en epoch 5
    expect(manager.getPendingNotificationIntent()).not.toBeNull();
    expect(manager.getPendingNotificationIntent()?.dedupeKey).toBe(dedupeKeyNew);

    // 5. Se resuelve el error pasajero en epoch 5 y el reintento navega exitosamente
    simulateTransientFailure = false;
    const retryRes = await manager.processPendingNotificationIntent();
    expect(retryRes.status).toBe('navigated');
    expect(retryRes.navigated).toBe(true);
    expect(pushedRoutes).toHaveLength(1);
    expect(manager.getPendingNotificationIntent()).toBeNull();
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import type { ReminderNotificationKind } from '../notifications/notification-copy';
import { randomUUID } from 'node:crypto';
import type {
  GatewayRecordatorio,
  GatewayAgenda,
  GatewayPayloadNotificacion,
} from '@quimiocare/contracts';
import { AGENDA_POLICY, reminderOccurrence } from '@quimiocare/contracts/agenda';
import { createSqliteTestHarness } from '../../data/local/testing/sqlite-test-harness';
import { migrateDatabase } from '../../data/local/migrations';
import { agendaRepository } from '../../data/agenda/agenda-repository';
import { enqueueOperational } from '../../data/agenda/operational-outbox';
import {
  AgendaCoordinator,
  notificationPayload,
  type AgendaBinding,
  type AgendaNotifications,
  type NativeAgendaData,
} from './agenda-coordinator';
const harness = createSqliteTestHarness();
afterEach(() => harness.cleanup());
const binding: AgendaBinding = {
  owner: '964d32f1-6941-579f-9f08-b60342194da9',
  environment: 'demo:coordinator',
  localPatientId: '11111111-1111-4111-8111-111111111111',
  sessionId: '33333333-3333-4333-8333-333333333333',
  installationId: '44444444-4444-4444-8444-444444444444',
  contextKey: 'synthetic-context-hash',
};
const rule: GatewayRecordatorio = {
  id: 'ed21a163-0102-4b25-98af-4b3552cc87ad',
  tipo: 'signos',
  titulo: 'Signos',
  zona_horaria: 'America/Santiago',
  horas: ['08:00'],
  dias_semana: [1, 2, 3, 4, 5, 6, 7],
  fecha_inicio: '2026-01-01',
  fecha_fin: null,
  activo: true,
  version: 1,
  creado_en: '2026-10-01T00:00:00Z',
  actualizado_en: '2026-10-01T00:00:00Z',
  canal: 'push_con_respaldo_local',
  respaldo_segundos: 30,
};
class Native implements AgendaNotifications {
  alarms = new Set<string>();
  allowed = true;
  failSchedule = false;
  failCancel = false;
  pending = new Map<
    string,
    { data: NativeAgendaData; at: string | null; kind?: ReminderNotificationKind }
  >();
  presentations = 0;
  cancelled: string[] = [];
  async permission() {
    return this.allowed;
  }
  async list() {
    return [...this.pending].map(([id, v]) => ({ id, data: v.data }));
  }
  async schedule(
    id: string,
    at: string | null,
    data: NativeAgendaData,
    kind?: ReminderNotificationKind,
  ) {
    if (this.failSchedule) throw new Error('schedule failed');
    if (at === null) this.presentations++;
    this.pending.set(id, { data, at, kind });
    if (at !== null) this.alarms.add(id);
    return id;
  }
  async cancel(id: string) {
    if (this.failCancel) throw new Error('cancel failed');
    this.cancelled.push(id);
    this.pending.delete(id);
    this.alarms.delete(id);
  }
}
async function setup(rules = [rule]) {
  const db = harness.open();
  await migrateDatabase(db);
  const native = new Native();
  let now = '2026-10-29T10:59:00Z',
    active = true;
  const create = () =>
      new AgendaCoordinator(
        db,
        binding,
        native,
        () => {
          if (!active) throw new Error('changed');
        },
        randomUUID,
        () => now,
      ),
    coordinator = create();
  const snapshot = (version = 1): GatewayAgenda => ({
    version_agenda: version,
    hora_servidor: now,
    desde: '2026-10-28',
    hasta: '2026-11-01',
    recordatorios: rules,
    cumplimientos: [],
    politica: AGENDA_POLICY,
  });
  await coordinator.repository.snapshot(snapshot());
  const o = reminderOccurrence(rule, '2026-10-29', '08:00')!;
  const payload: GatewayPayloadNotificacion = {
    tipo: 'recordatorio',
    sesion_id: binding.sessionId,
    recordatorio_id: rule.id,
    version_recordatorio: 1,
    ocurrencia_id: o.ocurrencia_id,
    programado_en: o.programado_en,
    respaldo_en: o.respaldo_en,
    vence_en: o.vence_en,
  };
  return {
    db,
    native,
    coordinator,
    create,
    payload,
    snapshot,
    setNow: (v: string) => {
      now = v;
    },
    close: () => {
      active = false;
    },
  };
}
describe('Push y respaldo local de agenda (lógica, aceptación Android aparte)', () => {
  it.each(['signos', 'epro', 'medicacion'] as const)(
    'selecciona el motivo %s desde la regla local validada para respaldo y push',
    async (tipo) => {
      const s = await setup([
        { ...rule, tipo, titulo: 'Dato privado que no se muestra en notificaciones' },
      ]);
      await s.coordinator.reconcile();
      expect([...s.native.pending.values()].every((v) => v.kind === tipo)).toBe(true);
      s.setNow('2026-10-29T11:00:10Z');
      expect(await s.coordinator.processPush(s.payload)).toBe('presented');
      const shown = [...s.native.pending.values()].find((v) => v.at === null)!;
      expect(shown.kind).toBe(tipo);
      expect(JSON.stringify(shown.data)).not.toContain('Dato privado');
      expect(notificationPayload(shown.data.payload)).toBe(true);
      expect(Object.keys(shown.data.payload)).not.toContain('titulo');
    },
  );

  it('rearma al reabrir aunque Expo conserve los IDs de alarmas borradas por force-stop', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.native.alarms.clear();
    expect(s.native.pending.size).toBe(14);
    const reopened = s.create();
    expect((await reopened.reconcile()).confirmed).toBe(14);
    expect(s.native.alarms.size).toBe(14);
    expect(s.native.pending.size).toBe(14);
  });
  it('requestNativeRefresh vuelve a programar toda la agenda en el mismo coordinador', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    // Simula alarmas programadas sin permiso de alarma exacta: se reemplazan al concederlo.
    s.native.alarms.clear();
    await s.coordinator.reconcile();
    expect(s.native.alarms.size).toBe(0);
    s.coordinator.requestNativeRefresh();
    expect((await s.coordinator.reconcile()).confirmed).toBe(14);
    expect(s.native.alarms.size).toBe(14);
    expect(s.native.pending.size).toBe(14);
  });
  it('no acredita cobertura por preferencias guardadas si falla el rearme nativo', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.native.alarms.clear();
    s.native.failSchedule = true;
    expect(await s.create().reconcile()).toMatchObject({ confirmed: 0, until: null });
    expect(s.native.pending.size).toBe(14);
    expect(s.native.alarms.size).toBe(0);
  });
  it('programa solo las 64 más próximas, nominal+30s, y conserva cobertura real', async () => {
    const dense = {
      ...rule,
      horas: ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00'],
    };
    const s = await setup([dense]);
    const result = await s.coordinator.reconcile();
    expect(result.confirmed).toBe(64);
    expect(result.truncated).toBe(48);
    expect(s.native.pending.size).toBe(64);
    const first = [...s.native.pending.values()][0]!;
    expect(first.at).toBe('2026-10-29T11:00:30.000Z');
    expect((await s.coordinator.coverage())?.until).toBe(result.until);
    await s.coordinator.reconcile();
    expect(s.native.pending.size).toBe(64);
  });
  it('no inventa cobertura cuando la programación nativa falla', async () => {
    const s = await setup();
    s.native.failSchedule = true;
    const result = await s.coordinator.reconcile();
    expect(result.confirmed).toBe(0);
    expect(result.until).toBeNull();
    expect(await s.db.first('SELECT count(*) AS n FROM qc_gateway_outbox')).toEqual({ n: 0 });
  });
  it('mantiene respaldo hasta procesar push y deduplica entre dos coordinadores', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    const before = s.native.cancelled.length;
    s.setNow('2026-10-29T11:00:10Z');
    const result = await Promise.all([
      s.coordinator.processPush(s.payload),
      s.create().processPush(s.payload),
    ]);
    expect(result.sort()).toEqual(['duplicate', 'presented']);
    expect(s.native.presentations).toBe(1);
    expect(s.native.cancelled.length).toBe(before + 1);
    const rows = await s.db.all<{ body_json: string }>('SELECT body_json FROM qc_gateway_outbox');
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!.body_json).evento).toBe('push_procesado');
    await s.coordinator.reconcile();
    expect(s.native.pending.size).toBe(14); // 13 future backups + one already presented native notice.
  });
  it('un push tardío no presenta ni cancela el respaldo y su acuse es idempotente', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.setNow('2026-10-29T11:02:00Z');
    expect(await s.coordinator.processPush(s.payload)).toBe('late');
    await s.coordinator.processPush(s.payload);
    expect(s.native.presentations).toBe(0);
    expect(s.native.cancelled).toEqual([]);
    expect(await s.db.first('SELECT count(*) AS n FROM qc_gateway_outbox')).toEqual({ n: 1 });
  });
  it('descarta asociación ajena, versión obsoleta, instante alterado y vencimiento', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.setNow('2026-10-29T11:00:10Z');
    for (const payload of [
      { ...s.payload, sesion_id: randomUUID() },
      { ...s.payload, version_recordatorio: 2 },
      { ...s.payload, programado_en: '2026-10-29T11:00:01Z' },
      { ...s.payload, temperatura: 39 },
    ])
      expect(await s.coordinator.processPush(payload)).toBe('discarded');
    s.setNow('2026-10-29T11:10:00Z');
    expect(await s.coordinator.processPush(s.payload)).toBe('discarded');
    expect(s.native.presentations).toBe(0);
  });
  // Prueba S04 con dos teléfonos: el Redmi no conocía el horario creado en el otro teléfono y
  // descartó el push. Tampoco tenía respaldo local, así que no avisó.
  describe('push de un horario que este teléfono aún no conoce', () => {
    const other: GatewayRecordatorio = {
      ...rule,
      id: '9f0c7a52-5d43-4e8e-9a51-0b6f1c2d3e4f',
      tipo: 'medicacion',
      titulo: 'Creado en otro teléfono',
    };
    const pushFor = (r: GatewayRecordatorio, sessionId = binding.sessionId) => {
      const o = reminderOccurrence(r, '2026-10-29', '08:00')!;
      return {
        tipo: 'recordatorio',
        sesion_id: sessionId,
        recordatorio_id: r.id,
        version_recordatorio: r.version,
        ocurrencia_id: o.ocurrencia_id,
        programado_en: o.programado_en,
        respaldo_en: o.respaldo_en,
        vence_en: o.vence_en,
      } satisfies GatewayPayloadNotificacion;
    };
    it('en segundo plano lo presenta con el texto genérico, una sola vez y aunque pasen los 2 min', async () => {
      const s = await setup();
      await s.coordinator.reconcile();
      s.setNow('2026-10-29T11:05:00Z');
      expect(await s.coordinator.processPush(pushFor(other))).toBe('presented');
      const shown = [...s.native.pending.values()].find((v) => v.at === null)!;
      expect(shown.kind).toBeUndefined();
      expect(JSON.stringify(shown.data)).not.toContain('Creado en otro teléfono');
      expect(await s.coordinator.processPush(pushFor(other))).toBe('duplicate');
      expect(s.native.presentations).toBe(1);
    });
    it('con la app abierta actualiza la agenda y lo presenta como un horario conocido', async () => {
      const s = await setup();
      await s.coordinator.reconcile();
      let refreshed = 0;
      s.coordinator.setAgendaRefresher(async () => {
        refreshed++;
        await s.coordinator.repository.snapshot({ ...s.snapshot(2), recordatorios: [rule, other] });
      });
      s.setNow('2026-10-29T11:00:10Z');
      expect(await s.coordinator.processPush(pushFor(other))).toBe('presented');
      expect(refreshed).toBe(1);
      const shown = [...s.native.pending.values()].find((v) => v.at === null)!;
      expect(shown.kind).toBe('medicacion');
      // Un aviso que ya se mostró no recibe otra alarma de respaldo al ponerse al día.
      await s.coordinator.reconcile();
      const backup = 'qc06:' + binding.sessionId + ':' + pushFor(other).ocurrencia_id + ':backup';
      expect(s.native.alarms.has(backup)).toBe(false);
      // Un horario conocido no vuelve a pedir la agenda.
      expect(await s.coordinator.processPush(s.payload)).toBe('presented');
      expect(refreshed).toBe(1);
    });
    it('si la actualización falla sin red, lo presenta igual con el texto genérico', async () => {
      const s = await setup();
      s.coordinator.setAgendaRefresher(async () => {
        throw new Error('sin red');
      });
      s.setNow('2026-10-29T11:00:10Z');
      expect(await s.coordinator.processPush(pushFor(other))).toBe('presented');
      expect([...s.native.pending.values()].find((v) => v.at === null)!.kind).toBeUndefined();
    });
    it('descarta otra sesión, un push vencido, uno más viejo que la copia local y uno borrado aquí', async () => {
      const s = await setup([{ ...rule, version: 2 }]);
      s.setNow('2026-10-29T11:00:10Z');
      expect(await s.coordinator.processPush(pushFor(other, randomUUID()))).toBe('discarded');
      expect(await s.coordinator.processPush(pushFor(rule))).toBe('discarded');
      await s.coordinator.repository.intent(other.id, 'delete', { version: 1 });
      expect(await s.coordinator.processPush(pushFor(other))).toBe('discarded');
      const t = await setup();
      t.setNow('2026-10-29T11:10:00Z');
      expect(await t.coordinator.processPush(pushFor(other))).toBe('discarded');
      expect(s.native.presentations + t.native.presentations).toBe(0);
    });
  });
  it('suprime todos los signos del día al SAVE incluso sin ACK y conserva medicación', async () => {
    const medication = { ...rule, id: randomUUID(), tipo: 'medicacion' as const };
    const s = await setup([rule, medication]);
    await s.coordinator.reconcile();
    s.setNow('2026-10-29T11:00:10Z');
    await s.db.transaction((tx) =>
      enqueueOperational(
        tx,
        binding,
        'completion',
        {
          operacion_id: randomUUID(),
          tipo_registro: 'signos',
          fecha_local: '2026-10-29',
          zona_horaria: 'America/Santiago',
          registrado_en: '2026-10-29T11:00:10Z',
        },
        '2026-10-29T11:00:10Z',
      ),
    );
    expect(await s.coordinator.processPush(s.payload)).toBe('discarded');
    await s.coordinator.reconcile();
    const today = [...s.native.pending.values()].filter((v) =>
      v.data.payload.ocurrencia_id.includes(':2026-10-29:'),
    );
    expect(today).toHaveLength(1);
    expect(today[0]!.data.payload.recordatorio_id).toBe(medication.id);
  });
  it('conciliar permiso revocado cancela y vuelve a programar tras recuperarlo', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.native.allowed = false;
    expect((await s.coordinator.reconcile()).confirmed).toBe(0);
    expect(s.native.pending.size).toBe(0);
    s.native.allowed = true;
    expect((await s.coordinator.reconcile()).confirmed).toBe(14);
  });
  it('una cancelación fallida se conserva pendiente sin volver a presentar el push', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.native.failCancel = true;
    s.setNow('2026-10-29T11:00:10Z');
    expect(await s.coordinator.processPush(s.payload)).toBe('presented');
    expect(await s.coordinator.processPush(s.payload)).toBe('duplicate');
    expect(s.native.presentations).toBe(1);
    expect(await s.coordinator.reconcile()).toMatchObject({
      confirmed: 13,
      wanted: 13,
      pendingCancellations: 1,
    });
    s.native.failCancel = false;
    await s.coordinator.reconcile();
    expect(
      s.native.pending.has('qc06:' + binding.sessionId + ':' + s.payload.ocurrencia_id + ':backup'),
    ).toBe(false);
  });
  it('conserva tombstones sin volver a cancelar todos los avisos históricos en cada apertura', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    const next = { ...rule, version: 2, horas: ['09:00'] };
    await s.coordinator.repository.snapshot({ ...s.snapshot(2), recordatorios: [next] });
    await s.coordinator.reconcile();
    expect(s.native.cancelled.length).toBe(14);
    s.native.cancelled = [];
    await s.coordinator.reconcile();
    expect(s.native.cancelled).toEqual([]);
    expect(s.native.pending.size).toBe(14);
  });
  it('solo observaciones reales generan respaldo_observado/abierto con UUID estable', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    expect(await s.db.first('SELECT count(*) AS n FROM qc_gateway_outbox')).toEqual({ n: 0 });
    const data = [...s.native.pending.values()][0]!.data;
    s.setNow('2026-10-29T11:02:01Z');
    expect(await s.coordinator.observe({ ...data, contexto: 'other' }, 'opened')).toBeNull();
    await s.coordinator.observe(data, 'received');
    expect(await s.coordinator.observe(data, 'opened')).toBe('/vitales/registrar');
    await s.coordinator.observe(data, 'opened');
    expect(await s.db.first('SELECT count(*) AS n FROM qc_gateway_outbox')).toEqual({ n: 2 });
  });
  describe('historial de avisos que llegaron a este teléfono', () => {
    it('muestra una sola vez el aviso recibido por push y luego abierto', async () => {
      const s = await setup([{ ...rule, tipo: 'epro', titulo: 'Responder cuestionario' }]);
      await s.coordinator.reconcile();
      expect(await s.coordinator.repository.activity(25)).toEqual([]);
      s.setNow('2026-10-29T11:00:10Z');
      await s.coordinator.processPush(s.payload);
      const received = {
        id: s.payload.ocurrencia_id,
        tipo: 'epro',
        titulo: 'Responder cuestionario',
        programadoEn: '2026-10-29T11:00:00.000Z',
        recibidoEn: '2026-10-29T11:00:10Z',
        abiertoEn: null,
      };
      expect(await s.coordinator.repository.activity(25)).toEqual([received]);
      const data = [...s.native.pending.values()].find((v) => v.at === null)!.data;
      s.setNow('2026-10-29T11:03:00Z');
      await s.coordinator.observe(data, 'opened');
      expect(await s.coordinator.repository.activity(25)).toEqual([
        { ...received, abiertoEn: '2026-10-29T11:03:00Z' },
      ]);
    });
    it('incluye la alarma de respaldo y conserva el aviso si se elimina el recordatorio', async () => {
      const s = await setup();
      await s.coordinator.reconcile();
      const data = [...s.native.pending.values()][0]!.data;
      s.setNow('2026-10-29T11:02:01Z');
      await s.coordinator.observe(data, 'received');
      await s.coordinator.repository.acknowledgeDelete(rule.id);
      expect(await s.coordinator.repository.activity(25)).toEqual([
        {
          id: s.payload.ocurrencia_id,
          tipo: null,
          titulo: null,
          programadoEn: '2026-10-29T11:00:00.000Z',
          recibidoEn: '2026-10-29T11:02:01Z',
          abiertoEn: null,
        },
      ]);
    });
    it('no inventa la hora de llegada si la app se enteró del aviso recién al abrirlo', async () => {
      const s = await setup();
      await s.coordinator.reconcile();
      const data = [...s.native.pending.values()][0]!.data;
      s.setNow('2026-10-29T11:05:00Z');
      await s.coordinator.observe(data, 'opened');
      expect(await s.coordinator.repository.activity(25)).toMatchObject([
        { recibidoEn: null, abiertoEn: '2026-10-29T11:05:00Z' },
      ]);
    });
    it('ordena del más reciente al más antiguo, respeta el límite y no mezcla cuentas', async () => {
      const s = await setup([{ ...rule, horas: ['08:00', '09:00'] }]);
      await s.coordinator.reconcile();
      const at = (hour: string) =>
        [...s.native.pending.values()].find((v) =>
          v.data.payload.ocurrencia_id.endsWith('2026-10-29:' + hour),
        )!.data;
      const [first, second] = [at('0800'), at('0900')];
      s.setNow('2026-10-29T11:01:00Z');
      await s.coordinator.observe(first, 'received');
      s.setNow('2026-10-29T12:01:00Z');
      await s.coordinator.observe(second, 'received');
      const ids = async (limit: number) =>
        (await s.coordinator.repository.activity(limit)).map((v) => v.id);
      expect(await ids(25)).toEqual([second.payload.ocurrencia_id, first.payload.ocurrencia_id]);
      expect(await ids(1)).toEqual([second.payload.ocurrencia_id]);
      for (const other of [
        { ...binding, environment: 'otro' },
        { ...binding, owner: '22222222-2222-4222-8222-222222222222' },
      ])
        expect(await agendaRepository(s.db, other, () => undefined).activity(25)).toEqual([]);
    });
  });
  it('abrir el aviso de un medicamento lleva a su registro sin confirmar ninguna toma', async () => {
    const medicationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const s = await setup([{ ...rule, tipo: 'medicacion', medicamento_paciente_id: medicationId }]);
    await s.coordinator.reconcile();
    s.setNow('2026-10-29T11:02:01Z');
    const data = [...s.native.pending.values()][0]!.data;
    expect(await s.coordinator.observe(data, 'opened')).toBe(
      '/medicamentos?medicamentoId=' + medicationId,
    );
    expect(await s.db.first('SELECT count(*) AS n FROM qc_medication_intake_log')).toEqual({
      n: 0,
    });
  });
  it('cerrar cancela únicamente trabajos persistidos de esta asociación', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.native.pending.set('foreign', {
      data: {
        quimiocare_agenda: 1,
        contexto: 'other',
        instalacion_id: randomUUID(),
        canal: 'respaldo',
        payload: { ...s.payload, sesion_id: randomUUID() },
      },
      at: '2026-10-29T11:02:00Z',
    });
    await s.coordinator.close();
    expect([...s.native.pending.keys()]).toEqual(['foreign']);
  });
  it('no procesa un contexto cerrado ni atribuye éxito por un ticket remoto', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    s.close();
    await expect(s.coordinator.processPush(s.payload)).rejects.toThrow('changed');
    expect(await s.db.first('SELECT count(*) AS n FROM qc_gateway_outbox')).toEqual({ n: 0 });
  });
  it('un coordinador cerrado no reactiva avisos después de revocar la asociación', async () => {
    const s = await setup();
    await s.coordinator.reconcile();
    await s.coordinator.close();
    await expect(s.coordinator.reconcile()).rejects.toThrow('cerrado');
    expect(s.native.pending.size).toBe(0);
  });
  it('el validador estricto no acepta campos clínicos ni identificadores civiles incoherentes', async () => {
    const s = await setup();
    expect(notificationPayload(s.payload)).toBe(true);
    expect(notificationPayload({ ...s.payload, nombre: 'Nombre' })).toBe(false);
    expect(
      notificationPayload({
        ...s.payload,
        ocurrencia_id: s.payload.ocurrencia_id.replace(':1:', ':2:'),
      }),
    ).toBe(false);
  });
});

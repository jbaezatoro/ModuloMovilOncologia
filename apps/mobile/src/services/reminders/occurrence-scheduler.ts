import {
  generateUuid,
  type ReminderRule,
  type ReminderType,
} from '../../data/local/reminders/reminder-types';

export interface MedicationContext {
  id: string;
  nombre: string;
  fechaInicio: string | null; // YYYY-MM-DD
  fechaFin: string | null; // YYYY-MM-DD
  estadoActivo: boolean;
}

export interface OccurrenceCandidate {
  id: string; // id del aviso (UUID)
  recordatorioId: string;
  revision: number;
  tipo: ReminderType;
  medicamentoId?: string;
  fechaPrevistaUtc: string; // fecha y hora en UTC (ISO)
  fechaCivilLocal: string; // YYYY-MM-DD
  horaMinutoLocal: string; // HH:mm
}

export interface SchedulerResult {
  totalCalculadas: number;
  seleccionadas: OccurrenceCandidate[];
  truncadas: number;
  cubiertoHastaIso: string | null;
  reglasAfectadas: string[];
}

export interface SchedulerOptions {
  now?: Date;
  zonaHoraria?: string;
  ventanaDias?: number; // por defecto 14
  limiteTrabajos?: number; // por defecto 128
  idGenerator?: () => string;
}

/**
 * Devuelve el día de la semana de una fecha, contando 1 = lunes hasta 7 = domingo (mes de 1 a 12).
 */
function getIsoDayOfWeek(year: number, month: number, day: number): number {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dow = d.getUTCDay(); // 0 = Domingo, 1 = Lunes, ..., 6 = Sábado
  return dow === 0 ? 7 : dow;
}

/**
 * Escribe un número con 2 dígitos (5 queda «05»).
 */
function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

/**
 * Pasa una fecha y hora local (en la zona horaria indicada) a UTC.
 * Resuelve siempre igual los cambios de horario de verano.
 */
export function civilToUtcIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): string {
  // Dice qué fecha y hora local corresponde a un instante UTC
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  });

  function getLocalParts(d: Date) {
    const parts = formatter.formatToParts(d);
    let y = 0,
      m = 0,
      dt = 0,
      h = 0,
      min = 0;
    for (const p of parts) {
      if (p.type === 'year') y = parseInt(p.value, 10);
      if (p.type === 'month') m = parseInt(p.value, 10);
      if (p.type === 'day') dt = parseInt(p.value, 10);
      if (p.type === 'hour') {
        const val = parseInt(p.value, 10);
        h = val === 24 ? 0 : val;
      }
      if (p.type === 'minute') min = parseInt(p.value, 10);
    }
    if (y === 0) {
      return {
        y: d.getUTCFullYear(),
        m: d.getUTCMonth() + 1,
        dt: d.getUTCDate(),
        h: d.getUTCHours(),
        min: d.getUTCMinutes(),
      };
    }
    return { y, m, dt, h, min };
  }

  const targetMinuteOfDay = hour * 60 + minute;
  let estUtc = Date.UTC(year, month - 1, day, hour, minute);

  // Se va ajustando por tanteo; en días normales llega al resultado en uno o dos pasos
  let prevDiff: number | null = null;
  for (let i = 0; i < 4; i++) {
    const loc = getLocalParts(new Date(estUtc));
    const dayDiff =
      (Date.UTC(loc.y, loc.m - 1, loc.dt) - Date.UTC(year, month - 1, day)) / 86400000;
    const locMinuteOfDay = dayDiff * 1440 + loc.h * 60 + loc.min;
    const diff = targetMinuteOfDay - locMinuteOfDay;
    if (diff === 0) {
      return new Date(estUtc).toISOString();
    }
    if (prevDiff !== null && Math.abs(diff) === Math.abs(prevDiff) && diff === -prevDiff) {
      // Si el resultado salta de un lado a otro, es una hora que no existe por el cambio de horario
      break;
    }
    prevDiff = diff;
    estUtc += diff * 60000;
  }

  // Si la hora no existe ese día, se usa el primer minuto válido que viene después
  // (por ejemplo, si las 00:30 no existen, el aviso sale a la 01:00)
  const low = estUtc - 2 * 3600000;
  const high = estUtc + 2 * 3600000;
  let bestUtc: number | null = null;

  for (let t = low; t <= high; t += 60000) {
    const loc = getLocalParts(new Date(t));
    if (loc.y === year && loc.m === month && loc.dt === day) {
      const curMin = loc.h * 60 + loc.min;
      if (curMin === targetMinuteOfDay) {
        return new Date(t).toISOString();
      }
      if (curMin > targetMinuteOfDay) {
        if (bestUtc === null || t < bestUtc) {
          bestUtc = t;
        }
      }
    }
  }

  if (bestUtc !== null) {
    return new Date(bestUtc).toISOString();
  }

  return new Date(estUtc).toISOString();
}

/**
 * Calcula qué avisos hay que programar, sin tocar nada (no lee ni escribe fuera de la función).
 * Solo considera los que caen entre ahora y el fin de la ventana de 14 días, respetando los
 * recordatorios, los medicamentos, el cambio de horario y el tope de 128 avisos.
 */
export function calculateOccurrences(
  rules: readonly ReminderRule[],
  medications: readonly MedicationContext[],
  options: SchedulerOptions = {},
): SchedulerResult {
  const now = options.now ?? new Date();
  const timeZone = options.zonaHoraria ?? 'America/Santiago';
  const ventanaDias = options.ventanaDias ?? 14;
  const limiteTrabajos = options.limiteTrabajos ?? 128;
  const newId = options.idGenerator ?? generateUuid;

  const nowIso = now.toISOString();
  // Fecha y hora local de ahora
  const nowPartsFormatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  });
  const parts = nowPartsFormatter.formatToParts(now);
  let nowYear = 0,
    nowMonth = 0,
    nowDay = 0,
    nowHour = 0,
    nowMinute = 0;
  for (const p of parts) {
    if (p.type === 'year') nowYear = parseInt(p.value, 10);
    if (p.type === 'month') nowMonth = parseInt(p.value, 10);
    if (p.type === 'day') nowDay = parseInt(p.value, 10);
    if (p.type === 'hour') nowHour = parseInt(p.value, 10);
    if (p.type === 'minute') nowMinute = parseInt(p.value, 10);
  }
  if (nowYear === 0) {
    nowYear = now.getUTCFullYear();
    nowMonth = now.getUTCMonth() + 1;
    nowDay = now.getUTCDate();
    nowHour = now.getUTCHours();
    nowMinute = now.getUTCMinutes();
  }

  // Hasta cuándo llega la ventana, en hora local
  const finDeVentanaIso = civilToUtcIso(
    nowYear,
    nowMonth,
    nowDay + ventanaDias,
    nowHour,
    nowMinute,
    timeZone,
  );

  // Medicamentos por id, para buscarlos rápido
  const medMap = new Map<string, MedicationContext>();
  for (const m of medications) {
    medMap.set(m.id, m);
  }

  const allCandidates: OccurrenceCandidate[] = [];

  // Se recorre día a día, desde hoy hasta hoy + ventanaDias
  for (let d = 0; d <= ventanaDias; d++) {
    // Fecha de hoy más 'd' días
    const civilDateObj = new Date(Date.UTC(nowYear, nowMonth - 1, nowDay + d));
    const civilYear = civilDateObj.getUTCFullYear();
    const civilMonth = civilDateObj.getUTCMonth() + 1;
    const civilDay = civilDateObj.getUTCDate();
    const civilDateStr = `${civilYear}-${pad2(civilMonth)}-${pad2(civilDay)}`;
    const dayOfWeek = getIsoDayOfWeek(civilYear, civilMonth, civilDay);

    for (const rule of rules) {
      // Recordatorio inactivo o borrado: se salta
      if (!rule.habilitado || rule.eliminadoEl !== null) continue;

      // ¿Este día de la semana está entre los elegidos en el recordatorio?
      if (!rule.diasSemana.includes(dayOfWeek)) continue;

      // Fechas de inicio y fin del recordatorio
      if (rule.fechaInicio && civilDateStr < rule.fechaInicio) continue;
      if (rule.fechaFin && civilDateStr > rule.fechaFin) continue;

      // Si es de medicamento, se revisa que el medicamento esté activo y dentro de sus fechas
      if (rule.tipo === 'medicacion') {
        if (!rule.medicamentoId) continue;
        const med = medMap.get(rule.medicamentoId);
        if (!med || !med.estadoActivo) continue;
        if (med.fechaInicio && civilDateStr < med.fechaInicio) continue;
        if (med.fechaFin && civilDateStr > med.fechaFin) continue;
      }

      // Una vez por cada hora del recordatorio
      for (const hm of rule.horasMinutos) {
        const [hStr, mStr] = hm.split(':');
        const hour = parseInt(hStr, 10);
        const minute = parseInt(mStr, 10);

        const targetTz = rule.zonaHoraria || timeZone;
        const scheduledUtcIso = civilToUtcIso(
          civilYear,
          civilMonth,
          civilDay,
          hour,
          minute,
          targetTz,
        );

        // Solo si cae después de ahora y antes del fin de la ventana
        if (scheduledUtcIso <= nowIso || scheduledUtcIso >= finDeVentanaIso) continue;

        allCandidates.push({
          id: newId(),
          recordatorioId: rule.id,
          revision: rule.revision,
          tipo: rule.tipo,
          medicamentoId: rule.medicamentoId ?? undefined,
          fechaPrevistaUtc: scheduledUtcIso,
          fechaCivilLocal: civilDateStr,
          horaMinutoLocal: hm,
        });
      }
    }
  }

  // Si un recordatorio quedó con dos avisos a la misma hora (por el cambio de horario), se deja uno
  const seenRuleTime = new Set<string>();
  const deduplicated: OccurrenceCandidate[] = [];
  for (const cand of allCandidates) {
    const key = `${cand.recordatorioId}:${cand.fechaPrevistaUtc}`;
    if (!seenRuleTime.has(key)) {
      seenRuleTime.add(key);
      deduplicated.push(cand);
    }
  }

  // Se ordenan por hora y, si empatan, por recordatorio, para que el orden sea siempre el mismo
  deduplicated.sort((a, b) => {
    const timeCmp = a.fechaPrevistaUtc.localeCompare(b.fechaPrevistaUtc);
    if (timeCmp !== 0) return timeCmp;
    return a.recordatorioId.localeCompare(b.recordatorioId);
  });

  const totalCalculadas = deduplicated.length;

  if (totalCalculadas <= limiteTrabajos) {
    return {
      totalCalculadas,
      seleccionadas: deduplicated,
      truncadas: 0,
      cubiertoHastaIso:
        deduplicated.length > 0 ? deduplicated[deduplicated.length - 1].fechaPrevistaUtc : null,
      reglasAfectadas: [],
    };
  }

  // Se cortan en 128 avisos como máximo
  const seleccionadas = deduplicated.slice(0, limiteTrabajos);
  const sobrantes = deduplicated.slice(limiteTrabajos);
  const reglasAfectadasSet = new Set<string>();
  for (const s of sobrantes) {
    reglasAfectadasSet.add(s.recordatorioId);
  }

  return {
    totalCalculadas,
    seleccionadas,
    truncadas: totalCalculadas - limiteTrabajos,
    cubiertoHastaIso: seleccionadas[seleccionadas.length - 1].fechaPrevistaUtc,
    reglasAfectadas: Array.from(reglasAfectadasSet),
  };
}

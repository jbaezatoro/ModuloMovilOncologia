export const DEFAULT_FORMS_TIMEZONE = 'America/Santiago';

export interface DailyFormContext {
  fechaSeguimiento: string; // YYYY-MM-DD, fecha local de Chile
  periodoClave: string; // dia:YYYY-MM-DD
  zonaHoraria: string;
  iniciadoEn: string; // fecha y hora UTC (ISO)
  ventanaDesde: string; // UTC (ISO); inicio de las 24 horas que el paciente debe recordar
  ventanaHasta: string; // UTC (ISO); fin de esas 24 horas
}

const CIVIL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Devuelve la fecha local (YYYY-MM-DD) de un instante en la zona horaria indicada.
 * Usa Intl.DateTimeFormat para que los cambios de horario de verano no la desordenen.
 */
export function getCivilDateInTimeZone(
  dateInput: Date | string = new Date(),
  timeZone: string = DEFAULT_FORMS_TIMEZONE,
): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) {
    throw new Error(`Fecha inválida suministrada: ${String(dateInput)}`);
  }

  let targetTz = timeZone || DEFAULT_FORMS_TIMEZONE;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: targetTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
  } catch {
    targetTz = DEFAULT_FORMS_TIMEZONE;
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: targetTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
  }

  let year = '';
  let month = '';
  let day = '';

  for (const p of parts) {
    if (p.type === 'year') year = p.value;
    if (p.type === 'month') month = p.value.padStart(2, '0');
    if (p.type === 'day') day = p.value.padStart(2, '0');
  }

  return `${year}-${month}-${day}`;
}

/**
 * Arma la clave del período diario a partir de una fecha.
 * Ejemplo: '2026-10-18' -> 'dia:2026-10-18'
 */
export function formatDailyPeriodKey(fechaSeguimiento: string): string {
  const trimmed = fechaSeguimiento.trim();
  if (!CIVIL_DATE_REGEX.test(trimmed)) {
    throw new Error(`Fecha de seguimiento inválida para clave de período: '${fechaSeguimiento}'`);
  }
  return `dia:${trimmed}`;
}

/**
 * Lee una clave de período diario. Si no tiene el formato 'dia:YYYY-MM-DD', devuelve null.
 */
export function parseDailyPeriodKey(periodoClave: string): { fechaSeguimiento: string } | null {
  if (!periodoClave || typeof periodoClave !== 'string') return null;
  const trimmed = periodoClave.trim();
  if (!trimmed.startsWith('dia:')) return null;
  const fechaSeguimiento = trimmed.slice(4);
  if (!CIVIL_DATE_REGEX.test(fechaSeguimiento)) return null;
  return { fechaSeguimiento };
}

/**
 * Prepara las fechas de un seguimiento diario nuevo: la fecha en hora de Chile
 * (America/Santiago) y las 24 horas anteriores que el paciente debe recordar.
 */
export function createDailyFormContext(options?: {
  now?: Date | string;
  timeZone?: string;
}): DailyFormContext {
  const now = options?.now
    ? typeof options.now === 'string'
      ? new Date(options.now)
      : options.now
    : new Date();

  if (isNaN(now.getTime())) {
    throw new Error(`Fecha inválida suministrada para contexto diario: ${String(options?.now)}`);
  }

  const timeZone = options?.timeZone || DEFAULT_FORMS_TIMEZONE;
  const fechaSeguimiento = getCivilDateInTimeZone(now, timeZone);
  const periodoClave = formatDailyPeriodKey(fechaSeguimiento);
  const iniciadoEn = now.toISOString();

  // Las 24 horas antes de empezar el formulario
  const ventanaDesde = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const ventanaHasta = iniciadoEn;

  return {
    fechaSeguimiento,
    periodoClave,
    zonaHoraria: timeZone,
    iniciadoEn,
    ventanaDesde,
    ventanaHasta,
  };
}

/**
 * Dice si la clave del período corresponde a la fecha de hoy en la zona horaria del usuario.
 */
export function isDailyPeriodCurrent(
  periodoClave: string,
  nowInput: Date | string = new Date(),
  timeZone: string = DEFAULT_FORMS_TIMEZONE,
): boolean {
  const parsed = parseDailyPeriodKey(periodoClave);
  if (!parsed) return false;
  const today = getCivilDateInTimeZone(nowInput, timeZone);
  return parsed.fechaSeguimiento === today;
}

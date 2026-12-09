import { getCivilPartsInTimeZone } from './reminder-status';

export function getCivilDateInTimeZone(date: Date, timeZone = 'America/Santiago'): string {
  return getCivilPartsInTimeZone(date.toISOString(), timeZone).civilDate;
}

const CIVIL_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Dice si un texto es una fecha real con formato YYYY-MM-DD (considera los años bisiestos).
 */
export function isValidCivilDate(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const match = CIVIL_DATE_REGEX.exec(value.trim());
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Dice si un texto es una hora válida HH:mm de 24 horas (00:00 a 23:59).
 */
export function isValidTimeHhMm(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  return TIME_HH_MM_REGEX.test(value.trim());
}

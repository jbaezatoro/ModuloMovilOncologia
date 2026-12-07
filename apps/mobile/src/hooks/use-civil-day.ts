import { agendaDate, agendaInstant, shiftAgendaDate } from '@quimiocare/contracts/agenda';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Margen después de la medianoche, para que al despertar el temporizador ya sea el día nuevo. */
const AFTER_MIDNIGHT_MS = 250;
/** Lo más que puede esperar un temporizador de JavaScript. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Devuelve la fecha de hoy en Chile (America/Santiago, la misma zona de la agenda y los formularios)
 * y la actualiza sola: a la medianoche, aunque la app siga abierta, y al volver del segundo plano,
 * por si el temporizador no alcanzó a correr mientras la app estaba en pausa.
 */
export function useCivilDay(): string {
  const [day, setDay] = useState(() => agendaDate(Date.now()));
  useEffect(() => {
    const next = Date.parse(agendaInstant(shiftAgendaDate(day, 1), '00:00'));
    const wait = Math.min(MAX_TIMEOUT_MS, Math.max(0, next - Date.now()) + AFTER_MIDNIGHT_MS);
    const timer = setTimeout(() => setDay(agendaDate(Date.now())), wait);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setDay(agendaDate(Date.now()));
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [day]);
  return day;
}

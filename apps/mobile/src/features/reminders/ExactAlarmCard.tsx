import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { BodyText, InfoCard, SectionTitle, VisualButton } from '../../components/Visual';
import { exactAlarms } from '../../services/notifications/exact-alarm-native';
import type { ExactAlarmService } from '../../services/notifications/exact-alarm';

/**
 * Pide el permiso «Alarmas y recordatorios» de Android. Sin él los avisos quedan inexactos y el
 * ahorro de batería puede atrasarlos. Si el paciente vuelve de los ajustes con el permiso dado,
 * los avisos se reprograman (useReminderReconciliation) y esta tarjeta se oculta.
 */
export function ExactAlarmCard({
  service = exactAlarms,
}: {
  /** Solo para pruebas, si no se pasa, usa el módulo de Android. */
  service?: ExactAlarmService;
}) {
  const [allowed, setAllowed] = useState(() => service.allowed());

  useEffect(() => {
    setAllowed(service.allowed());
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setAllowed(service.allowed());
    });
    return () => subscription.remove();
  }, [service]);

  if (Platform.OS !== 'android' || allowed) return null;
  return (
    <InfoCard>
      <SectionTitle>Para que tus avisos suenen a la hora exacta</SectionTitle>
      <BodyText>
        Tu teléfono puede atrasar los avisos para ahorrar batería. Permite «Alarmas y recordatorios»
        para QuimioCare y vuelve a la app.
      </BodyText>
      <VisualButton
        label="Permitir alarmas exactas"
        secondary
        onPress={() => {
          // Si el sistema no puede abrir los ajustes, la tarjeta sigue visible para reintentar.
          service.openSettings().catch(() => undefined);
        }}
      />
    </InfoCard>
  );
}

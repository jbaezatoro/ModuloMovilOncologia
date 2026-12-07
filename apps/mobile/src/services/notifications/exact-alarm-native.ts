import { requireOptionalNativeModule } from 'expo';

import { createExactAlarmService, type ExactAlarmNativeModule } from './exact-alarm';

/** Módulo propio `modules/exact-alarm` (solo Android), en iOS y en las pruebas no existe. */
export const exactAlarms = createExactAlarmService(
  requireOptionalNativeModule<ExactAlarmNativeModule>('ExactAlarm'),
);

// Se guarda el estado del permiso al iniciar la app, para detectar una sola vez cuándo el paciente
// lo da, aunque React vuelva a montar los efectos.
exactAlarms.consumeGrant();

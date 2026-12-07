import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { createExactAlarmService } from './exact-alarm';

// Desde Android 12, expo-notifications solo programa alarmas exactas si el sistema lo permite.
// Sin el permiso usa alarmas inexactas, que el ahorro de batería (Doze) puede atrasar. Google Play limita
// USE_EXACT_ALARM a apps de alarma o calendario, así que se pide SCHEDULE_EXACT_ALARM al paciente.
describe('permisos de alarmas exactas', () => {
  const appJson = JSON.parse(readFileSync(resolve(__dirname, '../../../app.json'), 'utf-8')) as {
    expo: { android: { permissions?: string[] } };
  };

  it('declara SCHEDULE_EXACT_ALARM y no USE_EXACT_ALARM en la configuración de Android', () => {
    expect(appJson.expo.android.permissions).toContain('android.permission.SCHEDULE_EXACT_ALARM');
    expect(appJson.expo.android.permissions).not.toContain('android.permission.USE_EXACT_ALARM');
  });
});

describe('createExactAlarmService', () => {
  const nativeWith = (initial: boolean) => {
    const native = {
      value: initial,
      canScheduleExactAlarms: vi.fn(() => native.value),
      openExactAlarmSettings: vi.fn(async () => undefined),
    };
    return native;
  };

  it('sin módulo nativo (Android 11 o anterior, pruebas) considera permitidas las alarmas', async () => {
    const service = createExactAlarmService(null);
    expect(service.allowed()).toBe(true);
    expect(service.consumeGrant()).toBe(false);
    await expect(service.openSettings()).resolves.toBeUndefined();
  });

  it('informa el estado del sistema y abre los ajustes de «Alarmas y recordatorios»', async () => {
    const native = nativeWith(false);
    const service = createExactAlarmService(native);
    expect(service.allowed()).toBe(false);
    await service.openSettings();
    expect(native.openExactAlarmSettings).toHaveBeenCalledTimes(1);
  });

  it('si el módulo nativo falla, no bloquea la app y considera permitidas las alarmas', () => {
    const service = createExactAlarmService({
      canScheduleExactAlarms: () => {
        throw new Error('nativo no disponible');
      },
      openExactAlarmSettings: async () => undefined,
    });
    expect(service.allowed()).toBe(true);
  });

  it('consumeGrant avisa una sola vez cuando el permiso pasa de denegado a concedido', () => {
    const native = nativeWith(false);
    const service = createExactAlarmService(native);
    expect(service.consumeGrant()).toBe(false); // línea base: denegado
    expect(service.consumeGrant()).toBe(false); // sigue denegado
    native.value = true;
    expect(service.consumeGrant()).toBe(true); // recién concedido
    expect(service.consumeGrant()).toBe(false); // ya informado
  });

  it('consumeGrant no avisa si el permiso ya estaba concedido al abrir la app', () => {
    const service = createExactAlarmService(nativeWith(true));
    expect(service.consumeGrant()).toBe(false);
    expect(service.consumeGrant()).toBe(false);
  });
});

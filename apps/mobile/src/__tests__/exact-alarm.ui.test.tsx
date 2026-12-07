import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus, Platform } from 'react-native';

import { ExactAlarmCard } from '../features/reminders/ExactAlarmCard';
import type { ExactAlarmService } from '../services/notifications/exact-alarm';

jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => ({
    theme: {
      colorScheme: 'light',
      colors: {
        background: '#FFFFFF',
        surface: '#F5F5F5',
        mutedSurface: '#E0E0E0',
        primary: '#00695C',
        onPrimary: '#FFFFFF',
        primaryContainer: '#E0F2EF',
        onPrimaryContainer: '#183B36',
        border: '#D0D0D0',
        text: '#212121',
        secondary: '#555555',
        error: '#D32F2F',
        errorContainer: '#FFEBEE',
        onErrorContainer: '#B71C1C',
        success: '#388E3C',
        warning: '#F57C00',
        pressed: '#E0E0E0',
      },
      spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
      radius: { sm: 12, md: 18, full: 9999 },
    },
  }),
}));

const originalOS = Platform.OS;
function setOS(os: typeof Platform.OS) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
}

function fakeService(initial: boolean) {
  const state = { allowed: initial };
  const service: ExactAlarmService & { state: typeof state } = {
    state,
    allowed: () => state.allowed,
    openSettings: jest.fn(async () => undefined),
    consumeGrant: () => false,
  };
  return service;
}

describe('Tarjeta de alarmas exactas («Alarmas y recordatorios»)', () => {
  afterEach(() => {
    setOS(originalOS);
    jest.restoreAllMocks();
  });

  it('en Android sin el permiso explica el motivo y abre los ajustes del sistema', async () => {
    setOS('android');
    const service = fakeService(false);
    await render(<ExactAlarmCard service={service} />);
    expect(screen.getByText('Para que tus avisos suenen a la hora exacta')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: /Permitir alarmas exactas/ }));
    expect(service.openSettings).toHaveBeenCalledTimes(1);
  });

  it('no se muestra si el permiso ya está concedido ni fuera de Android', async () => {
    setOS('android');
    await render(<ExactAlarmCard service={fakeService(true)} />);
    expect(screen.queryByText('Para que tus avisos suenen a la hora exacta')).toBeNull();

    setOS('ios');
    await render(<ExactAlarmCard service={fakeService(false)} />);
    expect(screen.queryByText('Para que tus avisos suenen a la hora exacta')).toBeNull();
  });

  it('se oculta al volver de los ajustes con el permiso concedido', async () => {
    setOS('android');
    let listener: ((state: AppStateStatus) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      listener = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    const service = fakeService(false);
    await render(<ExactAlarmCard service={service} />);
    expect(screen.getByText('Para que tus avisos suenen a la hora exacta')).toBeTruthy();

    service.state.allowed = true;
    await act(async () => {
      listener?.('active');
    });
    expect(screen.queryByText('Para que tus avisos suenen a la hora exacta')).toBeNull();
  });

  // Si no se pueden abrir los ajustes, no queda un error sin manejar.
  it('si abrir los ajustes falla, la tarjeta sigue visible y no deja un error sin manejar', async () => {
    setOS('android');
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const service = fakeService(false);
      service.openSettings = jest.fn(async () => {
        throw new Error('sin pantalla de alarmas');
      });
      await render(<ExactAlarmCard service={service} />);
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: /Permitir alarmas exactas/ }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(service.openSettings).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
      expect(screen.getByText('Para que tus avisos suenen a la hora exacta')).toBeTruthy();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
});

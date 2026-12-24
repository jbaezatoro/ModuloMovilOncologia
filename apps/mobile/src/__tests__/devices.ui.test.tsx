/// <reference types="jest" />

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { formatDate } from '../data/local/repository';
import { DevicesScreen } from '../features/access/SessionScreens';

const mockRevoke = jest.fn().mockResolvedValue(undefined);
const mockDevices = {
  list: jest.fn().mockResolvedValue({
    items: [
      {
        id: 'sesion-1',
        activa: true,
        creado_en: '2026-12-22T19:36:46.491Z',
        ultima_conexion: '2026-12-23T19:54:05.939Z',
        token_registrado: true,
      },
    ],
    next_cursor: null,
  }),
  pendingCount: jest.fn().mockResolvedValue(0),
  revoke: mockRevoke,
};
const mockData = {
  devices: mockDevices,
  session: { subscribe: () => () => undefined, getSnapshot: () => null },
};

jest.mock('../providers/LocalDataProvider', () => ({ useOptionalLocalData: () => mockData }));
jest.mock('../services/session/native-session', () => ({ registerNativePush: jest.fn() }));
jest.mock('../providers/ThemeProvider', () => {
  const { resolveTheme } = jest.requireActual<typeof import('../theme')>('../theme');
  return { useAppTheme: () => ({ theme: resolveTheme('turquoise', 'light') }) };
});
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: () => true, push: jest.fn(), replace: jest.fn() },
  useCanGoBack: () => true,
}));

describe('Mis dispositivos', () => {
  it('muestra cada teléfono con fechas legibles y sin términos técnicos', async () => {
    await render(<DevicesScreen />);
    expect(await screen.findByText('Teléfono conectado')).toBeTruthy();
    expect(screen.getByText(formatDate('2026-12-22T19:36:46.491Z'))).toBeTruthy();
    expect(screen.getByText(formatDate('2026-12-23T19:54:05.939Z'))).toBeTruthy();
    expect(screen.queryByText(/T19:/)).toBeNull();
    expect(screen.queryByText(/token|push|asociación/i)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Quitar este teléfono' }));
    await waitFor(() => expect(mockRevoke).toHaveBeenCalledWith('sesion-1'));
  });
});

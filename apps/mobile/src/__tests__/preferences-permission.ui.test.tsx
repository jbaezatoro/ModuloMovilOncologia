/// <reference types="jest" />
import { Linking } from 'react-native';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { PreferencesScreen } from '../features/profile/ProfileScreen';
import { ThemeProvider } from '../providers/ThemeProvider';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => false },
  useNavigation: () => ({ dispatch: jest.fn() }),
  useFocusEffect: (callback: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require('react');
    React.useEffect(callback, [callback]);
  },
}));
jest.mock('expo-router/react-navigation', () => ({
  usePreventRemove: jest.fn(),
  useNavigationState: (selector: (state: { index: number }) => unknown) => selector({ index: 0 }),
}));
jest.mock('../services/session/native-session', () => ({ registerNativePush: jest.fn() }));
jest.mock('../providers/LocalDataProvider', () => ({ useLocalData: () => mockData }));

let mockPermission: { status: string; canAskAgain: boolean; channelStatus: string };
let mockEnabled = true;
const mockData = {
  repository: {
    reminders: {
      getPreferences: async () => ({ enabled: mockEnabled, updatedAt: null }),
      setPreferences: jest.fn(),
    },
  },
  notificationAdapter: { getPermissionState: jest.fn(async () => mockPermission) },
  trackOperation: async (work: () => Promise<unknown>) => work(),
  bumpRemindersRevision: jest.fn(),
};

async function renderPreferences() {
  await render(
    <ThemeProvider>
      <PreferencesScreen />
    </ThemeProvider>,
  );
}

describe('Preferencias: estado real de los avisos en Android', () => {
  beforeEach(() => {
    mockEnabled = true;
    mockPermission = { status: 'granted', canAskAgain: true, channelStatus: 'enabled' };
  });
  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  it('con permiso concedido dice que los avisos están activados', async () => {
    await renderPreferences();
    expect(await screen.findByText('Tus avisos están activados en este teléfono.')).toBeTruthy();
    expect(screen.queryByText('Avisos bloqueados en Android')).toBeNull();
  });

  it('con las notificaciones bloqueadas en Android lo advierte y abre los Ajustes', async () => {
    mockPermission = { status: 'denied', canAskAgain: false, channelStatus: 'enabled' };
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await renderPreferences();
    expect(await screen.findByText('Avisos bloqueados en Android')).toBeTruthy();
    expect(screen.queryByText('Tus avisos están activados en este teléfono.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Abrir Ajustes de Android' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('con el canal de avisos bloqueado también lo advierte', async () => {
    mockPermission = { status: 'granted', canAskAgain: true, channelStatus: 'blocked' };
    await renderPreferences();
    expect(await screen.findByText('Avisos bloqueados en Android')).toBeTruthy();
  });

  it('con los avisos pausados en la app no muestra la advertencia de Android', async () => {
    mockEnabled = false;
    mockPermission = { status: 'denied', canAskAgain: false, channelStatus: 'enabled' };
    await renderPreferences();
    expect(
      await screen.findByText(
        'Todos tus avisos están pausados. Tus horarios guardados se conservan.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Avisos bloqueados en Android')).toBeNull();
  });

  it('revisa el permiso otra vez al volver de los Ajustes de Android', async () => {
    const { AppState } = jest.requireActual('react-native');
    const listeners: Array<(state: string) => void> = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _event: string,
      listener: (state: string) => void,
    ) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }) as never);
    await renderPreferences();
    expect(await screen.findByText('Tus avisos están activados en este teléfono.')).toBeTruthy();
    mockPermission = { status: 'denied', canAskAgain: false, channelStatus: 'enabled' };
    await act(async () => {
      listeners.forEach((listener) => listener('active'));
    });
    expect(await screen.findByText('Avisos bloqueados en Android')).toBeTruthy();
  });
});

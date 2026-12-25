/// <reference types="jest" />
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { HttpSessionAdapter } from '../services/session/http-session-adapter';
import { sessionConfig } from '../services/session/session-config';
import type { CredentialVault } from '../services/session/credential-vault';
const mockData: { identitySession: HttpSessionAdapter | null } = { identitySession: null };
jest.mock('../providers/LocalDataProvider', () => ({ useOptionalLocalData: () => mockData }));
jest.mock('../services/session/native-session', () => ({ registerNativePush: jest.fn() }));
jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { resolveTheme } = require('../theme');
    return { theme: resolveTheme('turquoise', 'light') };
  },
}));
const mockRouterReplace = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    navigate: jest.fn(),
    replace: (...args: unknown[]) => mockRouterReplace(...args),
    canGoBack: () => false,
    back: jest.fn(),
  },
  useCanGoBack: () => false,
}));
import { IdentityScreen, OnlineConsentScreen } from '../features/access/SessionScreens';
import { formatDate } from '../data/local/repository';
const owner = '964d32f1-6941-579f-9f08-b60342194da9',
  term = '8fa30249-41a0-434f-a624-36dfba1c0cd1',
  operation = 'e2f21f9e-9ab1-439c-93b7-9d24e3f52410';
const config = sessionConfig({
  APP_ENV: 'universidad-demo',
  CLINICAL_URL: 'https://clinical.test',
  GATEWAY_URL: 'https://gateway.test',
  AUTH_URL: 'https://auth.test',
  AUTH_ISSUER: 'https://auth.test',
  AUTH_AUDIENCE: 'authenticated',
  AUTH_PUBLIC_KEY: 'synthetic-public-key',
  AUTH_REDIRECT_URI: 'quimiocare://acceso/oauth',
})!;
async function setup(revoked = false, missingContext = false) {
  const values = new Map<string, string>(),
    vault: CredentialVault = {
      read: async (k) => values.get(k) ?? null,
      write: async (k, v) => {
        values.set(k, v);
      },
      remove: async (k) => {
        values.delete(k);
      },
    };
  let required = true;
  const bodies: Record<string, unknown>[] = [];
  const definition = {
    id: term,
    codigo: 'TERMINOS_PLATAFORMA',
    version: '1.0',
    titulo: 'Términos de prueba online',
    texto_completo: 'Documento técnico sintético.',
    vigente_desde: '2026-01-01',
    obligatorio: true,
  };
  const current = {
    id: operation,
    paciente_id: owner,
    definicion_terminos_id: term,
    otorgado_el: '2026-10-26T12:00:00Z',
    revocado: revoked,
  };
  const fake: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    let value: unknown;
    if (path === '/api/v1/auth/me')
      value = {
        id: owner,
        email: 'synthetic@example.com',
        nombre: 'Cuenta A',
        rol: 'paciente',
        activo: true,
        estado_incorporacion: 'COMPLETO',
      };
    else if (path.endsWith('perfil-clinico'))
      value = {
        id: '4fc1c087-950d-488d-ad2e-d993ea5ca4cd',
        fecha_actualizacion: '2026-10-26T12:00:00Z',
      };
    else if (path.endsWith('tratamiento-activo'))
      value = {
        id: '8cc30741-9a08-4efb-9369-d88f52c097be',
        tipo_tratamiento_id: '813198b5-15c6-469f-a694-f1616c0bcd1d',
        tipo_tratamiento_codigo: 'quimioterapia',
        tipo_tratamiento_nombre: 'Quimioterapia',
      };
    else if (path.endsWith('/terminos/vigente')) value = definition;
    else if (init?.method === 'POST') {
      bodies.push(JSON.parse(String(init.body)));
      if (!revoked) required = false;
      value = current;
    } else
      value = {
        requiere_aceptacion: required,
        terminos_vigentes: definition,
        consentimiento_actual: current,
        historial_previo: [],
      };
    return {
      status:
        missingContext && (path.endsWith('perfil-clinico') || path.endsWith('tratamiento-activo'))
          ? 404
          : 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify(value),
    } as unknown as Response;
  };
  // Simula la vuelta de Google con la cuenta A.
  const googleLogin = async () => ({
    access_token: 'synthetic-access',
    refresh_token: 'synthetic-refresh',
    token_type: 'bearer',
    expires_in: 3600,
    user: { id: owner },
  });
  const session = new HttpSessionAdapter({
    config,
    vault,
    newId: () => operation,
    fetch: fake,
    googleLogin,
  });
  await session.login({});
  mockData.identitySession = session;
  return { session, bodies };
}
afterEach(() => {
  mockData.identitySession = null;
  mockRouterReplace.mockClear();
});
describe('Online consent in the actual screen and session adapter', () => {
  it('confirms acceptance while showing that a new patient still needs linkage', async () => {
    const { session } = await setup(false, true);
    await render(<OnlineConsentScreen />);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }).props
          .accessibilityState.disabled,
      ).toBe(false),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    );
    expect(
      await screen.findByText(
        'Tu aceptación quedó confirmada. Falta vincular tu tratamiento: solicita tu código desde Perfil.',
      ),
    ).toBeTruthy();
    expect(session.getSnapshot().uploadAllowed).toBe(false);
    expect(mockRouterReplace).toHaveBeenCalledWith('/(tabs)');
  });
  // Error visto en el Redmi: tras aceptar sin vinculación, la pantalla pedía aceptar otra vez.
  it('after accepting without linkage, shows the acceptance as confirmed and does not ask again', async () => {
    const { session } = await setup(false, true);
    const first = await render(<OnlineConsentScreen />);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }).props
          .accessibilityState.disabled,
      ).toBe(false),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    );
    await screen.findByText(/Tu aceptación quedó confirmada/);
    expect(session.getSnapshot().uploadAllowed).toBe(false);
    await first.unmount();
    // El paciente vuelve después a «Consultar mi consentimiento».
    await render(<OnlineConsentScreen />);
    expect(
      await screen.findByText(
        'Tu aceptación de los términos vigentes está confirmada. Los envíos se activarán cuando se vincule tu tratamiento.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    ).toBeNull();
    expect(screen.queryByText(/hasta confirmar tu aceptación/)).toBeNull();
    expect(screen.queryByText('2026-10-26T12:00:00Z')).toBeNull();
    expect(screen.getByText(formatDate('2026-10-26T12:00:00Z'))).toBeTruthy();
  });
  // Si el consentimiento se retiró en la app, eso manda sobre la aceptación que tiene el servidor.
  it('after revoking from the app, does not show the acceptance as confirmed and offers to accept again', async () => {
    const { session } = await setup();
    await session.acceptTerms();
    expect(session.getSnapshot().uploadAllowed).toBe(true);
    await session.revokeConsent();
    await render(<OnlineConsentScreen />);
    expect(
      await screen.findByText(
        'Revocaste tu consentimiento desde esta app. Para reanudar los envíos, vuelve a aceptar los términos vigentes.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Tu aceptación de los términos vigentes está confirmada/)).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    ).toBeTruthy();
  });
  // Visto en el Redmi: con el servidor lento, el botón seguía desactivado sin explicar por qué.
  it('explains why the accept button is waiting while the terms are being checked', async () => {
    const { session } = await setup();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const refresh = session.refreshConsent.bind(session);
    const spy = jest.spyOn(session, 'refreshConsent').mockImplementation(async () => {
      await gate;
      await refresh();
    });
    await render(<OnlineConsentScreen />);
    const button = () =>
      screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' });
    expect(await screen.findByText('Comprobando los términos vigentes…')).toBeTruthy();
    expect(button().props.accessibilityState.disabled).toBe(true);
    release();
    await waitFor(() => expect(button().props.accessibilityState.disabled).toBe(false));
    expect(screen.queryByText('Comprobando los términos vigentes…')).toBeNull();
    spy.mockRestore();
  });
  it('presents a synthetic definition and enables uploads only after C-16 plus fresh C-15', async () => {
    const { session, bodies } = await setup();
    await render(<OnlineConsentScreen />);
    expect(await screen.findByText('Términos de prueba online')).toBeTruthy();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }).props
          .accessibilityState.disabled,
      ).toBe(false),
    );
    expect(session.getSnapshot().uploadAllowed).toBe(false);
    await fireEvent.press(
      screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    );
    expect(await screen.findByText('Tu aceptación quedó confirmada.')).toBeTruthy();
    expect(session.getSnapshot().uploadAllowed).toBe(true);
    expect(bodies).toEqual([
      { definicion_terminos_id: term, operacion_id: operation, codigo: 'TERMINOS_PLATAFORMA' },
    ]);
  });
  it('keeps a 200 revoked replay paused and never displays a successful acceptance', async () => {
    const { session } = await setup(true);
    await render(<OnlineConsentScreen />);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }).props
          .accessibilityState.disabled,
      ).toBe(false),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    );
    expect(await screen.findByText('La cuenta no tiene permiso para esta operación.')).toBeTruthy();
    expect(session.getSnapshot().uploadAllowed).toBe(false);
    expect(screen.queryByText('Tu aceptación quedó confirmada.')).toBeNull();
  });
  it('does not offer a local grant without a configured service', async () => {
    await render(<OnlineConsentScreen />);
    expect(
      await screen.findByText(
        'No podemos consultar los términos ahora. Necesitas revisarlos y confirmar tu aceptación antes de enviar registros.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Acepto y autorizo el tratamiento de mis datos' }),
    ).toBeNull();
  });
});

it('«Sesión y permisos» solo dice que falta vincular cuando está comprobado', async () => {
  const { session } = await setup();
  const base = { ...session.getSnapshot(), state: 'clinical_incomplete' as const };
  const snapshot = jest.spyOn(session, 'getSnapshot').mockReturnValue({ ...base, stale: true });
  const view = await render(<IdentityScreen />);
  expect(screen.getByText('Comprobando sesión')).toBeTruthy();
  expect(screen.queryByText('Tratamiento sin vincular')).toBeNull();
  await view.unmount();

  snapshot.mockReturnValue({ ...base, stale: false });
  await render(<IdentityScreen />);
  expect(screen.getByText('Tratamiento sin vincular')).toBeTruthy();
});

/// <reference types="jest" />
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

type Snapshot = {
  state: string;
  user: { id: string; name: string; isDemo: boolean } | null;
  uploadAllowed: boolean;
  consentRevokedAt: string | null;
  consentRevocationSent?: boolean;
  message: string | null;
  consent: unknown;
  terms: unknown;
};
const terms = { id: 'terminos-1', version: '1.0', vigente: true };
const acceptedConsent = {
  requiere_aceptacion: false,
  terminos_vigentes: terms,
  consentimiento_actual: {
    id: 'acto-1',
    definicion_terminos_id: 'terminos-1',
    otorgado_el: '2026-12-03T12:00:00.000Z',
    revocado: false,
  },
};
const listeners = new Set<() => void>();
let snapshot: Snapshot;
const fakeSession = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => snapshot,
  revokeConsent: jest.fn(async () => {
    snapshot = {
      ...snapshot,
      uploadAllowed: false,
      consentRevokedAt: '2026-12-03T18:00:00.000Z',
      state: 'terms_pending',
    };
    listeners.forEach((listener) => listener());
  }),
};
const mockData = { identitySession: fakeSession, patientId: 'paciente' };
jest.mock('../providers/LocalDataProvider', () => ({ useOptionalLocalData: () => mockData }));
jest.mock('../services/session/native-session', () => ({ registerNativePush: jest.fn() }));
jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { resolveTheme } = require('../theme');
    return { theme: resolveTheme('turquoise', 'light') };
  },
}));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    navigate: (...args: unknown[]) => mockPush(...args),
    replace: jest.fn(),
    canGoBack: () => false,
    back: jest.fn(),
  },
  useCanGoBack: () => false,
}));

import { PrivacyScreen } from '../features/profile/PrivacyScreen';

beforeEach(() => {
  snapshot = {
    state: 'context_ready',
    user: { id: 'cuenta', name: 'Paciente', isDemo: false },
    uploadAllowed: true,
    consentRevokedAt: null,
    message: null,
    consent: acceptedConsent,
    terms,
  };
  listeners.clear();
  fakeSession.revokeConsent.mockClear();
  mockPush.mockClear();
});

describe('Privacidad y mis datos (A.5, Ley 21.719)', () => {
  it('muestra una sección por derecho y lleva a las pantallas que ya existen', async () => {
    await render(<PrivacyScreen />);
    for (const title of [
      'Tu consentimiento',
      'Acceso y copia de tus datos',
      'Corregir tus datos',
      'Eliminar tus datos',
    ])
      expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(/Ley 21\.719/)).toBeTruthy();
    expect(screen.getByText(/desinstalar QuimioCare borra todos sus datos/i)).toBeTruthy();
    await fireEvent.press(screen.getByText('Mi equipo de salud'));
    expect(mockPush).toHaveBeenCalledWith('/perfil/equipo');
  });

  // Con la confirmación en la misma tarjeta, dos toques sin querer retiraban el consentimiento.
  it('pide confirmar en un diálogo y no revoca al tocar el botón ni al cancelar', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await render(<PrivacyScreen />);
      await fireEvent.press(screen.getByRole('button', { name: 'Revocar mi consentimiento' }));
      expect(fakeSession.revokeConsent).not.toHaveBeenCalled();
      expect(alert).toHaveBeenCalledTimes(1);
      const [title, message, buttons] = alert.mock.calls[0]!;
      expect(title).toBe('¿Revocar tu consentimiento?');
      expect(message).toMatch(/los envíos a tu equipo de salud se detendrán/i);
      const cancel = (buttons as AlertButton[]).find((b) => b.text === 'Cancelar');
      expect(cancel?.style).toBe('cancel');
      cancel?.onPress?.();
      expect(fakeSession.revokeConsent).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Sí, revocar' })).toBeNull();
    } finally {
      alert.mockRestore();
    }
  });

  it('al confirmar en el diálogo revoca y ofrece volver a aceptar los términos', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      await render(<PrivacyScreen />);
      await fireEvent.press(screen.getByRole('button', { name: 'Revocar mi consentimiento' }));
      const buttons = alert.mock.calls[0]![2] as AlertButton[];
      const confirm = buttons.find((b) => b.text === 'Revocar');
      expect(confirm?.style).toBe('destructive');
      await act(async () => {
        confirm?.onPress?.();
      });
      expect(fakeSession.revokeConsent).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Revocaste tu consentimiento el/)).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Volver a aceptar los términos' }));
      expect(mockPush).toHaveBeenCalledWith('/perfil/consentimientos');
    } finally {
      alert.mockRestore();
    }
  });

  it.each([
    [true, /servidor de QuimioCare ya registró/, /aún no confirma/],
    [false, /servidor de QuimioCare aún no confirma/, /ya registró/],
  ])('indica si el servidor registró la revocación (%s)', async (sent, shown, hidden) => {
    snapshot = {
      ...snapshot,
      uploadAllowed: false,
      consentRevokedAt: '2026-12-03T18:00:00.000Z',
      consentRevocationSent: sent,
      state: 'terms_pending',
    };
    await render(<PrivacyScreen />);
    expect(screen.getByText(shown)).toBeTruthy();
    expect(screen.queryByText(hidden)).toBeNull();
    // En ambos casos el centro de salud debe saberlo por el paciente.
    expect(screen.getByText(/Avísale a tu equipo de salud/)).toBeTruthy();
  });

  // No se ofrece retirar un consentimiento que no se dio o que no está confirmado.
  it.each([
    ['con términos pendientes', { ...acceptedConsent, requiere_aceptacion: true }],
    ['sin verificar (sin conexión)', null],
  ])('%s no ofrece revocar y lleva a revisar los términos', async (_caso, consent) => {
    snapshot = { ...snapshot, consent, uploadAllowed: false, state: 'terms_pending' };
    await render(<PrivacyScreen />);
    expect(screen.queryByRole('button', { name: 'Revocar mi consentimiento' })).toBeNull();
    expect(screen.queryByText(/Diste tu consentimiento/)).toBeNull();
    expect(screen.getByText(/Aún no has aceptado los términos vigentes/)).toBeTruthy();
    await fireEvent.press(
      screen.getByRole('button', { name: 'Revisar términos y consentimiento' }),
    );
    expect(mockPush).toHaveBeenCalledWith('/perfil/consentimientos');
  });
});

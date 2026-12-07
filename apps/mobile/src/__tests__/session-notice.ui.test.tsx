/// <reference types="jest" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

let snapshot: Record<string, unknown>;
const fakeSession = {
  subscribe: () => () => undefined,
  getSnapshot: () => snapshot,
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
    navigate: jest.fn(),
    replace: jest.fn(),
    canGoBack: () => false,
    back: jest.fn(),
  },
}));
jest.mock('expo-router/react-navigation', () => ({ useNavigationState: () => false }));

import { SessionNotice } from '../features/access/SessionScreens';

const user = { id: 'cuenta', name: 'Paciente', isDemo: false };
const base = {
  user,
  uploadAllowed: false,
  consentRevokedAt: null,
  message: 'Mensaje de la sesión.',
};

beforeEach(() => mockPush.mockClear());

// El aviso aparece en Inicio solo cuando el paciente debe actuar.
describe('Aviso de sesión en Inicio', () => {
  it.each([
    ['expired', 'Revisar sesión', '/perfil/sesion'],
    ['access_denied', 'Revisar sesión', '/perfil/sesion'],
    ['terms_pending', 'Revisar términos', '/perfil/consentimientos'],
    ['profile_incomplete', 'Completar mis datos', '/perfil/completar'],
  ])(
    'con estado %s muestra el mensaje y lleva a donde se resuelve',
    async (state, label, route) => {
      snapshot = { ...base, state };
      await render(<SessionNotice />);
      expect(screen.getByText('Mensaje de la sesión.')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: label }));
      expect(mockPush).toHaveBeenCalledWith(route);
    },
  );

  it('con el consentimiento revocado lleva a Privacidad y mis datos', async () => {
    snapshot = { ...base, state: 'terms_pending', consentRevokedAt: '2026-12-03T22:25:00.000Z' };
    await render(<SessionNotice />);
    await fireEvent.press(screen.getByRole('button', { name: 'Privacidad y mis datos' }));
    expect(mockPush).toHaveBeenCalledWith('/perfil/privacidad');
  });

  it.each([
    'context_ready',
    'renewing',
    'reauthenticating',
    'authenticating',
    'service_unavailable',
    'clinical_incomplete',
    'no_identity',
    'closing',
  ])('no aparece con estado %s', async (state) => {
    snapshot = { ...base, state };
    await render(<SessionNotice />);
    expect(screen.queryByText('Mensaje de la sesión.')).toBeNull();
  });

  it('no aparece sin una cuenta iniciada', async () => {
    snapshot = { ...base, user: null, state: 'expired' };
    await render(<SessionNotice />);
    expect(screen.queryByText('Mensaje de la sesión.')).toBeNull();
  });
});

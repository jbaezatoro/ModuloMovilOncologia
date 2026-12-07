/// <reference types="jest" />
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('expo-crypto', () => ({ randomUUID: () => 'rnf08-test-id' }));
const mockRecords = { latestVital: async () => null };
jest.mock('../providers/LocalDataProvider', () => ({
  useLocalData: () => ({
    database: {},
    patientId: 'patient-a',
    clinicalStore: { scope: { environment: 'test' } },
    runSave: (work: () => Promise<unknown>) => work(),
    isClosing: false,
    repository: mockRecords,
  }),
}));
jest.mock('../features/profile/IdentityProfileScreens', () => ({
  useProfileIdentity: () => ({ identity: { treatment: { tipo_tratamiento_nombre: 'mFOLFOX6' } } }),
}));
jest.mock('../features/triage/ukons/ukons-repository', () => {
  const { evaluateUkons } = jest.requireActual('../features/triage/ukons/ukons-engine');
  return {
    createUkonsRepository: () => ({
      save: async (_id: string, input: unknown) => evaluateUkons(input),
      history: async () => [],
    }),
  };
});
jest.mock('../components/Screen', () => ({
  Screen: ({ children, title }: { children: React.ReactNode; title?: string }) => {
    const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
    return (
      <View>
        <Text>{title}</Text>
        {children}
      </View>
    );
  },
}));
jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        background: '#FFFFFF',
        surface: '#F5F5F5',
        mutedSurface: '#E0E0E0',
        primary: '#00695C',
        onPrimary: '#FFFFFF',
        primaryContainer: '#E0F2EF',
        onPrimaryContainer: '#183B36',
        border: '#D0D0D0',
        inputBorder: '#757575',
        inputBorderFocused: '#00695C',
        text: '#212121',
        secondary: '#555555',
        error: '#B3261E',
        onError: '#FFFFFF',
        errorContainer: '#FFDAD6',
        onErrorContainer: '#410002',
        success: '#388E3C',
        warning: '#F57C00',
        pressed: '#E0E0E0',
      },
      spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
      radius: { sm: 12, md: 18, full: 9999 },
    },
  }),
}));

import { TriageScreen } from '../features/triage/UkonsTriageScreen';

// El 100 % de las pantallas de orientación debe mostrar que la aplicación no entrega
// diagnósticos ni reemplaza la atención profesional. Con UKONS también deben mostrar la atribución.
const avisoRnf08 = /no reemplaza|no (entrega|es un|constituye un) diagn[oó]stico/i;
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

function mostrarAvisoRnf08() {
  expect(screen.queryAllByText(avisoRnf08).length).toBeGreaterThan(0);
  expect(screen.queryAllByText(/UKONS Triage Tool v3.*Prototipo académico/).length).toBe(1);
}

async function hastaProblemas() {
  await render(<TriageScreen />);
  await press('Comenzar');
  await fireEvent.changeText(screen.getByLabelText('Temperatura medida ahora (°C)'), '36,6');
  await press(/^No: ¿Recibes o has recibido inmunoterapia/);
  await press(/^No: ¿Tienes malestar general/);
  await press('Continuar');
}

describe('aviso en todas las pantallas de orientación de síntomas', () => {
  it('pantalla de inicio de la orientación', async () => {
    await render(<TriageScreen />);
    expect(screen.getByText('¿Cómo te sientes?')).toBeTruthy();
    mostrarAvisoRnf08();
  });

  it('pantalla de temperatura y tratamiento', async () => {
    await render(<TriageScreen />);
    await press('Comenzar');
    expect(screen.getByText('Tu temperatura y tratamiento')).toBeTruthy();
    mostrarAvisoRnf08();
  });

  it('pantalla de problemas', async () => {
    await hastaProblemas();
    expect(screen.getByText('¿Qué te está pasando?')).toBeTruthy();
    mostrarAvisoRnf08();
  });

  it('pantalla de grados, también con el aviso de urgencia a la vista', async () => {
    await hastaProblemas();
    await press('Dolor o presión en el pecho');
    await press('Continuar');
    expect(screen.getByText('¿Cuánto te afecta?')).toBeTruthy();
    await press(/^Dolor o presión en el pecho: Tengo dolor/);
    expect(screen.getByTestId('ukons-urgencia')).toBeTruthy();
    mostrarAvisoRnf08();
  });

  it('pantalla de resultado verde (autocuidado)', async () => {
    await hastaProblemas();
    await act(async () => {
      await press('No tengo ninguno de estos problemas');
    });
    expect(screen.getByText('Puedes cuidarte en casa')).toBeTruthy();
    mostrarAvisoRnf08();
  });

  it('pantalla de resultado de urgencia (SAMU 131)', async () => {
    await hastaProblemas();
    await press('Dolor o presión en el pecho');
    await press('Continuar');
    await press(/^Dolor o presión en el pecho: Tengo dolor/);
    await act(async () => {
      await press('Ver qué hacer');
    });
    expect(screen.getByText('Llama ahora al SAMU 131')).toBeTruthy();
    mostrarAvisoRnf08();
  });
});

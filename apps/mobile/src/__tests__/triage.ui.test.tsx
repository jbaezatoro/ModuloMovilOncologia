/// <reference types="jest" />
import React from 'react';
import { Linking } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

let mockTreatment: object | null = { tipo_tratamiento_nombre: 'mFOLFOX6' };
let mockLatestVital: Record<string, unknown> | null = null;
let mockUuid = 0;
const mockSave = jest.fn();
const mockHistory = jest.fn();
// Igual que en la app, el repositorio del paciente es el mismo objeto entre renders.
const mockRecords = { latestVital: async () => mockLatestVital };
jest.mock('expo-crypto', () => ({ randomUUID: () => `ukons-${++mockUuid}` }));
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
  useProfileIdentity: () => ({ identity: { treatment: mockTreatment } }),
}));
jest.mock('../features/triage/ukons/ukons-repository', () => {
  const { evaluateUkons } = jest.requireActual('../features/triage/ukons/ukons-engine');
  return {
    createUkonsRepository: () => ({
      save: async (...args: unknown[]) => {
        mockSave(...args);
        return evaluateUkons(args[1]);
      },
      history: (...args: unknown[]) => mockHistory(...args),
    }),
  };
});
const mockScrollTo = jest.fn();
jest.mock('../components/Screen', () => ({
  Screen: ({
    children,
    title,
    scrollRef,
  }: {
    children: React.ReactNode;
    title?: string;
    scrollRef?: { current: unknown };
  }) => {
    const { Text, View } = jest.requireActual<typeof import('react-native')>('react-native');
    // La pantalla real comparte un ScrollView entre pasos. Aquí se registra cómo se desplaza.
    if (scrollRef) scrollRef.current = { scrollTo: mockScrollTo };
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

import { parseTemperature, TriageScreen } from '../features/triage/UkonsTriageScreen';

// Toda pantalla de la orientación avisa que no entrega diagnósticos ni reemplaza al equipo.
const avisoRnf08 = /no entrega diagnósticos y no reemplaza la atención/;
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
function avisos() {
  expect(screen.queryAllByText(avisoRnf08).length).toBeGreaterThan(0);
  expect(screen.queryAllByText(/UKONS Triage Tool v3 \(2024\).*Prototipo académico/).length).toBe(
    1,
  );
  // No se afirma una autorización que no consta por escrito.
  expect(screen.queryAllByText(/usada con autorización/).length).toBe(0);
}

async function basics({
  temperature = '36,6',
  tsac = true,
  unwell = 'No',
  immunotherapy = 'No',
}: { temperature?: string | null; tsac?: boolean; unwell?: string; immunotherapy?: string } = {}) {
  await render(<TriageScreen />);
  await press('Comenzar');
  if (temperature === null) await press('No puedo medirla ahora');
  else
    await fireEvent.changeText(screen.getByLabelText('Temperatura medida ahora (°C)'), temperature);
  if (!tsac) await press(/^No: ¿Estás recibiendo quimioterapia/);
  await press(new RegExp(`^${immunotherapy}: ¿Recibes o has recibido inmunoterapia`));
  if (tsac) await press(new RegExp(`^${unwell}: ¿Tienes malestar general`));
}

describe('Orientación de síntomas con UKONS v3', () => {
  beforeEach(() => {
    mockTreatment = { tipo_tratamiento_nombre: 'mFOLFOX6' };
    mockLatestVital = null;
    mockSave.mockReset();
    mockHistory.mockReset().mockResolvedValue([]);
  });

  it('acepta la temperatura con coma o punto y un decimal, dentro de 30,0 a 45,0 °C', () => {
    expect(parseTemperature('37,5')).toBe(37.5);
    expect(parseTemperature('37.5')).toBe(37.5);
    expect(parseTemperature('38')).toBe(38);
    expect(parseTemperature('37,55')).toBeNull();
    expect(parseTemperature('29,9')).toBeNull();
    expect(parseTemperature('fiebre')).toBeNull();
  });

  it('inicio: aviso de orientación, atribución, contactos e historial vacío', async () => {
    await render(<TriageScreen />);
    avisos();
    expect(screen.getByRole('button', { name: 'Llamar al SAMU 131' })).toBeTruthy();
    await press('Ver mis evaluaciones anteriores');
    expect(
      await screen.findByText('Aún no hay evaluaciones guardadas en este teléfono.'),
    ).toBeTruthy();
  });

  it('todo verde → autocuidado, guarda la evaluación una vez y muestra los avisos en cada paso', async () => {
    await basics();
    avisos();
    await press('Continuar');
    avisos();
    await press('Dolor');
    await press('Continuar');
    avisos();
    await press(/^Dolor: Dolor leve/);
    await act(async () => {
      await press('Ver qué hacer');
    });
    avisos();
    expect(screen.getByText('Puedes cuidarte en casa')).toBeTruthy();
    expect(screen.getByText('Verde · autocuidado')).toBeTruthy();
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave.mock.calls[0]![1]).toMatchObject({
      tsac: true,
      immunotherapy: 'no',
      temperature: 36.6,
      grades: { dolor: 1 },
    });
    expect(await screen.findByText('Evaluación guardada en este teléfono.')).toBeTruthy();
  });

  it('«Recibe tratamiento» viene marcado por el tratamiento activo y se puede corregir', async () => {
    await render(<TriageScreen />);
    await press('Comenzar');
    expect(
      screen.getByRole('button', { name: /^Sí: ¿Estás recibiendo quimioterapia/ }).props
        .accessibilityState.selected,
    ).toBe(true);
    // Sin tratamiento, la pregunta del malestar desaparece (solo es criterio con TSAC).
    await press(/^No: ¿Estás recibiendo quimioterapia/);
    expect(screen.queryByText(/¿Tienes malestar general/)).toBeNull();
  });

  it('un ámbar → contactar al equipo hoy, dos ámbar → rojo', async () => {
    await basics();
    await press('Continuar');
    await press('Dolor');
    await press('Vómitos');
    await press('Continuar');
    await press(/^Dolor: Dolor moderado/);
    await press(/^Vómitos: 1 a 2 vómitos/);
    await act(async () => {
      await press('Ver qué hacer');
    });
    expect(screen.getByText('Contacta a tu equipo tratante hoy')).toBeTruthy();
    await press('Revisar mis respuestas');
    await press(/^Vómitos: 3 a 5 vómitos/);
    await act(async () => {
      await press('Ver qué hacer');
    });
    expect(screen.getByText('Necesitas que te evalúen lo antes posible')).toBeTruthy();
    // Cada cambio se guarda como una evaluación nueva, que apunta a la anterior.
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(2));
    expect(mockSave.mock.calls[1]![3]).toBe(mockSave.mock.calls[0]![0]);
  });

  it('dolor en el pecho: aviso de urgencia antes de terminar y botón que marca el 131', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await basics();
    await press('Continuar');
    await press('Dolor o presión en el pecho');
    await press('Continuar');
    await press(/^Dolor o presión en el pecho: Tengo dolor/);
    expect(screen.getByTestId('ukons-urgencia')).toBeTruthy();
    await press('Llamar al SAMU 131');
    expect(open).toHaveBeenCalledWith('tel:131');
    open.mockRestore();
  });

  // Cada paso empieza arriba y la urgencia queda a la vista.
  it('al cambiar de paso vuelve arriba de la pantalla', async () => {
    await basics();
    mockScrollTo.mockClear();
    await press('Continuar');
    expect(mockScrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    mockScrollTo.mockClear();
    await press('Dolor o presión en el pecho');
    await press('Continuar');
    expect(mockScrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
  });
  it('al elegir una respuesta de urgencia sube al aviso y lo anuncia a TalkBack', async () => {
    await basics();
    await press('Continuar');
    await press('Dolor o presión en el pecho');
    await press('Continuar');
    mockScrollTo.mockClear();
    await press(/^Dolor o presión en el pecho: Tengo dolor/);
    expect(mockScrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
    expect(screen.getByTestId('ukons-urgencia-anuncio').props.accessibilityLiveRegion).toBe(
      'assertive',
    );
  });
  it('fiebre con quimioterapia (37,5 °C) → rojo y vía de neutropenia, sin otros síntomas', async () => {
    await basics({ temperature: '37,5' });
    await press('Continuar');
    await act(async () => {
      await press('No tengo ninguno de estos problemas');
    });
    expect(screen.getByText('Necesitas que te evalúen lo antes posible')).toBeTruthy();
    expect(screen.getByText(/pueden ser señal de una infección grave/)).toBeTruthy();
    expect(screen.getByText('Rojo · Temperatura 37,5 °C')).toBeTruthy();
  });

  it('sin termómetro y con malestar → rojo, sin malestar → pide medir la temperatura', async () => {
    await basics({ temperature: null, unwell: 'Sí' });
    await press('Continuar');
    await act(async () => {
      await press('No tengo ninguno de estos problemas');
    });
    expect(screen.getByText('Necesitas que te evalúen lo antes posible')).toBeTruthy();
    await press('Hacer otra evaluación');
    await press(/^No: ¿Tienes malestar general/);
    await press('Continuar');
    await act(async () => {
      await press('No tengo ninguno de estos problemas');
    });
    expect(screen.getByText('Puedes cuidarte en casa')).toBeTruthy();
    expect(screen.getByText(/Mídete la temperatura/)).toBeTruthy();
  });

  it.each([
    ['36,8', 'Sí', 'Rojo · Temperatura 36,8 °C y malestar general'],
    ['38,2', 'Sí', 'Rojo · Temperatura 38,2 °C y malestar general'],
    ['38,2', 'No sé', 'Rojo · Temperatura 38,2 °C'],
    ['36,8', 'No', 'Verde · Temperatura 36,8 °C'],
    [null, 'Sí', 'Rojo · Malestar general sin temperatura medida'],
    [null, 'No sé', 'Rojo · Sin temperatura medida y sin saber si hay malestar general'],
  ])(
    'con quimioterapia, temperatura %s y malestar «%s» muestra «%s»',
    async (temperature, unwell, text) => {
      await basics({ temperature, unwell });
      await press('Continuar');
      await act(async () => {
        await press('No tengo ninguno de estos problemas');
      });
      expect(screen.getByText(text)).toBeTruthy();
    },
  );

  it('sin tratamiento, el malestar respondido antes no aparece como motivo', async () => {
    await basics({ temperature: '38,2', unwell: 'Sí' });
    await press(/^No: ¿Estás recibiendo quimioterapia/);
    await press('Continuar');
    await act(async () => {
      await press('No tengo ninguno de estos problemas');
    });
    expect(screen.getByText('Rojo · Temperatura 38,2 °C')).toBeTruthy();
  });

  it('no permite continuar sin temperatura válida ni respuestas obligatorias', async () => {
    await render(<TriageScreen />);
    await press('Comenzar');
    const next = () => screen.getByRole('button', { name: 'Continuar' }).props.accessibilityState;
    expect(next().disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('Temperatura medida ahora (°C)'), '37,55');
    expect(screen.getByText(/un decimal como máximo/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Temperatura medida ahora (°C)'), '36,8');
    await press(/^No: ¿Recibes o has recibido inmunoterapia/);
    expect(next().disabled).toBe(true);
    await press(/^No: ¿Tienes malestar general/);
    expect(next().disabled).toBe(false);
  });

  it('diarrea de grado 2 pregunta por el antidiarreico y sube a rojo si sigue', async () => {
    await basics();
    await press('Continuar');
    await press('Diarrea');
    await press('Continuar');
    await press(/^Diarrea: 4 a 6 deposiciones/);
    expect(
      screen.getByRole('button', { name: 'Ver qué hacer' }).props.accessibilityState.disabled,
    ).toBe(true);
    await press(/^Sí, sigue: ¿La diarrea sigue/);
    await act(async () => {
      await press('Ver qué hacer');
    });
    expect(screen.getByText('Necesitas que te evalúen lo antes posible')).toBeTruthy();
    expect(screen.getByText(/sube a rojo porque sigue tras el antidiarreico/)).toBeTruthy();
  });

  it('inmunoterapia «No sé»: el cansancio de grado 2 sube a rojo', async () => {
    await basics({ immunotherapy: 'No sé' });
    await press('Continuar');
    await press('Cansancio');
    await press('Continuar');
    await press(/^Cansancio: Cansancio que no mejora al descansar; camino/);
    await act(async () => {
      await press('Ver qué hacer');
    });
    expect(screen.getByText(/sube a rojo por la inmunoterapia/)).toBeTruthy();
  });

  it('propone la temperatura registrada hace menos de 1 hora y muestra los últimos signos como contexto', async () => {
    mockLatestVital = {
      fecha_registro: new Date(Date.now() - 20 * 60000).toISOString(),
      temperatura: 37.8,
      saturacion_o2: 95,
      pulso: 98,
      presion_sistolica: 110,
      presion_diastolica: 70,
    };
    await render(<TriageScreen />);
    await press('Comenzar');
    await waitFor(() =>
      expect(screen.getByLabelText('Temperatura medida ahora (°C)').props.value).toBe('37,8'),
    );
    expect(screen.getByText(/Usamos tu temperatura registrada/)).toBeTruthy();
    await press(/^No: ¿Recibes o has recibido inmunoterapia/);
    await press(/^No: ¿Tienes malestar general/);
    await press('Continuar');
    await act(async () => {
      await press('No tengo ninguno de estos problemas');
    });
    expect(
      screen.getByText(/saturación 95 %, pulso 98 por minuto, presión 110\/70 mmHg/),
    ).toBeTruthy();
    expect(screen.getByText(/no cambian este resultado/)).toBeTruthy();
  });

  it('no propone una temperatura registrada hace más de 1 hora', async () => {
    mockLatestVital = {
      fecha_registro: new Date(Date.now() - 2 * 3600000).toISOString(),
      temperatura: 37.8,
    };
    await render(<TriageScreen />);
    await press('Comenzar');
    await act(async () => undefined);
    expect(screen.getByLabelText('Temperatura medida ahora (°C)').props.value).toBe('');
  });
});

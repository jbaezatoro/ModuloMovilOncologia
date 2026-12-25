jest.mock('../features/home/MedicationDaySection', () => ({ MedicationDaySection: () => null }));
jest.mock('../features/sync/GlobalStatusNotice', () => ({ RecordsStatusCard: () => null }));
import type { SqlConnection } from '../data/local/core/sql';
let mockIdentity: unknown = null;
let mockSessionState = 'context_ready';
jest.mock('../features/profile/IdentityProfileScreens', () => {
  const actual = jest.requireActual('../features/profile/IdentityProfileScreens');
  return {
    ...actual,
    useProfileIdentity: () => ({
      identity: mockIdentity,
      session: null,
      snapshot: { identity: mockIdentity, state: mockSessionState },
      trackOperation: (fn: () => unknown) => fn(),
      isClosing: false,
    }),
  };
});

/// <reference types="jest" />

import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, StyleSheet } from 'react-native';

const mockRouterPush = jest.fn();
const mockEproHub = jest.fn();
const mockEpro = { hub: (...args: unknown[]) => mockEproHub(...args) };
jest.mock('../features/medical-forms/use-epro-repository', () => ({
  useEproRepository: () => mockEpro,
}));
const mockRouterNavigate = jest.fn();
const mockChangePatient = jest.fn();

jest.mock('expo-router', () => ({
  router: {
    push: (...args: unknown[]) => mockRouterPush(...args),
    navigate: (...args: unknown[]) => mockRouterNavigate(...args),
    replace: jest.fn(),
    canGoBack: () => false,
    back: jest.fn(),
  },
  useCanGoBack: () => false,
  useFocusEffect: (cb: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require('react');
    React.useEffect(() => {
      return cb();
    }, [cb]);
  },
}));

jest.mock('expo-router/react-navigation', () => ({
  StackActions: {
    popToTop: () => ({ type: 'POP_TO_TOP' }),
  },
}));

const mockTheme = {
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
};

jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => ({ theme: mockTheme }),
}));

mockIdentity = null;

const mockProfile = {
  paciente_id: 'paciente-demo-001',
  nombre: 'María Elena Morales',
  email: 'maria@quimiocare.test',
  rut: '12.345.678-9',
  obtenido_en: '2026-10-16T00:00:00.000Z',
};

const mockRepository = {
  profile: jest.fn().mockResolvedValue(mockProfile),
  latestVital: jest.fn().mockResolvedValue(null),
  createVitals: jest.fn().mockResolvedValue(undefined),
  symptoms: jest.fn().mockResolvedValue([]),
  reminders: {
    getReminderStatusSnapshot: jest.fn(),
    setPreferences: jest.fn().mockResolvedValue(undefined),
  },
  runExclusive: jest.fn((fn: () => Promise<unknown>) => fn()),
};

const mockLocalData = {
  patientId: 'paciente-demo-001',
  database: { run: jest.fn(), all: jest.fn() } as unknown as SqlConnection,
  manager: {
    getPatientId: () => 'paciente-demo-001',
    getContextEpoch: () => 1,
  },
  repository: mockRepository,
  notificationAdapter: {
    getPermissionState: jest.fn().mockResolvedValue({
      status: 'granted',
      canAskAgain: true,
      channelStatus: 'ok',
    }),
    requestPermission: jest.fn().mockResolvedValue({
      status: 'granted',
      canAskAgain: true,
      channelStatus: 'ok',
    }),
  },
  remindersRevision: 0,
  scopedCoordinatorState: null,
  bumpRemindersRevision: jest.fn(),
  reconcileReminders: jest.fn().mockResolvedValue(undefined),
  trackOperation: jest.fn((fn: () => Promise<unknown>) => fn()),
  closeActiveContext: jest.fn().mockResolvedValue({
    success: true,
    cancelledPatientId: 'paciente-demo-001',
    pendingNotificationsCount: 0,
  }),
  changePatient: (...args: unknown[]) => mockChangePatient(...args),
  runSave: jest.fn((fn: () => Promise<unknown>) => fn()),
  saving: false,
  isClosing: false,
};

jest.mock('../providers/LocalDataProvider', () => ({
  useLocalData: () => mockLocalData,
  // El aviso de sesión de Inicio lee la sesión con este hook. Sin sesión no se muestra.
  useOptionalLocalData: () => mockLocalData,
}));

let mockReminderState = {
  loading: false,
  evaluation: {
    status: 'scheduled' as ReminderDomainStatus,
    deviceAvailability: 'available' as ReminderDeviceAvailability,
    ruleId: 'rule-vitales-1' as string | null,
    rulesCount: 1,
    enabledRulesCount: 1,
    allEnabledRulesCount: 1,
    otherEnabledRulesCount: 0,
    notificationId: 'notif-1' as string | null,
    fechaPrevistaUtc: '2026-10-18T10:00:00.000Z' as string | null,
    fechaCivilLocal: '2026-10-18' as string | null,
    horaMinutoLocal: '07:00' as string | null,
    zonaHoraria: 'America/Santiago' as string | null,
    noUpcomingReason: null,
    fechaInicio: null,
    fechaFin: null,
    cubiertoHastaIso: null,
    truncadas: 0,
  },
  snapshot: null,
  retryingScheduling: false,
  refresh: jest.fn(),
  retryScheduling: jest.fn(),
};

let mockMedReminderState: unknown = null;
jest.mock('../hooks/use-reminder-status', () => ({
  useReminderStatus: (opts?: { tipo?: string }) => {
    if (opts?.tipo === 'medicacion' && mockMedReminderState) {
      return mockMedReminderState;
    }
    return mockReminderState;
  },
}));

import { HomeScreen, resolveHomeGreeting } from '../features/home/HomeScreen';
import { getCivilDateInTimeZone } from '../services/forms/daily-form-context';
import type {
  ReminderDeviceAvailability,
  ReminderDomainStatus,
} from '../services/reminders/reminder-status';

describe('HomeScreen UI tests (Bloque 2)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockMedReminderState = null;
    mockLocalData.patientId = 'paciente-demo-001';
    mockRepository.profile.mockResolvedValue(mockProfile);
    mockEproHub.mockResolvedValue({
      status: { completed_at: '2026-10-28T01:00:00Z' },
      current: {},
      drafts: [],
      captures: [],
    });
  });

  // La tarjeta de acceso describe la orientación UKONS v3.
  it('describe la orientación de síntomas como basada en UKONS v3', async () => {
    await render(<HomeScreen />);
    expect(await screen.findByText('Orientación paso a paso basada en UKONS v3')).toBeTruthy();
    expect(screen.queryByText(/protocolo de triaje/)).toBeNull();
  });
  it('shows local ePRO completion without depending on a legacy assignment or claiming server delivery', async () => {
    mockEproHub.mockResolvedValue({
      status: { completed_at: '2026-10-28T01:00:00Z' },
      current: {},
      drafts: [],
      captures: [{ context: { fechaSeguimiento: getCivilDateInTimeZone() } }],
    });
    await render(<HomeScreen />);
    expect(
      await screen.findByText(
        'Seguimiento de hoy guardado. Revisa su estado de envío en el historial.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText('Seguimiento de hoy completado. Puedes revisarlo o actualizarlo.'),
    ).toBeNull();
  });

  const statesToTest: Array<{
    name: string;
    loading: boolean;
    status: ReminderDomainStatus;
    deviceAvailability: ReminderDeviceAvailability;
  }> = [
    {
      name: 'loading',
      loading: true,
      status: 'scheduled',
      deviceAvailability: 'available',
    },
    {
      name: 'scheduled',
      loading: false,
      status: 'scheduled',
      deviceAvailability: 'available',
    },
    {
      name: 'rule_disabled',
      loading: false,
      status: 'rule_disabled',
      deviceAvailability: 'available',
    },
    {
      name: 'preferences_disabled',
      loading: false,
      status: 'preferences_disabled',
      deviceAvailability: 'available',
    },
    {
      name: 'permission_required',
      loading: false,
      status: 'scheduled',
      deviceAvailability: 'permission_required',
    },
    {
      name: 'permission_blocked',
      loading: false,
      status: 'scheduled',
      deviceAvailability: 'permission_blocked',
    },
    {
      name: 'no_configured',
      loading: false,
      status: 'no_configured',
      deviceAvailability: 'available',
    },
  ];

  test.each(statesToTest)(
    'existe exactamente UN botón «Registrar signos vitales» visible en estado $name',
    async ({ loading, status, deviceAvailability }) => {
      mockReminderState = {
        ...mockReminderState,
        loading,
        evaluation: {
          ...mockReminderState.evaluation,
          status,
          deviceAvailability,
        },
      };

      await render(<HomeScreen />);

      const vitalButtons = screen.getAllByRole('button', { name: 'Registrar signos vitales' });
      expect(vitalButtons).toHaveLength(1);

      await fireEvent.press(vitalButtons[0]);
      expect(mockRouterPush).toHaveBeenCalledWith('/vitales/registrar');
    },
  );

  it.each([
    {
      caso: 'un solo horario en pausa abre ese horario',
      rulesCount: 1,
      texto: 'Este horario está en pausa.',
      destino: '/recordatorios/editar?id=rule-vitales-1',
    },
    {
      caso: 'varios horarios en pausa abren la lista para elegir cuál activar',
      rulesCount: 3,
      texto: 'Tus horarios de medición están en pausa.',
      destino: '/recordatorios',
    },
  ])('«Activar o revisar horarios»: $caso', async ({ rulesCount, texto, destino }) => {
    const previous = mockReminderState;
    mockReminderState = {
      ...previous,
      loading: false,
      evaluation: {
        ...previous.evaluation,
        status: 'rule_disabled',
        deviceAvailability: 'available',
        ruleId: 'rule-vitales-1',
        rulesCount,
        enabledRulesCount: 0,
      },
    };
    try {
      await render(<HomeScreen />);
      expect(screen.getByText(texto)).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Activar o revisar horarios' }));
      expect(mockRouterPush).toHaveBeenCalledTimes(1);
      expect(mockRouterPush).toHaveBeenCalledWith(destino);
    } finally {
      mockReminderState = previous;
    }
  });

  it('permite acceso al registro manual de signos vitales cuando deviceAvailability === permission_required', async () => {
    mockReminderState = {
      ...mockReminderState,
      loading: false,
      evaluation: {
        ...mockReminderState.evaluation,
        status: 'scheduled',
        deviceAvailability: 'permission_required',
      },
    };

    await render(<HomeScreen />);

    // Muestra aviso de permiso requerido
    expect(
      screen.getByText(
        'Tus horarios están guardados. Activa las notificaciones para recibir avisos.',
      ),
    ).toBeTruthy();
    const permitButton = screen.getByText('Permitir notificaciones');
    expect(permitButton).toBeTruthy();

    await fireEvent.press(permitButton);
    expect(mockLocalData.notificationAdapter.requestPermission).toHaveBeenCalled();
    expect(mockRepository.reminders.setPreferences).toHaveBeenCalledWith(true);
    expect(mockLocalData.bumpRemindersRevision).toHaveBeenCalled();
    expect(mockLocalData.reconcileReminders).toHaveBeenCalledWith('paciente-demo-001');

    // El registro de signos vitales sigue disponible
    const vitalButtons = screen.getAllByRole('button', { name: 'Registrar signos vitales' });
    expect(vitalButtons).toHaveLength(1);
    await fireEvent.press(vitalButtons[0]);
    expect(mockRouterPush).toHaveBeenCalledWith('/vitales/registrar');
  });

  it('muestra aviso claro y botón para abrir ajustes cuando deviceAvailability === permission_blocked', async () => {
    const openSettingsSpy = jest
      .spyOn(Linking, 'openSettings')
      .mockResolvedValue(undefined as never);

    mockReminderState = {
      ...mockReminderState,
      loading: false,
      evaluation: {
        ...mockReminderState.evaluation,
        status: 'scheduled',
        deviceAvailability: 'permission_blocked',
      },
    };

    await render(<HomeScreen />);

    // Muestra el texto exacto que se acordó
    expect(screen.getByText('Android no permite mostrar notificaciones.')).toBeTruthy();

    const openSettingsBtn = screen.getByRole('button', { name: 'Abrir ajustes' });
    expect(openSettingsBtn).toBeTruthy();

    await fireEvent.press(openSettingsBtn);
    expect(openSettingsSpy).toHaveBeenCalled();

    // El registro de signos vitales sigue disponible
    const vitalButtons = screen.getAllByRole('button', { name: 'Registrar signos vitales' });
    expect(vitalButtons).toHaveLength(1);
  });

  it('no filtra el saludo del paciente A mientras se carga el perfil del paciente B', () => {
    // Caso de la función sola mientras carga
    const greetingDuringTransition = resolveHomeGreeting({
      loadingProfile: true,
      profile: {
        paciente_id: 'paciente-a',
        nombre: 'Paciente A',
        email: null,
        rut: null,
        obtenido_en: '2026-10-16T00:00:00.000Z',
      },
      patientId: 'paciente-b',
    });
    expect(greetingDuringTransition).toBe('Hola, te damos la bienvenida');
    expect(greetingDuringTransition).not.toContain('Paciente A');

    // Caso de un perfil en memoria que es de otro paciente_id
    const greetingDesync = resolveHomeGreeting({
      loadingProfile: false,
      profile: {
        paciente_id: 'paciente-a',
        nombre: 'Paciente A',
        email: null,
        rut: null,
        obtenido_en: '2026-10-16T00:00:00.000Z',
      },
      patientId: 'paciente-b',
    });
    expect(greetingDesync).toBe('Hola, te damos la bienvenida');
    expect(greetingDesync).not.toContain('Paciente A');
  });

  it.each([
    ['María Elena Morales', 'row-reverse'],
    ['plataformaoncologica ubb', 'column'],
  ])(
    'en el saludo de «%s» la tarjeta usa %s para no cortar el nombre',
    async (nombre, direction) => {
      mockRepository.profile.mockResolvedValue({ ...mockProfile, nombre });
      await render(<HomeScreen />);
      expect(await screen.findByText(`Hola, ${nombre}`)).toBeTruthy();
      const hero = screen.getByTestId('mascot-hero-reposo');
      expect(StyleSheet.flatten(hero.props.style)).toMatchObject({ flexDirection: direction });
    },
  );

  it('muestra el MascotHero (pose reposo) y el acceso secundario a Mis medicamentos, Avisos, Recordatorios, Reportes y Asistente', async () => {
    await render(<HomeScreen />);

    expect(
      screen.getByTestId('mascot-avatar-reposo', { includeHiddenElements: true }),
    ).toBeTruthy();
    expect(screen.getByText('TU CUIDADO DE HOY')).toBeTruthy();
    expect(screen.getByText('Mis medicamentos')).toBeTruthy();
    expect(screen.getByText('Mis recordatorios')).toBeTruthy();
    expect(screen.getByText('Bandeja de avisos')).toBeTruthy();
    expect(screen.getByText('Mis reportes')).toBeTruthy();
    expect(screen.getByText('Asistente QuimioCare')).toBeTruthy();

    // Navegación a mis medicamentos
    await fireEvent.press(screen.getByLabelText('Mis medicamentos'));
    expect(mockRouterPush).toHaveBeenCalledWith('/perfil/medicacion');
  });

  it('muestra la tarjeta «Cómo me siento hoy» y permite navegar a /formulario', async () => {
    await render(<HomeScreen />);

    expect(screen.getByText('Cómo me siento hoy')).toBeTruthy();
    expect(screen.getByText('Completa tu cuestionario diario de seguimiento.')).toBeTruthy();

    await fireEvent.press(screen.getByLabelText('Cómo me siento hoy'));
    expect(mockRouterPush).toHaveBeenCalledWith('/formulario');
  });

  it('no muestra ayuda urgente ni cerrar sesión en Inicio', async () => {
    await render(<HomeScreen />);
    expect(screen.queryByText('Signos de alarma y ayuda urgente')).toBeNull();
    expect(screen.queryByText('Cerrar sesión')).toBeNull();
    expect(screen.getByRole('button', { name: 'Mis medicamentos' })).toBeTruthy();
  });

  it('explica en la tarjeta del cuestionario que faltan los términos, no internet', async () => {
    mockSessionState = 'terms_pending';
    mockEproHub.mockResolvedValue({ status: null, current: null, drafts: [], captures: [] });
    try {
      await render(<HomeScreen />);
      expect(
        await screen.findByText('Acepta los términos para recibir el cuestionario.'),
      ).toBeTruthy();
    } finally {
      mockSessionState = 'context_ready';
    }
  });

  it('variante sin tratamiento vinculado: muestra aviso tranquilo y botón para solicitar código', async () => {
    mockIdentity = {
      treatmentStatus: 'unavailable',
      clinicalProfile: null,
    };

    await render(<HomeScreen />);

    expect(screen.getByText('Tu cuaderno ya está disponible')).toBeTruthy();
    expect(screen.getByText('Tratamiento aún no vinculado')).toBeTruthy();
    expect(screen.getByText(/Vincula tu tratamiento con tu equipo de salud/i)).toBeTruthy();

    const linkBtn = screen.getByRole('button', { name: 'Solicitar código de vinculación' });
    expect(linkBtn).toBeTruthy();
    await fireEvent.press(linkBtn);
    expect(mockRouterPush).toHaveBeenCalledWith('/perfil/vinculacion');
  });

  it('cuando los avisos están desactivados en configuración, avisa en el inicio y oculta la próxima medición', async () => {
    mockReminderState = {
      ...mockReminderState,
      loading: false,
      evaluation: {
        ...mockReminderState.evaluation,
        status: 'preferences_disabled',
        deviceAvailability: 'available',
      },
    };

    await render(<HomeScreen />);

    expect(screen.getByText('Avisos desactivados')).toBeTruthy();
    expect(
      screen.getByText(
        /Todos tus avisos están desactivados en configuración\. No recibirás ninguna alerta en este dispositivo/i,
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Tu próxima medición')).toBeNull();
    expect(screen.getByRole('button', { name: /Reanudar.*avisos/i })).toBeTruthy();
  });
});

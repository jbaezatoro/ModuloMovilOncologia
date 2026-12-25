jest.mock('../features/sync/GlobalStatusNotice', () => ({ RecordsStatusCard: () => null }));
/// <reference types="jest" />
jest.mock('../services/session/native-session', () => ({ registerNativePush: jest.fn() }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { formatDate } from '../data/local/repository';

// expo-router falso
const mockUseLocalSearchParams = jest.fn();
const mockRouterPush = jest.fn();
const mockRouterBack = jest.fn();
const mockNavigationDispatch = jest.fn();

let mockPreventRemoveEnabled = false;
let mockPreventRemoveCallback: ((event: { data: { action: { type: string } } }) => void) | null =
  null;

jest.mock('expo-router', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  return {
    router: {
      push: (...args: unknown[]) => mockRouterPush(...args),
      replace: jest.fn(),
      back: (...args: unknown[]) => {
        if (mockPreventRemoveEnabled && mockPreventRemoveCallback) {
          mockPreventRemoveCallback({ data: { action: { type: 'GO_BACK' } } });
          return;
        }
        mockRouterBack(...args);
      },
      canGoBack: jest.fn().mockReturnValue(true),
    },
    useCanGoBack: () => jest.requireMock('expo-router').router.canGoBack(),
    useNavigation: () => ({
      dispatch: (...args: unknown[]) => mockNavigationDispatch(...args),
    }),
    useLocalSearchParams: () => mockUseLocalSearchParams(),
    useFocusEffect: (cb: () => void | (() => void)) => {
      React.useEffect(() => {
        return cb();
      }, [cb]);
    },
  };
});

jest.mock('expo-router/react-navigation', () => ({
  usePreventRemove: (
    preventRemove: boolean,
    callback: (event: { data: { action: { type: string } } }) => void,
  ) => {
    mockPreventRemoveEnabled = preventRemove;
    mockPreventRemoveCallback = callback;
  },
}));

jest.mock('@react-native-community/datetimepicker', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native');
  return function MockDateTimePicker(props: Record<string, unknown>) {
    return React.createElement(View, props);
  };
});

// Tema falso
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
    warningContainer: '#FEF3C7',
    onWarningContainer: '#5A3600',
  },
  spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  radius: { sm: 12, md: 18, full: 9999 },
};

jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => ({ theme: mockTheme }),
}));

// Adaptador falso
const mockAdapter = {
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
  listScheduled: jest.fn().mockResolvedValue([]),
  schedule: jest.fn().mockResolvedValue({ nativeId: 'mock-native-id' }),
  cancel: jest.fn().mockResolvedValue(undefined),
};

jest.mock('../services/notifications/expo-notification-adapter', () => ({
  ExpoNotificationAdapter: jest.fn().mockImplementation(() => mockAdapter),
}));

// Coordinador falso
const mockCoordinatorReconcile = jest.fn().mockResolvedValue({
  status: 'programada',
  totalDeseadas: 2,
  programadasConfirmadas: 2,
  cubiertoHastaIso: '2026-10-27T00:00:00Z',
  truncadas: 0,
  reglasAfectadas: 1,
  incidencias: [],
  permission: { status: 'granted', canAskAgain: true, channelStatus: 'ok' },
});

jest.mock('../services/reminders/notification-coordinator', () => ({
  NotificationCoordinator: jest.fn().mockImplementation(() => ({
    reconcile: (...args: unknown[]) => mockCoordinatorReconcile(...args),
  })),
}));

// Repositorio falso
const mockDefaultRule = {
  id: 'rule-1',
  pacienteId: 'paciente-a',
  tipo: 'registro_vitales',
  medicamentoId: null,
  diasSemana: [1, 2, 3, 4, 5, 6, 7],
  horasMinutos: ['07:00'],
  zonaHoraria: 'America/Santiago',
  fechaInicio: null,
  fechaFin: null,
  habilitado: true,
  revision: 1,
  creadoEl: '2026-10-13T10:00:00Z',
  actualizadoEl: '2026-10-13T10:00:00Z',
  eliminadoEl: null,
};

const mockReminderRepo = {
  getPreferences: jest.fn().mockResolvedValue({ enabled: true, updatedAt: '2026-10-13T10:00:00Z' }),
  setPreferences: jest.fn().mockResolvedValue(undefined),
  listRules: jest.fn().mockResolvedValue([]),
  getRule: jest.fn().mockResolvedValue(null),
  saveRule: jest
    .fn()
    .mockImplementation(
      async (input: {
        id?: string;
        tipo: string;
        horasMinutos: string[];
        diasSemana: number[];
        habilitado?: boolean;
      }) => ({
        ...mockDefaultRule,
        ...input,
        id: input.id ?? 'rule-1',
        habilitado: input.habilitado ?? true,
      }),
    ),
  saveRuleWithActivationIntent: jest.fn().mockImplementation(
    async (
      input: {
        id?: string;
        tipo: string;
        horasMinutos: string[];
        diasSemana: number[];
        habilitado?: boolean;
      },
      intent = 'keep_existing',
    ) => {
      const saved = {
        ...mockDefaultRule,
        ...input,
        id: input.id ?? 'rule-1',
        habilitado: intent === 'save_disabled' ? false : (input.habilitado ?? true),
      };
      return {
        rule: saved,
        preferencesEnabled: intent !== 'save_disabled',
        resumedGeneralPreference: false,
        pausedByGeneralPreference: false,
        otherEnabledRulesCount: 0,
      };
    },
  ),
  getReminderStatusSnapshot: jest.fn().mockImplementation(async (nowIso?: string) => {
    const baseDate = new Date(nowIso ?? Date.now());
    const tomorrow1 =
      new Date(baseDate.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10) +
      'T10:00:00.000Z';
    const tomorrow2 =
      new Date(baseDate.getTime() + 48 * 60 * 60 * 1000).toISOString().slice(0, 10) +
      'T10:00:00.000Z';
    const tomorrow3 =
      new Date(baseDate.getTime() + 72 * 60 * 60 * 1000).toISOString().slice(0, 10) +
      'T10:00:00.000Z';
    return {
      patientId: 'paciente-a',
      nowIso: nowIso ?? baseDate.toISOString(),
      preferences: { enabled: true, updatedAt: '2026-10-13T10:00:00Z' },
      rules: [mockDefaultRule],
      futureNotifications: [
        {
          id: 'notif-1',
          pacienteId: 'paciente-a',
          recordatorioId: 'rule-1',
          revision: 1,
          tipo: 'registro_vitales',
          fechaPrevistaUtc: tomorrow1,
          idNativo: 'mock-native-1',
          estado: 'programada',
          payloadMinimo: {
            version: 1,
            notificacionId: 'notif-1',
            revision: 1,
            pacienteId: 'paciente-a',
            recordatorioId: 'rule-1',
            tipo: 'registro_vitales',
            destino: '/vitales/registrar',
          },
          error: null,
          recibidaObservadaEn: null,
          abiertaEn: null,
          creadoEl: '2026-10-16T00:00:00.000Z',
          actualizadoEl: '2026-10-16T00:00:00.000Z',
        },
        {
          id: 'notif-2',
          pacienteId: 'paciente-a',
          recordatorioId: 'rule-1',
          revision: 1,
          tipo: 'registro_vitales',
          fechaPrevistaUtc: tomorrow2,
          idNativo: 'mock-native-2',
          estado: 'programada',
          payloadMinimo: {
            version: 1,
            notificacionId: 'notif-2',
            revision: 1,
            pacienteId: 'paciente-a',
            recordatorioId: 'rule-1',
            tipo: 'registro_vitales',
            destino: '/vitales/registrar',
          },
          error: null,
          recibidaObservadaEn: null,
          abiertaEn: null,
          creadoEl: '2026-10-16T00:00:00.000Z',
          actualizadoEl: '2026-10-16T00:00:00.000Z',
        },
        {
          id: 'notif-3',
          pacienteId: 'paciente-a',
          recordatorioId: 'rule-1',
          revision: 1,
          tipo: 'registro_vitales',
          fechaPrevistaUtc: tomorrow3,
          idNativo: 'mock-native-3',
          estado: 'programada',
          payloadMinimo: {
            version: 1,
            notificacionId: 'notif-3',
            revision: 1,
            pacienteId: 'paciente-a',
            recordatorioId: 'rule-1',
            tipo: 'registro_vitales',
            destino: '/vitales/registrar',
          },
          error: null,
          recibidaObservadaEn: null,
          abiertaEn: null,
          creadoEl: '2026-10-16T00:00:00.000Z',
          actualizadoEl: '2026-10-16T00:00:00.000Z',
        },
      ],
      medications: [],
      allEnabledRulesCount: 1,
    };
  }),
  toggleRuleEnabled: jest.fn().mockResolvedValue({ id: 'rule-1', habilitado: false }),
  deleteRule: jest.fn().mockResolvedValue(undefined),
  listNotifications: jest.fn().mockResolvedValue([]),
  getNotification: jest.fn().mockResolvedValue(null),
};

const mockRepository = {
  reminders: mockReminderRepo,
  activeMedications: jest.fn().mockResolvedValue([{ id: 'med-1', nombre: 'Ciclofosfamida 500mg' }]),
};

const mockDatabase = {
  all: jest.fn().mockResolvedValue([]),
  first: jest.fn().mockResolvedValue(null),
  run: jest.fn().mockResolvedValue({ changes: 1 }),
  transaction: jest
    .fn()
    .mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => cb(mockDatabase)),
};

const mockCoordinator = {
  reconcile: jest
    .fn()
    .mockImplementation((...args: unknown[]) => mockCoordinatorReconcile(...args)),
  cancelPatientSchedule: jest.fn().mockResolvedValue(undefined),
};

const mockReconcileReminders = jest
  .fn()
  .mockImplementation((...args: unknown[]) => mockCoordinatorReconcile(...args));

const mockUseLocalData = jest.fn().mockReturnValue({
  patientId: 'paciente-a',
  database: mockDatabase,
  repository: mockRepository,
  coordinator: mockCoordinator,
  notificationAdapter: mockAdapter,
  reconcileReminders: (...args: unknown[]) => mockReconcileReminders(...args),
  runSave: (fn: () => Promise<unknown>) => fn(),
  trackOperation: (fn: () => Promise<unknown>) => fn(),
  saving: false,
  isClosing: false,
  closeActiveContext: jest.fn().mockResolvedValue({ success: true }),
  selectPatient: jest.fn().mockResolvedValue(undefined),
  activeTeardownPromise: null,
});

jest.mock('../providers/LocalDataProvider', () => ({
  useLocalData: () => mockUseLocalData(),
}));

import { NoticesTrayScreen } from '../features/reminders/NoticesTrayScreen';

describe('Incremento 5: UI de Recordatorios y Avisos Locales', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseLocalSearchParams.mockReturnValue({});
  });

  describe('NoticesTrayScreen', () => {
    it('muestra el estado vacío cuando no hay avisos en la bandeja', async () => {
      mockReminderRepo.getReminderStatusSnapshot.mockResolvedValueOnce({
        patientId: 'paciente-a',
        nowIso: '2026-10-16T00:00:00.000Z',
        preferences: { enabled: true, updatedAt: null },
        rules: [],
        futureNotifications: [],
        medications: [],
        allEnabledRulesCount: 0,
      });

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('Sin avisos en esta vista')).toBeTruthy();
      });
    });

    it('muestra avisos programados con sus fechas y estados en Próximos', async () => {
      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('Signos vitales')).toBeTruthy();
      });
      expect(screen.getByText('Programado')).toBeTruthy();
      expect(screen.getByText('Registrar signos vitales')).toBeTruthy();
    });

    it('el aviso del cuestionario diario lleva al formulario y no a los medicamentos', async () => {
      const localData = mockUseLocalData() as Record<string, unknown>;
      const sharedAgenda = {
        read: jest.fn().mockResolvedValue({
          rules: [
            {
              id: 'regla-epro',
              tipo: 'epro',
              titulo: 'Mi cuestionario',
              activo: true,
              dias_semana: [1, 2, 3, 4, 5, 6, 7],
              horas: ['09:00'],
              medicamento_paciente_id: null,
            },
          ],
        }),
      };
      const withAgenda = { ...localData, sharedAgenda };
      mockUseLocalData.mockReturnValue(withAgenda);
      mockReminderRepo.getReminderStatusSnapshot.mockResolvedValueOnce({
        patientId: 'paciente-a',
        nowIso: '2026-10-16T00:00:00.000Z',
        preferences: { enabled: true, updatedAt: null },
        rules: [],
        futureNotifications: [],
        medications: [],
        allEnabledRulesCount: 0,
      });
      try {
        await render(<NoticesTrayScreen />);
        const buttons = await screen.findAllByRole('button', { name: 'Responder cuestionario' });
        expect(screen.getAllByText('Mi cuestionario')).toHaveLength(buttons.length);
        expect(screen.queryByRole('button', { name: 'Consultar medicamentos' })).toBeNull();
        await fireEvent.press(buttons[0]);
        expect(mockRouterPush).toHaveBeenCalledWith('/formulario');
      } finally {
        mockUseLocalData.mockReturnValue(localData);
      }
    });

    it('permite alternar entre Próximos y Actividad en la bandeja de avisos', async () => {
      mockReminderRepo.listNotifications.mockResolvedValueOnce([
        {
          id: 'notif-obs-1',
          pacienteId: 'paciente-a',
          recordatorioId: 'rule-1',
          revision: 1,
          tipo: 'registro_vitales',
          fechaPrevistaUtc: '2026-10-16T12:00:00.000Z',
          idNativo: 'native-obs-1',
          estado: 'programada',
          payload: {
            version: 1,
            notificacionId: 'notif-obs-1',
            revision: 1,
            pacienteId: 'paciente-a',
            recordatorioId: 'rule-1',
            tipo: 'registro_vitales',
            destino: '/vitales/registrar',
          },
          error: null,
          recibidaObservadaEn: '2026-10-16T12:01:00.000Z',
          abiertaEn: null,
          creadoEl: '2026-10-16T10:00:00.000Z',
          actualizadoEl: '2026-10-16T12:01:00.000Z',
        },
      ]);

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByRole('tab', { name: 'Ver actividad' })).toBeTruthy();
      });

      await fireEvent.press(screen.getByRole('tab', { name: 'Ver actividad' }));

      await waitFor(() => {
        expect(mockReminderRepo.listNotifications).toHaveBeenCalledWith(
          expect.objectContaining({ soloObservadas: true, orderBy: 'actividad_reciente' }),
        );
        expect(screen.getByText('Recibido')).toBeTruthy();
      });
    });

    it('muestra tarjeta de error con reintento si falla la consulta de Próximos (sin mostrar "Sin avisos")', async () => {
      mockReminderRepo.getReminderStatusSnapshot.mockRejectedValueOnce(
        new Error('Fallo de base de datos'),
      );

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('No se pudieron cargar los avisos')).toBeTruthy();
      });
      expect(screen.getByText('No pudimos leer tus avisos. Vuelve a intentarlo.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(screen.queryByText('Sin avisos en esta vista')).toBeNull();

      // Al pulsar reintentar se refresca
      mockReminderRepo.getReminderStatusSnapshot.mockResolvedValueOnce({
        patientId: 'paciente-a',
        nowIso: '2026-10-16T00:00:00.000Z',
        preferences: { enabled: true, updatedAt: null },
        rules: [],
        futureNotifications: [],
        medications: [],
        allEnabledRulesCount: 0,
      });

      await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));

      await waitFor(() => {
        expect(screen.getByText('Sin avisos en esta vista')).toBeTruthy();
      });
    });

    it('muestra tarjeta de error con reintento si falla la consulta de permisos en el adaptador nativo', async () => {
      mockAdapter.getPermissionState.mockRejectedValueOnce(
        new Error('Fallo de comunicación con NotificationManager'),
      );

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('No se pudieron cargar los avisos')).toBeTruthy();
      });
      expect(screen.getByText('No pudimos leer tus avisos. Vuelve a intentarlo.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(screen.queryByText('Sin avisos en esta vista')).toBeNull();

      // Al tocar reintentar y responder bien el adaptador, la pantalla vuelve a la normalidad
      mockAdapter.getPermissionState.mockResolvedValueOnce({
        status: 'granted',
        canAskAgain: true,
        channelStatus: 'granted',
      });
      mockReminderRepo.getReminderStatusSnapshot.mockResolvedValueOnce({
        patientId: 'paciente-a',
        nowIso: '2026-10-16T00:00:00.000Z',
        preferences: { enabled: true, updatedAt: null },
        rules: [],
        futureNotifications: [],
        medications: [],
        allEnabledRulesCount: 0,
      });

      await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));

      await waitFor(() => {
        expect(screen.getByText('Sin avisos en esta vista')).toBeTruthy();
      });
    });

    it('muestra aviso de permiso bloqueado con enlace a Ajustes cuando deviceAvailability es permission_blocked', async () => {
      const openSettingsSpy = jest
        .spyOn(Linking, 'openSettings')
        .mockResolvedValue(undefined as never);

      mockAdapter.getPermissionState.mockResolvedValueOnce({
        status: 'denied',
        canAskAgain: false,
        channelStatus: 'granted',
      });

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('Permiso bloqueado')).toBeTruthy();
      });
      expect(
        screen.getByText(
          'Las notificaciones están bloqueadas en los Ajustes de Android. Actívalas para recibir estos avisos.',
        ),
      ).toBeTruthy();

      const openBtn = screen.getByRole('button', { name: 'Abrir Ajustes de Android' });
      expect(openBtn).toBeTruthy();
      await fireEvent.press(openBtn);
      expect(openSettingsSpy).toHaveBeenCalled();
    });

    it('muestra aviso de permiso pendiente con accion de autorizacion cuando deviceAvailability es permission_required', async () => {
      mockAdapter.getPermissionState.mockResolvedValueOnce({
        status: 'undetermined',
        canAskAgain: true,
        channelStatus: 'granted',
      });

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('Permiso de notificaciones pendiente')).toBeTruthy();
      });
      expect(
        screen.getByText(
          'QuimioCare necesita tu autorización para mostrar recordatorios en este teléfono.',
        ),
      ).toBeTruthy();

      const allowBtn = screen.getByRole('button', { name: 'Habilitar notificaciones' });
      expect(allowBtn).toBeTruthy();
      await fireEvent.press(allowBtn);
      expect(mockAdapter.requestPermission).toHaveBeenCalled();
    });

    it('muestra aviso de canal bloqueado con enlace a Ajustes cuando deviceAvailability es channel_blocked', async () => {
      const openSettingsSpy = jest
        .spyOn(Linking, 'openSettings')
        .mockResolvedValue(undefined as never);

      mockAdapter.getPermissionState.mockResolvedValueOnce({
        status: 'granted',
        canAskAgain: true,
        channelStatus: 'blocked',
      });

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('Avisos bloqueados')).toBeTruthy();
      });
      expect(
        screen.getByText(
          'Los recordatorios de QuimioCare están bloqueados en los Ajustes de Android. Actívalos para recibir avisos.',
        ),
      ).toBeTruthy();

      const openBtn = screen.getByRole('button', { name: 'Abrir Ajustes de Android' });
      expect(openBtn).toBeTruthy();
      await fireEvent.press(openBtn);
      expect(openSettingsSpy).toHaveBeenCalled();
    });

    it('Actividad muestra los avisos de la agenda compartida que llegaron al teléfono', async () => {
      const localData = mockUseLocalData() as Record<string, unknown>;
      const activity = jest.fn().mockResolvedValue([
        {
          id: 'ocurrencia-abierta',
          tipo: 'epro',
          titulo: 'Mi cuestionario',
          programadoEn: '2026-10-16T12:00:00.000Z',
          recibidoEn: '2026-10-16T12:00:10.000Z',
          abiertoEn: '2026-10-16T12:03:00.000Z',
        },
        {
          id: 'ocurrencia-eliminada',
          tipo: null,
          titulo: null,
          programadoEn: '2026-10-15T12:00:00.000Z',
          recibidoEn: '2026-10-15T12:00:10.000Z',
          abiertoEn: null,
        },
      ]);
      mockUseLocalData.mockReturnValue({
        ...localData,
        sharedAgenda: {
          read: jest.fn().mockResolvedValue({ rules: [] }),
          repository: { activity },
        },
      });
      try {
        await render(<NoticesTrayScreen />);
        await fireEvent.press(await screen.findByRole('tab', { name: 'Ver actividad' }));
        expect(await screen.findByText('Mi cuestionario')).toBeTruthy();
        expect(screen.getByText('Abierto')).toBeTruthy();
        expect(screen.getByText('Recordatorio')).toBeTruthy();
        expect(screen.getByText('Recibido')).toBeTruthy();
        expect(screen.queryByText('Sin avisos en esta vista')).toBeNull();
        const actions = screen.getAllByRole('button', { name: 'Responder cuestionario' });
        expect(actions).toHaveLength(1);
        await fireEvent.press(actions[0]);
        expect(mockRouterPush).toHaveBeenCalledWith('/formulario');
      } finally {
        mockUseLocalData.mockReturnValue(localData);
      }
    });

    it('muestra tarjeta de error con reintento si falla la consulta de Actividad', async () => {
      mockReminderRepo.listNotifications.mockRejectedValueOnce(
        new Error('Error de lectura en base de datos'),
      );

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByRole('tab', { name: 'Ver actividad' })).toBeTruthy();
      });

      await fireEvent.press(screen.getByRole('tab', { name: 'Ver actividad' }));

      await waitFor(() => {
        expect(screen.getByText('No se pudo cargar la actividad')).toBeTruthy();
      });
      expect(screen.getByText('No pudimos leer el historial. Vuelve a intentarlo.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(screen.queryByText('Sin avisos en esta vista')).toBeNull();
    });

    it('en Próximos con múltiples ocurrencias (caso de 98 ocurrencias), muestra la próxima de cada regla en orden ascendente', async () => {
      const nowIso = '2026-10-17T00:00:00.000Z';
      const futureNotifications = [];

      // Generar 49 ocurrencias para rule-vitales y 49 para rule-med-1
      for (let i = 0; i < 49; i++) {
        const dVital = new Date(Date.UTC(2026, 9, 17 + i, 10, 0, 0));
        futureNotifications.push({
          id: `notif-vital-${i}`,
          pacienteId: 'paciente-a',
          recordatorioId: 'rule-vitales',
          revision: 1,
          tipo: 'registro_vitales' as const,
          fechaPrevistaUtc: dVital.toISOString(),
          idNativo: `native-vital-${i}`,
          estado: 'programada' as const,
          payloadMinimo: {
            version: 1,
            notificacionId: `notif-vital-${i}`,
            revision: 1,
            pacienteId: 'paciente-a',
            recordatorioId: 'rule-vitales',
            tipo: 'registro_vitales' as const,
            destino: '/vitales/registrar',
          },
          error: null,
          recibidaObservadaEn: null,
          abiertaEn: null,
          creadoEl: nowIso,
          actualizadoEl: nowIso,
        });

        const dMed = new Date(Date.UTC(2026, 9, 17 + i, 15, 0, 0));
        futureNotifications.push({
          id: `notif-med-${i}`,
          pacienteId: 'paciente-a',
          recordatorioId: 'rule-med-1',
          revision: 1,
          tipo: 'medicacion' as const,
          fechaPrevistaUtc: dMed.toISOString(),
          idNativo: `native-med-${i}`,
          estado: 'programada' as const,
          payloadMinimo: {
            version: 1,
            notificacionId: `notif-med-${i}`,
            revision: 1,
            pacienteId: 'paciente-a',
            recordatorioId: 'rule-med-1',
            tipo: 'medicacion' as const,
            destino: '/perfil/medicacion',
          },
          error: null,
          recibidaObservadaEn: null,
          abiertaEn: null,
          creadoEl: nowIso,
          actualizadoEl: nowIso,
        });
      }

      expect(futureNotifications).toHaveLength(98);

      // Pasar las 98 a propósito desordenadas (las más lejanas primero y mezcladas)
      const disorderedNotifications = [
        ...futureNotifications.slice(50).reverse(),
        ...futureNotifications.slice(0, 50).reverse(),
      ];
      expect(disorderedNotifications).toHaveLength(98);

      mockReminderRepo.getReminderStatusSnapshot.mockResolvedValueOnce({
        patientId: 'paciente-a',
        nowIso,
        preferences: { enabled: true, updatedAt: null },
        rules: [
          {
            id: 'rule-vitales',
            pacienteId: 'paciente-a',
            tipo: 'registro_vitales',
            medicamentoId: null,
            diasSemana: [1, 2, 3, 4, 5, 6, 7],
            horasMinutos: ['07:00'],
            zonaHoraria: 'America/Santiago',
            fechaInicio: null,
            fechaFin: null,
            habilitado: true,
            revision: 1,
            creadoEl: nowIso,
            actualizadoEl: nowIso,
            eliminadoEl: null,
          },
          {
            id: 'rule-med-1',
            pacienteId: 'paciente-a',
            tipo: 'medicacion',
            medicamentoId: 'med-1',
            diasSemana: [1, 2, 3, 4, 5, 6, 7],
            horasMinutos: ['12:00'],
            zonaHoraria: 'America/Santiago',
            fechaInicio: null,
            fechaFin: null,
            habilitado: true,
            revision: 1,
            creadoEl: nowIso,
            actualizadoEl: nowIso,
            eliminadoEl: null,
          },
        ],
        futureNotifications: disorderedNotifications,
        medications: [
          {
            id: 'med-1',
            nombre: 'Ciclofosfamida 500mg',
            fechaInicio: null,
            fechaFin: null,
            estadoActivo: true,
          },
        ],
        allEnabledRulesCount: 2,
      });

      await render(<NoticesTrayScreen />);

      await waitFor(() => {
        expect(screen.getByText('Signos vitales')).toBeTruthy();
        expect(screen.getByText('Ciclofosfamida 500mg')).toBeTruthy();
      });

      // 1. Exactamente dos próximos avisos (uno por recordatorio activo)
      const badges = screen.getAllByText('Programado');
      expect(badges).toHaveLength(2);
      expect(screen.getAllByText('Fecha y hora')).toHaveLength(2);

      // 2. Corresponden a las fechas más cercanas esperadas
      const expectedVitalDate = formatDate('2026-10-17T10:00:00.000Z');
      const expectedMedDate = formatDate('2026-10-17T15:00:00.000Z');
      expect(screen.getByText(expectedVitalDate)).toBeTruthy();
      expect(screen.getByText(expectedMedDate)).toBeTruthy();

      // Fechas lejanas (ej. día 25) no deben aparecer seleccionadas
      const farFutureDate = formatDate(new Date(Date.UTC(2026, 9, 25, 10, 0, 0)).toISOString());
      expect(screen.queryByText(farFutureDate)).toBeNull();

      // 3. Aparecen ordenados por hora (10:00 UTC antes que 15:00 UTC)
      const titles = screen.getAllByText(/Signos vitales|Ciclofosfamida 500mg/);
      expect(titles).toHaveLength(2);
      expect(titles[0].props.children).toBe('Signos vitales');
      expect(titles[1].props.children).toBe('Ciclofosfamida 500mg');

      // Acciones individuales presentes
      expect(screen.getByRole('button', { name: 'Registrar signos vitales' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Consultar medicamentos' })).toBeTruthy();
    });
  });
});

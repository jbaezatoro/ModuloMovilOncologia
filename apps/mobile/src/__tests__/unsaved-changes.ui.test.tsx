/// <reference types="jest" />
import { Alert, Text } from 'react-native';
import { router, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import fixture from '../../../../packages/contracts/fixtures/epro-seguimiento-domiciliario-v1_1_0.json';
import { completeDefinition } from '../data/sync/catalog';
import { ContractEproEditor } from '../features/medical-forms/GlobalEproScreens';
import { SharedAgendaEditScreen } from '../features/reminders/SharedAgendaEditScreen';
import { RegisterVitalsDataScreen } from '../features/vitals/VitalsDataScreens';
import { ThemeProvider } from '../providers/ThemeProvider';
import { createDailyFormContext } from '../services/forms/daily-form-context';

// Aquí el router es el real: con uno simulado no se nota si la app deja salir de la pantalla.
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));
jest.mock('expo-crypto', () => ({ randomUUID: () => '99999999-9999-4999-8999-999999999999' }));
jest.mock('../features/profile/IdentityProfileScreens', () => ({
  useProfileIdentity: () => ({ identity: null }),
}));
jest.mock('../features/medical-forms/FormSectionScreen', () => ({ FormSectionScreen: () => null }));
jest.mock('../features/medical-forms/MedicalFormsScreens', () => ({
  MedicalFormSubmissionDetailScreen: () => null,
}));
const mockRepo = { draft: jest.fn(), save: jest.fn() };
jest.mock('../features/medical-forms/use-epro-repository', () => ({
  useEproRepository: () => mockRepo,
}));
const mockData = {
  repository: { createVitals: jest.fn() },
  sharedAgenda: { read: async () => ({ rules: [], state: {} }) },
  runSave: async (work: () => Promise<unknown>) => work(),
  trackOperation: async (work: () => Promise<unknown>) => work(),
  isClosing: false,
  saving: false,
};
jest.mock('../providers/LocalDataProvider', () => ({ useLocalData: () => mockData }));

const context = {
  _layout: () => (
    <ThemeProvider>
      <Stack screenOptions={{ headerShown: false, animation: 'none' }} />
    </ThemeProvider>
  ),
  index: () => <Text>Origen</Text>,
  signos: RegisterVitalsDataScreen,
  recordatorio: SharedAgendaEditScreen,
  seguimiento: () => <ContractEproEditor draftId="borrador" />,
};
async function open(path: '/signos' | '/recordatorio' | '/seguimiento') {
  const result = await renderRouter(context, { initialUrl: '/' });
  await act(async () => router.push(path));
  await waitFor(() => expect(result.getPathname()).toBe(path));
  return result;
}
const back = () => act(async () => router.back());

describe('salir de un formulario con cambios sin guardar', () => {
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });
  afterEach(() => alert.mockRestore());
  const choose = (label: string) =>
    act(async () => {
      const buttons = alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
      buttons.find((button) => button.text === label)!.onPress?.();
    });

  it.each([
    ['/signos', 'Temperatura corporal (°C)', '37', 'Salir sin guardar'],
    ['/recordatorio', 'Título del recordatorio', 'Prueba', 'Descartar'],
  ] as const)('%s pregunta una sola vez y respeta la elección', async (path, field, text, exit) => {
    const result = await open(path);
    await fireEvent.changeText(await screen.findByLabelText(field), text);

    await back();
    expect(alert).toHaveBeenCalledTimes(1);
    await choose('Seguir editando');
    expect(result.getPathname()).toBe(path);
    expect(screen.getByDisplayValue(text)).toBeTruthy();

    await back();
    expect(alert).toHaveBeenCalledTimes(2);
    await choose(exit);
    await waitFor(() => expect(result.getPathname()).toBe('/'));
    expect(alert).toHaveBeenCalledTimes(2);
  });

  it('/signos vuelve sin preguntar después de guardar', async () => {
    mockData.repository.createVitals.mockResolvedValue('signo-1');
    const result = await open('/signos');
    await fireEvent.changeText(await screen.findByLabelText('Temperatura corporal (°C)'), '37');
    await fireEvent.changeText(screen.getByLabelText('Dolor ENA (0 a 10)'), '0');
    await fireEvent.press(screen.getByRole('button', { name: 'Guardar registro' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(result.getPathname()).toBe('/'));
    expect(alert).not.toHaveBeenCalled();
  });

  it('/seguimiento espera a que termine el guardado y sale solo', async () => {
    const definition = completeDefinition(
      { ...fixture.formulario, eliminado: false },
      fixture.formulario.preguntas.map((question) => ({
        ...question,
        formulario_id: fixture.formulario.id,
        eliminado: false,
      })),
    );
    mockRepo.draft.mockResolvedValue({
      id: 'borrador',
      definition,
      context: createDailyFormContext({ now: '2026-10-27T12:00:00Z' }),
      answers: {},
      section: 'sec-modulo-0',
    });
    let finish = () => undefined as void;
    mockRepo.save.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const result = await open('/seguimiento');
    await fireEvent.press(await screen.findByRole('radio', { name: /^No, / }));
    await back();
    expect(result.getPathname()).toBe('/seguimiento');
    await act(async () => finish());
    await waitFor(() => expect(result.getPathname()).toBe('/'));
  });
});

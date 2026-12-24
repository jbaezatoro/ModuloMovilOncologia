/// <reference types="jest" />

import { render, screen } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { StyleSheet } from 'react-native';

import { ActionCard, ActionCardGrid } from '../components/ActionCard';
import { Screen } from '../components/Screen';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), canGoBack: () => false },
  useCanGoBack: () => false,
}));

jest.mock('../providers/ThemeProvider', () => {
  const { resolveTheme } = jest.requireActual<typeof import('../theme')>('../theme');
  return { useAppTheme: () => ({ theme: resolveTheme('turquoise', 'light') }) };
});

function mockWindow(width: number, fontScale: number) {
  const window = { width, height: 800, scale: 2, fontScale };
  jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue(window);
  jest.spyOn(ReactNative.Dimensions, 'get').mockReturnValue(window);
}

function gridDirection() {
  return StyleSheet.flatten(screen.getByTestId('action-card-grid').props.style).flexDirection;
}

async function renderGrid() {
  await render(
    <ActionCardGrid>
      <ActionCard title="Mis medicamentos" icon="paperclip" layout="tile" onPress={jest.fn()} />
      <ActionCard title="Mis reportes" icon="file-text" layout="tile" onPress={jest.fn()} />
    </ActionCardGrid>,
  );
}

describe('ActionCard', () => {
  afterEach(() => jest.restoreAllMocks());

  it('las tarjetas de una misma fila ocupan todo el alto de la fila', async () => {
    mockWindow(360, 1);
    await renderGrid();
    const card = screen.getByRole('button', { name: 'Mis medicamentos' });
    expect(StyleSheet.flatten(card.props.style).flexGrow).toBe(1);
  });

  it.each([
    { width: 360, fontScale: 1, expected: 'row' },
    { width: 411, fontScale: 1, expected: 'row' },
    { width: 360, fontScale: 1.08, expected: 'column' },
    { width: 320, fontScale: 1, expected: 'column' },
  ])(
    'con $width puntos de ancho y letra x$fontScale las tarjetas van en $expected',
    async ({ width, fontScale, expected }) => {
      mockWindow(width, fontScale);
      await renderGrid();
      expect(gridDirection()).toBe(expected);
    },
  );

  it('en una sola columna las tarjetas ocupan todo el ancho', async () => {
    mockWindow(320, 1);
    await renderGrid();
    // Con «wrap», una columna mide sus celdas según el texto y no según la pantalla.
    expect(StyleSheet.flatten(screen.getByTestId('action-card-grid').props.style).flexWrap).toBe(
      'nowrap',
    );
  });

  it.each([
    { width: 360, fontScale: 1, brand: true, profile: true },
    { width: 320, fontScale: 1, brand: true, profile: false },
    { width: 320, fontScale: 1.15, brand: false, profile: false },
  ])(
    'el encabezado no parte la marca con $width puntos y letra x$fontScale',
    async ({ width, fontScale, brand, profile }) => {
      mockWindow(width, fontScale);
      await render(
        <Screen isRoot showProfile showHelp>
          {null}
        </Screen>,
      );
      const hidden = { includeHiddenElements: true };
      expect(screen.queryByText('QuimioCare', hidden) !== null).toBe(brand);
      expect(screen.queryByText('Mi perfil') !== null).toBe(profile);
      expect(screen.getByRole('button', { name: 'Abrir mi perfil' })).toBeTruthy();
    },
  );

  it('centra el título cuando la tarjeta no tiene descripción', async () => {
    await render(<ActionCard title="Bandeja de avisos" icon="bell" onPress={jest.fn()} />);
    expect(
      StyleSheet.flatten(screen.getByTestId('action-card-copy').props.style).justifyContent,
    ).toBe('center');
  });
});

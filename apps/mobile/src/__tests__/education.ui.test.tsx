jest.mock('../features/education/use-podcast-catalog', () => ({
  usePodcastCatalog: () => ({
    episodes: jest.requireMock('../features/education/podcast-catalog').CUIDAQUIMIO_PODCASTS,
    loading: false,
    error: false,
    refresh: jest.fn(),
  }),
}));
jest.mock('../features/education/podcast-catalog', () => ({
  CUIDAQUIMIO_PODCASTS: [
    { id: 'test-podcast-cancer', title: 'El Cáncer', category: 'Conociendo el Cáncer' },
    {
      id: 'test-podcast-quimio',
      title: 'La quimioterapia',
      category: 'Conociendo la Quimioterapia',
    },
    {
      id: 'test-podcast-efectos',
      title: 'Efectos secundarios de la quimioterapia',
      category: 'Efectos Secundarios',
    },
    { id: 'test-podcast-alarmas', title: 'Signos de Alarma', category: 'Signos de Alarma' },
  ],
}));
/// <reference types="jest" />

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import React from 'react';

// expo-router falso
const mockUseLocalSearchParams = jest.fn();
const mockRedirect = jest.fn();
jest.mock('expo-router', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  return {
    router: {
      push: jest.fn(),
      replace: jest.fn(),
      back: jest.fn(),
      navigate: jest.fn(),
      canGoBack: jest.fn().mockReturnValue(true),
    },
    Redirect: (props: unknown) => {
      mockRedirect(props);
      return null;
    },
    useLocalSearchParams: () => mockUseLocalSearchParams(),
    useFocusEffect: (cb: () => void | (() => void)) => {
      React.useEffect(() => {
        return cb();
      }, [cb]);
    },
  };
});

jest.mock('expo-router/react-navigation', () => ({
  useNavigationState: (selector: (state: { index: number }) => unknown) => selector({ index: 1 }),
}));

// Estado de red falso
const mockGetNetworkStateAsync = jest
  .fn()
  .mockResolvedValue({ isConnected: true, isInternetReachable: true });
jest.mock('expo-network', () => ({
  getNetworkStateAsync: () => mockGetNetworkStateAsync(),
}));

// Apertura de enlaces falsa
const mockOpenURL = jest.fn().mockResolvedValue(true);
jest.mock('expo-linking', () => ({
  openURL: (...args: unknown[]) => mockOpenURL(...args),
  canOpenURL: jest.fn().mockResolvedValue(true),
}));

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
  },
  spacing: { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 },
  radius: { sm: 12, md: 18 },
};

jest.mock('../providers/ThemeProvider', () => ({
  useAppTheme: () => ({ theme: mockTheme }),
}));

// Proveedor de datos local falso
const mockRepository = {
  education: {
    getLocalCopy: jest.fn().mockResolvedValue(null),
    getInteraction: jest.fn().mockResolvedValue(null),
    listLocalCopies: jest.fn().mockResolvedValue([]),
    listInteractions: jest.fn().mockResolvedValue([]),
    declareCopyReviewed: jest.fn().mockResolvedValue({ updated: true }),
    declareYouTubeReviewed: jest.fn().mockResolvedValue({ updated: true }),
    recordYouTubeInteraction: jest.fn().mockResolvedValue({ id: '1' }),
    removeLocalCopy: jest.fn().mockResolvedValue({ removed: true }),
  },
};

const mockUseLocalData = jest.fn().mockReturnValue({
  patientId: 'paciente-a',
  repository: mockRepository,
  runSave: jest.fn().mockImplementation((fn: () => Promise<unknown>) => fn()),
  trackOperation: jest.fn().mockImplementation((fn: () => Promise<unknown>) => fn()),
  saving: false,
  database: {},
  isClosing: false,
  manager: {
    getPatientId: () => 'paciente-a',
    getContextEpoch: () => 1,
  },
});

jest.mock('../providers/LocalDataProvider', () => ({
  useLocalData: () => mockUseLocalData(),
}));

// Funciones de archivos falsas
const mockDeleteResourceFile = jest.fn().mockResolvedValue(true);
const mockResourceFileExists = jest.fn().mockReturnValue(true);
const mockReadResourceFile = jest.fn().mockResolvedValue('## Contenido');

jest.mock('../data/local/files/resource-storage', () => ({
  deleteResourceFile: (...args: unknown[]) => mockDeleteResourceFile(...args),
  resourceFileExists: (...args: unknown[]) => mockResourceFileExists(...args),
  readResourceFile: (...args: unknown[]) => mockReadResourceFile(...args),
  reconcileResourceCopies: jest.fn().mockResolvedValue({}),
}));

// La revisión de los bytes se prueba aparte con archivos reales, aquí solo se prueban las pantallas.
jest.mock('../features/education/infographic-storage-service', () => {
  const actual = jest.requireActual('../features/education/infographic-storage-service');
  return {
    ...actual,
    verifiedLocalImageCopy: async (copy: unknown) => copy,
    verifiedLocalImageCopies: async (copies: unknown) => copies,
  };
});
// Datos de ejemplo solo para estas pantallas. La app real lee el catálogo sincronizado de la cuenta.
jest.mock('../features/education/use-educational-catalog', () => ({
  useEducationalCatalog: () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../features/education/educational-catalog-service').getEducationalCatalogReader();
  },
  CatalogStatusNotice: () => null,
}));

import { router } from 'expo-router';
import LegacyVisorRedirect from '../app/educacion/visor';
import LegacyCopiesRedirect from '../app/educacion/copias';
import {
  getEducationalCatalogReader,
  InMemoryEducationalCatalogReader,
  setEducationalCatalogReader,
} from '../features/education/educational-catalog-service';
import {
  EducationScreen,
  EducationCategoryScreen,
  EducationResourceScreen,
} from '../features/education/EducationScreens';
import { InfographicViewerScreen } from '../features/education/InfographicViewerScreen';
import { resetYouTubeLaunchDebounceForTesting } from '../features/education/youtube-launcher';

describe('Pruebas de interfaz (UI) para módulo de Educación', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetYouTubeLaunchDebounceForTesting();
    mockGetNetworkStateAsync.mockResolvedValue({ isConnected: true, isInternetReachable: true });
    mockDeleteResourceFile.mockResolvedValue(true);
    mockResourceFileExists.mockReturnValue(true);
    mockReadResourceFile.mockResolvedValue('## Contenido');
    mockOpenURL.mockResolvedValue(true);
    setEducationalCatalogReader(new InMemoryEducationalCatalogReader());
  });

  afterEach(() => {
    setEducationalCatalogReader(new InMemoryEducationalCatalogReader());
  });

  describe('Detalle de recurso multimedia YouTube', () => {
    it('muestra botón de abrir en YouTube y advertencia de conexión, sin botón de descarga', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-video-induccion' });

      await render(<EducationResourceScreen />);

      // Debe mostrar el título del recurso en cabecera y sección
      const titles = await screen.findAllByText('Video: Conoce tu proceso de tratamiento');
      expect(titles.length).toBeGreaterThanOrEqual(1);

      // Muestra que es un video online de YouTube
      expect(screen.getByText(/dentro de QuimioCare/i)).toBeTruthy();

      // Muestra el botón para abrir fuera de la app
      expect(screen.getByText('Abrir en YouTube')).toBeTruthy();

      // No debe contener controles de descarga de video ni guardar copia
      expect(screen.queryByText('Descargar video')).toBeNull();
      expect(screen.queryByText(/Guardar.*sin conexión/i)).toBeNull();
    });

    it('cuando no hay conexión a internet, no se despacha el enlace de YouTube y muestra alerta', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-video-induccion' });
      mockGetNetworkStateAsync.mockResolvedValueOnce({
        isConnected: false,
        isInternetReachable: false,
      });

      await render(<EducationResourceScreen />);

      const openBtn = await screen.findByText('Abrir en YouTube');
      await fireEvent.press(openBtn);

      // No debe llamar a recordYouTubeInteraction ni abrir enlace
      expect(mockRepository.education.recordYouTubeInteraction).not.toHaveBeenCalled();

      // Debe mostrar advertencia de falta de conexión
      expect(await screen.findByText(/No hay conexión a internet disponible/i)).toBeTruthy();
    });
  });

  describe('Detalle de infografía descargable y manejo de fallos', () => {
    it('muestra botón para guardar copia local offline', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<EducationResourceScreen />);

      const titles = await screen.findAllByText('Infografía: Guía nutricional en quimioterapia');
      expect(titles.length).toBeGreaterThanOrEqual(1);

      // Debe contener botón de guardar copia
      expect(screen.getByText('Guardar infografía sin conexión')).toBeTruthy();

      // No debe tratarse como video de YouTube
      expect(screen.queryByText('Abrir en YouTube')).toBeNull();
    });

    it('cuando falla la eliminación física del archivo, SQLite conserva el registro y muestra error', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });
      mockRepository.education.getLocalCopy.mockResolvedValueOnce({
        patientId: 'paciente-a',
        contentId: 'edu-infografia-alimentacion',
        rutaRelativa: 'edu-infografia-alimentacion.12345.png',
        formato: 'png',
        tamanoBytes: 4096,
        estado: 'descargado',
        revisionDeclarada: false,
      });
      mockDeleteResourceFile.mockResolvedValueOnce(false);

      await render(<EducationResourceScreen />);

      const deleteBtn = await screen.findByText('Quitar descarga');
      await fireEvent.press(deleteBtn);

      // No debe llamar a removeLocalCopy en la base de datos
      expect(mockRepository.education.removeLocalCopy).not.toHaveBeenCalled();

      // Debe mostrar mensaje de error explicativo
      expect(
        await screen.findByText('No pudimos confirmar que el archivo se haya eliminado.'),
      ).toBeTruthy();
    });

    it('ante error de carga de imagen, deshabilita botón de revisión y ofrece botón de reintento', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });
      mockRepository.education.getLocalCopy.mockResolvedValueOnce({
        patientId: 'paciente-a',
        contentId: 'edu-infografia-alimentacion',
        rutaRelativa: 'edu-infografia-alimentacion.12345.png',
        formato: 'png',
        tamanoBytes: 4096,
        estado: 'descargado',
        revisionDeclarada: false,
      });

      await render(<EducationResourceScreen />);

      const image = await screen.findByLabelText(
        'Infografía: Infografía: Guía nutricional en quimioterapia',
      );
      expect(image).toBeTruthy();

      // Simular que la imagen no se puede mostrar
      await fireEvent(image, 'error', { nativeEvent: { error: 'Failed to load image' } });

      // Mensaje de advertencia visible
      expect(await screen.findByText(/No se pudo mostrar la infografía guardada/i)).toBeTruthy();

      // Botón de revisión deshabilitado
      const reviewButton = screen.getByRole('button', { name: 'Declarar material revisado' });
      expect(reviewButton.props.accessibilityState?.disabled).toBe(true);

      // Botón de recuperación disponible
      const retryBtn = screen.getByRole('button', { name: 'Reintentar visualización' });
      expect(retryBtn).toBeTruthy();

      // Al tocar reintentar, la imagen se crea de nuevo (con otra key) para que se vuelva a cargar
      await fireEvent.press(retryBtn);
      await waitFor(() => {
        expect(screen.queryByText(/No se pudo mostrar la infografía guardada/i)).toBeNull();
      });

      // Se muestra «cargando» y la imagen nueva
      expect(screen.getByText('Cargando visualización de imagen…')).toBeTruthy();
      const reloadedImage = screen.getByLabelText(
        'Infografía: Infografía: Guía nutricional en quimioterapia',
      );
      expect(reloadedImage).not.toBe(image);

      // Cuando la imagen carga bien, se quita «cargando» y se puede volver a revisar
      await fireEvent(reloadedImage, 'load');
      await waitFor(() => {
        expect(screen.queryByText('Cargando visualización de imagen…')).toBeNull();
        const activeReviewBtn = screen.getByRole('button', { name: 'Declarar material revisado' });
        expect(activeReviewBtn.props.accessibilityState?.disabled).toBeFalsy();
      });
    });
  });

  describe('Copia local existente desacoplada del catálogo', () => {
    it('permite leer copia local existente aunque el catálogo esté vacío o falte la entrada', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-recurso-sin-catalogo' });
      // Simular catálogo vacío donde no existe este recurso
      setEducationalCatalogReader(new InMemoryEducationalCatalogReader([]));

      mockRepository.education.getLocalCopy.mockResolvedValueOnce({
        patientId: 'paciente-a',
        contentId: 'edu-recurso-sin-catalogo',
        rutaRelativa: 'edu-recurso-sin-catalogo.12345.md',
        formato: 'markdown',
        tamanoBytes: 1500,
        estado: 'descargado',
        titulo: 'Guía guardada sin catálogo',
        tipo: 'guia',
        descripcion: 'Material persistido localmente',
        revisionDeclarada: false,
      });
      mockReadResourceFile.mockResolvedValueOnce('# Guía local disponible offline');

      await render(<EducationResourceScreen />);

      // Debe mostrar el título del material guardado en SQLite
      const titles = await screen.findAllByText('Guía guardada sin catálogo');
      expect(titles.length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('Recurso no disponible')).toBeNull();

      // Botón para leer sin conexión disponible
      const readBtn = screen.getByText('Leer recurso sin conexión');
      await fireEvent.press(readBtn);

      // Debe mostrar el contenido leído
      expect(await screen.findByText('# Guía local disponible offline')).toBeTruthy();
    });
  });

  describe('Catálogo educativo desacoplado y 9 categorías', () => {
    it('calcula conteos dinámicamente según recursos reales sin números cableados', async () => {
      const reader = getEducationalCatalogReader();
      const categories = await reader.getCategories();
      const allResources = await reader.getAllResources();

      expect(categories.length).toBe(9);
      for (const cat of categories) {
        const expectedCount = allResources.filter((r) => r.category === cat.id).length;
        expect(cat.count).toBe(expectedCount);
        expect(cat.countLabel).toBe(`${expectedCount} contenido${expectedCount === 1 ? '' : 's'}`);
      }
    });

    it('renderiza las 9 categorías clínicas acordadas en la pantalla principal de educación', async () => {
      await render(<EducationScreen />);

      await waitFor(() => {
        expect(screen.getByText('Conociendo la Unidad Oncológica')).toBeTruthy();
        expect(screen.getByText('Conociendo el cáncer')).toBeTruthy();
        expect(screen.getByText('Conociendo la quimioterapia')).toBeTruthy();
        expect(screen.getByText('Dispositivos de tratamiento')).toBeTruthy();
        expect(screen.getByText('Efectos secundarios')).toBeTruthy();
        expect(screen.getByText('Salud mental')).toBeTruthy();
        expect(screen.getByText('Alimentación')).toBeTruthy();
        expect(screen.getByText('Signos de alarma')).toBeTruthy();
        expect(screen.getByText('Gestoras de casos')).toBeTruthy();
      });
    });

    it('permite alternar filtros de formato (Todos, Videos, Infografías) en la pantalla de categoría', async () => {
      mockUseLocalSearchParams.mockReturnValue({ categoria: 'alimentacion' });

      await render(<EducationCategoryScreen />);

      // Debe mostrar el título de la categoría
      await waitFor(() => {
        expect(screen.getByText('Alimentación')).toBeTruthy();
      });

      // Debe contener los controles de filtro
      expect(screen.getByText('Todos')).toBeTruthy();
      const filterVideos = screen.getByText('Videos');
      const filterInfografias = screen.getByText('Infografías');

      // Inicialmente en "Todos": ambos recursos están presentes
      expect(screen.getByText('Infografía: Guía nutricional en quimioterapia')).toBeTruthy();
      expect(screen.getByText('Video: Opciones de líquidos e hidratación diaria')).toBeTruthy();

      // Filtrar por Videos
      await fireEvent.press(filterVideos);
      await waitFor(() => {
        expect(screen.getByText('Video: Opciones de líquidos e hidratación diaria')).toBeTruthy();
        expect(screen.queryByText('Infografía: Guía nutricional en quimioterapia')).toBeNull();
      });

      // Filtrar por Infografías
      await fireEvent.press(filterInfografias);
      await waitFor(() => {
        expect(screen.getByText('Infografía: Guía nutricional en quimioterapia')).toBeTruthy();
        expect(screen.queryByText('Video: Opciones de líquidos e hidratación diaria')).toBeNull();
      });
    });

    it('muestra contenido explicativo accesible para infografías con texto alternativo completo', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<EducationResourceScreen />);

      await waitFor(() => {
        expect(screen.getByText('Contenido explicativo accesible')).toBeTruthy();
        expect(screen.getByText(/1\. HIDRATACIÓN CONSTANTE/)).toBeTruthy();
      });
    });
  });

  describe('Acceso directo en 1 toque y modal de información (Bloque 2)', () => {
    it('al pulsar la tarjeta de video, lanza directamente YouTube y registra interacción en segundo plano', async () => {
      mockUseLocalSearchParams.mockReturnValue({ categoria: 'alimentacion' });

      await render(<EducationCategoryScreen />);

      await waitFor(() => {
        expect(screen.getByText('Alimentación')).toBeTruthy();
      });

      // Tarjeta con la etiqueta del formato
      expect(screen.getByText('Video · Requiere internet')).toBeTruthy();

      const videoCard = screen.getByLabelText(
        'Video: Opciones de líquidos e hidratación diaria, Video · Requiere internet',
      );
      await fireEvent.press(videoCard);

      // El catálogo conserva el video elegido, incluso con datos clínicos de demostración.
      expect(mockOpenURL).not.toHaveBeenCalled();
      expect(router.push).toHaveBeenCalledWith(
        expect.objectContaining({
          pathname: '/educacion/video-youtube',
          params: expect.objectContaining({
            videoId: 'psfP_n8eP40',
            resourceId: 'edu-video-hidratacion-facil',
          }),
        }),
      );

      // Debe registrar la interacción en SQLite
      expect(mockRepository.education.recordYouTubeInteraction).toHaveBeenCalledWith(
        expect.objectContaining({
          contentId: 'edu-video-hidratacion-facil',
        }),
      );
    });

    it('al pulsar la tarjeta de infografía, navega directamente a /visor-infografia a pantalla completa', async () => {
      mockUseLocalSearchParams.mockReturnValue({ categoria: 'alimentacion' });

      await render(<EducationCategoryScreen />);

      await waitFor(() => {
        expect(screen.getByText('Alimentación')).toBeTruthy();
      });

      // Tarjeta con la etiqueta del formato
      expect(screen.getByText('Infografía · Disponible para guardar')).toBeTruthy();

      const infoCard = screen.getByLabelText(
        'Infografía: Guía nutricional en quimioterapia, Infografía · Disponible para guardar',
      );
      await fireEvent.press(infoCard);

      // Debe navegar directamente al visor a pantalla completa
      expect(router.push).toHaveBeenCalledWith(
        '/visor-infografia?recurso=' + encodeURIComponent('edu-infografia-alimentacion'),
      );
    });

    it('al pulsar Información en la tarjeta, abre el modal sin abrir YouTube ni navegar al visor', async () => {
      mockUseLocalSearchParams.mockReturnValue({ categoria: 'alimentacion' });

      await render(<EducationCategoryScreen />);

      await waitFor(() => {
        expect(screen.getByText('Alimentación')).toBeTruthy();
      });

      const infoBtn = screen.getByLabelText(
        'Información de Infografía: Guía nutricional en quimioterapia',
      );
      await fireEvent.press(infoBtn);

      // No debe navegar al visor ni abrir YouTube
      expect(router.push).not.toHaveBeenCalled();
      expect(mockOpenURL).not.toHaveBeenCalled();

      // Debe estar visible el modal de información con sus acciones
      expect(
        screen.getByRole('header', { name: 'Infografía: Guía nutricional en quimioterapia' }),
      ).toBeTruthy();
      expect(screen.getByText('Guardar infografía sin conexión')).toBeTruthy();
      expect(screen.getByText('Cerrar')).toBeTruthy();

      // Cerrar modal
      const closeBtn = screen.getByLabelText('Cerrar información');
      await fireEvent.press(closeBtn);

      await waitFor(() => {
        expect(screen.queryByLabelText('Cerrar información')).toBeNull();
      });
    });

    it('en el modal de información de una infografía descargada, permite quitar la descarga comprobando borrado físico', async () => {
      mockUseLocalSearchParams.mockReturnValue({ categoria: 'alimentacion' });
      mockRepository.education.listLocalCopies.mockResolvedValueOnce([
        {
          patientId: 'paciente-a',
          contentId: 'edu-infografia-alimentacion',
          rutaRelativa: 'edu-infografia-alimentacion.12345.png',
          formato: 'png',
          tamanoBytes: 4096,
          estado: 'descargado',
          revisionDeclarada: false,
        },
      ]);

      await render(<EducationCategoryScreen />);

      await waitFor(() => {
        expect(screen.getByText('Infografía · Disponible sin internet')).toBeTruthy();
      });

      const infoBtn = screen.getByLabelText(
        'Información de Infografía: Guía nutricional en quimioterapia',
      );
      await fireEvent.press(infoBtn);

      // Dentro del modal se debe mostrar la opción de quitar descarga
      const removeBtn = await screen.findByText('Quitar descarga');
      await fireEvent.press(removeBtn);

      // Debe pedir confirmación y borrar el archivo antes de actualizar SQLite
      expect(mockDeleteResourceFile).toHaveBeenCalled();
      expect(mockRepository.education.removeLocalCopy).toHaveBeenCalledWith(
        'edu-infografia-alimentacion',
      );
    });

    it('la ruta legacy /educacion/visor redirige correctamente a /visor-infografia', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<LegacyVisorRedirect />);

      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: {
            pathname: '/visor-infografia',
            params: { recurso: 'edu-infografia-alimentacion' },
          },
        }),
      );
    });
  });

  describe('Visor ampliado de infografías (InfographicViewerScreen)', () => {
    it('Atrás cierra solo la lectura accesible y luego consume el retorno del visor', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });
      (router.canGoBack as jest.Mock).mockReturnValue(true);
      let hardwareBack: Parameters<typeof BackHandler.addEventListener>[1] | undefined;
      const listener = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, cb) => {
        hardwareBack = cb;
        return { remove: jest.fn() };
      });
      try {
        await render(<InfographicViewerScreen />);
        await fireEvent.press(await screen.findByText('Texto accesible'));
        expect(await screen.findByText('Texto alternativo accesible')).toBeTruthy();
        await act(() => {
          expect(hardwareBack?.({ type: 'hardwareBackPress', timeStamp: Date.now() })).toBe(true);
        });
        expect(screen.queryByText('Texto alternativo accesible')).toBeNull();
        expect(router.back).not.toHaveBeenCalled();
        await act(() => {
          expect(hardwareBack?.({ type: 'hardwareBackPress', timeStamp: Date.now() })).toBe(true);
        });
        expect(router.back).toHaveBeenCalledTimes(1);
      } finally {
        listener.mockRestore();
      }
    });

    it('si la guía no está guardada y la imagen falla, pide conexión en vez de culpar al archivo', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });
      await render(<InfographicViewerScreen />);
      const image = await screen.findByLabelText(/Infografía a pantalla completa:/);
      await fireEvent(image, 'error', { nativeEvent: { error: 'offline' } });
      expect(
        await screen.findByText(
          'Esta guía no está guardada en el teléfono. Conéctate a internet para verla.',
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/no pudo ser renderizado/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Reintentar visualización' })).toBeTruthy();
    });

    it('renderiza título, botón de cierre superpuesto, imagen a pantalla completa y controles de accesibilidad', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<InfographicViewerScreen />);

      await waitFor(() => {
        expect(screen.getByText('Infografía: Guía nutricional en quimioterapia')).toBeTruthy();
      });

      // Botón de cerrar, encima de la imagen y con nombre para TalkBack
      expect(screen.getByLabelText('Cerrar visor de infografía')).toBeTruthy();
      expect(screen.getByText('Cerrar')).toBeTruthy();

      // Botón de texto alternativo
      expect(
        screen.getByLabelText('Leer contenido en texto accesible de la infografía'),
      ).toBeTruthy();
      expect(screen.getByText('Texto accesible')).toBeTruthy();

      // Botón de las opciones de zoom para TalkBack
      expect(screen.getByLabelText('Opciones accesibles de zoom')).toBeTruthy();
      expect(screen.getByText('Zoom')).toBeTruthy();

      // Componente interactivo de imagen a pantalla completa
      expect(
        screen.getByLabelText(/Infografía a pantalla completa:.*Guía nutricional en quimioterapia/),
      ).toBeTruthy();
    });

    it('permite desplegar opciones de zoom accesibles y ajustar el nivel de ampliación con anuncios para TalkBack', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<InfographicViewerScreen />);

      await waitFor(() => {
        expect(screen.getByLabelText('Opciones accesibles de zoom')).toBeTruthy();
      });

      // Abrir los controles de zoom
      const zoomOptionsBtn = screen.getByLabelText('Opciones accesibles de zoom');
      await fireEvent.press(zoomOptionsBtn);

      await waitFor(() => {
        expect(screen.getByLabelText('Aumentar zoom')).toBeTruthy();
        expect(screen.getByLabelText('Reducir zoom')).toBeTruthy();
        expect(screen.getByLabelText('Restablecer tamaño normal')).toBeTruthy();
      });

      // Aumentar zoom (+): pasa de 100% a 175%
      const zoomInBtn = screen.getByLabelText('Aumentar zoom');
      await fireEvent.press(zoomInBtn);

      await waitFor(() => {
        expect(screen.getByText('Nivel de zoom al 175%')).toBeTruthy();
      });

      // Aumentar zoom (+) nuevamente: pasa a 250%
      await fireEvent.press(zoomInBtn);

      await waitFor(() => {
        expect(screen.getByText('Nivel de zoom al 250%')).toBeTruthy();
      });

      // Reducir zoom (-): regresa a 175%
      const zoomOutBtn = screen.getByLabelText('Reducir zoom');
      await fireEvent.press(zoomOutBtn);

      await waitFor(() => {
        expect(screen.getByText('Nivel de zoom al 175%')).toBeTruthy();
      });

      // Restablecer tamaño normal
      const resetBtn = screen.getByLabelText('Restablecer tamaño normal');
      await fireEvent.press(resetBtn);

      await waitFor(() => {
        expect(screen.getByText('Imagen ajustada a la pantalla (100%)')).toBeTruthy();
      });
    });

    it('admite acciones de accesibilidad TalkBack (activate, increment, decrement) directamente sobre la imagen', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<InfographicViewerScreen />);

      await waitFor(() => {
        expect(
          screen.getByLabelText(
            /Infografía a pantalla completa:.*Guía nutricional en quimioterapia/,
          ),
        ).toBeTruthy();
      });

      const imageNode = screen.getByLabelText(
        /Infografía a pantalla completa:.*Guía nutricional en quimioterapia/,
      );

      // Doble toque (activate de TalkBack), cambia a 250%
      await fireEvent(imageNode, 'accessibilityAction', {
        nativeEvent: { actionName: 'activate' },
      });

      await waitFor(() => {
        expect(screen.getByText('Imagen ampliada al 250%')).toBeTruthy();
      });

      // Segundo activate: regresa a 100%
      await fireEvent(imageNode, 'accessibilityAction', {
        nativeEvent: { actionName: 'activate' },
      });

      await waitFor(() => {
        expect(screen.getByText('Imagen ajustada a la pantalla (100%)')).toBeTruthy();
      });
    });

    it('abre el modal accesible de texto offline y lo cierra correctamente', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });

      await render(<InfographicViewerScreen />);

      await waitFor(() => {
        expect(screen.getByText('Texto accesible')).toBeTruthy();
      });

      // Abrir modal
      const textBtn = screen.getByText('Texto accesible');
      await fireEvent.press(textBtn);

      await waitFor(() => {
        expect(screen.getByText('Texto alternativo accesible')).toBeTruthy();
        expect(screen.getByText(/1\. HIDRATACIÓN CONSTANTE/)).toBeTruthy();
      });

      // Cerrar modal
      const closeBtn = screen.getByText('Cerrar lectura');
      await fireEvent.press(closeBtn);

      await waitFor(() => {
        expect(screen.queryByText('Texto alternativo accesible')).toBeNull();
      });
    });

    it('cierra el visor llamando a router.back cuando puede retroceder', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });
      (router.canGoBack as jest.Mock).mockReturnValue(true);

      await render(<InfographicViewerScreen />);

      await waitFor(() => {
        expect(screen.getByText('Infografía: Guía nutricional en quimioterapia')).toBeTruthy();
      });

      const closeBtn = screen.getByLabelText('Cerrar visor de infografía');
      await fireEvent.press(closeBtn);

      expect(router.back).toHaveBeenCalled();
    });

    it('redirige a /educacion si no hay historial para retroceder', async () => {
      mockUseLocalSearchParams.mockReturnValue({ recurso: 'edu-infografia-alimentacion' });
      (router.canGoBack as jest.Mock).mockReturnValue(false);

      await render(<InfographicViewerScreen />);

      await waitFor(() => {
        expect(screen.getByText('Infografía: Guía nutricional en quimioterapia')).toBeTruthy();
      });

      const closeBtn = screen.getByLabelText('Cerrar visor de infografía');
      await fireEvent.press(closeBtn);

      expect(router.replace).toHaveBeenCalledWith('/educacion');
    });
  });

  describe('Biblioteca con preparación automática', () => {
    it('busca infografías y podcasts por nombre sin depender de tildes y abre el contenido elegido', async () => {
      await render(<EducationScreen />);
      await fireEvent.changeText(screen.getByLabelText('Buscar contenido'), 'guia nutricional');
      await fireEvent.press(
        await screen.findByRole('button', {
          name: 'Infografía: Guía nutricional en quimioterapia',
        }),
      );
      expect(router.push).toHaveBeenCalledWith(
        '/visor-infografia?recurso=edu-infografia-alimentacion',
      );
      await fireEvent.changeText(screen.getByLabelText('Buscar contenido'), 'cancer');
      await fireEvent.press(await screen.findByRole('button', { name: 'El Cáncer' }));
      expect(router.push).toHaveBeenCalledWith('/educacion/podcasts?episodio=test-podcast-cancer');
      await fireEvent.changeText(screen.getByLabelText('Buscar contenido'), 'no-existe-contenido');
      expect(await screen.findByText('No encontramos coincidencias')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
      expect(screen.getByText('Categorías CUIDAQUIMIO')).toBeTruthy();
    });
    it('la ruta legacy /educacion/copias redirige a /educacion', async () => {
      await render(<LegacyCopiesRedirect />);

      expect(mockRedirect).toHaveBeenCalledWith(
        expect.objectContaining({
          href: '/educacion',
        }),
      );
    });

    it('ofrece podcasts sin un apartado de Descargados ni descarga masiva manual', async () => {
      await render(<EducationScreen />);
      await screen.findByText('Categorías CUIDAQUIMIO');
      expect(screen.queryByText(/^Descargados/)).toBeNull();
      expect(screen.queryByText('Guardar todas las infografías sin conexión')).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'Podcasts (4)' }));
      expect(router.push).toHaveBeenCalledWith('/educacion/podcasts');
    });

    it('un enlace antiguo al filtro abre la biblioteca general sin borrar copias', async () => {
      mockUseLocalSearchParams.mockReturnValue({ filtro: 'offline' });
      await render(<EducationScreen />);
      await screen.findByText('Categorías CUIDAQUIMIO');
      expect(screen.queryByText('Filtro: Sin conexión')).toBeNull();
      expect(mockRepository.education.removeLocalCopy).not.toHaveBeenCalled();
    });

    it('no presenta una muestra antigua fuera del catálogo como imagen educativa vigente ni borra su archivo', async () => {
      mockUseLocalSearchParams.mockReturnValue({ filtro: 'offline' });
      mockRepository.education.listLocalCopies.mockResolvedValueOnce([
        {
          patientId: 'paciente-a',
          contentId: 'edu-infografia-alimentacion',
          rutaRelativa: 'active.png',
          estado: 'descargado',
          titulo: 'Imagen vigente',
        },
        {
          patientId: 'paciente-a',
          contentId: 'technical-historical-copy',
          rutaRelativa: 'historical.png',
          estado: 'descargado',
          titulo: 'Muestra técnica antigua',
        },
      ]);
      await render(<EducationScreen />);
      await screen.findByText('Categorías CUIDAQUIMIO');
      expect(screen.queryByText('Muestra técnica antigua')).toBeNull();
      expect(mockRepository.education.removeLocalCopy).not.toHaveBeenCalled();
    });

    it('permite navegar a categorías aunque aún no haya archivos preparados', async () => {
      mockUseLocalSearchParams.mockReturnValue({});
      mockRepository.education.listLocalCopies.mockResolvedValue([]);
      await render(<EducationScreen />);
      await screen.findByText('Categorías CUIDAQUIMIO');
      expect(screen.queryByText('Sin copias guardadas')).toBeNull();
      expect(screen.getByRole('button', { name: 'Podcasts (4)' })).toBeTruthy();
    });

    it('en Educación, el toque en tarjeta de video invoca executeYouTubeLaunch con guardas de época y paciente', async () => {
      mockUseLocalSearchParams.mockReturnValue({ categoria: '1' });
      setEducationalCatalogReader(
        new InMemoryEducationalCatalogReader([
          {
            id: 'test-vid-guard',
            title: 'Video cuidados especiales',
            category: 1,
            categoryName: 'General',
            description: 'Desc',
            type: 'video',
            version: '1.0.0',
            youtubeVideoId: 'SYS6iRyqjOQ',
          },
        ]),
      );

      await render(<EducationCategoryScreen />);

      const videoCard = await screen.findByLabelText(
        'Video cuidados especiales, Video · Requiere internet',
      );
      await fireEvent.press(videoCard);

      expect(mockOpenURL).not.toHaveBeenCalled();
      expect(router.push).toHaveBeenCalledWith(
        expect.objectContaining({
          pathname: '/educacion/video-youtube',
          params: expect.objectContaining({ videoId: 'SYS6iRyqjOQ', resourceId: 'test-vid-guard' }),
        }),
      );
      expect(mockRepository.education.recordYouTubeInteraction).toHaveBeenCalledWith({
        contentId: 'test-vid-guard',
        youtubeVideoId: 'SYS6iRyqjOQ',
        versionOrigen: '1.0.0',
      });
    });
  });
});

/**
 * Textos para pacientes y cuidadores en lenguaje claro.
 *
 * Aquí no puede aparecer jerga técnica (OAuth, PowerSync, SQLite, SheetJS, FileCipher, lease,
 * HTTP 403). Las frases deben ser fáciles de entender y amables, pensando en alguien cansado
 * por el tratamiento.
 */

export const MULTIMEDIA_AND_EDUCATION_COPY = {
  youtubeTitle: 'Video educativo',
  youtubeFullscreen: 'Pantalla completa',
  youtubeExitFullscreen: 'Salir de pantalla completa',
  youtubeOffline:
    'Los videos educativos requieren conexión a internet. Puedes revisar las guías y podcasts que ya tienes descargados en este teléfono.',
  // Textos del botón principal: dicen lo que pasa al tocarlo, igual que en el reproductor pequeño.
  audioPause: 'Pausar podcast',
  audioResume: 'Reanudar reproducción',
  audioSpeed: 'Velocidad de reproducción',
  audioRewind15: 'Retroceder 15 segundos',
  audioForward15: 'Adelantar 15 segundos',
  audioCoordinatedWithVideo:
    'El podcast se pausó automáticamente para que disfrutes este video educativo sin interferencias.',
  podcastTitle: 'Podcast CUIDAQUIMIO',
} as const;

/**
 * Devuelve el período del reporte en palabras simples.
 */
export function getReportPeriodText(days: 7 | 30 | 90): string {
  return `Últimos ${days} días`;
}

/**
 * El modo de demostración se quitó (`demo`) ya no es un APP_ENV válido y la app solo
 * entra con Google. Esta función sigue existiendo porque el triage y el asistente, en revisión
 * médica, todavía la usan; en cualquier versión de la app devuelve `false`.
 */
export function isDemoMode(): boolean {
  return process.env.EXPO_PUBLIC_APP_ENV === 'demo';
}

export function isUniversityDemo(): boolean {
  return process.env.EXPO_PUBLIC_APP_ENV === 'universidad-demo';
}

/**
 * Dirección web de la Universidad del Bío-Bío. Si no se configura otra, es la que se usa
 * como origen (Referer/Origin) en los reproductores de YouTube del contenido educativo.
 */
export const UNIVERSITY_VERIFIED_ORIGIN = 'https://parra.chillan.ubiobio.cl';

/**
 * Devuelve el origen web de la app: el de EXPO_PUBLIC_WEB_ORIGIN si está configurado,
 * o si no, el de la universidad.
 */
export function getPublicVerifiedOrigin(): string {
  const envOrigin = process.env.EXPO_PUBLIC_WEB_ORIGIN?.trim();
  if (envOrigin && (envOrigin.startsWith('https://') || envOrigin.startsWith('http://'))) {
    return envOrigin;
  }
  return UNIVERSITY_VERIFIED_ORIGIN;
}

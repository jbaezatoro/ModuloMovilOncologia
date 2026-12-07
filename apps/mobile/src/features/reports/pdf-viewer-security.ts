/**
 * Reglas de seguridad del visor PDF. pdf.js y su worker se cargan solo desde los archivos de la
 * app (`file:///android_asset/pdfjs/`), y el PDF llega como texto base64, así que la página no
 * necesita internet. Aunque un PDF lograra ejecutar código, no podría mandar datos del paciente
 * hacia afuera (`connect-src`, `img-src` y `form-action` están cerrados).
 */
export const PDF_VIEWER_CSP = [
  "default-src 'none'",
  "script-src file: 'unsafe-inline'",
  'worker-src file: blob:',
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data: blob:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const ASSETS = 'file:///android_asset/';

/** Direcciones que el visor puede abrir: solo su propia página. */
export const PDF_VIEWER_ORIGINS = [ASSETS + '*', 'about:blank'];

/** Solo se permite el visor. Cualquier otra dirección (web, archivos del paciente, intents) se bloquea. */
export function isAllowedViewerUrl(url: string): boolean {
  if (url === 'about:blank') return true;
  if (!url.startsWith(ASSETS)) return false;
  return !/(^|\/)\.\.(\/|$)|%2e%2e/i.test(url.slice(ASSETS.length));
}

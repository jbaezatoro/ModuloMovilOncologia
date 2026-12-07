/**
 * Guarda en memoria el PDF recién creado, para leerlo una sola vez.
 *
 * El visor lo toma al abrirse y así no tiene que leer y descifrar el archivo recién guardado.
 * Solo guarda el último reporte, junto con su ruta y su paciente, y se borra al
 * leerlo, para que el PDF sin cifrar no se quede en memoria.
 */
interface RenderedPdf {
  uri: string;
  patientId: string;
  base64: string;
}

let lastRendered: RenderedPdf | null = null;

export function rememberRenderedPdf(uri: string, patientId: string, base64: string | undefined) {
  lastRendered = base64 ? { uri, patientId, base64 } : null;
}

/** Entrega el PDF solo si es de la misma ruta y paciente; en cualquier caso lo borra de memoria. */
export function takeRenderedPdf(
  uri: string | null | undefined,
  patientId: string | null | undefined,
) {
  const entry = lastRendered;
  lastRendered = null;
  if (!entry || !uri || !patientId) return null;
  return entry.uri === uri && entry.patientId === patientId ? entry.base64 : null;
}

export function clearRenderedPdf() {
  lastRendered = null;
}

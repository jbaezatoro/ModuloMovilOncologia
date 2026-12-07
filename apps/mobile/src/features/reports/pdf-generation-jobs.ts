/**
 * PDF que se están creando, compartidos entre «Mis reportes» y el visor.
 *
 * «Mis reportes» empieza a crear el PDF y abre el visor de inmediato, con el identificador del trabajo.
 * El visor carga pdf.js mientras tanto y muestra el PDF al terminar. Cada trabajo queda
 * asociado al paciente que lo pidió y solo se guardan los más recientes.
 */
export interface PdfJobResult {
  persistentUri: string;
  filename: string;
}

interface PdfJob {
  patientId: string;
  promise: Promise<PdfJobResult>;
}

/**
 * Tiempo máximo de cada intento de crear el PDF con expo-print. En Android, la primera vez después
 * de instalar la app puede quedarse pegado para siempre. Sin este límite, el visor se quedaba en
 * «Generando el reporte PDF…» y el botón seguía bloqueado hasta reiniciar la app. Lo normal
 * medido fue menos de 1,3 s.
 */
export const PDF_PRINT_TIMEOUT_MS = 15_000;
/** Cantidad de intentos: solo se reintenta si el anterior se quedó sin responder. */
export const PDF_PRINT_ATTEMPTS = 2;

export class TimeoutError extends Error {}

/** Falla con `TimeoutError(message)` si `promise` no termina en `ms` milisegundos. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Ejecuta `run` con tiempo máximo y lo repite solo si no respondió. Cualquier otro error se
 * devuelve de inmediato. Si el último intento tampoco responde, falla con `TimeoutError`.
 */
export async function retryOnTimeout<T>(
  run: () => Promise<T>,
  { attempts, timeoutMs, message }: { attempts: number; timeoutMs: number; message: string },
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withTimeout(run(), timeoutMs, message);
    } catch (error) {
      if (!(error instanceof TimeoutError) || attempt >= attempts) throw error;
    }
  }
}

const MAX_JOBS = 3;
const jobs = new Map<string, PdfJob>();
let sequence = 0;

export function startPdfJob(patientId: string, run: () => Promise<PdfJobResult>) {
  sequence += 1;
  const id = `pdf-${Date.now()}-${sequence}`;
  const promise = run();
  // El error lo manejan quienes esperan el PDF, aquí solo se evita el aviso de «error no manejado».
  promise.catch(() => undefined);
  jobs.set(id, { patientId, promise });
  while (jobs.size > MAX_JOBS) {
    const oldest = jobs.keys().next().value;
    if (oldest === undefined) break;
    jobs.delete(oldest);
  }
  return { id, promise };
}

/** Entrega el PDF solo al mismo paciente que lo pidió. */
export function getPdfJob(id: string | null | undefined, patientId: string | null | undefined) {
  if (!id || !patientId) return null;
  const job = jobs.get(id);
  return job && job.patientId === patientId ? job.promise : null;
}

export function clearPdfJobs() {
  jobs.clear();
}

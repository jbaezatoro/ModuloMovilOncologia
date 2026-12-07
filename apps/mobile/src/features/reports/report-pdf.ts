import * as Print from 'expo-print';
import { shareableReportSnapshot } from './report-privacy';

import {
  persistReportPdf,
  type BinaryReportStorageAdapter,
} from '../../data/local/files/report-storage';
import type { ReportData } from '../../data/local/reports/report-types';
import { buildReportHtml, type GenerateReportParams } from './report-template';
import { PDF_PRINT_ATTEMPTS, PDF_PRINT_TIMEOUT_MS, retryOnTimeout } from './pdf-generation-jobs';
import { rememberRenderedPdf } from './rendered-pdf-cache';

export { buildReportHtml, type GenerateReportParams } from './report-template';

/**
 * Genera el PDF del reporte con expo-print, lo mueve de la caché a la carpeta de reportes
 * y devuelve su ruta y nombre.
 */
export async function generateAndPersistReportPdf(
  data: ReportData | GenerateReportParams,
  adapter?: BinaryReportStorageAdapter,
): Promise<{ persistentUri: string; filename: string }> {
  const html = buildReportHtml(data);
  // En base64: el visor usa esta copia en memoria y no lee ni descifra el archivo guardado.
  // Tiene tiempo máximo y un reintento, porque la primera vez tras instalar puede quedarse pegado.
  // Si ningún intento responde, el visor y «Mis reportes» muestran el error y se puede volver a
  // intentar sin reiniciar la app.
  const printResult = await retryOnTimeout(
    () =>
      Print.printToFileAsync({
        html,
        base64: true,
      }),
    {
      attempts: PDF_PRINT_ATTEMPTS,
      timeoutMs: PDF_PRINT_TIMEOUT_MS,
      message: 'La generación del PDF no respondió. Vuelve a intentarlo.',
    },
  );
  const patientName = 'profile' in data && data.profile?.nombre ? data.profile.nombre : undefined;
  const result = await persistReportPdf(
    data.pacienteId,
    printResult.uri,
    data.periodDays,
    adapter,
    shareableReportSnapshot(data),
    patientName,
  );
  rememberRenderedPdf(result.persistentUri, data.pacienteId, printResult.base64);
  return result;
}

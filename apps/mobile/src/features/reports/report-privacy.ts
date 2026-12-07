import type { ReportData } from '../../data/local/reports/report-types';
import type { GenerateReportParams } from './report-template';

/**
 * Reglas de privacidad del PDF, del Excel y de su versión para TalkBack:
 * el reporte lleva el nombre y el RUT del paciente para que el equipo tratante lo guarde en la
 * ficha correcta. El correo, el código de vinculación y los identificadores internos nunca salen
 * del teléfono. El archivo solo sale cuando el paciente toca «Compartir», después de un aviso.
 * Lo que el paciente escribió con sus palabras debe revisarse antes de compartir.
 */
export function shareableReportSnapshot<T extends ReportData | GenerateReportParams>(data: T): T {
  return {
    ...data,
    profile: data.profile
      ? {
          paciente_id: data.profile.paciente_id,
          nombre: data.profile.nombre,
          rut: data.profile.rut,
          email: null,
          obtenido_en: data.profile.obtenido_en,
        }
      : null,
    linkingCode: {
      status: 'unavailable' as const,
      displayText: 'Código omitido en el reporte',
      code: null,
      expiresAt: null,
      obtainedAt: null,
    },
    treatment: data.treatment
      ? {
          ...data.treatment,
          parametros_json: null,
          id: '',
          paciente_id: '',
        }
      : null,
  } as unknown as T;
}

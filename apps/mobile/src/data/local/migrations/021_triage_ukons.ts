/**
 * El triage anterior que se descartó y el enfermero guía aprobó la herramienta
 * UKONS v3. Esta migración borra las evaluaciones hechas con el triage anterior
 * (eran solo de prueba) y la opción de plan paliativo individual. La tabla de evaluaciones se
 * mantiene para las de UKONS, que una vez guardadas no se pueden cambiar.
 */
export const TRIAGE_UKONS_SQL = `
DELETE FROM qc_orientation_snapshot;
DROP TRIGGER IF EXISTS qc_palliative_no_overwrite;
DROP TABLE IF EXISTS qc_palliative_plan_version;
`;

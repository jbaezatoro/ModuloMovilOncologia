export const PRESION_INDEPENDIENTE_VERSION = 12;

// Solo se cambia la regla antigua que obligaba a registrar las dos presiones juntas. Los datos
// e ids históricos se conservan; los rangos nuevos y la comparación sistólica/diastólica siguen
// en la validación del contrato.
export const PRESION_INDEPENDIENTE_SQL = `
CREATE TABLE signos_vitales_v12 (
  id TEXT PRIMARY KEY NOT NULL,
  paciente_id TEXT NOT NULL,
  id_ficha_clinica TEXT,
  tratamiento_id TEXT,
  fecha_registro TEXT NOT NULL,
  presion_sistolica INTEGER,
  presion_diastolica INTEGER,
  pulso INTEGER,
  temperatura REAL,
  saturacion_o2 INTEGER,
  creado_localmente_en TEXT NOT NULL,
  fecha_subida TEXT,
  CHECK (temperatura IS NOT NULL OR presion_sistolica IS NOT NULL
    OR presion_diastolica IS NOT NULL OR pulso IS NOT NULL OR saturacion_o2 IS NOT NULL),
  CHECK (temperatura IS NULL OR temperatura > 0),
  CHECK (presion_sistolica IS NULL OR presion_sistolica > 0),
  CHECK (presion_diastolica IS NULL OR presion_diastolica > 0),
  CHECK (pulso IS NULL OR pulso > 0),
  CHECK (saturacion_o2 IS NULL OR (saturacion_o2 > 0 AND saturacion_o2 <= 100))
);
INSERT INTO signos_vitales_v12 (
  id,paciente_id,id_ficha_clinica,tratamiento_id,fecha_registro,presion_sistolica,
  presion_diastolica,pulso,temperatura,saturacion_o2,creado_localmente_en,fecha_subida
)
SELECT id,paciente_id,id_ficha_clinica,tratamiento_id,fecha_registro,presion_sistolica,
  presion_diastolica,pulso,temperatura,saturacion_o2,creado_localmente_en,fecha_subida
FROM signos_vitales;
DROP TABLE signos_vitales;
ALTER TABLE signos_vitales_v12 RENAME TO signos_vitales;
CREATE INDEX idx_signos_paciente_fecha ON signos_vitales (paciente_id,fecha_registro DESC,id DESC);
`;

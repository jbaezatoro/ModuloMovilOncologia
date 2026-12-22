import preparation from '../specs/openapi-simulador-preparacion-v1.json' with { type: 'json' };
import ai from '../specs/openapi-ia-rc31.json' with { type: 'json' };
import evaluation from '../specs/openapi-simulador-evaluacion-v1.json' with { type: 'json' };
import { documents, type ContractDocument, type JsonObject } from './documents.js';

export interface ServerConfig {
  url: string;
  description?: string;
}

export const DEFAULT_CLINICAL_SERVERS: ServerConfig[] = [
  {
    url: 'http://127.0.0.1:18018/quimiocare',
    description: 'Proxy Nginx de Evaluación (Puerto 18018)',
  },
  { url: 'http://localhost:3002', description: 'Simulador Clínico directo (Puerto 3002)' },
];

export const DEFAULT_GATEWAY_SERVERS: ServerConfig[] = [
  {
    url: 'http://127.0.0.1:18019/quimiocare-backend',
    description: 'Proxy Nginx de Evaluación (Puerto 18019)',
  },
  { url: 'http://localhost:3001', description: 'Gateway QuimioCare directo (Puerto 3001)' },
];

export const DEFAULT_EVALUATION_SERVERS: ServerConfig[] = [
  {
    url: 'http://127.0.0.1:18018/quimiocare',
    description: 'Proxy Nginx de Evaluación (Puerto 18018)',
  },
  { url: 'http://localhost:3002', description: 'Simulador Clínico directo (Puerto 3002)' },
];

/**
 * Arma el documento OpenAPI que muestra Swagger con todas las operaciones del contrato:
 * las 16 clínicas, y la de IA.
 * Solo cambia las direcciones de los servidores y junta los esquemas, sin modificar los contratos originales.
 */
export function getClinicalAiExecutionDoc(
  servers: ServerConfig[] = DEFAULT_CLINICAL_SERVERS,
): ContractDocument {
  const clinicalDoc = documents.clinical;
  const aiDoc = ai as unknown as ContractDocument;

  const mergedPaths: JsonObject = {
    ...JSON.parse(JSON.stringify(clinicalDoc.paths)),
    ...JSON.parse(JSON.stringify(aiDoc.paths)),
  };

  const clinicalComponents = (clinicalDoc.components ?? {}) as JsonObject;
  const aiComponents = (aiDoc.components ?? {}) as JsonObject;

  const mergedSchemas: JsonObject = {
    ...((clinicalComponents.schemas ?? {}) as JsonObject),
    ...((aiComponents.schemas ?? {}) as JsonObject),
  };

  const mergedSecuritySchemes: JsonObject = {
    ...((clinicalComponents.securitySchemes ?? {}) as JsonObject),
    ...((aiComponents.securitySchemes ?? {}) as JsonObject),
  };

  return {
    openapi: '3.1.0',
    info: {
      title: 'QuimioCare — Contrato Clínico e IA Unificado (19 Operaciones)',
      version: '1.0.0-rc32-local',
      description:
        'Documento de ejecución local que unifica las 16 operaciones clínicas acordadas, las enmiendas propias C-17 del 01-12-2026 (lectura de signos propios) y C-18 del 22-12-2026 (revocación del consentimiento) y la operación de IA (IA-01), sin modificar los esquemas originales.',
    },
    servers,
    paths: mergedPaths as ContractDocument['paths'],
    components: {
      ...clinicalComponents,
      ...aiComponents,
      schemas: mergedSchemas,
      securitySchemes: mergedSecuritySchemes,
    },
  };
}

/**
 * Arma el documento de Swagger para las operaciones de apoyo del simulador:
 * la vinculación de pacientes sintéticos y la publicación de contenido educativo (multipart).
 */
export function getEvaluationExecutionDoc(
  servers: ServerConfig[] = DEFAULT_EVALUATION_SERVERS,
): ContractDocument {
  const evalDoc = JSON.parse(JSON.stringify(evaluation)) as ContractDocument;
  evalDoc.servers = servers;
  return evalDoc;
}

/**
 * Arma el documento de Swagger para el contrato del gateway de QuimioCare.
 */
export function getGatewayExecutionDoc(
  servers: ServerConfig[] = DEFAULT_GATEWAY_SERVERS,
): ContractDocument {
  // Es el mismo documento con el que el gateway valida las peticiones, incluidas nuestras enmiendas.
  const gwDoc = structuredClone(documents.gateway);
  gwDoc.servers = servers;
  return gwDoc;
}

export function getPreparationExecutionDoc(
  servers: ServerConfig[] = DEFAULT_EVALUATION_SERVERS,
): ContractDocument {
  return { ...structuredClone(preparation), servers } as unknown as ContractDocument;
}

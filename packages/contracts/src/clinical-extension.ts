import type { ContractDocument, JsonObject } from './documents.js';
import {
  VITALS_HISTORY_DEFAULT_LIMIT,
  VITALS_HISTORY_MAX_LIMIT,
  VITALS_HISTORY_PATH,
} from './vitals-history.js';

/**
 * Permite leer los signos vitales propios que ya recibió el servidor.
 * Porque la API original solo permite enviarlos, no leerlos.
 * Se agrega a la copia que se usa al ejecutar.
 */
export function withVitalsHistory(source: ContractDocument): ContractDocument {
  const document = structuredClone(source);
  const path = document.paths[VITALS_HISTORY_PATH] as JsonObject | undefined;
  const post = path?.post as (JsonObject & { responses: Record<string, unknown> }) | undefined;
  if (!path || !post) throw new Error('Missing clinical vitals operation');
  if (path.get) throw new Error('Clinical vitals history already declared');
  const schemas = document.components.schemas as Record<string, JsonObject>;
  if (!schemas.SignoVitalResponse) throw new Error('Missing clinical vitals schema');
  schemas.ListaSignosVitalesResponse = {
    title: 'ListaSignosVitalesResponse',
    description:
      'Signos vitales del paciente autenticado ya recibidos por el servidor, del más reciente al más antiguo.',
    type: 'object',
    required: ['total', 'signos'],
    additionalProperties: false,
    properties: {
      total: {
        type: 'integer',
        minimum: 0,
        description: 'Cantidad total de registros que cumplen el filtro (sin aplicar limit).',
      },
      signos: {
        type: 'array',
        maxItems: VITALS_HISTORY_MAX_LIMIT,
        items: { $ref: '#/components/schemas/SignoVitalResponse' },
      },
    },
  };
  const errors = Object.fromEntries(
    ['401', '403', '404', '422', '500', '503'].map((code) => [code, post.responses[code]]),
  );
  path.get = {
    tags: post.tags,
    summary: 'Listar mis signos vitales registrados',
    description:
      'Enmienda propia del 01-12-2026: devuelve solo los signos del paciente de la sesión, para que el historial sea el mismo en todos sus teléfonos.',
    operationId: 'listar_signos_vitales_propios_api_v1_pacientes_me_signos_vitales_get',
    security: post.security,
    parameters: [
      {
        name: 'limit',
        in: 'query',
        required: false,
        description: 'Cantidad máxima de registros.',
        schema: {
          type: 'integer',
          minimum: 1,
          maximum: VITALS_HISTORY_MAX_LIMIT,
          default: VITALS_HISTORY_DEFAULT_LIMIT,
        },
      },
      {
        name: 'desde',
        in: 'query',
        required: false,
        description: 'Solo registros con fecha_registro igual o posterior.',
        schema: { type: 'string', format: 'date-time' },
      },
    ],
    responses: {
      '200': {
        description: 'Signos vitales del paciente autenticado.',
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/ListaSignosVitalesResponse' },
          },
        },
      },
      ...errors,
    },
    'x-enmiendas': [
      {
        fecha: '2026-12-01',
        cambio: 'Nueva operación GET para leer los signos vitales propios (C-17).',
        motivo:
          'El historial de signos era distinto en cada teléfono de la misma cuenta: la API original solo permite enviarlos.',
      },
    ],
  };
  return document;
}

/** Operaciones nuestras que se suman a la lista original, ordenadas por su alias. */
export const OWN_OPERATIONS = [
  {
    servicio: 'Clínica',
    metodo: 'GET',
    ruta: VITALS_HISTORY_PATH,
    operationId: 'listar_signos_vitales_propios_api_v1_pacientes_me_signos_vitales_get',
  },
] as const;

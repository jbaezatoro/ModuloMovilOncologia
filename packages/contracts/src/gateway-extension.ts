import extension from '../schemas/agenda-medication-v1.schema.json' with { type: 'json' };
import type { ContractDocument, JsonObject } from './documents.js';
import { BACKUP_SECONDS } from './agenda.js';

/** Agrega nuestras enmiendas sobre una copia; nunca modifica los esquemas originales ni los mensajes push. */
export function withMedicationBinding(source: ContractDocument): ContractDocument {
  const document = structuredClone(source);
  const schemas = document.components.schemas as Record<string, JsonObject>;
  for (const name of [
    'ConfiguracionRecordatorio',
    'CrearRecordatorio',
    'ReemplazarRecordatorio',
    'Recordatorio',
  ]) {
    const schema = schemas[name];
    if (!schema) throw new Error('Missing gateway reminder schema');
    schema.properties = {
      ...(schema.properties as JsonObject),
      ...extension.$defs.binding.properties,
    };
    schema.allOf = [
      ...((schema.allOf as unknown[] | undefined) ?? []),
      ...extension.$defs.binding.allOf,
    ];
  }
  document.info = { ...document.info, version: '1.1.0' };
  return document;
}

/**
 * La alarma local de respaldo suena 30 s después de la hora, no 120 s.
 * Como el gateway manda el push entre 0 y 4 s después de la hora, con 30 s el push sigue llegando primero.
 */
export function withFastBackup(source: ContractDocument): ContractDocument {
  const document = structuredClone(source);
  const schemas = document.components.schemas as Record<string, JsonObject>;
  const reminder = (schemas.Recordatorio?.properties as JsonObject | undefined)
    ?.respaldo_segundos as JsonObject | undefined;
  const policy = (
    (schemas.Agenda?.properties as JsonObject | undefined)?.politica as JsonObject | undefined
  )?.properties as JsonObject | undefined;
  if (!reminder || !policy?.respaldo_segundos) throw new Error('Missing gateway backup policy');
  reminder.const = BACKUP_SECONDS;
  (policy.respaldo_segundos as JsonObject).const = BACKUP_SECONDS;
  const root = document as unknown as JsonObject;
  const notices = root['x-politica-notificaciones'] as JsonObject | undefined;
  if (notices) notices.respaldo_segundos = BACKUP_SECONDS;
  root['x-enmiendas'] = [
    ...((root['x-enmiendas'] as unknown[] | undefined) ?? []),
    {
      fecha: '2026-12-01',
      cambio:
        'respaldo_segundos pasa de 120 a 30 en Recordatorio, Agenda.politica y el payload push.',
      motivo:
        'Con el push retrasado por el sistema del teléfono, el aviso salía 2 min tarde; con 30 s el respaldo cubre antes y el push sigue llegando primero cuando no se retrasa.',
    },
  ];
  return document;
}

/**
 * Enmienda del equipo a G-02 (24-11-2026): si una cuenta cerró sesión sin conexión, otra cuenta
 * puede registrar el push en el mismo teléfono. El registro anterior solo se libera si coinciden
 * la instalación y el token; si coincide solo uno de los dos, sigue siendo REGISTRO_EN_CONFLICTO.
 */
export function withPhoneRelease(source: ContractDocument): ContractDocument {
  const document = structuredClone(source);
  const operation = document.paths['/api/gateway/dispositivo/push-token']?.post as unknown as
    | (JsonObject & { description?: string })
    | undefined;
  if (!operation) throw new Error('Missing gateway push registration');
  const amendment =
    'Enmienda 24-11-2026: una colisión activa con la misma instalación y el mismo token push de otra sesión revoca ese registro anterior (como DELETE) y crea el nuevo; las dos cosas juntas solo se obtienen con el teléfono en la mano. Una coincidencia parcial (solo instalación o solo token) sigue devolviendo REGISTRO_EN_CONFLICTO sin transferir ni revelar la asociación ajena.';
  operation.description = (operation.description ?? '') + ' ' + amendment;
  operation['x-enmiendas'] = [
    {
      fecha: '2026-11-24',
      cambio: amendment,
      motivo:
        'Con el contrato original, si la cuenta anterior cerraba sesión sin conexión, la siguiente cuenta quedaba sin recordatorios en ese teléfono hasta que la anterior volviera a conectarse.',
    },
  ];
  return document;
}

# @quimiocare/contracts

Contrato de frontera para los servicios propios de la demostración QuimioCare. Conserva las 16 operaciones clínicas RC3.2, 1 IA RC3.1, 13 gateway y 6 helpers demo del paquete entregado, sin inventar compatibilidad del módulo externo. Los alias C-01..C-16, IA-01, G-01..G-13, D-01..D-06 son identificadores locales y no cambian operationId.

## Uso

```typescript
import { validateRequest, validateResponse, parseQuery } from '@quimiocare/contracts';

const requestResult = validateRequest('C-06', { body: payload });
const responseResult = validateResponse('C-06', 201, acknowledgement);
const query = parseQuery('C-11', new URLSearchParams('limit=20&skip=0'));
```

Cada resultado contiene valid y errores de metadatos sin valores enviados. assertRequest/assertResponse lanzan ContractValidationError. La validación no modifica datos, no inserta defaults y no coerciona cuerpos; parseQuery solo transforma tipos de parámetros HTTP declarados con gramática estricta. Los headers de seguridad/JWT, tamaño del cuerpo, autorización/propiedad, reglas de negocio, idempotencia y transacciones corresponden al servicio, no a AJV.

La validación de configuración ePRO comprueba JSON Schema, no reemplaza el grafo completo, las ediciones ni las reglas tipadas/exclusivas por respuesta. Los límites API no son umbrales de triaje.

## Fuentes y ampliación PDF

specs/, schemas/ y fixtures/ incluyen copias verificadas. PROVENANCE.json registra hash/tamaño por archivo y upstream-manifest.json conserva el manifiesto original. Los ejemplos son datos sintéticos; provisionalForm sigue siendo el fixture provisional histórico, no constancia de validación del instrumento actual.

La ampliación propia 1.1 de PDF educativo (schema `education-document-v1_1.schema.json` y `validateEducationDocument`) se conserva como antecedente. El alcance activo admite imágenes PNG/JPEG offline y videos externos solo online: no se publica ni habilita un visor PDF educativo. Esta decisión no elimina los reportes PDF/XLSX de la app ni altera el OpenAPI original.

`quimiocare-terminos-v3_1.json` contiene la edición propia vigente de términos, privacidad y consentimiento, aprobada por el responsable del proyecto; `quimiocare-terminos-v3_0.json` conserva la anterior sin cambios. La 3.1 informa la revocación desde la app y el uso de Google Gemini en el asistente. Es distinta de las muestras 1.0/2.0 y no declara aprobación institucional. La aceptación debe apuntar al UUID de la definición efectivamente presentada; una edición nueva no reescribe actos anteriores.

La especificación OpenAPI de preparación (`openapi-simulador-preparacion-v1.json`) organiza los endpoints en categorías temáticas para Swagger UI (Autenticación, Pacientes, Tratamientos, Educación y ePRO) y refleja el esquema clínico del protocolo formal de quimioterapia mFOLFOX6 (cáncer de colon eviQ 637) con fármacos activos sin datos sintéticos de prueba.

## Enmiendas propias del gateway

El OpenAPI original del gateway (`specs/openapi-gateway-quimiocare-v1.json`) no se modifica: su hash sigue registrado en `PROVENANCE.json`. Las enmiendas se aplican sobre la copia de ejecución en `src/gateway-extension.ts`, que usan tanto la validación de solicitudes como el Swagger del gateway (`getGatewayExecutionDoc`). Esa copia se publica como versión 1.1.0.

| Fecha      | Operación                              | Enmienda                                                                                                                                                                                                                                                                                           | Motivo                                                                                                                                                                                                                                                                           |
| ---------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 04-11-2026 | G-08/G-10                              | `medicamento_paciente_id` opcional para asociar un aviso a un medicamento del paciente                                                                                                                                                                                                             | Confirmar tomas de medicación solo para avisos configurados                                                                                                                                                                                                                      |
| 24-11-2026 | G-02                                   | Una colisión activa con la **misma instalación y el mismo token push** de otra sesión revoca ese registro anterior (como DELETE) y crea el nuevo. Una coincidencia parcial (solo instalación o solo token) sigue devolviendo `REGISTRO_EN_CONFLICTO` sin transferir ni revelar la asociación ajena | Si una cuenta cerraba sesión sin conexión, la siguiente cuenta quedaba sin recordatorios en ese teléfono hasta que la anterior volviera a conectarse. Las dos cosas juntas solo se obtienen con el teléfono en la mano, y quien lo tiene ya puede cerrar la sesión anterior      |
| 01-12-2026 | G-07/G-08/G-09/G-10/G-11, payload push | `respaldo_segundos` pasa de 120 a 30 (`Recordatorio`, `Agenda.politica` y `respaldo_en` del push). Se aplica con `withFastBackup` y la constante `BACKUP_SECONDS`                                                                                                                                  | En la prueba con dos teléfonos (30-11-2026) el push llegó entre 2 y 8 min tarde en un Redmi con la pantalla apagada y el aviso salía siempre 2 min tarde. El gateway envía el push entre 0 y 4 s después de la hora, así que el push sigue llegando primero cuando no se retrasa |

La enmienda de G-02 contradice a propósito la frase «sin transferir» del contrato maestro (punto 125) para el caso de coincidencia completa, por decisión del equipo; el paquete original se conserva intacto y la decisión queda registrada fuera de él.

## Enmiendas propias de la API clínica

El OpenAPI clínico RC3.2 (`specs/openapi-clinico-rc32-bundle.json`) y el inventario original no se modifican. Las operaciones propias se agregan sobre la copia de ejecución en `src/clinical-extension.ts` (`withVitalsHistory` y `withConsentRevocation`) y continúan la numeración de alias después del inventario (`OWN_OPERATIONS`). La copia de ejecución también se publica en el Swagger del simulador.

| Fecha      | Operación | Enmienda                                                                                                                                                                                                                                                                                                                        | Motivo                                                                                                                                                                                                                                                             |
| ---------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 01-12-2026 | C-17      | `GET /api/v1/pacientes/me/signos-vitales` con `limit` (1 a 200, por defecto 100) y `desde` opcional. Devuelve `ListaSignosVitalesResponse` (`total` y `signos` con `SignoVitalResponse`), solo del paciente de la sesión y del más reciente al más antiguo                                                                      | En la prueba con dos teléfonos de la misma cuenta (30-11-2026) un signo enviado desde un teléfono no aparecía en el historial del otro: la API original solo permite enviarlos. La app agrega los que faltan como enviados, sin reemplazar ni duplicar los locales |
| 22-12-2026 | C-18      | `POST /api/v1/pacientes/me/consentimientos/revocacion` con `consentimiento_id`. Revoca esa aceptación y las anteriores del paciente de la sesión, con la fecha del servidor, y devuelve `ConsentimientoResponse`. No anula una aceptación posterior y repetirla da el mismo resultado. Un acto ajeno o inexistente responde 404 | El contrato original deja «diferida» la revocación remota: al revocar en la app, el servidor seguía con la aceptación vigente. El sistema clínico real no tiene esta operación; mientras no la agregue, el paciente debe avisar a su centro                        |

## Comandos

- pnpm --filter @quimiocare/contracts generate: genera aliases TypeScript desde components.schemas.
- pnpm --filter @quimiocare/contracts generate:check: detecta desvío de generación.
- pnpm --filter @quimiocare/contracts typecheck.
- pnpm --filter @quimiocare/contracts test.
- pnpm --filter @quimiocare/contracts build: genera tipos, compila ESM y copia fixtures binarios/JSON.

Los consumidores Node usan dist/src/index.js y deben construir este paquete antes de arrancar. Tipos se resuelven desde src para evitar depender de artefactos descartables durante typecheck. Fixtures se exporta desde el módulo o @quimiocare/contracts/fixtures; fixtureImageUrl apunta a bytes tanto en fuente como compilado. No hay dependencia runtime de carpetas locales excluidas del repositorio.

AJV2020 valida JSON Schema 2020-12 y ajv-formats comprueba UUID, fechas y otros formatos. Las anotaciones de OpenAPI/x-\* no se interpretan como reglas ni se eliminan de los originales. Las pruebas contrastan fixtures y límites independientes, incluyendo diferencias null/ausente, false/0 y protocolos de respuesta.

Nota de conformance: los ejemplos históricos API-11/API-13 no contienen los cuatro campos archivo\_\* exigidos por el objetivo RC3.2; el validador los rechaza deliberadamente. El fixture de imagen verificable sí los incluye. No se alteran esos ejemplos ni se relaja el schema para ocultar la diferencia.

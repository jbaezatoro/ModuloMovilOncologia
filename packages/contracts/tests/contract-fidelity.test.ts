import { describe, expect, it } from 'vitest';
import clinical from '../specs/openapi-clinico-rc32-bundle.json' with { type: 'json' };
import ai from '../specs/openapi-ia-rc31.json' with { type: 'json' };
import gatewaySource from '../specs/openapi-gateway-quimiocare-v1.json' with { type: 'json' };
import {
  contractInventory,
  fixtures,
  getClinicalAiExecutionDoc,
  getEvaluationExecutionDoc,
  getGatewayExecutionDoc,
  validateResponse,
} from '../src/index.js';

describe('Fidelidad Contractual y Especificaciones de Ejecución', () => {
  it('conserva cada operación y schema de los archivos externos originales', () => {
    const projected = getClinicalAiExecutionDoc();
    const schemas = (projected.components as { schemas: Record<string, unknown> }).schemas;
    for (const source of [clinical, ai]) {
      for (const [path, operation] of Object.entries(source.paths))
        for (const [method, spec] of Object.entries(operation))
          expect((projected.paths[path] as Record<string, unknown>)[method]).toEqual(spec);
      for (const [name, schema] of Object.entries(source.components.schemas))
        expect(schemas[name]).toEqual(schema);
    }
  });
  it('el inventario contiene exactamente 16 operaciones clínicas y 1 operación de IA', () => {
    const clinicalOps = contractInventory.filter((item) => item.servicio === 'Clínica');
    const aiOps = contractInventory.filter((item) => item.servicio === 'IA');

    expect(clinicalOps).toHaveLength(16);
    expect(aiOps).toHaveLength(1);

    const expectedClinicalPaths = [
      '/api/v1/auth/me',
      '/api/v1/auth/completar-perfil-paciente',
      '/api/v1/pacientes/me/perfil-clinico',
      '/api/v1/pacientes/me/tratamiento-activo',
      '/api/v1/pacientes/me/codigo-vinculacion',
      '/api/v1/pacientes/me/signos-vitales',
      '/api/v1/pacientes/me/signos-vitales/sync',
      '/api/v1/formularios/activo',
      '/api/v1/formularios/{formulario_id}',
      '/api/v1/formularios/{formulario_id}/respuestas',
      '/api/v1/contenido-educativo',
      '/api/v1/contenido-educativo/categorias',
      '/api/v1/contenido-educativo/{contenido_id}',
      '/api/v1/terminos/vigente',
      '/api/v1/pacientes/me/consentimientos',
      '/api/v1/pacientes/me/consentimientos',
    ];

    for (const path of expectedClinicalPaths) {
      expect(clinicalOps.some((op) => op.ruta === path)).toBe(true);
    }

    expect(aiOps[0]?.ruta).toBe('/api/v1/chat');
    expect(aiOps[0]?.metodo).toBe('POST');
  });

  it('el documento de ejecución clínico e IA unifica las 17 operaciones sin alterar schemas', () => {
    const doc = getClinicalAiExecutionDoc();

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers).toBeDefined();
    expect(doc.servers).toHaveLength(2);
    expect(doc.servers?.[0]?.url).toBe('http://127.0.0.1:18018/quimiocare');

    // Están las 16 operaciones clínicas
    for (const item of contractInventory.filter((i) => i.servicio === 'Clínica')) {
      const pathItem = doc.paths[item.ruta] as Record<string, { operationId?: string }> | undefined;
      expect(pathItem, `Ruta clínica faltante en doc de ejecución: ${item.ruta}`).toBeDefined();
      const op = pathItem?.[item.metodo.toLowerCase()];
      expect(op, `Método ${item.metodo} faltante en ruta ${item.ruta}`).toBeDefined();
      expect(op?.operationId).toBe(item.operationId);
    }

    // Está la operación de IA
    const chatPath = doc.paths['/api/v1/chat'] as
      | Record<string, { operationId?: string }>
      | undefined;
    expect(chatPath).toBeDefined();
    expect(chatPath?.post?.operationId).toBe('chat_endpoint_api_v1_chat_post');

    // Están los esquemas de la IA
    const schemas = (doc.components as { schemas?: Record<string, unknown> })?.schemas ?? {};
    expect(schemas.ChatRequest).toBeDefined();
    expect(schemas.ChatResponse).toBeDefined();

    // Está la autenticación por token (HTTPBearer)
    const security =
      (doc.components as { securitySchemes?: Record<string, unknown> })?.securitySchemes ?? {};
    expect(security.HTTPBearer).toBeDefined();
  });

  it('el documento de ejecución de evaluación define vinculación y publicación multipart', () => {
    const doc = getEvaluationExecutionDoc();

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers).toBeDefined();
    expect(doc.servers?.[0]?.url).toBe('http://127.0.0.1:18018/quimiocare');

    // 1. Vinculación de pacientes sintéticos
    const linkPath = doc.paths['/admin/api/v1/vinculaciones/consumir'] as
      | Record<string, { operationId?: string }>
      | undefined;
    expect(linkPath?.post).toBeDefined();
    expect(linkPath?.post?.operationId).toBe('consumirCodigoVinculacion');

    // 2. Publicación de contenido educativo (multipart)
    const eduPath = doc.paths['/admin/api/v1/contenido-educativo'] as
      | Record<
          string,
          {
            operationId?: string;
            requestBody?: {
              content?: {
                'multipart/form-data'?: {
                  schema?: {
                    required?: string[];
                    properties?: Record<string, { type?: string; format?: string }>;
                  };
                };
              };
            };
          }
        >
      | undefined;
    expect(eduPath?.post).toBeDefined();
    expect(eduPath?.post?.operationId).toBe('publicarContenidoEducativo');

    const multipartSchema = eduPath?.post?.requestBody?.content?.['multipart/form-data']?.schema;
    expect(multipartSchema).toBeDefined();
    expect(multipartSchema?.required).toEqual(
      expect.arrayContaining(['archivo', 'titulo', 'descripcion', 'categoria', 'operacion_id']),
    );
    expect(multipartSchema?.properties?.archivo?.format).toBe('binary');
    expect(multipartSchema?.properties?.operacion_id?.format).toBe('uuid');
  });

  it('el Swagger del gateway publica las enmiendas propias sin modificar la copia original', () => {
    const doc = getGatewayExecutionDoc();
    expect(doc.info.version).toBe('1.1.0');
    const schemas = doc.components.schemas as Record<string, { properties?: object }>;
    expect(schemas.CrearRecordatorio?.properties).toHaveProperty('medicamento_paciente_id');
    const g02 = doc.paths['/api/gateway/dispositivo/push-token']?.post as unknown as {
      description: string;
      'x-enmiendas'?: { fecha: string; cambio: string }[];
    };
    expect(g02.description).toMatch(/misma instalación y el mismo token/);
    expect(g02['x-enmiendas']?.[0]).toMatchObject({ fecha: '2026-11-24' });
    expect(
      (gatewaySource.paths['/api/gateway/dispositivo/push-token'].post as { description: string })
        .description,
    ).not.toMatch(/misma instalación y el mismo token/);
    expect(gatewaySource.info.version).toBe('1.0.0-objetivo-2026-10-23');
  });
  it('la enmienda C-17 agrega la lectura de signos sin tocar el OpenAPI clínico original', () => {
    const doc = getClinicalAiExecutionDoc();
    const path = doc.paths['/api/v1/pacientes/me/signos-vitales'] as Record<string, unknown>;
    expect(path.get).toMatchObject({
      operationId: 'listar_signos_vitales_propios_api_v1_pacientes_me_signos_vitales_get',
    });
    expect(path.post).toBeDefined();
    expect(
      Object.keys(
        (clinical.paths as Record<string, object>)['/api/v1/pacientes/me/signos-vitales']!,
      ),
    ).toEqual(['post']);
  });
  it('los términos 3.1 solo cambian los párrafos aprobados y conservan la 3.0', () => {
    const { approvedTerms: current, previousTerms: previous } = fixtures;
    expect([previous.version, current.version]).toEqual(['3.0', '3.1']);
    expect(current.id).not.toBe(previous.id);
    const before = previous.texto_completo.split('\n\n');
    const after = current.texto_completo.split('\n\n');
    expect(before.filter((text) => !after.includes(text))).toHaveLength(4);
    expect(after.filter((text) => !before.includes(text))).toHaveLength(5);
    // Los dos párrafos de conservación solo cambian la fecha.
    const deadline = 'hasta el 31 de diciembre de 2026';
    const extended = before.filter((text) => text.includes(deadline));
    expect(extended).toHaveLength(2);
    for (const text of extended)
      expect(after).toContain(text.replace(deadline, 'hasta el 31 de enero de 2027'));
    expect(current.texto_completo).not.toContain('2026');
    expect(current.texto_completo).not.toMatch(/no ofrece un botón|conexión externa está simulada/);
    expect(validateResponse('C-14', 200, current).errors).toEqual([]);
  });
  it('la enmienda C-18 agrega la revocación sin tocar el OpenAPI clínico original', () => {
    const route = '/api/v1/pacientes/me/consentimientos/revocacion';
    expect(getClinicalAiExecutionDoc().paths[route]).toHaveProperty('post');
    expect(clinical.paths).not.toHaveProperty([route]);
  });
  it('la enmienda fija el respaldo local en 30 s sin tocar la copia original', () => {
    const doc = getGatewayExecutionDoc() as unknown as {
      components: { schemas: Record<string, { properties: Record<string, unknown> }> };
      'x-enmiendas'?: { fecha: string }[];
    };
    const schemas = doc.components.schemas;
    expect(schemas.Recordatorio!.properties.respaldo_segundos).toEqual({ const: 30 });
    expect(
      (schemas.Agenda!.properties.politica as { properties: Record<string, unknown> }).properties
        .respaldo_segundos,
    ).toEqual({ const: 30 });
    expect(doc['x-enmiendas']).toEqual(
      expect.arrayContaining([expect.objectContaining({ fecha: '2026-12-01' })]),
    );
    const source = gatewaySource as unknown as {
      components: { schemas: Record<string, { properties: Record<string, unknown> }> };
    };
    expect(source.components.schemas.Recordatorio!.properties.respaldo_segundos).toEqual({
      const: 120,
    });
  });
  it('el documento de ejecución de gateway preserva sus 13 operaciones contractuales', () => {
    const doc = getGatewayExecutionDoc();

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.servers).toBeDefined();
    expect(doc.servers?.[0]?.url).toBe('http://127.0.0.1:18019/quimiocare-backend');

    const gatewayOps = contractInventory.filter((item) => item.servicio === 'Gateway');
    expect(gatewayOps).toHaveLength(13);

    for (const item of gatewayOps) {
      const pathItem = doc.paths[item.ruta] as Record<string, { operationId?: string }> | undefined;
      expect(pathItem, `Ruta de gateway faltante: ${item.ruta}`).toBeDefined();
      const op = pathItem?.[item.metodo.toLowerCase()];
      expect(op, `Método ${item.metodo} faltante en ruta ${item.ruta}`).toBeDefined();
      expect(op?.operationId).toBe(item.operationId);
    }
  });
});

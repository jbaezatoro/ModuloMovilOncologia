import { afterEach, describe, expect, it } from 'vitest';

import { migrateDatabase } from './migrations';
import { ingestTermDefinitions } from './consents/consent-ingestion';
import { seedPatientContextIfEmpty } from './testing/seed-demo-patients';
import { createSqliteTestHarness, patientA, patientB } from './testing/sqlite-test-harness';

const harness = createSqliteTestHarness();
const { open } = harness;

afterEach(() => {
  harness.cleanup();
});

// El consentimiento lo maneja la sesión en línea. Aquí solo se prueba la carga local de los términos.
describe('términos en SQLite', () => {
  it('inmutabilidad de términos: re-incorporar mismo contenido es idempotente, contenido modificado bajo misma versión es rechazado', async () => {
    const database = open();
    await migrateDatabase(database);

    const termBundle = {
      terminos: [
        {
          terminoId: 'term-inmutable-test',
          version: '1.0',
          titulo: 'Términos de Prueba',
          contenidoMarkdown: '# Texto Original Inmutable',
          vigenteDesde: '2026-01-01T00:00:00Z',
        },
      ],
    };

    // 1. Primera carga
    await ingestTermDefinitions(database, termBundle);
    const term = await database.first<{ titulo: string; contenido_markdown: string }>(
      'SELECT titulo, contenido_markdown FROM definicion_terminos_cache WHERE termino_id = ? AND version = ?',
      ['term-inmutable-test', '1.0'],
    );
    expect(term?.contenido_markdown).toBe('# Texto Original Inmutable');

    // 2. Volver a cargar exactamente lo mismo (no cambia nada)
    await expect(ingestTermDefinitions(database, termBundle)).resolves.not.toThrow();

    // 3. Intentar cargar otro contenido con la misma versión (1.0)
    const alteredBundle = {
      terminos: [
        {
          terminoId: 'term-inmutable-test',
          version: '1.0',
          titulo: 'Términos de Prueba Modificados',
          contenidoMarkdown: '# Texto Modificado Ilegítimo',
          vigenteDesde: '2026-01-01T00:00:00Z',
        },
      ],
    };
    await expect(ingestTermDefinitions(database, alteredBundle)).rejects.toThrow(
      "Conflicto de inmutabilidad: la versión '1.0' de 'term-inmutable-test' ya existe con un contenido distinto.",
    );

    // El contenido original se preserva íntegro
    const termAfter = await database.first<{ contenido_markdown: string }>(
      'SELECT contenido_markdown FROM definicion_terminos_cache WHERE termino_id = ? AND version = ?',
      ['term-inmutable-test', '1.0'],
    );
    expect(termAfter?.contenido_markdown).toBe('# Texto Original Inmutable');
  });

  it('ingestTermDefinitions valida fechas y las normaliza a ISO UTC con husos horarios y offsets', async () => {
    const database = open();
    await migrateDatabase(database);
    await seedPatientContextIfEmpty(database, patientA, patientB);

    // 1. Fecha inválida es rechazada
    await expect(
      ingestTermDefinitions(database, {
        terminos: [
          {
            terminoId: 'term-invalido',
            version: '1.0',
            titulo: 'Término Inválido',
            contenidoMarkdown: 'Texto',
            vigenteDesde: 'fecha-no-valida-32-13',
          },
        ],
      }),
    ).rejects.toThrow('Fecha inválida');

    // 2. vigenteHasta menor que vigenteDesde es rechazado
    await expect(
      ingestTermDefinitions(database, {
        terminos: [
          {
            terminoId: 'term-rango-invalido',
            version: '1.0',
            titulo: 'Rango Inválido',
            contenidoMarkdown: 'Texto',
            vigenteDesde: '2026-10-10T12:00:00Z',
            vigenteHasta: '2026-10-09T12:00:00Z',
          },
        ],
      }),
    ).rejects.toThrow('Vigencia inválida');

    // 3. Fechas con zona horaria distinta se pasan a UTC:
    // vigenteHasta con offset -04:00 (2026-10-08T20:00:00-04:00 equivale exactamente a 2026-10-09T00:00:00.000Z)
    await ingestTermDefinitions(database, {
      terminos: [
        {
          terminoId: 'term-con-offset',
          version: '1.0',
          titulo: 'Términos con Offset Horario',
          contenidoMarkdown: 'Contenido legal con huso horario',
          vigenteDesde: '2026-10-01T00:00:00-03:00',
          vigenteHasta: '2026-10-08T20:00:00-04:00',
        },
      ],
    });

    const termRow = await database.first<{ vigente_desde: string; vigente_hasta: string }>(
      'SELECT vigente_desde, vigente_hasta FROM definicion_terminos_cache WHERE termino_id = ?',
      ['term-con-offset'],
    );
    expect(termRow?.vigente_desde).toBe('2026-10-01T03:00:00.000Z');
    expect(termRow?.vigente_hasta).toBe('2026-10-09T00:00:00.000Z');
  });
});

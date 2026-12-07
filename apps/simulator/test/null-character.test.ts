import { afterEach, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { readConfig } from '../src/config.js';
import { createSimulator } from '../src/app.js';
import type { Database } from '../src/db.js';

const config = readConfig({
  APP_ENV: 'demo',
  DATABASE_URL: 'postgres://synthetic.invalid/demo',
  DEMO_SIGNING_KEY: 'synthetic-unit-test-signing-key-not-production',
  DEMO_CONTROL_KEY: 'synthetic-unit-test-control-key-not-production',
  SIMULATOR_PUBLIC_BASE_URL: 'http://synthetic.invalid/',
});
let server: Server | undefined;

// Imita a PostgreSQL: un texto con el carácter nulo (U+0000) falla con 22021 (o 22P05 dentro de JSON).
async function start() {
  const nullReachedDb: unknown[] = [];
  const query = async (_sql: string, params: unknown[] = []) => {
    if (JSON.stringify(params).includes('\\u0000')) {
      nullReachedDb.push(params);
      throw Object.assign(new Error('invalid byte sequence for encoding "UTF8": 0x00'), {
        code: '22021',
      });
    }
    return { rows: [], rowCount: 0 };
  };
  server = createSimulator(config, { query } as unknown as Database, () => undefined);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    base: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    nullReachedDb,
  };
}
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('carácter nulo en las entradas (hallazgo ZAP del 28-11-2026)', () => {
  it('rechaza con 422 un parámetro de consulta con U+0000 sin enviarlo a la base', async () => {
    const { base, nullReachedDb } = await start();
    const response = await fetch(base + '/api/v1/terminos/vigente?codigo=%00');
    expect(response.status).toBe(422);
    expect((await response.json()).error.codigo).toBe('ERROR_VALIDACION');
    expect(nullReachedDb).toHaveLength(0);
  });

  it('rechaza con 422 un cuerpo JSON con U+0000 sin enviarlo a la base', async () => {
    const { base, nullReachedDb } = await start();
    const response = await fetch(base + '/__demo/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: 'sintetico\u0000' }),
    });
    expect(response.status).toBe(422);
    expect((await response.json()).error.codigo).toBe('ERROR_VALIDACION');
    expect(nullReachedDb).toHaveLength(0);
  });
});

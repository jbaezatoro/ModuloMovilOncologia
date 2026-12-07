import { afterEach, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { readConfig } from '../src/config.js';
import { createSimulator } from '../src/app.js';
import type { Database } from '../src/db.js';

const baseEnv = {
  APP_ENV: 'demo',
  DATABASE_URL: 'postgres://synthetic.invalid/demo',
  DEMO_SIGNING_KEY: 'synthetic-unit-test-signing-key-not-production',
  DEMO_CONTROL_KEY: 'synthetic-unit-test-control-key-not-production',
  SIMULATOR_PUBLIC_BASE_URL: 'http://synthetic.invalid/',
};
const allowed = 'https://panel.sintetico.example';
const foreign = 'https://sitio-ajeno.example';
let server: Server | undefined;

async function start(extra: Record<string, string> = {}) {
  const query = async () => ({ rows: [], rowCount: 0 });
  server = createSimulator(
    readConfig({ ...baseEnv, ...extra }),
    { query } as unknown as Database,
    () => undefined,
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

describe('CORS del simulador (hallazgo ZAP del 28-11-2026)', () => {
  it('por omisión no autoriza ningún origen de navegador', async () => {
    const base = await start();
    const get = await fetch(base + '/health', { headers: { origin: foreign } });
    expect(get.status).toBe(200);
    expect(get.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await fetch(base + '/api/v1/auth/me', {
      method: 'OPTIONS',
      headers: { origin: foreign, 'access-control-request-method': 'GET' },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('autoriza solo los orígenes exactos configurados', async () => {
    const base = await start({ SIMULATOR_CORS_ALLOWED_ORIGINS: allowed });
    const ok = await fetch(base + '/health', { headers: { origin: allowed } });
    expect(ok.headers.get('access-control-allow-origin')).toBe(allowed);
    expect(ok.headers.get('vary')).toContain('Origin');
    const preflight = await fetch(base + '/api/v1/auth/me', {
      method: 'OPTIONS',
      headers: { origin: allowed, 'access-control-request-method': 'GET' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe(allowed);
    const other = await fetch(base + '/health', { headers: { origin: foreign } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  // Hallazgo ZAP 90004 (protección contra Spectre), que apareció al cerrar CORS; igual que en el gateway.
  it('declara Cross-Origin-Resource-Policy same-origin en las respuestas', async () => {
    const base = await start();
    for (const path of ['/health', '/api/v1/auth/me', '/ruta-inexistente'])
      expect((await fetch(base + path)).headers.get('cross-origin-resource-policy')).toBe(
        'same-origin',
      );
  });

  it('rechaza una lista con comodines o rutas', () => {
    for (const value of ['*', 'https://panel.sintetico.example/ruta', 'ftp://x.example'])
      expect(() => readConfig({ ...baseEnv, SIMULATOR_CORS_ALLOWED_ORIGINS: value })).toThrow(
        'SIMULATOR_CORS_ALLOWED_ORIGINS',
      );
  });
});

import { describe, expect, it } from 'vitest';
import { jwksCacheOptions } from '../src/auth.js';
import { DISTRIBUTED_JWKS_URL, readConfig } from '../src/config.js';

// Si las claves se guardan en memoria o no lo decide AUTH_JWKS_MODE, no una comparación de la URL.
describe('caché de claves JWKS según AUTH_JWKS_MODE', () => {
  const issuer = 'https://synthetic.supabase.co/auth/v1';
  const base = {
    APP_ENV: 'universidad-demo',
    DATABASE_URL: 'postgres://unused/test',
    DEMO_CONTROL_KEY: 'synthetic-control-key-only-for-local-test',
    SIMULATOR_PUBLIC_BASE_URL: 'https://example.org/quimiocare',
    AUTH_EXPECTED_ISSUER: issuer,
    AUTH_JWKS_URL: issuer + '/.well-known/jwks.json',
  };

  it('en modo distribuido no guarda claves en memoria ni espera entre consultas', () => {
    expect(jwksCacheOptions('distributed')).toEqual({ cooldownDuration: 0, cacheMaxAge: 0 });
  });

  it('en modo directo conserva la caché de 5 minutos', () => {
    expect(jwksCacheOptions('direct')).toEqual({ cooldownDuration: 5000, cacheMaxAge: 300000 });
  });

  it('la configuración entrega el modo, directo por omisión', () => {
    expect(readConfig(base).authJwksMode).toBe('direct');
    expect(
      readConfig({ ...base, AUTH_JWKS_MODE: 'distributed', AUTH_JWKS_URL: DISTRIBUTED_JWKS_URL })
        .authJwksMode,
    ).toBe('distributed');
  });

  it('rechaza un modo desconocido', () => {
    expect(() => readConfig({ ...base, AUTH_JWKS_MODE: 'otro' })).toThrow('AUTH_JWKS_MODE');
  });
});

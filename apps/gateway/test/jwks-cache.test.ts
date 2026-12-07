import { describe, expect, it } from 'vitest';
import { jwksCacheOptions } from '../src/auth.js';
import { DISTRIBUTED_JWKS_URL } from '../src/config/index.js';
import { testConfig } from './fixtures.js';

// Si las claves se guardan en memoria o no lo decide AUTH_JWKS_MODE, no una comparación de la URL.
describe('caché de claves JWKS según AUTH_JWKS_MODE', () => {
  const universidadDemo = {
    APP_ENV: 'universidad-demo',
    GATEWAY_DATABASE_URL: 'postgresql://u:p@db/qc_gateway_demo_uni',
    AUTH_EXPECTED_ISSUER: 'https://quimiocare.supabase.co/auth/v1',
    AUTH_ALLOWED_ALGORITHM: 'ES256',
    AUTH_JWKS_URL: 'https://quimiocare.supabase.co/auth/v1/.well-known/jwks.json',
    AUTH_VERIFY_KEY: undefined,
    GATEWAY_CURSOR_KEY: 'synthetic-cursor-key-minimum-32-chars-long',
  };

  it('en modo distribuido no guarda claves en memoria ni espera entre consultas', () => {
    expect(jwksCacheOptions('distributed')).toEqual({ cooldownDuration: 0, cacheMaxAge: 0 });
  });

  it('en modo directo conserva la caché de 5 minutos', () => {
    expect(jwksCacheOptions('direct')).toEqual({ cooldownDuration: 5000, cacheMaxAge: 300000 });
  });

  it('la configuración entrega el modo, directo por omisión', () => {
    expect(testConfig(universidadDemo).authJwksMode).toBe('direct');
    expect(
      testConfig({
        ...universidadDemo,
        AUTH_JWKS_MODE: 'distributed',
        AUTH_JWKS_URL: DISTRIBUTED_JWKS_URL,
      }).authJwksMode,
    ).toBe('distributed');
  });

  it('rechaza un modo desconocido', () => {
    expect(() => testConfig({ ...universidadDemo, AUTH_JWKS_MODE: 'otro' })).toThrow(
      'AUTH_JWKS_MODE',
    );
  });
});

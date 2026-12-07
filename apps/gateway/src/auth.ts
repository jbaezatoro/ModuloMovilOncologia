import { createRemoteJWKSet, jwtVerify, errors, customFetch } from 'jose';
import type { GatewayConfig } from './config/index.js';
import { GatewayError } from './http/errors.js';
import { dependencyClients } from './dependencies.js';
import type { Logger } from './http/logging.js';
import type { ClinicalUsuarioPerfilResponse } from '@quimiocare/contracts';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface Principal {
  readonly id: string;
  readonly token: string;
}

/**
 * En modo distribuido las claves vienen de qc-jwks, un servicio local que se renueva cada dos horas.
 * No se guardan en memoria, para no seguir aceptando una clave que ya se retiró.
 * En modo directo se le piden a Supabase y se guardan 5 minutos.
 */
export function jwksCacheOptions(mode: GatewayConfig['authJwksMode']) {
  return mode === 'distributed'
    ? { cooldownDuration: 0, cacheMaxAge: 0 }
    : { cooldownDuration: 5000, cacheMaxAge: 300000 };
}

export function authenticator(config: GatewayConfig, log: Logger) {
  const key = config.authJwksUrl
    ? createRemoteJWKSet(new URL(config.authJwksUrl), {
        timeoutDuration: config.dependencyTimeoutMs,
        ...jwksCacheOptions(config.authJwksMode),
        [customFetch]: async (url, options) => {
          const response = await fetch(url, options);
          if (response.status !== 200) throw new Error('Key authority unavailable.');
          return response;
        },
      })
    : new TextEncoder().encode(config.authVerifyKey);
  const clients = dependencyClients(config, log);
  async function verify(authorization: string | undefined): Promise<Principal> {
    if (
      !authorization ||
      !/^Bearer [A-Za-z0-9_.-]+$/i.test(authorization) ||
      authorization.length > 8200
    )
      throw new GatewayError(401, 'NO_AUTORIZADO');
    const token = authorization.slice(7);
    try {
      const { payload } = await jwtVerify(token, key, {
        algorithms: [config.authAlgorithm],
        issuer: config.authIssuer,
        audience: config.authAudience,
        requiredClaims: ['sub', 'iss', 'aud', 'exp', 'iat'],
      });
      if (
        !payload.sub ||
        !UUID.test(payload.sub) ||
        !Number.isInteger(payload.iat) ||
        !Number.isInteger(payload.exp) ||
        payload.iat! > Date.now() / 1000 + 30 ||
        payload.exp! <= payload.iat! ||
        (config.appEnv === 'demo' && payload.cohort !== 'quimiocare-demo') ||
        (config.appEnv === 'production' &&
          (payload.cohort === 'quimiocare-demo' || payload.demo_patient !== undefined)) ||
        (config.appEnv === 'universidad-demo' && payload.demo_patient !== undefined)
      )
        throw new GatewayError(401, 'NO_AUTORIZADO');
      return { id: payload.sub.toLowerCase(), token };
    } catch (error) {
      if (error instanceof GatewayError) throw error;
      if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout))
        throw new GatewayError(401, 'NO_AUTORIZADO');
      // Que no se puedan obtener las claves no significa que el token sea inválido: es un error del servicio.
      throw new GatewayError(503, 'SERVICIO_NO_DISPONIBLE');
    }
  }
  return {
    verify,
    /**
     * Verifica el JWT y después consulta el perfil en el servicio clínico. `beforeProfile` corre entre
     * los dos pasos, con la cuenta ya verificada; sirve, por ejemplo, para aplicar el límite de
     * peticiones sin molestar al servicio clínico.
     */
    async authorize(
      authorization: string | undefined,
      beforeProfile?: (principal: Principal) => void,
    ): Promise<Principal> {
      const principal = await verify(authorization);
      beforeProfile?.(principal);
      const response = await clients.getProfile(principal.token);
      if (response.status === 401) throw new GatewayError(401, 'NO_AUTORIZADO');
      if (response.status === 403) throw new GatewayError(403, 'ACCESO_DENEGADO');
      if (response.status !== 200) throw new GatewayError(503, 'SERVICIO_NO_DISPONIBLE');
      const profile = response.body as ClinicalUsuarioPerfilResponse;
      if (
        profile.id.toLowerCase() !== principal.id ||
        !profile.activo ||
        profile.rol !== 'paciente' ||
        profile.estado_incorporacion !== 'COMPLETO'
      )
        throw new GatewayError(403, 'ACCESO_DENEGADO');
      return principal;
    },
  };
}

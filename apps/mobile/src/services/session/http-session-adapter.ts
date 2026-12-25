import type { SessionAdapter } from './session-adapter';
import type { SessionCredentials, SessionResult, SessionState, SessionUser } from './session-types';
import type { SessionConfig } from './session-config';
import type { CredentialVault } from './credential-vault';
import type {
  ConsentState,
  Credentials,
  IdentityCache,
  SessionSnapshot,
} from './http-session-types';
import { SessionFailure, failureCode } from './http-session-types';
import * as check from './response-checks';

/** Cuánto esperan los pedidos de credenciales de PowerSync después de un «servicio no disponible». */
const SYNC_RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000];

export interface SessionOptions {
  config: SessionConfig;
  vault: CredentialVault;
  newId: () => string;
  fetch?: typeof fetch;
  now?: () => number;
  googleLogin?: (signal: AbortSignal) => Promise<unknown>;
}
interface StoredSession {
  scope: string;
  credentials: Credentials;
  identity: IdentityCache | null;
}
export interface SessionRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  retryUnauthorized?: boolean;
  preserveServiceErrors?: boolean;
}
function cancelledRequest(): Error {
  const error = new Error('Solicitud cancelada.');
  error.name = 'AbortError';
  return error;
}
/** Marca guardada por cuenta cuando el paciente revoca el consentimiento desde la app (A.5). */
const REVOCATION_KEY = 'consent-revoked-';
const CONSENT_STATUS_PATH = '/api/v1/pacientes/me/consentimientos?codigo=TERMINOS_PLATAFORMA';
/** Operación propia (C-18): el sistema clínico real no la tiene. */
const CONSENT_REVOCATION_PATH = '/api/v1/pacientes/me/consentimientos/revocacion';
interface Revocation {
  at: string;
  terms: string | null;
  /** Aceptación que se retira. Las marcas guardadas por versiones anteriores no la tienen. */
  consent: string | null;
  sent: boolean;
}
function activeConsentId(state: ConsentState | null): string | null {
  const current = state?.consentimiento_actual;
  return current && !current.revocado ? current.id : null;
}
const REVOKED_MESSAGE =
  'Revocaste tu consentimiento: los envíos a tu equipo de salud están detenidos. Tus registros quedan guardados en este teléfono.';

export class HttpSessionAdapter implements SessionAdapter {
  readonly config: SessionConfig;
  readonly vault: CredentialVault;
  readonly newId: () => string;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private current: Credentials | null = null;
  private epoch = 0;
  private controller = new AbortController();
  private renew: Promise<Credentials> | null = null;
  private revocationNotice: { epoch: number; promise: Promise<void> } | null = null;
  private identityRefresh: { epoch: number; promise: Promise<void> } | null = null;
  private listeners = new Set<() => void>();
  private writes: Promise<unknown> = Promise.resolve();
  private snapshot: SessionSnapshot = {
    state: 'no_identity',
    user: null,
    identity: null,
    stale: true,
    consent: null,
    terms: null,
    uploadAllowed: false,
    consentRevokedAt: null,
    message: null,
    failureCode: null,
    revision: 0,
  };
  private closeHandlers = new Set<() => Promise<void>>();
  /**
   * Mientras no logra conectarse, PowerSync pide credenciales cada pocos segundos. Con el servidor
   * caído, cada pedido consultaba la sesión. Por eso, tras una falla, esos pedidos esperan un rato
   * antes de volver a la red. Las consultas directas (recuperación automática, botones) no esperan.
   */
  private syncRetryAt = 0;
  private syncFailures = 0;
  private connectorStops = new Set<() => Promise<void>>();
  constructor(private readonly options: SessionOptions) {
    this.config = options.config;
    this.vault = options.vault;
    this.newId = options.newId;
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }
  getState(): SessionState {
    return this.snapshot.state;
  }
  getCurrentUser(): SessionUser | null {
    return this.snapshot.user;
  }
  getSnapshot = (): SessionSnapshot => this.snapshot;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  onClose(fn: () => Promise<void>) {
    this.closeHandlers.add(fn);
    return () => {
      this.closeHandlers.delete(fn);
    };
  }
  registerConnector(stop: () => Promise<void>) {
    this.connectorStops.add(stop);
    return () => {
      this.connectorStops.delete(stop);
    };
  }
  private update(patch: Partial<SessionSnapshot>) {
    // El código de error solo se guarda con el estado «no disponible». Cualquier otro estado lo borra.
    const clearCode =
      patch.state !== undefined &&
      patch.state !== 'service_unavailable' &&
      !('failureCode' in patch);
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      ...(clearCode ? { failureCode: null } : {}),
      revision: this.snapshot.revision + 1,
    };
    this.listeners.forEach((fn) => fn());
  }
  private assert(epoch: number, owner?: string) {
    if (this.epoch !== epoch || (owner !== undefined && this.current?.owner !== owner))
      throw new SessionFailure('changed');
  }
  private persist() {
    const value: StoredSession | null = this.current
      ? {
          scope: this.config.scope,
          credentials: { ...this.current },
          identity: this.snapshot.identity,
        }
      : null;
    this.writes = this.writes
      .catch(() => undefined)
      .then(() =>
        value ? this.vault.write('active', JSON.stringify(value)) : this.vault.remove('active'),
      );
    return this.writes;
  }
  private async raw(
    base: string,
    path: string,
    init: RequestInit,
    epoch: number,
    options: SessionRequestOptions = {},
  ): Promise<{ status: number; body: unknown }> {
    const timeoutMs = options.timeoutMs ?? 12000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 130000)
      throw new SessionFailure('invalid');
    const controller = new AbortController(),
      parent = this.controller.signal;
    if (options.signal?.aborted) throw cancelledRequest();
    const abort = () => controller.abort();
    parent.addEventListener('abort', abort, { once: true });
    options.signal?.addEventListener('abort', abort, { once: true });
    if (parent.aborted) controller.abort();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort();
    }, timeoutMs);
    try {
      const response = await this.fetcher(base + path, {
        ...init,
        signal: controller.signal,
        redirect: 'error',
        headers: { accept: 'application/json', ...init.headers },
      });
      const text = await response.text();
      this.assert(epoch);
      if (text.length > 262144) throw new SessionFailure('invalid');
      let body: unknown = null;
      if (text) {
        if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? ''))
          throw new SessionFailure('invalid');
        try {
          body = JSON.parse(text);
        } catch {
          throw new SessionFailure('invalid');
        }
      }
      return { status: response.status, body };
    } catch (error) {
      this.assert(epoch);
      if (options.signal?.aborted) throw cancelledRequest();
      const origin = base === this.config.authUrl ? 'auth' : 'clinical';
      if (timedOut) throw new SessionFailure('unavailable', 408, origin, 'timeout');
      if (error instanceof SessionFailure) throw error;
      throw new SessionFailure('unavailable', 0, origin, 'network');
    } finally {
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
      options.signal?.removeEventListener('abort', abort);
    }
  }
  private user(owner: string, name?: string): SessionUser {
    return { id: owner, name: name ?? 'Paciente', isDemo: false, localPatientId: owner };
  }
  async restore(): Promise<SessionResult> {
    const epoch = this.epoch;
    try {
      const raw = await this.vault.read('active');
      this.assert(epoch);
      if (!raw) return { success: false, state: 'no_identity' };
      const stored = JSON.parse(raw) as StoredSession;
      if (
        stored.scope !== this.config.scope ||
        !check.isUuid(stored.credentials?.owner) ||
        typeof stored.credentials.accessToken !== 'string' ||
        typeof stored.credentials.refreshToken !== 'string' ||
        !Number.isFinite(stored.credentials.expiresAt)
      )
        throw new SessionFailure('invalid');
      if (
        stored.identity &&
        (stored.identity.owner !== stored.credentials.owner ||
          stored.identity.scope !== this.config.scope ||
          stored.identity.user.id !== stored.credentials.owner)
      )
        throw new SessionFailure('invalid');
      if (stored.identity) {
        check.profile(stored.identity.profile, stored.credentials.owner);
        stored.identity.user = this.user(
          stored.credentials.owner,
          stored.identity.profile.nombre ?? undefined,
        );
      }
      this.current = stored.credentials;
      // El retiro del consentimiento se guarda en el teléfono, así que se sabe aunque el servidor no responda.
      const revocation = await this.localRevocation(stored.credentials.owner);
      this.update({
        user: stored.identity?.user ?? this.user(stored.credentials.owner),
        identity: stored.identity,
        consentRevokedAt: revocation?.at ?? null,
        consentRevocationSent: revocation?.sent ?? false,
        stale: true,
        state: 'reauthenticating',
      });
      try {
        await this.refreshIdentity();
      } catch (error) {
        if (error instanceof SessionFailure && error.kind === 'changed') throw error;
        this.markFailure(error);
      }
      return {
        success: !!this.snapshot.identity && this.getState() !== 'access_denied',
        user: this.snapshot.user!,
        state: this.getState(),
      };
    } catch (error) {
      if (error instanceof SessionFailure && error.kind === 'changed')
        return { success: false, state: this.getState() };
      this.current = null;
      this.update({
        state: 'no_identity',
        user: null,
        identity: null,
        consent: null,
        terms: null,
        uploadAllowed: false,
        consentRevokedAt: null,
        stale: true,
        message:
          'No se pudo recuperar la sesión. Vuelve a autenticarte; tus registros se conservan.',
      });
      return { success: false, state: 'no_identity' };
    }
  }
  async login(_credentials: SessionCredentials): Promise<SessionResult> {
    void _credentials;
    if (!this.options.googleLogin)
      return {
        success: false,
        state: 'unconfigured',
        error: 'El ingreso con Google no está disponible en este momento.',
      };
    return this.establish(async (epoch) => {
      const value = await this.options.googleLogin!(this.controller.signal);
      this.assert(epoch);
      try {
        return check.credentials(value, this.now());
      } catch (error) {
        if (error instanceof SessionFailure && error.kind === 'invalid')
          throw new SessionFailure('invalid', 0, 'auth');
        throw error;
      }
    });
  }
  private async establish(issue: (epoch: number) => Promise<Credentials>): Promise<SessionResult> {
    this.controller.abort();
    this.controller = new AbortController();
    const epoch = ++this.epoch;
    this.renew = null;
    await this.stopConnectors();
    this.assert(epoch);
    this.current = null;
    this.update({
      state: 'authenticating',
      user: null,
      identity: null,
      consent: null,
      terms: null,
      uploadAllowed: false,
      consentRevokedAt: null,
      stale: true,
      message: null,
    });
    try {
      const issued = await issue(epoch);
      this.assert(epoch);
      this.current = issued;
      this.update({ user: this.user(issued.owner) });
      await this.persist();
      this.assert(epoch);
      await this.refreshIdentity();
      this.assert(epoch);
      return {
        success: !!this.snapshot.identity && this.getState() !== 'access_denied',
        state: this.getState(),
        user: this.snapshot.user!,
      };
    } catch (error) {
      if (error instanceof SessionFailure && error.kind === 'changed')
        return { success: false, state: this.getState() };
      this.markFailure(error);
      return {
        success: false,
        state: this.getState(),
        error:
          error instanceof SessionFailure ? error.message : 'No fue posible iniciar la sesión.',
      };
    }
  }
  private markFailure(error: unknown) {
    const kind = error instanceof SessionFailure ? error.kind : 'unavailable';
    const state =
      kind === 'expired' ? 'expired' : kind === 'denied' ? 'access_denied' : 'service_unavailable';
    this.update({
      state,
      failureCode: state === 'service_unavailable' ? failureCode(error) : null,
      stale: true,
      uploadAllowed: false,
      message:
        error instanceof SessionFailure
          ? error.message
          : 'Servicio no disponible. Tus datos locales se conservan.',
    });
  }
  /**
   * Renovar el token no cambia nada del perfil, los términos ni los datos clínicos, así que la
   * sesión queda en el estado que tenía. Solo si estaba vencida (justo lo que la renovación
   * arregla) se recalcula con la identidad y el consentimiento que ya se habían leído.
   */
  private stateAfterRenewal(before: SessionState): SessionState {
    if (before !== 'expired' && before !== 'renewing') return before;
    const identity = this.snapshot.identity;
    if (!identity) return 'reauthenticating';
    if (identity.profile.estado_incorporacion !== 'COMPLETO') return 'profile_incomplete';
    // El servidor sigue con los términos aceptados, pero manda el retiro hecho en la app.
    if (this.snapshot.consentRevokedAt) return 'terms_pending';
    const { consent, terms } = this.snapshot;
    if (consent?.requiere_aceptacion || (consent && terms && !check.canUpload(consent, terms)))
      return 'terms_pending';
    if (
      identity.clinicalStatus !== 'available' ||
      identity.treatmentStatus !== 'available' ||
      identity.treatment?.tipo_tratamiento_codigo !== 'quimioterapia'
    )
      return 'clinical_incomplete';
    return 'context_ready';
  }
  async accessToken(failedToken?: string): Promise<string> {
    const current = this.current;
    if (!current) throw new SessionFailure('expired');
    if (
      (failedToken && failedToken !== current.accessToken) ||
      (!failedToken && current.expiresAt > this.now() + 30000)
    )
      return current.accessToken;
    if (!this.renew) {
      const epoch = this.epoch,
        owner = current.owner,
        before = this.snapshot.state;
      this.update({ state: 'renewing', uploadAllowed: false });
      const promise = (async () => {
        try {
          const r = await this.raw(
            this.config.authUrl,
            '/token?grant_type=refresh_token',
            {
              method: 'POST',
              headers: { 'content-type': 'application/json', apikey: this.config.publicKey },
              body: JSON.stringify({ refresh_token: current.refreshToken }),
            },
            epoch,
          );
          this.assert(epoch, owner);
          if (r.status === 401 || r.status === 400) throw new SessionFailure('expired');
          if (r.status !== 200) throw new SessionFailure('unavailable', r.status, 'auth');
          const next = check.credentials(r.body, this.now());
          if (next.owner !== owner) throw new SessionFailure('invalid');
          this.current = next;
          await this.persist();
          this.assert(epoch, owner);
          this.update({ state: this.stateAfterRenewal(before), uploadAllowed: false });
          return next;
        } catch (error) {
          this.assert(epoch, owner);
          this.markFailure(error);
          throw error;
        }
      })();
      this.renew = promise;
      void promise
        .finally(() => {
          if (this.renew === promise) this.renew = null;
        })
        .catch(() => undefined);
    }
    return (await this.renew).accessToken;
  }
  async request(
    service: 'clinical' | 'gateway',
    path: string,
    method = 'GET',
    body?: unknown,
    options: SessionRequestOptions = {},
  ): Promise<{ status: number; body: unknown }> {
    if (!this.current) throw new SessionFailure('expired');
    if (!/^\/[A-Za-z0-9_/?=&%.-]*$/.test(path) || path.startsWith('//') || path.includes('..'))
      throw new SessionFailure('invalid');
    const epoch = this.epoch,
      owner = this.current.owner,
      serialized = body === undefined ? undefined : JSON.stringify(body);
    const base = service === 'clinical' ? this.config.clinicalUrl : this.config.gatewayUrl;
    const invoke = (token: string) =>
      this.raw(
        base,
        path,
        {
          method,
          headers: {
            authorization: 'Bearer ' + token,
            ...(serialized !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          ...(serialized !== undefined ? { body: serialized } : {}),
        },
        epoch,
        options,
      );
    try {
      const token = await this.accessToken();
      this.assert(epoch, owner);
      if (options.signal?.aborted) throw cancelledRequest();
      let r = await invoke(token);
      this.assert(epoch, owner);
      if (r.status === 401 && options.retryUnauthorized !== false) {
        const refreshed = await this.accessToken(token);
        this.assert(epoch, owner);
        r = await invoke(refreshed);
        this.assert(epoch, owner);
      }
      if (r.status === 401) throw new SessionFailure('expired', 401);
      if (r.status === 403) throw new SessionFailure('denied', 403);
      if (!options.preserveServiceErrors && (r.status >= 500 || r.status === 429))
        throw new SessionFailure('unavailable', r.status);
      return r;
    } catch (error) {
      this.assert(epoch, owner);
      if (
        error instanceof SessionFailure &&
        (['expired', 'denied'].includes(error.kind) ||
          (error.kind === 'unavailable' && !options.preserveServiceErrors))
      )
        this.markFailure(error);
      throw error;
    }
  }
  refreshIdentity(afterMutation = false): Promise<void> {
    const epoch = this.epoch;
    if (afterMutation && this.identityRefresh?.epoch === epoch) {
      const owner = this.current?.owner;
      return this.identityRefresh.promise
        .catch(() => undefined)
        .then(() => {
          this.assert(epoch, owner);
          return this.refreshIdentity();
        });
    }
    if (this.identityRefresh?.epoch === epoch) return this.identityRefresh.promise;
    const promise = Promise.resolve().then(() => {
      this.assert(epoch);
      return this.readIdentity();
    });
    this.identityRefresh = { epoch, promise };
    void promise
      .finally(() => {
        if (this.identityRefresh?.promise === promise) this.identityRefresh = null;
      })
      .catch(() => undefined);
    return promise;
  }
  private async readIdentity(): Promise<void> {
    const epoch = this.epoch,
      owner = this.current?.owner;
    if (!owner) throw new SessionFailure('expired');
    try {
      const r = await this.request('clinical', '/api/v1/auth/me');
      if (r.status !== 200) throw new SessionFailure('unavailable', r.status);
      const profile = check.profile(r.body, owner);
      if (!profile.activo || profile.rol !== 'paciente') throw new SessionFailure('denied');
      const user = this.user(owner, profile.nombre ?? undefined),
        complete = profile.estado_incorporacion === 'COMPLETO';
      const readOptional = async (path: string, kind: 'clinical' | 'treatment') => {
        try {
          const r = await this.request('clinical', path);
          if (r.status === 404) return { status: 'missing' as const, value: null };
          if (r.status !== 200) throw new SessionFailure('invalid');
          return {
            status: 'available' as const,
            value: kind === 'clinical' ? check.clinicalProfile(r.body) : check.treatment(r.body),
          };
        } catch (error) {
          if (
            error instanceof SessionFailure &&
            ['changed', 'expired', 'denied'].includes(error.kind)
          )
            throw error;
          return { status: 'unavailable' as const, value: null };
        }
      };
      const [clinical, treatment] = complete
        ? await Promise.all([
            readOptional('/api/v1/pacientes/me/perfil-clinico', 'clinical'),
            readOptional('/api/v1/pacientes/me/tratamiento-activo', 'treatment'),
          ])
        : [
            { status: 'missing' as const, value: null },
            { status: 'missing' as const, value: null },
          ];
      this.assert(epoch, owner);
      const identity: IdentityCache = {
        owner,
        scope: this.config.scope,
        fetchedAt:
          clinical.status === 'unavailable' || treatment.status === 'unavailable'
            ? (this.snapshot.identity?.fetchedAt ?? new Date(this.now()).toISOString())
            : new Date(this.now()).toISOString(),
        user,
        profile,
        clinicalProfile: (clinical.status === 'unavailable'
          ? (this.snapshot.identity?.clinicalProfile ?? null)
          : clinical.value) as IdentityCache['clinicalProfile'],
        treatment: (treatment.status === 'unavailable'
          ? (this.snapshot.identity?.treatment ?? null)
          : treatment.value) as IdentityCache['treatment'],
        clinicalStatus: clinical.status,
        treatmentStatus: treatment.status,
      };
      const isStale = clinical.status === 'unavailable' || treatment.status === 'unavailable';
      this.syncRetryAt = 0;
      this.syncFailures = 0;
      this.update({
        identity,
        user,
        stale: isStale,
        ...(complete && !isStale ? {} : { uploadAllowed: false }),
        // Si el consentimiento se retiró en la app, el estado no pasa por «listo» antes de revisarlo.
        state: !complete
          ? 'profile_incomplete'
          : this.snapshot.consentRevokedAt
            ? 'terms_pending'
            : 'context_ready',
        message: !complete
          ? 'Completa tus datos para habilitar los envíos.'
          : this.snapshot.consentRevokedAt
            ? REVOKED_MESSAGE
            : null,
      });
      await this.persist();
      this.assert(epoch, owner);
      if (complete) await this.refreshConsent();
    } catch (error) {
      this.assert(epoch, owner);
      this.markFailure(error);
      throw error;
    }
  }
  async completeProfile(body: {
    rut: string;
    telefono?: string | null;
    fecha_nacimiento?: string | null;
    sexo?: string | null;
  }) {
    if (
      !body.rut ||
      Object.keys(body).some((k) => !['rut', 'telefono', 'fecha_nacimiento', 'sexo'].includes(k))
    )
      throw new SessionFailure('invalid');
    const r = await this.request(
      'clinical',
      '/api/v1/auth/completar-perfil-paciente',
      'POST',
      body,
    );
    if (r.status !== 200)
      throw new SessionFailure(r.status === 409 ? 'conflict' : 'invalid', r.status);
    check.profile(r.body, this.current!.owner);
    // Se espera a que termine cualquier lectura anterior antes de revisar el perfil recién guardado.
    await this.refreshIdentity(true);
  }
  async publicTerms() {
    const epoch = this.epoch;
    const path = '/api/v1/terminos/vigente?codigo=TERMINOS_PLATAFORMA';
    const r = this.current
      ? await this.request('clinical', path)
      : await this.raw(this.config.clinicalUrl, path, { method: 'GET' }, epoch);
    if (r.status !== 200) throw new SessionFailure('unavailable', r.status);
    const terms = check.terms(r.body);
    this.update({ terms });
    return terms;
  }
  async refreshConsent(): Promise<void> {
    const epoch = this.epoch,
      owner = this.current?.owner;
    if (!owner) throw new SessionFailure('expired');
    try {
      const [terms, r] = await Promise.all([
        this.publicTerms(),
        this.request('clinical', CONSENT_STATUS_PATH),
      ]);
      this.assert(epoch, owner);
      if (r.status !== 200) throw new SessionFailure('invalid');
      const consent = check.consentState(r.body, owner);
      let revocation = await this.localRevocation(owner);
      this.assert(epoch, owner);
      if (revocation) {
        // Las marcas de versiones anteriores no dicen qué aceptación se retiró: es la vigente, si es
        // anterior al retiro.
        const active = activeConsentId(consent);
        if (
          !revocation.consent &&
          active &&
          Date.parse(consent.consentimiento_actual!.otorgado_el) <= Date.parse(revocation.at)
        ) {
          revocation = { ...revocation, consent: active };
          await this.saveRevocation(owner, revocation);
          this.assert(epoch, owner);
        }
        this.update({
          terms,
          consent,
          consentRevokedAt: revocation.at,
          consentRevocationSent: revocation.sent,
          uploadAllowed: false,
          state: 'terms_pending',
          message: REVOKED_MESSAGE,
        });
        // En segundo plano: un servidor lento no debe demorar la pantalla de los términos.
        void this.notifyRevocation(owner, epoch);
        return;
      }
      const allowed =
        check.canUpload(consent, terms) &&
        !this.snapshot.stale &&
        this.snapshot.identity?.profile.estado_incorporacion === 'COMPLETO' &&
        this.snapshot.identity.clinicalStatus === 'available' &&
        this.snapshot.identity.treatmentStatus === 'available' &&
        this.snapshot.identity.treatment?.tipo_tratamiento_codigo === 'quimioterapia';
      this.update({
        terms,
        consent,
        consentRevokedAt: null,
        uploadAllowed: allowed,
        state: allowed
          ? 'context_ready'
          : check.canUpload(consent, terms)
            ? 'clinical_incomplete'
            : 'terms_pending',
        message: allowed
          ? null
          : !check.canUpload(consent, terms)
            ? 'Los envíos están pausados hasta confirmar los términos vigentes. Puedes seguir registrando y consultar tu historial.'
            : this.snapshot.stale
              ? // Con una copia sin comprobar no se puede afirmar que falte la vinculación.
                'Estamos comprobando tus datos. Puedes seguir registrando y consultar tu historial.'
              : 'Falta vincular tu tratamiento con tu equipo de salud. Puedes seguir registrando y consultar tu historial.',
      });
    } catch (error) {
      this.assert(epoch, owner);
      this.markFailure(error);
      throw error;
    }
  }
  async acceptTerms(): Promise<void> {
    const owner = this.current?.owner,
      terms = this.snapshot.terms,
      epoch = this.epoch;
    if (!owner || !terms) throw new SessionFailure('expired');
    // Un retiro pendiente se avisa antes, para que en el servidor quede anterior a esta aceptación.
    await this.notifyRevocation(owner, epoch);
    this.assert(epoch, owner);
    const key = 'consent-operation-' + owner,
      stored = await this.vault.read(key);
    this.assert(epoch, owner);
    let operation = stored
      ? (JSON.parse(stored) as { definition: string; operation: string })
      : null;
    if (!operation || operation.definition !== terms.id)
      operation = { definition: terms.id, operation: this.newId() };
    await this.vault.write(key, JSON.stringify(operation));
    this.assert(epoch, owner);
    const r = await this.request('clinical', '/api/v1/pacientes/me/consentimientos', 'POST', {
      definicion_terminos_id: operation.definition,
      operacion_id: operation.operation,
      codigo: 'TERMINOS_PLATAFORMA',
    });
    if (r.status !== 200 && r.status !== 201) {
      await this.refreshConsent();
      throw new SessionFailure(r.status === 409 ? 'conflict' : 'invalid', r.status);
    }
    const actual = r.body;
    if (
      !check.object(actual) ||
      actual.paciente_id !== owner ||
      typeof actual.revocado !== 'boolean'
    )
      throw new SessionFailure('invalid');
    // El servidor confirmó la nueva aceptación: se borra el retiro que se había hecho en la app.
    await this.vault.remove(REVOCATION_KEY + owner);
    this.assert(epoch, owner);
    // Una respuesta 200 repetida puede corresponder a una aceptación ya revocada.
    // Solo una aceptación nueva (C-15) puede reanudar los envíos.
    await this.refreshConsent();
    this.assert(epoch, owner);
    await this.vault.remove(key);
    this.assert(epoch, owner);
    // Aceptar no significa estar vinculado: los envíos siguen en pausa hasta que haya vínculo clínico.
    if (!check.canUpload(this.snapshot.consent, this.snapshot.terms))
      throw new SessionFailure('denied');
  }
  /**
   * Retira el consentimiento desde la app (Ley 21.719). Primero se guarda en este teléfono, así los
   * envíos clínicos se detienen aunque no haya conexión, y después se avisa al servidor. La sesión,
   * el historial, los recordatorios y las guías siguen funcionando. El contrato clínico original no
   * tiene esta operación (C-18 es propia), así que el paciente igual debe avisar a su centro (la
   * pantalla de privacidad lo explica).
   */
  async revokeConsent(): Promise<void> {
    const owner = this.current?.owner,
      epoch = this.epoch;
    if (!owner) throw new SessionFailure('expired');
    const revocation: Revocation = {
      at: new Date(this.now()).toISOString(),
      terms: this.snapshot.terms?.id ?? null,
      consent: activeConsentId(this.snapshot.consent),
      sent: false,
    };
    await this.vault.write(REVOCATION_KEY + owner, JSON.stringify(revocation));
    this.assert(epoch, owner);
    this.update({
      consentRevokedAt: revocation.at,
      consentRevocationSent: false,
      uploadAllowed: false,
      state: 'terms_pending',
      message: REVOKED_MESSAGE,
    });
    // La aceptación vigente pudo darse en otro teléfono: con conexión se retira esa.
    try {
      const r = await this.request('clinical', CONSENT_STATUS_PATH, 'GET', undefined, {
        preserveServiceErrors: true,
      });
      this.assert(epoch, owner);
      const latest = r.status === 200 ? activeConsentId(check.consentState(r.body, owner)) : null;
      if (latest && latest !== revocation.consent)
        await this.saveRevocation(owner, { ...revocation, consent: latest });
    } catch {
      // Sin conexión queda la aceptación que conocía este teléfono.
    }
    await this.notifyRevocation(owner, epoch);
  }
  /**
   * Avisa al servidor un retiro que aún no registró (C-18). Si falla, queda pendiente y se vuelve a
   * intentar en la próxima consulta del consentimiento. Que el servidor no responda no cambia el
   * estado de la sesión.
   */
  private notifyRevocation(owner: string, epoch: number): Promise<void> {
    if (this.revocationNotice?.epoch === epoch) return this.revocationNotice.promise;
    const notice = {
      epoch,
      promise: this.sendRevocation(owner, epoch)
        .catch(() => undefined)
        .finally(() => {
          if (this.revocationNotice === notice) this.revocationNotice = null;
        }),
    };
    this.revocationNotice = notice;
    return notice.promise;
  }
  private async sendRevocation(owner: string, epoch: number): Promise<void> {
    const revocation = await this.localRevocation(owner);
    this.assert(epoch, owner);
    if (!revocation || revocation.sent || !revocation.consent) return;
    const r = await this.request(
      'clinical',
      CONSENT_REVOCATION_PATH,
      'POST',
      { consentimiento_id: revocation.consent },
      { preserveServiceErrors: true },
    );
    this.assert(epoch, owner);
    if (
      r.status !== 200 ||
      !check.object(r.body) ||
      r.body.id !== revocation.consent ||
      r.body.paciente_id !== owner ||
      r.body.revocado !== true
    )
      return;
    if (!(await this.saveRevocation(owner, { ...revocation, sent: true }))) return;
    this.assert(epoch, owner);
    this.update({ consentRevocationSent: true });
  }
  /** Actualiza el retiro guardado, salvo que mientras tanto se haya vuelto a aceptar. */
  private async saveRevocation(owner: string, revocation: Revocation): Promise<boolean> {
    const stored = await this.localRevocation(owner);
    if (stored?.at !== revocation.at) return false;
    await this.vault.write(REVOCATION_KEY + owner, JSON.stringify(revocation));
    return true;
  }
  private async localRevocation(owner: string): Promise<Revocation | null> {
    const stored = await this.vault.read(REVOCATION_KEY + owner);
    if (!stored) return null;
    try {
      const value = JSON.parse(stored) as Partial<Record<keyof Revocation, unknown>>;
      return {
        at: typeof value.at === 'string' ? value.at : new Date(this.now()).toISOString(),
        terms: typeof value.terms === 'string' ? value.terms : null,
        consent: check.isUuid(value.consent) ? value.consent : null,
        sent: value.sent === true,
      };
    } catch {
      // Si la marca guardada está dañada, se sigue tratando como retirado: no se envía nada sin aceptar de nuevo.
      return { at: new Date(this.now()).toISOString(), terms: null, consent: null, sent: false };
    }
  }
  async credentialsForSync(): Promise<{
    token: string;
    expiresAt: Date;
    owner: string;
    signal: AbortSignal;
  }> {
    const epoch = this.epoch,
      owner = this.current?.owner;
    if (!owner) throw new SessionFailure('expired');
    // Si el consentimiento se retiró en la app, no se sube nada: se rechaza sin preguntar al servidor.
    if (await this.localRevocation(owner)) throw new SessionFailure('denied');
    this.assert(epoch, owner);
    if (this.snapshot.stale || !this.snapshot.identity) {
      if (this.now() < this.syncRetryAt)
        throw new SessionFailure('unavailable', 0, 'clinical', 'throttled');
      try {
        await this.refreshIdentity();
      } catch (error) {
        if (!(error instanceof SessionFailure) || error.kind === 'unavailable') {
          this.syncRetryAt = this.now() + SYNC_RETRY_DELAYS[Math.min(this.syncFailures, 3)]!;
          this.syncFailures++;
        }
        throw error;
      }
    } else await this.refreshConsent();
    this.assert(epoch, owner);
    if (!this.snapshot.uploadAllowed) throw new SessionFailure('denied');
    const token = await this.accessToken();
    this.assert(epoch, owner);
    return {
      token,
      expiresAt: new Date(this.current!.expiresAt),
      owner,
      signal: this.controller.signal,
    };
  }
  getContextSignal(): AbortSignal {
    return this.controller.signal;
  }
  cancelRequests(): void {
    this.controller.abort();
    this.controller = new AbortController();
    ++this.epoch;
    this.renew = null;
    this.update({ uploadAllowed: false });
  }
  private async stopConnectors() {
    await Promise.all([...this.connectorStops].map((stop) => stop()));
  }
  async logout(): Promise<void> {
    this.controller.abort();
    this.controller = new AbortController();
    ++this.epoch;
    this.renew = null;
    this.update({ state: 'closing', uploadAllowed: false });
    await this.stopConnectors();
    // Las bajas pendientes se guardan con la cuenta que sale, antes de borrar sus credenciales.
    for (const close of this.closeHandlers) await close();
    this.controller.abort();
    this.controller = new AbortController();
    ++this.epoch;
    this.current = null;
    this.update({
      state: 'no_identity',
      user: null,
      identity: null,
      consent: null,
      terms: null,
      uploadAllowed: false,
      consentRevokedAt: null,
      stale: true,
      message: null,
    });
    await this.persist();
  }
}

/**
 * Límite de peticiones por cuenta usando un "balde de fichas" (token bucket).
 * Cada cuenta parte con `perMinute` fichas y gasta una por petición. Las fichas se recuperan de a
 * poco, hasta volver a `perMinute` en 60 s. Así se aceptan ráfagas cortas (como la sincronización
 * al abrir la app) y se frena a quien abusa de forma sostenida.
 *
 * Los baldes se guardan en la memoria de cada instancia del gateway, si hubiera varias instancias,
 * el límite real se multiplicaría por la cantidad de instancias. Para un límite común habría que
 * guardarlos en un lugar compartido, como Redis.
 */
export interface RateLimitResult {
  allowed: boolean;
  /** Si se rechaza, cuántos segundos esperar antes de reintentar. */
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const WINDOW_MS = 60_000;
/**
 * Si hay más cuentas que esto en memoria, se borran los baldes que ya están llenos (no aportan
 * nada).
 */
const MAX_BUCKETS = 10_000;

export class RateLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly refillPerMs: number;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (!Number.isSafeInteger(perMinute) || perMinute < 1)
      throw new Error('El límite por minuto debe ser un entero positivo.');
    this.refillPerMs = perMinute / WINDOW_MS;
  }

  take(key: string): RateLimitResult {
    const at = this.now();
    const bucket = this.refill(this.buckets.get(key), at);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      this.buckets.set(key, bucket);
      this.prune(at);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    this.buckets.set(key, bucket);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((1 - bucket.tokens) / this.refillPerMs / 1000)),
    };
  }

  /** Cantidad de cuentas que hay en memoria (para pruebas y diagnóstico). */
  get size(): number {
    return this.buckets.size;
  }

  private refill(bucket: Bucket | undefined, at: number): Bucket {
    if (!bucket) return { tokens: this.perMinute, updatedAt: at };
    const elapsed = Math.max(0, at - bucket.updatedAt);
    return {
      tokens: Math.min(this.perMinute, bucket.tokens + elapsed * this.refillPerMs),
      updatedAt: at,
    };
  }

  private prune(at: number) {
    if (this.buckets.size <= MAX_BUCKETS) return;
    for (const [key, bucket] of this.buckets)
      if (this.refill(bucket, at).tokens >= this.perMinute) this.buckets.delete(key);
  }
}

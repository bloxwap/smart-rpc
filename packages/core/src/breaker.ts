/**
 * Per-endpoint circuit breaker.
 *
 * Consecutive endpoint failures eject an endpoint for a cooldown that doubles
 * on each ejection, up to a ceiling. A `Retry-After` header on an endpoint
 * failure (such as HTTP 503) ejects at once for the time the provider asked for.
 * Rate limits never reach the breaker: the pool cools them down through the
 * budgets instead. A healthy answer closes the circuit.
 * A health probe or chain check answering does not clear a streak that holds a
 * failed call: a node can answer the probe while it hangs every read.
 *
 * Defaults match `@bloxwap/smart-hyperevm` `transport/_breaker.ts` at 092b8f9:
 * 3 failures, 5s cooldown, doubling up to 60s.
 * @module
 */

/** Consecutive endpoint failures that eject an endpoint. */
export const DEFAULT_BREAKER_THRESHOLD = 3;

/** First ejection length. Each later ejection doubles it. */
export const DEFAULT_BREAKER_COOLDOWN_MS = 5_000;

/** Longest ejection, including one asked for by `Retry-After`. */
export const DEFAULT_BREAKER_MAX_COOLDOWN_MS = 60_000;

/** Resolved breaker settings. */
export interface BreakerConfig {
  enabled: boolean;
  threshold: number;
  cooldownMs: number;
  maxCooldownMs: number;
}

/** What a failure did to the circuit, when it opened it. */
export interface Ejection {
  readonly failures: number;
  readonly cooldownMs: number;
}

export interface BreakerOptions {
  /** Consecutive endpoint failures that eject an endpoint. Default: 3. */
  threshold?: number | undefined;
  /** First ejection in milliseconds. Each later ejection doubles it. Default: 5000. */
  cooldown?: number | undefined;
  /** Longest ejection in milliseconds, including a `Retry-After`. Default: 60000. */
  maxCooldown?: number | undefined;
}

interface Circuit {
  failures: number;
  callFailures: number;
  ejections: number;
  openUntil: number;
}

/** Tracks consecutive failures and ejection windows for every endpoint. */
export class Breaker {
  readonly #circuits = new Map<string, Circuit>();
  readonly #config: BreakerConfig;
  readonly #now: () => number;

  constructor(config: BreakerConfig, now: () => number) {
    this.#config = config;
    this.#now = now;
  }

  /** True while the endpoint is ejected. */
  isOpen(id: string): boolean {
    return this.remaining(id) > 0;
  }

  /** Milliseconds until the endpoint is eligible again. Zero when it is. */
  remaining(id: string): number {
    if (!this.#config.enabled) return 0;
    const circuit = this.#circuits.get(id);
    if (!circuit) return 0;
    const now = this.#now();
    if (!Number.isFinite(now)) return circuit.openUntil > 0 ? circuit.openUntil : 0;
    return Math.max(0, circuit.openUntil - now);
  }

  /**
   * Record a healthy answer. Returns true when this closed an ejected circuit.
   * A `probe` answer only clears a streak of probe failures.
   */
  success(id: string, probe = false): boolean {
    const circuit = this.#circuits.get(id);
    if (!circuit) return false;
    if (probe && circuit.callFailures > 0) return false;
    const restored = circuit.ejections > 0 || circuit.openUntil > 0;
    this.#circuits.delete(id);
    return this.#config.enabled && restored;
  }

  /** Record an endpoint failure. Returns the ejection when this one opened the circuit. */
  failure(id: string, retryAfterMs = 0, probe = false): Ejection | undefined {
    if (!this.#config.enabled) return undefined;
    const circuit = this.#circuit(id);
    circuit.failures += 1;
    if (!probe) circuit.callFailures += 1;
    const now = this.#now();
    const askedMs = retryAfterMs > 0 ? Math.min(this.#config.maxCooldownMs, retryAfterMs) : 0;
    if (!Number.isFinite(now)) return undefined;
    if (now < circuit.openUntil) {
      circuit.openUntil = Math.max(circuit.openUntil, now + askedMs);
      return undefined;
    }
    const tripped = circuit.failures >= this.#config.threshold;
    if (!tripped && askedMs <= 0) return undefined;
    let cooldownMs = askedMs;
    if (tripped) {
      const backoff = this.#config.cooldownMs * 2 ** circuit.ejections;
      cooldownMs = Math.max(cooldownMs, Math.min(this.#config.maxCooldownMs, backoff));
      circuit.ejections += 1;
    }
    circuit.openUntil = now + cooldownMs;
    return { failures: circuit.failures, cooldownMs };
  }

  #circuit(id: string): Circuit {
    const existing = this.#circuits.get(id);
    if (existing) return existing;
    const created: Circuit = { failures: 0, callFailures: 0, ejections: 0, openUntil: 0 };
    this.#circuits.set(id, created);
    return created;
  }
}

export function resolveBreaker(value: boolean | BreakerOptions | undefined): BreakerConfig {
  const options = typeof value === "object" && value !== null ? value : {};
  const threshold = options.threshold ?? DEFAULT_BREAKER_THRESHOLD;
  const cooldownMs = options.cooldown ?? DEFAULT_BREAKER_COOLDOWN_MS;
  const maxCooldownMs = options.maxCooldown ?? DEFAULT_BREAKER_MAX_COOLDOWN_MS;
  if (!Number.isSafeInteger(threshold) || threshold < 1) {
    throw new Error(`smart-rpc breaker.threshold must be a positive safe integer, got ${String(threshold)}.`);
  }
  if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
    throw new Error(`smart-rpc breaker.cooldown must be a finite number above 0, got ${String(cooldownMs)}.`);
  }
  if (!Number.isFinite(maxCooldownMs) || maxCooldownMs <= 0) {
    throw new Error(`smart-rpc breaker.maxCooldown must be a finite number above 0, got ${String(maxCooldownMs)}.`);
  }
  if (cooldownMs > maxCooldownMs) {
    throw new Error(
      `smart-rpc breaker.cooldown (${cooldownMs}) must be less than or equal to breaker.maxCooldown (${maxCooldownMs}).`,
    );
  }
  return {
    enabled: value !== false,
    threshold,
    cooldownMs,
    maxCooldownMs,
  };
}

/**
 * Milliseconds a `Retry-After` header on the error (or its causes) asks for.
 * Zero when absent. HTTP-date values are relative to `now`.
 */
export function retryAfterMs(error: unknown, now: number = Date.now()): number {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const value = headerValue(current, "retry-after");
    if (value !== undefined) return parseRetryAfter(value, now);
    try {
      current = "cause" in current ? current.cause : undefined;
    } catch {
      return 0;
    }
  }
  return 0;
}

function headerValue(error: object, name: string): string | undefined {
  try {
    if (!("headers" in error)) return undefined;
    const headers = error.headers;
    if (typeof headers !== "object" || headers === null || !("get" in headers)) return undefined;
    if (typeof headers.get !== "function") return undefined;
    const value: unknown = headers.get(name);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function parseRetryAfter(value: string, now: number): number {
  const trimmed = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const ms = Math.round(Number.parseFloat(trimmed) * 1_000);
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  }
  const at = Date.parse(trimmed);
  if (Number.isNaN(at) || !Number.isFinite(now)) return 0;
  return Math.max(0, at - now);
}

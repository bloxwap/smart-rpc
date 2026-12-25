/**
 * Per-endpoint request budgets.
 *
 * Each budgeted endpoint has a token bucket that holds up to `burst` tokens and
 * refills at `rps` tokens per second. Every upstream request spends one: calls,
 * retries, chain checks, and health probes. Buckets refill from the clock when
 * they are read, so there is no timer.
 * @module
 */

/** A request budget for one endpoint, or the default for every endpoint. */
export interface BudgetOptions {
  /** Sustained requests (or compute units) per second, above 0. */
  rps: number;
  /** Requests (or compute units) that may go at once after a quiet spell, at least 1. Default: `max(1, ceil(rps * 2))`. */
  burst?: number | undefined;
  /** Optional per-method token cost overrides (e.g. compute units). Every cost must be a finite number above 0. */
  costByMethod?: Readonly<Record<string, number>> | undefined;
  /** Default token cost for methods not listed in `costByMethod`. Default: `1`. Must be a finite number above 0. */
  defaultCost?: number | undefined;
}

/** A validated budget. */
export interface BudgetConfig {
  rps: number;
  burst: number;
  costByMethod?: Readonly<Record<string, number>> | undefined;
  defaultCost?: number | undefined;
}

interface Bucket {
  /** The configured rate, or for a learned bucket the rate that drew the rate limit. Recovery stops here. */
  readonly baseRps: number;
  readonly baseBurst: number;
  /** The effective rate: `baseRps` until a rate limit cuts it. */
  rps: number;
  burst: number;
  tokens: number;
  /** When `tokens` was last brought up to date. Undefined until the bucket is first read. */
  at: number | undefined;
  /** Learned from rate limits on an endpoint without a configured budget. Dropped once they stop. */
  readonly learned: boolean;
  /** When a rate limit last cut `rps`. */
  cutAt: number;
  /** When `rps` last recovered. */
  grownAt: number;
  /** Optional per-method token cost overrides. */
  readonly costByMethod: Readonly<Record<string, number>> | undefined;
  /** Optional default token cost for methods not listed in `costByMethod`. */
  readonly defaultCost: number | undefined;
}

/** Rate-limit state for one endpoint. */
interface Limit {
  /** Rate limits since the endpoint last answered after a cooldown. Each doubles the next cooldown. */
  strikes: number;
  /** When the endpoint may be sent requests again. */
  until: number;
}

/** First cooldown after a rate limit that names no `Retry-After`. It doubles on each repeat. */
export const RATE_LIMIT_COOLDOWN_MS = 1_000;

/** Longest cooldown repeats without a `Retry-After` grow to. */
export const RATE_LIMIT_MAX_COOLDOWN_MS = 30_000;

/** Longest `Retry-After` honoured. A longer ask is clamped to this. */
export const RATE_LIMIT_MAX_RETRY_AFTER_MS = 300_000;

/** A rate limit multiplies the endpoint's effective rate by this. */
export const RATE_LIMIT_DECREASE = 0.5;

/** Each second of successful use gives back this share of the configured rate. */
export const RATE_LIMIT_RECOVERY_PER_SECOND = 0.05;

/** A rate limit never cuts below this share of the configured rate. */
const MIN_RATE_SHARE = 0.1;

/** Rate limits closer together than this are one event: a burst answered 429 cuts the rate once. */
const CUT_WINDOW_MS = 1_000;

/** Floor for a learned rate, in requests per second. */
const MIN_LEARNED_RPS = 0.5;

/** A learned budget with no rate limit for this long is dropped and the endpoint is unlimited again. */
const LEARNED_EXPIRY_MS = 60_000;

/** Send times kept per unbudgeted endpoint, to estimate the rate that drew a rate limit. */
const RATE_SAMPLES = 32;
const RATE_WINDOW_MS = 5_000;

/** What a rate limit did to an endpoint. */
export interface RateLimitOutcome {
  /** How long the endpoint now gets no requests. */
  readonly cooldownMs: number;
  /** The endpoint's effective requests per second after the cut, rounded to 0.01. Null when it has no budget. */
  readonly rps: number | null;
}

/** The configured burst, scaled with the effective rate, never below 1. */
function scaledBurst(bucket: Bucket): number {
  return Math.max(1, Math.min(bucket.baseBurst, Math.round((bucket.baseBurst * bucket.rps) / bucket.baseRps)));
}

/** `undefined` means the endpoint was registered without a bucket. A later budget must match. */
type RecordedBudget = BudgetConfig | undefined;

/** `max(1, ceil(rps * 2))`: two seconds of traffic, and always room for one request. */
export function defaultBurst(rps: number): number {
  return Math.max(1, Math.ceil(rps * 2));
}

/** Validate a transport-wide `budget` option. `false` disables every budget. */
export function resolveDefaultBudget(value: BudgetOptions, where?: string): BudgetConfig;
export function resolveDefaultBudget(
  value: BudgetOptions | false | undefined,
  where?: string,
): BudgetConfig | false | undefined;
export function resolveDefaultBudget(
  value: BudgetOptions | false | undefined,
  where = "smart-rpc budget",
): BudgetConfig | false | undefined {
  if (value === false || value === undefined) return value;
  if (typeof value !== "object" || value === null) {
    throw new Error(`${where} must be a budget object, false, or undefined.`);
  }
  return validBudget(value.rps, value.burst, where, value.costByMethod, value.defaultCost);
}

/**
 * The budget for one endpoint: its own `rps`, `burst`, and method costs over the transport default.
 * A transport `budget` of `false` turns every budget off.
 */
export function resolveEndpointBudget(
  endpoint: {
    rps?: number | undefined;
    burst?: number | undefined;
    costByMethod?: Readonly<Record<string, number>> | undefined;
    defaultCost?: number | undefined;
  },
  fallback: BudgetConfig | false | undefined,
  where: string,
): BudgetConfig | undefined {
  if (fallback === false) return undefined;
  if (
    endpoint.rps === undefined &&
    endpoint.burst === undefined &&
    endpoint.costByMethod === undefined &&
    endpoint.defaultCost === undefined
  ) {
    return fallback;
  }
  let rps: number;
  let burst = endpoint.burst;
  if (endpoint.rps !== undefined) {
    rps = endpoint.rps;
  } else if (fallback !== undefined) {
    rps = fallback.rps;
    burst ??= fallback.burst;
  } else {
    const field = endpoint.burst !== undefined
      ? "burst"
      : endpoint.costByMethod !== undefined
        ? "costByMethod"
        : "defaultCost";
    throw new Error(`${where}.${field} needs an rps, on the endpoint or in budget.`);
  }
  const costByMethod = endpoint.costByMethod ?? fallback?.costByMethod;
  const defaultCost = endpoint.defaultCost ?? fallback?.defaultCost;
  return validBudget(rps, burst, where, costByMethod, defaultCost);
}

function validBudget(
  rps: number,
  burst: number | undefined,
  where: string,
  costByMethod?: Readonly<Record<string, number>>,
  defaultCost?: number,
): BudgetConfig {
  if (!(Number.isFinite(rps) && rps > 0 && Number.isFinite(1_000 / rps))) {
    throw new Error(`${where}.rps must be a finite number above 0.`);
  }
  if (burst !== undefined && !(Number.isFinite(burst) && burst >= 1)) {
    throw new Error(`${where}.burst must be a finite number of at least 1.`);
  }
  const resolvedBurst = burst ?? defaultBurst(rps);
  if (!Number.isFinite(resolvedBurst)) {
    throw new Error(`${where}.burst must be a finite number of at least 1.`);
  }
  if (defaultCost !== undefined && !(Number.isFinite(defaultCost) && defaultCost > 0)) {
    throw new Error(`${where}.defaultCost must be a finite number above 0.`);
  }
  let validatedCosts: Record<string, number> | undefined;
  if (costByMethod !== undefined) {
    if (typeof costByMethod !== "object" || costByMethod === null || Array.isArray(costByMethod)) {
      throw new Error(`${where}.costByMethod must be an object.`);
    }
    validatedCosts = {};
    for (const [method, cost] of Object.entries(costByMethod)) {
      if (!(Number.isFinite(cost) && cost > 0)) {
        throw new Error(`${where}.costByMethod["${method}"] must be a finite number above 0.`);
      }
      Object.defineProperty(validatedCosts, method, {
        value: cost,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  const config: BudgetConfig = { rps, burst: resolvedBurst };
  if (validatedCosts !== undefined) config.costByMethod = validatedCosts;
  if (defaultCost !== undefined) config.defaultCost = defaultCost;
  return config;
}

/**
 * A request's cost. A number charges every bucket the same amount. `methods` charges each bucket in its own
 * units: its `costByMethod`/`defaultCost`, else `1` per method. An endpoint bucket counting requests is never
 * charged a provider bucket's compute units, and the reverse.
 */
export type BudgetCost = number | { readonly methods: readonly (string | undefined)[] };

function unitCost(bucket: Bucket, cost: BudgetCost): number {
  if (typeof cost === "number") return cost;
  let total = 0;
  for (const method of cost.methods) total += bucketCost(bucket, method) ?? 1;
  return total;
}

/**
 * Tokens a bucket must hold before `cost` may go: the cost, clamped to the bucket's capacity so a heavy call
 * goes once the bucket is full instead of deadlocking. The full cost is still charged (see `take`).
 */
function admitCost(bucket: Bucket, cost: number): number {
  return Math.max(0, Math.min(cost, bucket.burst));
}

function waitMs(bucket: Bucket, cost: BudgetCost): number {
  const raw = Math.ceil(((admitCost(bucket, unitCost(bucket, cost)) - bucket.tokens) * 1_000) / bucket.rps);
  return Number.isFinite(raw) ? raw : Number.MAX_SAFE_INTEGER;
}

function bucketCost(bucket: Bucket, method: string | undefined): number | undefined {
  if (method !== undefined && bucket.costByMethod !== undefined && Object.hasOwn(bucket.costByMethod, method)) {
    return bucket.costByMethod[method];
  }
  return bucket.defaultCost;
}

function sameCosts(
  left: Readonly<Record<string, number>> | undefined,
  right: Readonly<Record<string, number>> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.hasOwn(right, key) && left[key] === right[key]);
}

function sameBudget(left: BudgetConfig | undefined, right: BudgetConfig | undefined): boolean {
  return (
    left?.rps === right?.rps &&
    left?.burst === right?.burst &&
    left?.defaultCost === right?.defaultCost &&
    sameCosts(left?.costByMethod, right?.costByMethod)
  );
}

/**
 * Token buckets keyed by endpoint id. Endpoints without a budget are unlimited and hold no bucket.
 *
 * Rate limits adapt the buckets. A rate-limited endpoint gets no requests for its `Retry-After`, or for a cooldown
 * that starts at {@link RATE_LIMIT_COOLDOWN_MS} and doubles while the endpoint keeps answering 429 straight after
 * one; the first answer after a cooldown resets it. Its effective rate is halved (multiplicative decrease) and
 * grows back by {@link RATE_LIMIT_RECOVERY_PER_SECOND} of the configured rate per second of successful use
 * (additive recovery). An endpoint without a budget gets a learned one at half the rate it was being sent, which
 * is dropped after {@link LEARNED_EXPIRY_MS} without a rate limit. A provider bucket shared by the endpoint is cut
 * as well. None of this touches the endpoint's latency or error score: rate limited is not unhealthy.
 */
export class Budgets {
  readonly #buckets = new Map<string, Bucket>();
  readonly #recorded = new Map<string, RecordedBudget>();
  readonly #providers = new Map<string, Bucket>();
  readonly #groups = new Map<string, string>();
  readonly #limits = new Map<string, Limit>();
  readonly #sent = new Map<string, { samples: Float64Array; next: number; count: number }>();
  readonly #now: () => number;

  constructor(now: () => number) { this.#now = now; }

  /** Endpoint and provider buckets are charged together; adding a URL never refills a provider. */
  configure(id: string, config: BudgetConfig | undefined, group?: string, provider?: BudgetConfig): void {
    if (this.#recorded.has(id)) {
      if (!sameBudget(this.#recorded.get(id), config)) {
        throw new Error(`Conflicting request budgets for endpoint ${id}.`);
      }
    } else {
      this.#recorded.set(id, config);
    }
    if (config && !this.#buckets.has(id)) this.#buckets.set(id, this.#make(config, false));
    if (group !== undefined) this.#groups.set(id, group);
    if (provider) {
      if (group === undefined) throw new Error("providerBudget requires providerGroup.");
      const existing = this.#providers.get(group);
      if (
        existing &&
        (existing.baseRps !== provider.rps ||
          existing.baseBurst !== provider.burst ||
          existing.defaultCost !== provider.defaultCost ||
          !sameCosts(existing.costByMethod, provider.costByMethod))
      ) {
        throw new Error(`Conflicting request budgets for provider group ${group}.`);
      }
      if (!existing) this.#providers.set(group, this.#make(provider, false));
    }
  }

  /**
   * True when `cost` may go now. `reserve` tokens (in each bucket's units) must remain beyond the admitted cost;
   * background work passes `1` so a caller always keeps a token. A reserve is never clamped to capacity, so work
   * whose cost fills the bucket is never treated as spare.
   */
  has(id: string, cost: BudgetCost = 1, reserve = 0): boolean {
    if ((typeof cost === "number" && !Number.isFinite(cost)) || !Number.isFinite(reserve)) return false;
    if (this.#limits.size === 0 && this.#buckets.size === 0 && this.#providers.size === 0) return true;
    if (this.heldMs(id) > 0) return false;
    // Runs for every candidate of every pick: the two buckets are read in place, without building arrays.
    const own = this.#own(id);
    if (own && own.tokens < admitCost(own, unitCost(own, cost)) + reserve) return false;
    const shared = this.#shared(id);
    return !shared || shared.tokens >= admitCost(shared, unitCost(shared, cost)) + reserve;
  }

  /**
   * Atomic check and charge prevent simultaneous racers from overspending a shared quota. A cost above the
   * bucket's capacity is admitted once the bucket is full and charged in full, leaving the bucket in debt, so a
   * heavy method's sustained rate still matches the configured one.
   */
  take(id: string, cost: BudgetCost = 1): boolean {
    if (typeof cost === "number" && !Number.isFinite(cost)) return false;
    if (this.heldMs(id) > 0) return false;
    const own = this.#own(id);
    const ownCost = own ? unitCost(own, cost) : 0;
    if (own && own.tokens < admitCost(own, ownCost)) return false;
    const shared = this.#shared(id);
    const sharedCost = shared ? unitCost(shared, cost) : 0;
    if (shared && shared.tokens < admitCost(shared, sharedCost)) return false;
    if (own) own.tokens -= Math.max(0, ownCost);
    if (shared) shared.tokens -= Math.max(0, sharedCost);
    if (!own || own.learned) this.#record(id);
    return true;
  }

  /** Whole tokens left, never below zero. Zero while the endpoint cools down after a rate limit. Null when it has no budget. */
  remaining(id: string): number | null {
    if (this.heldMs(id) > 0) return 0;
    const own = this.#own(id);
    const shared = this.#shared(id);
    if (!own && !shared) return null;
    const min = own && shared ? Math.min(own.tokens, shared.tokens) : (own ?? shared)!.tokens;
    return Math.max(0, Math.floor(min));
  }

  refillMs(ids: Iterable<string>, cost: BudgetCost = 1): number {
    if (typeof cost === "number" && !Number.isFinite(cost)) return 0;
    let soonest = Number.POSITIVE_INFINITY;
    for (const id of ids) {
      let wait = this.heldMs(id);
      const own = this.#own(id);
      if (own) {
        const ownWait = waitMs(own, cost);
        if (ownWait > wait) wait = ownWait;
      }
      const shared = this.#shared(id);
      if (shared) {
        const sharedWait = waitMs(shared, cost);
        if (sharedWait > wait) wait = sharedWait;
      }
      if (wait < soonest) soonest = wait;
    }
    return Number.isFinite(soonest) ? soonest : 0;
  }

  /** Milliseconds the endpoint still cools down after a rate limit. Zero when it may be sent requests. */
  heldMs(id: string): number {
    const limit = this.#limits.get(id);
    return limit === undefined ? 0 : Math.max(0, limit.until - this.#now());
  }

  /**
   * Record a rate-limited answer. `retryAfterMs` is the provider's `Retry-After`, honoured exactly (up to
   * {@link RATE_LIMIT_MAX_RETRY_AFTER_MS}); without one the cooldown grows from {@link RATE_LIMIT_COOLDOWN_MS}.
   */
  rateLimited(id: string, retryAfterMs = 0): RateLimitOutcome {
    const now = this.#now();
    const limit = this.#limits.get(id) ?? { strikes: 0, until: 0 };
    this.#limits.set(id, limit);
    // Nothing is sent during a cooldown, so a 429 that lands inside one was sent before it began: it is the same
    // event and does not grow the next cooldown. A strike older than the longest cooldown is forgotten.
    const held = now < limit.until;
    if (!held) {
      if (now - limit.until > RATE_LIMIT_MAX_COOLDOWN_MS) limit.strikes = 0;
      limit.strikes += 1;
    }
    const asked = retryAfterMs > 0 ? Math.min(RATE_LIMIT_MAX_RETRY_AFTER_MS, retryAfterMs) : 0;
    const backoff = held ? 0 : Math.min(RATE_LIMIT_MAX_COOLDOWN_MS, RATE_LIMIT_COOLDOWN_MS * 2 ** (limit.strikes - 1));
    limit.until = Math.max(limit.until, now + (asked > 0 ? asked : backoff));
    const cooldownMs = limit.until - now;
    let own = this.#buckets.get(id);
    if (own) this.#cut(this.#refill(own), now);
    else {
      own = this.#learn(id, now);
      this.#buckets.set(id, own);
    }
    const group = this.#groups.get(id);
    const shared = group === undefined ? undefined : this.#providers.get(group);
    if (shared) this.#cut(this.#refill(shared), now);
    return { cooldownMs, rps: Math.round(own.rps * 100) / 100 };
  }

  /** Record a successful answer: the cooldown streak ends and a cut rate grows back. */
  served(id: string): void {
    const now = this.#now();
    const limit = this.#limits.get(id);
    if (limit && now >= limit.until) this.#limits.delete(id);
    const own = this.#buckets.get(id);
    if (own?.learned === true && now - own.cutAt >= LEARNED_EXPIRY_MS) {
      this.#buckets.delete(id);
    } else if (own) this.#grow(this.#refill(own), now);
    const group = this.#groups.get(id);
    const shared = group === undefined ? undefined : this.#providers.get(group);
    if (shared) this.#grow(this.#refill(shared), now);
  }

  #cut(bucket: Bucket, now: number): void {
    if (now - bucket.cutAt < CUT_WINDOW_MS) return;
    bucket.rps = Math.max(Number.MIN_VALUE, bucket.baseRps * MIN_RATE_SHARE, bucket.rps * RATE_LIMIT_DECREASE);
    bucket.burst = scaledBurst(bucket);
    bucket.tokens = Math.min(bucket.tokens, 0);
    bucket.cutAt = now;
    bucket.grownAt = now;
  }

  #grow(bucket: Bucket, now: number): void {
    if (bucket.rps >= bucket.baseRps) return;
    const seconds = Math.min(1, Math.max(0, now - bucket.grownAt) / 1_000);
    bucket.rps = Math.min(bucket.baseRps, bucket.rps + bucket.baseRps * RATE_LIMIT_RECOVERY_PER_SECOND * seconds);
    bucket.burst = scaledBurst(bucket);
    bucket.grownAt = now;
  }

  /** A budget for an unbudgeted endpoint: half the rate it was being sent when it said 429. */
  #learn(id: string, now: number): Bucket {
    const sent = this.#rate(id, now) ?? MIN_LEARNED_RPS * 2;
    const ceiling = Math.max(MIN_LEARNED_RPS * 2, sent);
    const rps = Math.max(MIN_LEARNED_RPS, ceiling * RATE_LIMIT_DECREASE);
    const bucket: Bucket = {
      baseRps: ceiling, baseBurst: defaultBurst(ceiling), rps, burst: defaultBurst(rps), tokens: 0, at: now,
      learned: true, cutAt: now, grownAt: now, costByMethod: undefined, defaultCost: undefined,
    };
    return bucket;
  }

  #record(id: string): void {
    let ring = this.#sent.get(id);
    if (!ring) {
      ring = { samples: new Float64Array(RATE_SAMPLES), next: 0, count: 0 };
      this.#sent.set(id, ring);
    }
    ring.samples[ring.next] = this.#now();
    ring.next = (ring.next + 1) & (RATE_SAMPLES - 1);
    if (ring.count < RATE_SAMPLES) ring.count += 1;
  }

  /**
   * Requests per second recently sent to `id`, or undefined with fewer than two in the window. Measured over at
   * least a second, so a race and its failover landing together do not read as a high rate.
   */
  #rate(id: string, now: number): number | undefined {
    const ring = this.#sent.get(id);
    if (!ring || ring.count < 2) return undefined;
    const start = (ring.next - ring.count + RATE_SAMPLES) & (RATE_SAMPLES - 1);
    let recentCount = 0;
    let first = 0;
    for (let i = 0; i < ring.count; i += 1) {
      const at = ring.samples[(start + i) & (RATE_SAMPLES - 1)]!;
      if (now - at <= RATE_WINDOW_MS) {
        if (recentCount === 0) first = at;
        recentCount += 1;
      }
    }
    if (recentCount < 2) return undefined;
    return recentCount / Math.max(1, (now - first) / 1_000);
  }

  #make(config: BudgetConfig, learned: boolean): Bucket {
    return {
      baseRps: config.rps, baseBurst: config.burst, rps: config.rps, burst: config.burst, tokens: config.burst,
      at: undefined, learned, cutAt: Number.NEGATIVE_INFINITY, grownAt: Number.NEGATIVE_INFINITY,
      costByMethod: config.costByMethod, defaultCost: config.defaultCost,
    };
  }

  /** The endpoint's own bucket, brought up to date. */
  #own(id: string): Bucket | undefined {
    const own = this.#buckets.get(id);
    return own === undefined ? undefined : this.#refill(own);
  }

  /** The endpoint's provider bucket, brought up to date. */
  #shared(id: string): Bucket | undefined {
    const group = this.#groups.get(id);
    const shared = group === undefined ? undefined : this.#providers.get(group);
    return shared === undefined ? undefined : this.#refill(shared);
  }

  #refill(bucket: Bucket): Bucket {
    const now = this.#now();
    // A non-finite or backwards sample does not move the bucket. The pool clock already
    // drops those samples; this keeps a raw clock from freezing the bucket at NaN.
    if (!Number.isFinite(now)) return bucket;
    if (bucket.at !== undefined && now > bucket.at) {
      bucket.tokens = Math.min(bucket.burst, bucket.tokens + ((now - bucket.at) * bucket.rps) / 1_000);
    }
    if (bucket.at === undefined || now > bucket.at) bucket.at = now;
    return bucket;
  }
}

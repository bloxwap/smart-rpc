/**
 * Chain-agnostic JSON-RPC pool.
 *
 * Scoring, power-of-two-choices, top-2 racing, the circuit breaker, retries, budgets,
 * coalescing, caching, cancellation, and health probes live here. Chain packages supply
 * the probe, the identity check, and method safety through {@link ChainPolicy}.
 *
 * Defaults match `@bloxwap/smart-hyperevm` at 092b8f9: 2 extra retries, a 10s attempt
 * timeout, immediate failover when another endpoint is up, and a jittered backoff from
 * 100ms to 2s only when every candidate has already failed this call.
 * @module
 */

import { Activity } from "./activity.js";
import { Breaker, retryAfterMs, resolveBreaker } from "./breaker.js";
import {
  type BudgetConfig,
  Budgets,
  type RateLimitOutcome,
  resolveDefaultBudget,
  resolveEndpointBudget,
} from "./budget.js";
import { blockCadence } from "./cadence.js";
import { type CacheStats, ReadCache, resolveCache } from "./cache.js";
import { Coalescer, coalesceKey, isCoalescableMethod } from "./coalesce.js";
import {
  DEFAULT_MAX_AHEAD,
  DEFAULT_MAX_LAG,
  DEFAULT_MAX_UNITS_PER_SECOND,
  DEFAULT_PROBE_IDLE_MS,
  DEFAULT_PROBE_MS,
  DEFAULT_RETRY_BACKOFF_MS,
  DEFAULT_RETRY_COUNT,
  DEFAULT_STALE_MS,
  DEFAULT_TIMEOUT_MS,
  INFLIGHT_GRACE_MS,
  MAX_RETRY_BACKOFF_MS,
  MAX_TIMER_MS,
} from "./constants.js";
import { LruMap } from "./lru.js";
import { abortError, isAbortError, toError } from "./error-util.js";
import {
  AllEndpointsFailedError,
  BudgetExhaustedError,
  EndpointCapabilityError,
  OperationBudgetExceededError,
  ChainMismatchError,
  TimeoutError,
  TransportClosedError,
  UnknownChainError,
} from "./errors.js";
import type { EndpointSnapshot, RpcEvent } from "./events.js";
import {
  isAlreadyKnownError,
  isBlockNotHeldError,
  isProviderRestriction,
  isRateLimitError,
  shouldFailover,
} from "./evm-methods.js";
import { assertTimerMs, Operation } from "./operation.js";
import type { LatestPin, PinLatestOptions, PinSource } from "./pin.js";
import {
  inferEndpointTransport,
  validateEndpointTier,
  validateEndpointTransport,
  validatePriority,
  type EndpointTier,
  type EndpointTransport,
  type RpcPriority,
} from "./priority.js";
import { nonNegativeHead, toHexQuantity } from "./quantity.js";
import { type LateRacer, pickRacers, raceCalls, resolveRace } from "./race.js";
import { backoffMs } from "./retry.js";
import { resolveScoreConfig } from "./score.js";
import { type RankedEndpoint, Scoreboard } from "./scoreboard.js";
import type {
  ChainPolicy,
  EndpointCall,
  HeadLagOptions,
  HedgeOptions,
  ObservedHead,
  PoolOptions,
  RpcPool,
  RpcRequest,
  WarmupOptions,
} from "./types.js";
import { type ScoreSnapshot, WarmStart } from "./warmstart.js";

/** Default milliseconds before a verified endpoint's chain identity is re-checked during probes (5 minutes). */
export const DEFAULT_IDENTITY_REFRESH_MS = 300_000;

interface BuiltEndpoint {
  id: string;
  snapshotLabel: string;
  url: string;
  weight: number;
  weighting: "fixed" | "prior" | undefined;
  tier: EndpointTier;
  transport: EndpointTransport;
  call: EndpointCall;
  batchProbe: boolean;
  supports: (method: string) => boolean;
  supportsRequest: ((request: { method: string; params?: unknown }) => boolean) | undefined;
  pinning: boolean;
  providerGroup: string | undefined;
  providerBudget: BudgetConfig | undefined;
  crossChainBudget: boolean;
  close: (() => void) | undefined;
  retryAfter: () => number;
  budget: BudgetConfig | undefined;
  gate: ChainGate;
  learnedUnsupported: LruMap<number> | undefined;
}

interface Inflight {
  promise: Promise<unknown>;
  cancel: () => void;
  cancelled: () => boolean;
  /** Detach from the caller: finish in the background, score the answer, never deliver it. */
  release?: (() => void) | undefined;
}

interface ChainGate {
  verified: boolean;
  /** `now()` when the identity last matched. A later disagreement quarantines the endpoint. */
  verifiedAt: number;
  mismatch: ChainMismatchError | undefined;
  pending: Promise<Error | undefined> | undefined;
}

interface ResolvedHeadLag {
  enabled: boolean;
  maxLag: number;
  /**
   * Lag tolerance for choosing a pinned block. Pin holders are judged on raw heads sampled at different times, so a
   * block-time-derived `maxLag` below the default would bar endpoints only because they were probed earlier.
   */
  pinMaxLag: number;
  probeInterval: number | false;
  probeIdleTimeout: number | false;
  staleMs: number;
  maxAhead: number;
}

interface ResolvedHedge {
  enabled: boolean;
  minDelay: number;
  multiplier: number;
}

const NO_BAR: ReadonlySet<string> = /* @__PURE__ */ new Set();
const noProgress = (): void => undefined;

/** How long an endpoint that refused a request shape is not sent that shape first again. */
const RESTRICTION_MEMORY_MS = 60_000;
/** Remembered refusals per pool. The oldest is dropped first. */
const RESTRICTION_ENTRIES = 256;
/** Maximum learned `-32601` unsupported method entries retained per endpoint. */
const MAX_LEARNED_UNSUPPORTED = 256;
/** Time before a learned `-32601` entry expires so transient/upgraded nodes can heal. */
const LEARNED_UNSUPPORTED_TTL_MS = 10 * 60_000;
/** Maximum active stateful filter handles retained per pool. */
const MAX_STATEFUL_HANDLES = 512;
/** Idle expiration window for stateful filter handles. */
const STATEFUL_HANDLE_IDLE_TTL_MS = 10 * 60_000;
/** A hex quantity, as opposed to an address or hash. */
const QUANTITY = /^0x[0-9a-f]{1,16}$/i;

function generateOpaqueHandle(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let hex = "0x";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * A coarse description of a request: the method, each object parameter's key names, block tags, and whether a
 * string is a quantity. An address-less log filter and one with an address differ, as do `"latest"` and a block
 * number, so a gateway rule about one shape never bars another. A numeric block range adds its order of magnitude.
 */
function requestShape(method: string, params: unknown): string {
  if (!Array.isArray(params)) return method;
  const parts = params.map((param: unknown): string => {
    if (typeof param === "string") {
      if (/^(?:latest|pending|safe|finalized|earliest)$/.test(param)) return param;
      return QUANTITY.test(param) ? "n" : "s";
    }
    if (typeof param !== "object" || param === null || Array.isArray(param)) return typeof param;
    const record = param as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined && record[key] !== null).sort().join(",");
    return `{${keys}}${spanClass(record.fromBlock, record.toBlock)}`;
  });
  return `${method}(${parts.join(",")})`;
}

/**
 * The order of magnitude of a numeric block range, so a refusal of a 5,000-block log query never bars the same
 * endpoint from leading a 50-block one. Empty when either bound is a tag or missing.
 */
function spanClass(fromBlock: unknown, toBlock: unknown): string {
  if (typeof fromBlock !== "string" || typeof toBlock !== "string" || !QUANTITY.test(fromBlock) || !QUANTITY.test(toBlock)) {
    return "";
  }
  const span = Math.max(0, Number.parseInt(toBlock, 16) - Number.parseInt(fromBlock, 16)) + 1;
  return `~${Math.ceil(Math.log2(span + 1))}`;
}

/** Optional latest-block pinning hooks injected by {@link createPool}. */
export interface PoolPinSupport {
  createPin(value: boolean | PinLatestOptions, source: PinSource, probeMethod: string): LatestPin;
  isHeadSensitiveRead(method: string, params: unknown): boolean;
}

/**
 * Build a pool without eagerly coupling `LatestPin`.
 * Callers omitting `pinSupport` must supply `policy.isHeadSensitive` and set `policy.pin: false`.
 */
export function createCorePool(options: PoolOptions, pinSupport?: PoolPinSupport): RpcPool {
  const rawNow = options.now ?? ((): number => Date.now());
  const monotonic = monotonicClock(rawNow);
  let pinnedNow: number | undefined;
  const now = (): number => (pinnedNow !== undefined ? pinnedNow : monotonic());
  const withPinnedNow = <T>(fn: () => T): T => {
    const previous = pinnedNow;
    pinnedNow = monotonic();
    try { return fn(); }
    finally { pinnedNow = previous; }
  };
  const sharing = options.sharing;
  if (sharing) {
    const chainKey = JSON.stringify(options.policy.chainIds);
    const key = JSON.stringify([sharing.key, chainKey]);
    const sharedBudgetBase = sharing.budgetKey ?? sharing.key;
    const budgetKey = JSON.stringify([sharedBudgetBase, chainKey]);
    const fingerprint = poolFingerprint(options);
    let built = false;
    try {
      const lease = sharing.scope.acquire(key, budgetKey, now, options.now, fingerprint, (budgets) => {
        built = true;
        return buildPool(options, budgets, budgetKey, sharedBudgetBase, now, withPinnedNow, pinSupport);
      });
      if (!built) for (const endpoint of options.endpoints) endpoint.close?.();
      return lease;
    } catch (error) {
      if (!built) for (const endpoint of options.endpoints) endpoint.close?.();
      throw error;
    }
  }
  return buildPool(options, new Budgets(now), "", "", now, withPinnedNow, pinSupport);
}

function buildPool(
  options: PoolOptions,
  budgetStore: Budgets,
  budgetNamespace: string,
  sharedBudgetNamespace: string,
  now: () => number,
  withPinnedNow: <T>(fn: () => T) => T,
  pinSupport: PoolPinSupport | undefined,
): RpcPool {
  const policy = options.policy;
  const random = options.random ?? Math.random;
  const onDemand = options.onDemand === true;
  const mode = options.mode ?? "default";
  if (mode !== "default" && mode !== "metered") {
    throw new Error('smart-rpc mode must be "default" or "metered".');
  }
  if (policy.blockHashProbeTop !== undefined) {
    if (!Number.isSafeInteger(policy.blockHashProbeTop) || policy.blockHashProbeTop < 0) {
      throw new Error(
        `smart-rpc policy.blockHashProbeTop must be a non-negative safe integer, got ${String(policy.blockHashProbeTop)}.`,
      );
    }
  }
  const headLagOption: PoolOptions["headLag"] = !onDemand
    ? options.headLag
    : options.headLag === undefined
      ? { probeInterval: false }
      : typeof options.headLag === "object" && options.headLag !== null
        ? { probeInterval: false, ...options.headLag }
        : options.headLag;
  const headLag = resolveHeadLag(headLagOption, policy.blockTimeMs);
  const maxUnitsPerSecond = policy.maxUnitsPerSecond ??
    (policy.blockTimeMs === undefined ? undefined : blockCadence(policy.blockTimeMs).maxUnitsPerSecond);
  const hedge = resolveHedge(
    options.hedge !== undefined
      ? options.hedge
      : mode === "metered"
        ? { minDelay: 120, multiplier: 1.5 }
        : undefined,
  );
  const raceRivals = resolveRace(options.race ?? (onDemand || mode === "metered" ? false : undefined));
  const coldStart = options.coldStart ?? "weighted";
  if (coldStart !== "weighted" && coldStart !== "ordered") {
    throw new Error('smart-rpc coldStart must be "weighted" or "ordered".');
  }
  const weighting = options.weighting ?? "fixed";
  if (weighting !== "fixed" && weighting !== "prior") {
    throw new Error('smart-rpc weighting must be "fixed" or "prior".');
  }
  const perMethod = options.perMethod ?? true;
  const retryCount = options.retryCount ?? DEFAULT_RETRY_COUNT;
  if (!Number.isSafeInteger(retryCount) || retryCount < 0) {
    throw new Error(`smart-rpc retryCount must be a non-negative safe integer, got ${String(retryCount)}.`);
  }
  const retryDelay = options.retryDelay ?? 0;
  if (retryDelay !== 0) assertTimerMs(retryDelay, "smart-rpc retryDelay");
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  assertTimerMs(timeout, "smart-rpc timeout");
  const operationTimeout = options.operationBudget?.timeout ?? timeout * 4;
  if (!Number.isFinite(operationTimeout) || operationTimeout < 1 || operationTimeout > MAX_TIMER_MS) {
    throw new Error(
      `smart-rpc operationBudget.timeout must be from 1 to ${MAX_TIMER_MS} milliseconds. ` +
      `Four attempt timeouts is ${String(operationTimeout)}; set operationBudget.timeout explicitly when the attempt timeout is large.`,
    );
  }
  const retryBackoff = retryDelay > 0 ? retryDelay : DEFAULT_RETRY_BACKOFF_MS;
  const verifyIdentity = options.verifyIdentity ?? true;
  const identityRefreshMs = options.identityRefreshMs ?? DEFAULT_IDENTITY_REFRESH_MS;
  if (
    identityRefreshMs !== Number.POSITIVE_INFINITY &&
    (!Number.isFinite(identityRefreshMs) || identityRefreshMs < 0 || identityRefreshMs > MAX_TIMER_MS)
  ) {
    throw new Error(
      `smart-rpc identityRefreshMs must be a finite number from 0 to ${MAX_TIMER_MS} milliseconds, or Infinity, got ${String(identityRefreshMs)}.`,
    );
  }
  const breaker = new Breaker(resolveBreaker(options.breaker), now);
  const built = buildEndpoints(options, verifyIdentity);
  // Budget lookups run for every candidate of every pick: reuse each endpoint's namespaced id and each method's
  // cost descriptor instead of building them per call.
  const budgetIds = new Map<string, string>();
  const budgetId = (id: string): string => {
    if (budgetNamespace === "") return id;
    let namespaced = budgetIds.get(id);
    if (namespaced === undefined) {
      namespaced = JSON.stringify([budgetNamespace, id]);
      budgetIds.set(id, namespaced);
    }
    return namespaced;
  };
  const methodCosts = new Map<string | undefined, { readonly methods: readonly (string | undefined)[] }>();
  const costOf = (method: string | undefined): { readonly methods: readonly (string | undefined)[] } => {
    let cost = methodCosts.get(method);
    if (cost === undefined) {
      cost = { methods: [method] };
      // Methods come from callers; a pool sees a bounded set in practice, and this keeps a pathological caller bounded.
      if (methodCosts.size < 1_024) methodCosts.set(method, cost);
    }
    return cost;
  };
  const providerGroupId = (group: string, crossChain: boolean): string =>
    crossChain && sharedBudgetNamespace !== ""
      ? JSON.stringify([sharedBudgetNamespace, group])
      : budgetId(group);
  const budgets = {
    configure(
      id: string,
      config: BudgetConfig | undefined,
      group?: string,
      provider?: BudgetConfig,
      crossChain = false,
    ): void {
      budgetStore.configure(
        budgetId(id),
        config,
        group === undefined ? undefined : providerGroupId(group, crossChain),
        provider,
      );
    },
    // Each bucket is charged in its own units (requests or compute units) for the methods named.
    has: (id: string, method?: string, reserve = 0, alsoMethod?: string): boolean =>
      budgetStore.has(budgetId(id), alsoMethod === undefined ? costOf(method) : { methods: [alsoMethod, method] }, reserve),
    take: (id: string, method?: string): boolean => budgetStore.take(budgetId(id), costOf(method)),
    remaining: (id: string): number | null => budgetStore.remaining(budgetId(id)),
    refillMs: (ids: Iterable<string>, method?: string): number =>
      budgetStore.refillMs([...ids].map(budgetId), costOf(method)),
    heldMs: (id: string): number => budgetStore.heldMs(budgetId(id)),
    rateLimited: (id: string, retryAfter: number): RateLimitOutcome => budgetStore.rateLimited(budgetId(id), retryAfter),
    served: (id: string): void => budgetStore.served(budgetId(id)),
  };
  for (const endpoint of built) {
    budgets.configure(
      endpoint.id,
      endpoint.budget,
      endpoint.providerGroup,
      endpoint.providerBudget,
      endpoint.crossChainBudget,
    );
  }
  /**
   * True when `id` can take a speculative or background request and still keep one token for a caller.
   * Race rivals, hedges, cache refreshes and cache head ticks only spend spare tokens, so they never make a
   * foreground call wait for a refill or push a provider over its documented rate. Unbudgeted endpoints are
   * always spare.
   */
  const spare = (id: string, method?: string): boolean => budgets.has(id, method, 1);
  const operations = new WeakMap<AbortSignal, Operation>();
  const stateful = policy.statefulMethods;
  const statefulAll: ReadonlySet<string> | undefined = stateful
    ? new Set([...stateful.create, ...stateful.use, ...stateful.release])
    : undefined;
  const statefulUseOrRelease: ReadonlySet<string> | undefined = stateful
    ? new Set([...stateful.use, ...stateful.release])
    : undefined;
  const statefulRelease: ReadonlySet<string> | undefined = stateful
    ? new Set(stateful.release)
    : undefined;
  const handles = new LruMap<{ endpoint: string; upstream: unknown; expiresAt: number }>();
  const isLearnedUnsupported = (endpoint: BuiltEndpoint, method: string): boolean => {
    const map = endpoint.learnedUnsupported;
    if (!map) return false;
    const until = map.peek(method);
    if (until === undefined) return false;
    if (until <= now()) {
      map.delete(method);
      return false;
    }
    return true;
  };
  const noteLearnedUnsupported = (endpoint: BuiltEndpoint, method: string): void => {
    const map = (endpoint.learnedUnsupported ??= new LruMap<number>());
    map.set(method, now() + LEARNED_UNSUPPORTED_TTL_MS);
    if (map.size > MAX_LEARNED_UNSUPPORTED) map.evict();
  };
  const supports = (endpoint: BuiltEndpoint, method: string): boolean =>
    endpoint.supports(method) && !isLearnedUnsupported(endpoint, method);
  const isStateful = (method: string): boolean => statefulAll !== undefined && statefulAll.has(method);
  const scoreConfig = resolveScoreConfig(options.score);
  if (policy.maxUnitsPerSecond !== undefined) {
    assertNonNegative(policy.maxUnitsPerSecond, "smart-rpc policy.maxUnitsPerSecond");
  }
  const failoverOf = policy.shouldFailover ?? shouldFailover;
  const benignMiss = policy.isBenignMiss ?? isBlockNotHeldError;
  const rateLimited = policy.isRateLimited ?? isRateLimitError;
  const restricted = policy.isRestriction ?? isProviderRestriction;
  const headSensitive = policy.isHeadSensitive ?? pinSupport!.isHeadSensitiveRead;
  const alreadyKnown = policy.isAlreadyKnown ?? isAlreadyKnownError;
  /**
   * Request shapes an endpoint's policy refused recently, by endpoint and shape, with when the memory ends. Such an
   * endpoint does not lead that shape again while another can, so one gateway rule costs one round trip a minute.
   */
  const restrictions = new Map<string, number>();
  /** Endpoints that refused this request's shape in the last {@link RESTRICTION_MEMORY_MS}. */
  const restrictedFor = (method: string, params: unknown): ReadonlySet<string> => {
    if (restrictions.size === 0) return NO_BAR;
    const shape = requestShape(method, params);
    const at = now();
    const ids = new Set<string>();
    for (const endpoint of built) {
      const key = `${endpoint.id}\u0000${shape}`;
      const until = restrictions.get(key);
      if (until === undefined) continue;
      if (until > at) ids.add(endpoint.id);
      else restrictions.delete(key);
    }
    return ids;
  };
  const noteRestriction = (id: string, method: string, params: unknown): void => {
    const key = `${id}\u0000${requestShape(method, params)}`;
    restrictions.delete(key);
    restrictions.set(key, now() + RESTRICTION_MEMORY_MS);
    if (restrictions.size > RESTRICTION_ENTRIES) restrictions.delete(restrictions.keys().next().value as string);
  };
  const listeners = new Set<(event: RpcEvent) => void>();
  let hasListeners = options.onEvent !== undefined;
  const emit = (event: RpcEvent): void => {
    try {
      options.onEvent?.(event);
    } catch {
      // A listener must not break routing.
    }
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        // Same for subscribers.
      }
    }
  };

  const byId = new Map(built.map((endpoint) => [endpoint.id, endpoint]));
  const quarantined = (id: string): boolean => byId.get(id)?.gate.mismatch !== undefined;
  let budgetMethod: string | undefined;
  const board = new Scoreboard(
    built.map((endpoint, index) => ({
      id: endpoint.id,
      url: endpoint.url,
      weight: endpoint.weight,
      weighting: endpoint.weighting,
      tier: endpoint.tier,
      transport: endpoint.transport,
      index,
      supports: (method: string): boolean => endpoint.gate.mismatch === undefined && supports(endpoint, method),
    })),
    {
      perMethod,
      coldStart,
      weighting,
      priority: options.priority,
      priorityMultipliers: options.priorityMultipliers,
      headLag: headLag.enabled,
      maxLag: headLag.maxLag,
      staleMs: headLag.staleMs,
      maxAhead: headLag.maxAhead,
      maxUnitsPerSecond,
      config: scoreConfig,
      now,
      ejected: (id: string): boolean => breaker.isOpen(id),
      spent: (id: string): boolean => !budgets.has(id, budgetMethod),
    },
  );
  const pickFromBoard = (
    method: string,
    exclude: ReadonlySet<string>,
    pickMode: "best" | "p2c",
    priority?: RpcPriority,
  ): RankedEndpoint | undefined =>
    withPinnedNow(() => {
      budgetMethod = method;
      try { return board.pick(method, exclude, pickMode, random, priority); }
      finally { budgetMethod = undefined; }
    });
  const pickUnsampledFromBoard = (method: string, exclude: ReadonlySet<string>): RankedEndpoint | undefined =>
    withPinnedNow(() => {
      budgetMethod = method;
      try { return board.pickUnsampled(method, exclude); }
      finally { budgetMethod = undefined; }
    });
  const warm = new WarmStart(board, {
    persistence: options.persist,
    endpoints: built.map((endpoint) => ({ id: endpoint.id, label: endpoint.snapshotLabel })),
    latencyCapMs: timeout,
    loadTimeoutMs: timeout,
    now,
    emit,
  });
  const servableEndpoint = (endpoint: BuiltEndpoint, method: string): boolean =>
    endpoint.gate.verified && endpoint.gate.mismatch === undefined && !breaker.isOpen(endpoint.id) &&
    endpoint.supports(method) && !isLearnedUnsupported(endpoint, method);
  const servable = (id: string, method: string): boolean => {
    const endpoint = byId.get(id);
    return endpoint !== undefined && servableEndpoint(endpoint, method);
  };
  const pin = headLag.enabled && pinSupport
    ? pinSupport.createPin(
        policy.pin ?? false,
        {
          forEachHead: (maxAgeMs, visit) => board.forEachHead(maxAgeMs, visit),
          maxLag: headLag.pinMaxLag,
          servable: (id: string, method: string): boolean => {
            const endpoint = byId.get(id);
            return endpoint !== undefined && endpoint.pinning && servableEndpoint(endpoint, method);
          },
        },
        policy.probeMethod,
      )
    : undefined;
  const coalesceWait = timeout + Math.min(timeout, INFLIGHT_GRACE_MS);
  const coalescer = new Coalescer(coalesceWait, now);
  const routeCacheRead = (
    method: string,
    params: unknown,
    originalParams: unknown,
    pinRequired: boolean,
    parent: AbortSignal | undefined,
    batchOperation: (() => Operation) | undefined,
    background: boolean,
    priority?: RpcPriority,
  ): Promise<{ result: unknown; block: number | undefined }> => {
    const original = pin?.pinTop(method, originalParams) ?? { params: originalParams, holders: undefined, block: undefined };
    if (pinRequired && original.block === undefined) return Promise.reject(new EndpointCapabilityError(method));
    const pinned = pin?.pinTop(method, params) ?? { params, holders: undefined, block: undefined };
    const sentParams = pinRequired ? params : pinned.params;
    const holders = pinRequired ? original.holders : pinned.holders;
    const block = pinRequired ? original.block : pinned.block;
    const barred = new Set(barredFrom(holders));
    const requestView = { method, params: sentParams };
    for (const endpoint of built) {
      if (endpoint.supportsRequest && !endpoint.supportsRequest(requestView)) barred.add(endpoint.id);
    }
    if (!built.some((endpoint) => !barred.has(endpoint.id) && supports(endpoint, method))) {
      return Promise.reject(new EndpointCapabilityError(method));
    }
    return sendShared(method, sentParams, parent, true, false, barred, batchOperation, background, priority).then(
      (result) => ({ result, block }),
    );
  };
  const cacheOption: PoolOptions["cache"] = !onDemand
    ? options.cache
    : options.cache === undefined
      ? { refreshInterval: false, hotKeys: 0 }
      : typeof options.cache === "object" && options.cache !== null
        ? { refreshInterval: false, hotKeys: 0, ...options.cache }
        : options.cache;
  const cacheConfig = resolveCache(cacheOption ?? (policy.cachePolicy ? true : false));
  const cache = cacheConfig.enabled && policy.cachePolicy
    ? new ReadCache(cacheConfig, policy.cachePolicy, {
        now,
        head: (method: string) => newestHead(method),
        held: (method: string) => heldHead(method),
        active: () => activity.active(),
        probe: () => probeBest(),
        probeMethod: policy.probeMethod,
        read: (method: string, params: unknown, readOptions) => routeCacheRead(
          method,
          params,
          readOptions?.originalParams ?? params,
          readOptions?.pinRequired ?? false,
          undefined,
          undefined,
          true,
        ),
        ready: (method: string): boolean => built.some((endpoint) =>
          endpoint.gate.mismatch === undefined && supports(endpoint, method) && !breaker.isOpen(endpoint.id) && spare(endpoint.id, method)),
        emit,
      })
    : undefined;

  const closeCircuit = (endpoint: RankedEndpoint, call: boolean): void => {
    if (!call && breaker.isOpen(endpoint.id)) return;
    if (breaker.success(endpoint.id, !call)) emit({ type: "restore", endpoint: endpoint.url });
  };

  /**
   * A rate-limited answer cools the endpoint down and cuts its request rate instead of striking its breaker or
   * its score. It is skipped like a spent budget meanwhile, and probes leave it alone.
   */
  const throttle = (endpoint: BuiltEndpoint, error: Error): void => {
    const asked = Math.max(retryAfterMs(error, now()), endpoint.retryAfter());
    const outcome = budgets.rateLimited(endpoint.id, asked);
    emit({ type: "throttle", endpoint: endpoint.url, cooldownMs: outcome.cooldownMs, rps: outcome.rps, error });
  };

  const openCircuit = (endpoint: RankedEndpoint, error: Error, call: boolean): void => {
    const asked = Math.max(retryAfterMs(error, now()), /* v8 ignore next -- @preserve every ranked endpoint is in byId */ byId.get(endpoint.id)?.retryAfter() ?? 0);
    const ejection = breaker.failure(endpoint.id, asked, !call);
    if (!ejection) return;
    emit({
      type: "eject",
      endpoint: endpoint.url,
      failures: ejection.failures,
      cooldownMs: ejection.cooldownMs,
      error,
    });
  };

  const identityParamsEmpty =
    policy.identityParams === undefined || (Array.isArray(policy.identityParams) && policy.identityParams.length === 0);
  let verifiedIdentityValue: unknown;
  let hasVerifiedIdentity = false;

  const checkChain = (endpoint: BuiltEndpoint, operation?: Operation, allowRefresh = false): Promise<Error | undefined> => {
    if (!verifyIdentity) return Promise.resolve(undefined);
    const gate = endpoint.gate;
    if (gate.mismatch) return Promise.resolve(gate.mismatch);
    // Probes re-check on identityRefreshMs. A user call keeps the last match so a low quota is not spent twice.
    if (gate.verified && (now() - gate.verifiedAt < identityRefreshMs || !allowRefresh)) return Promise.resolve(undefined);
    if (!endpoint.supports(policy.identityMethod)) return Promise.resolve(new EndpointCapabilityError(policy.identityMethod));
    let pending: Promise<Error | undefined>;
    try { pending = gate.pending ?? startCheck(endpoint, gate, operation); }
    catch (error: unknown) { return Promise.resolve(toError(error)); }
    // startCheck already clears gate.pending on either outcome, before this handler runs.
    return pending.catch((error: unknown): Error => toError(error));
  };

  const startCheck = (endpoint: BuiltEndpoint, gate: ChainGate, operation?: Operation): Promise<Error | undefined> => {
    operation?.check();
    /* v8 ignore next -- @preserve callers check the budget synchronously before starting a check */
    if (!budgets.take(endpoint.id, policy.identityMethod)) {
      return Promise.resolve(new BudgetExhaustedError([endpoint.id], budgets.refillMs([endpoint.id], policy.identityMethod)));
    }
    operation?.take();
    const started = now();
    // Identity checks are shared by concurrent callers. Only their own deadline,
    // not one caller's cancellation, aborts the upstream request.
    const controller = new AbortController();
    let identityCall: Promise<unknown>;
    try {
      identityCall = Promise.resolve(
        endpoint.call({ method: policy.identityMethod, params: policy.identityParams }, { signal: controller.signal }),
      );
    } catch (error: unknown) {
      identityCall = Promise.reject(error);
    }
    const pending = withDeadline(identityCall, timeout).then(
      (result): Error | undefined => {
        const reported = policy.parseIdentity(result);
        const equals = policy.identityEquals ?? Object.is;
        if (reported !== null && reported !== undefined && equals(reported, policy.expectedIdentity)) {
          const first = !gate.verified;
          gate.verified = true;
          gate.verifiedAt = now();
          verifiedIdentityValue = result;
          hasVerifiedIdentity = true;
          if (first) closeCircuit(endpoint, false);
          return undefined;
        }
        if (reported === null || reported === undefined) {
          if (gate.verified) return undefined;
          return new Error(`${endpoint.url} returned no chain identity.`);
        }
        gate.verified = false;
        gate.mismatch = new ChainMismatchError(endpoint.url, policy.expectedIdentity, reported);
        hasVerifiedIdentity = false;
        verifiedIdentityValue = undefined;
        cache?.invalidate();
        pin?.reset();
        lastBestHead = undefined;
        externalHead = undefined;
        emit({
          type: "quarantine",
          endpoint: endpoint.url,
          reported,
          expected: policy.expectedIdentity,
        });
        return gate.mismatch;
      },
    ).catch(
      (error: unknown): Error | undefined => {
        const wrapped = toError(error);
        const latencyMs = Math.max(0, now() - started);
        const limited = rateLimited(wrapped);
        const terminal = !limited && !failoverOf(wrapped);
        if (!limited) board.failure(endpoint.id, policy.identityMethod, latencyMs, false, timeout);
        emit({
          type: "error",
          endpoint: endpoint.url,
          method: policy.identityMethod,
          latencyMs,
          error: wrapped,
          terminal,
        });
        if (limited) throttle(endpoint, wrapped);
        else if (!terminal) openCircuit(endpoint, wrapped, false);
        // A refresh that cannot reach the endpoint keeps the last matching identity.
        // Only a reported disagreement quarantines it.
        return gate.verified ? undefined : wrapped;
      },
    ).finally(() => controller.abort(CALL_SETTLED));
    gate.pending = pending;
    // Both arms are handled here. `finally` alone would leave a second, unhandled rejection
    // when a policy hook throws while the check is failing.
    const clear = (): void => {
      /* v8 ignore else -- @preserve pending is only replaced while undefined */
      if (gate.pending === pending) gate.pending = undefined;
    };
    void pending.then(clear, clear);
    return pending;
  };

  const pickVerified = (
    method: string,
    exclude: Set<string>,
    mode: "best" | "p2c",
    parent: AbortSignal | undefined,
    errors: Error[],
    skipEjected: boolean,
    priority: RpcPriority,
  ): RankedEndpoint | undefined | Promise<boolean> => {
    const endpoint = pickFromBoard(method, exclude, mode, priority);
    if (!endpoint) {
      if (errors.length === 0) {
        for (const candidate of built) if (candidate.gate.mismatch) errors.push(candidate.gate.mismatch);
      }
      return undefined;
    }
    if (skipEjected && breaker.isOpen(endpoint.id)) return undefined;
    const target = byId.get(endpoint.id);
    if (!target || target.gate.verified || !budgets.has(endpoint.id, policy.identityMethod)) return endpoint;
    // A cold identity check costs a handshake and a round trip before the call even starts. When a verified,
    // funded endpoint can serve now, use it and verify this one in the background. No caller can use an
    // unverified endpoint's own tokens, so its last one may pay for the check; a token shared with provider
    // peers must stay spare. Otherwise a burst-1 endpoint would never be verified while any peer is.
    const unverified = new Set(exclude);
    for (let i = 0; i < built.length; i += 1) {
      const candidate = built[i]!;
      if (!candidate.gate.verified) unverified.add(candidate.id);
    }
    const ready = pickFromBoard(method, unverified, mode, priority);
    const operation = parent ? operations.get(parent) : /* v8 ignore next -- @preserve send always receives a registered signal */ undefined;
    if (ready && !breaker.isOpen(ready.id) && budgets.has(ready.id, method) && byId.get(ready.id)?.gate.verified === true) {
      // A background verification that starts here belongs to this operation. Reserve its lead read.
      if (operation && operation.remaining > 1 && (target.providerGroup === undefined || spare(endpoint.id, policy.identityMethod))) {
        void checkChain(target, operation);
      }
      return ready;
    }
    const primary = checkChain(target, operation);
    const backup = raceRivals > 0 || hedge.enabled ? pickColdBackup(method, exclude, target.id, priority, operation) : undefined;
    if (!backup) {
      return untilAborted(primary, parent).then((reason) => {
        if (!reason) return false;
        exclude.add(endpoint.id);
        errors.push(reason);
        return true;
      });
    }
    if (raceRivals === 0) {
      // Non-racing hedged mode (e.g. mode: "metered"): wait briefly before hedging cold-start verification
      // so healthy primaries pay one identity call while a blackholed primary still escapes promptly.
      const waitMs = boundedTimer(Math.min(hedge.minDelay, Math.floor(timeout / 4)));
      return untilAborted(
        new Promise<boolean>((resolve) => {
          let settled = false;
          let backupStarted = false;
          let primaryDone = false;
          let backupDone = false;
          const done = (value: boolean): void => {
            settled = true;
            clearTimeout(timer);
            parent?.removeEventListener("abort", stop);
            resolve(value);
          };
          const stop = (): void => {
            settled = true;
            clearTimeout(timer);
          };
          parent?.addEventListener("abort", stop, { once: true });
          const timer = setTimeout(() => {
            /* v8 ignore next -- @preserve settling clears the cold-verify timer first */
            if (settled) return;
            if (
              (/* v8 ignore next -- @preserve send always receives a registered signal */ operation?.remaining ?? 3) <= 2 ||
              !budgets.has(backup.id, policy.identityMethod) ||
              (backup.providerGroup !== undefined && !spare(backup.id, policy.identityMethod))
            ) {
              return;
            }
            backupStarted = true;
            void checkChain(backup, operation).then((reason) => {
              if (settled) return;
              if (!reason) {
                done(false);
                return;
              }
              exclude.add(backup.id);
              errors.push(reason);
              backupDone = true;
              if (primaryDone) done(true);
            });
          }, waitMs);
          unrefTimer(timer);
          void primary.then((reason) => {
            if (settled) return;
            if (!reason) {
              done(false);
              return;
            }
            exclude.add(endpoint.id);
            errors.push(reason);
            primaryDone = true;
            if (!backupStarted || backupDone) done(true);
          });
        }),
        parent,
      );
    }
    // When racing is enabled, verify the top-2 cold endpoints in parallel instead of serially.
    // Request 0 already verifies the rival in pickRivals(), so overlapping both checks costs zero
    // extra identity calls while cutting cold-start latency to min(primary, backup) and escaping a
    // stalled primary immediately.
    const secondary = checkChain(backup, operation);
    return untilAborted(
      new Promise<boolean>((resolve) => {
        let settled = false;
        let pending = 2;
        const handle = (id: string, reason: Error | undefined): void => {
          if (settled) return;
          if (!reason) {
            settled = true;
            resolve(false);
            return;
          }
          exclude.add(id);
          errors.push(reason);
          pending -= 1;
          if (pending === 0) {
            settled = true;
            resolve(true);
          }
        };
        void primary.then((reason) => handle(endpoint.id, reason));
        void secondary.then((reason) => handle(backup.id, reason));
      }),
      parent,
    );
  };

  const pickColdBackup = (
    method: string,
    exclude: ReadonlySet<string>,
    primaryId: string,
    priority: RpcPriority,
    operation: Operation | undefined,
  ): BuiltEndpoint | undefined => {
    if ((/* v8 ignore next -- @preserve send always receives a registered signal */ operation?.remaining ?? 3) <= 2) return undefined;
    const skip = new Set(exclude);
    skip.add(primaryId);
    const candidate = pickFromBoard(method, skip, "best", priority);
    if (!candidate || breaker.isOpen(candidate.id)) return undefined;
    const backup = byId.get(candidate.id);
    if (
      !backup ||
      backup.gate.verified ||
      !budgets.has(backup.id, policy.identityMethod) ||
      (backup.providerGroup !== undefined && !spare(backup.id, policy.identityMethod))
    ) {
      return undefined;
    }
    return backup;
  };

  const unitsPerMs = (maxUnitsPerSecond ?? DEFAULT_MAX_UNITS_PER_SECOND) / 1_000;
  const observedHeads = new Map<string, number>();
  const observedHashes = new Map<number, string>();
  let lastBestHead: number | undefined;
  let externalHead: { block: number; at: number } | undefined;
  const noteBlockIdentity = (result: unknown): void => {
    if (!result || typeof result !== "object" || !("number" in result) || !("hash" in result)) return;
    if (typeof result.hash !== "string" || result.hash.length === 0) return;
    const height = nonNegativeHead(policy.parseHead(result.number));
    if (height === null) return;
    const previousHash = observedHashes.get(height);
    const parent = "parentHash" in result && typeof result.parentHash === "string" ? result.parentHash : undefined;
    const parentHash = height > 0 ? observedHashes.get(height - 1) : undefined;
    const replaced = previousHash !== undefined && previousHash !== result.hash;
    const forwardReorg = parent !== undefined && parentHash !== undefined && parent !== parentHash;
    if (replaced || forwardReorg) {
      cache?.invalidate();
      pin?.reset();
      observedHashes.clear();
      lastBestHead = undefined;
      externalHead = undefined;
    }
    observedHashes.set(height, result.hash);
    if (observedHashes.size > 128) observedHashes.delete(observedHashes.keys().next().value as number);
  };
  const noteHead = (endpoint: BuiltEndpoint, method: string, result: unknown, params: unknown): void => {
    noteBlockIdentity(result);
    if (!headLag.enabled) return;
    const head = nonNegativeHead(
      method === policy.probeMethod
        ? policy.parseHead(result)
        : (policy.headFromResult?.(method, result, params) ?? null),
    );
    if (head === null) return;
    const previousHead = observedHeads.get(endpoint.id);
    if (previousHead !== undefined && head < previousHead) {
      cache?.invalidate();
      pin?.reset();
      lastBestHead = undefined;
      externalHead = undefined;
    }
    observedHeads.set(endpoint.id, head);
    const recorded = board.noteHead(endpoint.id, head);
    if (recorded.trusted && externalHead !== undefined && externalHead.block > recorded.best + headLag.maxAhead) {
      externalHead = undefined;
      lastBestHead = recorded.best;
    }
    if (hasListeners) {
      emit({
        type: "head",
        endpoint: endpoint.url,
        head,
        best: recorded.best,
        lag: recorded.lag,
        trusted: recorded.trusted,
      });
    }
    if ((recorded.trusted || lastBestHead === undefined) && recorded.best > (lastBestHead ?? -1)) {
      lastBestHead = recorded.best;
      cache?.headChanged();
    }
  };

  const start = (
    endpoint: RankedEndpoint,
    method: string,
    params: unknown,
    parent: AbortSignal | undefined,
    kind: "foreground" | "hedge" | "refresh" | "probe",
    verification?: Promise<Error | undefined>,
  ): Inflight => {
    const hedged = kind === "hedge";
    const sampleLatency = kind !== "probe";
    const trackInflight = kind === "foreground" || hedged;
    const operation = parent ? operations.get(parent) : undefined;
    operation?.check();
    if (!budgets.take(endpoint.id, method)) throw new BudgetExhaustedError([endpoint.id], budgets.refillMs([endpoint.id], method));
    operation?.take();
    const state = { ignore: false, timedOut: false, released: false };
    const controller = new AbortController();
    const target = byId.get(endpoint.id);
    /* v8 ignore next -- @preserve every ranked endpoint is in byId */
    if (!target) throw new Error(`Unknown RPC endpoint: ${endpoint.id}`);
    const end = trackInflight ? board.begin(endpoint.id, timeout + INFLIGHT_GRACE_MS) : noProgress;
    if (hasListeners) emit({ type: "request", endpoint: endpoint.url, method });
    const started = now();
    let unlink = noProgress;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failNow: (() => void) | undefined;
    const promise = new Promise<unknown>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        unlink();
        end();
      };
      const onSuccess = (result: unknown): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          const latencyMs = Math.max(0, now() - started);
          budgets.served(endpoint.id);
          board.success(endpoint.id, method, latencyMs, sampleLatency);
          noteHead(target, method, result, params);
          if (!state.released && hasListeners) emit({ type: "success", endpoint: endpoint.url, method, latencyMs, hedged });
          closeCircuit(endpoint, sampleLatency);
          resolve(result);
        } catch (error: unknown) {
          reject(error);
        }
      };
      const onFailure = (rawError: unknown): void => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          const latencyMs = Math.max(0, now() - started);
          const wrapped = state.timedOut && !state.ignore ? new TimeoutError(timeout) : toError(rawError);
          // The identity check owns accounting for a failed batch or a quarantined endpoint.
          if (verification && !target.gate.verified) {
            reject(wrapped);
            return;
          }
          const callerAbort = parent?.aborted === true || isAbortError(wrapped);
          if (!state.ignore && !callerAbort && isUnsupportedMethod(wrapped)) {
            noteLearnedUnsupported(target, method);
            emit({ type: "error", endpoint: endpoint.url, method, latencyMs, error: wrapped, terminal: false });
          } else if (!state.ignore && !callerAbort && target.supports(method) && benignMiss(wrapped)) {
            emit({ type: "error", endpoint: endpoint.url, method, latencyMs, error: wrapped, terminal: false });
          } else if (!state.ignore && !callerAbort && rateLimited(wrapped)) {
            // Over its rate, not unhealthy: no score or breaker strike, a cooldown and a lower rate instead.
            emit({ type: "error", endpoint: endpoint.url, method, latencyMs, error: wrapped, terminal: false });
            throttle(target, wrapped);
          } else if (
            !state.ignore && !callerAbort && target.supports(method) && method !== policy.probeMethod && restricted(wrapped)
          ) {
            // This endpoint's policy refused this request shape. It answered, so it is healthy; the call fails over.
            // A refused head probe is no shape rule ("Request blocked" for every request): it counts as a failure below.
            noteRestriction(endpoint.id, method, params);
            emit({ type: "error", endpoint: endpoint.url, method, latencyMs, error: wrapped, terminal: false });
            closeCircuit(endpoint, sampleLatency);
          } else if (!state.ignore && !callerAbort && target.supports(method)) {
            const terminal = !failoverOf(wrapped);
            if (terminal) board.success(endpoint.id, method, latencyMs, sampleLatency);
            else board.failure(endpoint.id, method, latencyMs, sampleLatency, timeout);
            emit({ type: "error", endpoint: endpoint.url, method, latencyMs, error: wrapped, terminal });
            if (terminal) closeCircuit(endpoint, sampleLatency);
            else openCircuit(endpoint, wrapped, sampleLatency);
          }
          reject(wrapped);
        } catch (error: unknown) {
          reject(error);
        }
      };
      failNow = (): void => onFailure(abortError(controller.signal));
      const abortFromParent = (reason: unknown): void => {
        controller.abort(reason);
        failNow!();
      };
      if (operation && parent === operation.signal) {
        unlink = operation.onAbort(abortFromParent);
      } else if (parent) {
        if (parent.aborted) {
          abortFromParent(parent.reason);
        } else {
          const onParentAbort = (): void => abortFromParent(parent.reason);
          parent.addEventListener("abort", onParentAbort, { once: true });
          unlink = () => parent.removeEventListener("abort", onParentAbort);
        }
      }
      if (settled) return;
      timer = setTimeout(() => {
        timer = undefined;
        state.timedOut = true;
        controller.abort(CALL_SETTLED);
        failNow!();
      }, timeout);
      unrefTimer(timer);
      try {
        const response = Promise.resolve(target.call({ method, params }, { signal: controller.signal }));
        if (verification) {
          // Both items were enqueued synchronously. Hold even an out-of-order answer behind the
          // chain gate before observing the head, recording liveness, or emitting a success.
          const afterCheck = (accept: (value: unknown) => void) => (value: unknown): void => {
            void verification.then((error) => error ? onFailure(error) : accept(value));
          };
          void response.then(afterCheck(onSuccess), afterCheck(onFailure));
        } else {
          void response.then(onSuccess, onFailure);
        }
      } catch (error: unknown) {
        onFailure(error);
      }
    });
    return {
      promise,
      cancelled: (): boolean => state.ignore,
      cancel(): void {
        state.ignore = true;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        controller.abort(CALL_SETTLED);
        failNow?.();
      },
      release(): void {
        /* v8 ignore next -- @preserve raceCalls releases each pending loser once; retained as an idempotence guard */
        if (state.ignore || state.released) return;
        state.released = true;
        // The caller no longer waits. Its cancellation or operation deadline must not abort this call now;
        // the attempt timer still bounds it. It also stops counting as queued work: the in-flight penalty
        // would otherwise push the next leads onto slower endpoints while discarded answers drain.
        unlink();
        end();
      },
    };
  };

  /**
   * Endpoints that should not lead this call, or none when no other endpoint could lead it now. An endpoint lagging
   * past `maxLag` does not lead a head read (a pinned read already bars endpoints that lack its block), and one that
   * refused this request shape in the last minute does not lead it again. The alternative must be verified, closed,
   * funded, and itself not avoided.
   */
  const avoidAsLead = (method: string, params: unknown, exclude: ReadonlySet<string>): ReadonlySet<string> => {
    if (restrictions.size === 0 && (!headLag.enabled || !board.anyLagging())) return NO_BAR;
    return withPinnedNow(() => {
      let head: boolean | undefined;
      const refused = restrictedFor(method, params);
      let avoid: Set<string> | undefined;
      let alternative = false;
      for (let i = 0; i < built.length; i += 1) {
        const endpoint = built[i]!;
        if (exclude.has(endpoint.id)) continue;
        const lagging = headLag.enabled && board.lagging(endpoint.id) && (head ??= headSensitive(method, params));
        if (lagging || refused.has(endpoint.id)) {
          (avoid ??= new Set()).add(endpoint.id);
        } else if (!alternative && servableEndpoint(endpoint, method) && budgets.has(endpoint.id, method)) {
          alternative = true;
        }
      }
      return avoid && alternative ? avoid : NO_BAR;
    });
  };

  const barredFrom = (holders: ReadonlySet<string> | undefined): ReadonlySet<string> =>
    holders === undefined ? NO_BAR : new Set(built.filter((endpoint) => !holders.has(endpoint.id)).map((endpoint) => endpoint.id));

  const spentPeers = (picked: RankedEndpoint, method: string, exclude: ReadonlySet<string>): string[] => {
    const open = breaker.isOpen(picked.id);
    return built
      .filter(
        (endpoint) =>
          !exclude.has(endpoint.id) &&
          !quarantined(endpoint.id) &&
          supports(endpoint, method) &&
          breaker.isOpen(endpoint.id) === open,
      )
      .map((endpoint) => endpoint.id);
  };

  const pickRivals = (
    method: string,
    exclude: Set<string>,
    priority: RpcPriority,
    verify: (endpoint: RankedEndpoint) => void,
  ): RankedEndpoint[] => {
    const rivals = pickRacers(raceRivals, exclude, {
      // The rival slot explores first: an endpoint with no latency sample is raced before a measured one,
      // so a fast endpoint listed late is learned instead of hiding behind the prior forever.
      next: (skip: ReadonlySet<string>): RankedEndpoint | undefined =>
        pickUnsampledFromBoard(method, skip) ?? pickFromBoard(method, skip, "best", priority),
      state: (endpoint: RankedEndpoint): "ready" | "unverified" | "unavailable" => {
        // The first answer wins a race, so a racer must be fresh as well as funded.
        if (breaker.isOpen(endpoint.id) || !spare(endpoint.id, method) || board.lagging(endpoint.id)) return "unavailable";
        return byId.get(endpoint.id)?.gate.verified === false ? "unverified" : "ready";
      },
      verify,
    });
    for (const rival of rivals) exclude.add(rival.id);
    return rivals;
  };

  const dispatch = (
    endpoint: RankedEndpoint,
    method: string,
    params: unknown,
    parent: AbortSignal | undefined,
    idempotent: boolean,
    exclude: Set<string>,
    errors: Error[],
    race: boolean,
    priority: RpcPriority,
    background = false,
  ): Promise<unknown> => {
    const operation = parent ? operations.get(parent) : /* v8 ignore next -- @preserve send always receives a registered signal */ undefined;
    // Reserve the foreground request before speculative identity checks can spend
    // the last provider token shared by its URLs.
    const lead = start(endpoint, method, params, parent, background ? "refresh" : "foreground");
    let primary: Inflight = lead;
    if (race && operation && operation.remaining > 0) {
      const raced = hasListeners ? [endpoint.url] : undefined;
      let slots = raceRivals;
      let late: LateRacer[] | undefined;
      const rivals = pickRivals(method, exclude, priority, (candidate) => {
        const target = byId.get(candidate.id)!;
        // Reuse verification already started by pickVerified, even with just one attempt left.
        if (!target.gate.pending && (operation.remaining < 2 || !spare(target.id, policy.identityMethod))) return;
        const ready = checkChain(target, operation);
        (late ??= []).push({
          ready,
          start: () => {
            // A hedge may have claimed this endpoint or another batch item may have spent the budget.
            if (slots === 0 || closed || parent?.aborted || operation.remaining === 0 || exclude.has(target.id) ||
                !servableEndpoint(target, method) || !spare(target.id, method) || board.lagging(target.id)) return;
            exclude.add(target.id);
            const call = start(candidate, method, params, parent, "foreground");
            slots -= 1;
            if (raced) {
              raced.push(candidate.url);
              emit({ type: "race", endpoints: [...raced], method });
            }
            return call;
          },
        });
      });
      const started = [lead];
      for (const rival of rivals) {
        if (!spare(rival.id, method) || operation.remaining === 0) continue;
        started.push(start(rival, method, params, parent, "foreground"));
        slots -= 1;
        raced?.push(rival.url);
      }
      // Keep every pending check eligible. The first checks to succeed fill the remaining slots.
      const waiting = slots > 0 ? late : undefined;
      if (started.length > 1 || waiting) {
        if (raced && started.length > 1) emit({ type: "race", endpoints: waiting ? [...raced] : raced, method });
        primary = raceCalls(
          started,
          (error) => (!failoverOf(error) && !isUnsupportedMethod(error)) || options.shouldThrow?.(error) === true,
          (lost) => errors.push(...lost),
          waiting,
        );
      }
    }
    if (!hedge.enabled || !idempotent) return primary.promise;
    const wait = board.hedgeDelay(endpoint.id, method, hedge.minDelay, hedge.multiplier);
    return raceHedge(primary, wait, (active) => {
      const next = pickFromBoard(method, exclude, "best", priority);
      if ((/* v8 ignore next -- @preserve send always receives a registered signal */ operation?.remaining ?? 1) === 0 || !next || breaker.isOpen(next.id) || !spare(next.id, method) || board.lagging(next.id)) {
        return undefined;
      }
      exclude.add(next.id);
      const launch = (): Inflight => {
        emit({ type: "hedge", endpoint: next.url, method });
        return start(next, method, params, parent, "hedge");
      };
      const target = byId.get(next.id);
      if (!target || target.gate.verified) return launch();
      return untilAborted(checkChain(target, operation), parent).then(
        (reason) =>
          reason || !active() || breaker.isOpen(next.id) || target.gate.mismatch !== undefined || !supports(target, method) || !spare(next.id, method)
            ? undefined
            : launch(),
        () => undefined,
      );
    });
  };

  const send = async (
    method: string,
    params: unknown,
    parent: AbortSignal | undefined,
    idempotent: boolean,
    rebroadcast: boolean,
    barred: ReadonlySet<string>,
    progress: (waitMs?: number) => void = noProgress,
    background = false,
    priority: RpcPriority = board.priority(),
  ): Promise<unknown> => {
    const pause = (ms: number): Promise<void> => {
      progress(ms);
      return delay(ms, parent);
    };
    if (background) {
      // Background refreshes use spare capacity only. They never queue for a refill behind caller traffic.
      const spent = built.filter((endpoint) => !barred.has(endpoint.id) && supports(endpoint, method) && !spare(endpoint.id, method));
      if (spent.length > 0) {
        const allowed = new Set(barred);
        for (const endpoint of spent) allowed.add(endpoint.id);
        if (built.every((endpoint) => allowed.has(endpoint.id) || !supports(endpoint, method))) {
          const ids = spent.map((endpoint) => endpoint.id);
          throw new BudgetExhaustedError(ids, budgets.refillMs(ids, method));
        }
        barred = allowed;
      }
    }
    const exclude = new Set<string>(barred);
    // Endpoints that should not lead this call while a fresh, verified, funded endpoint can: those lagging past
    // maxLag, for a read that answers from the head, and those whose policy refused this request shape recently.
    // They stay available as fallbacks once the first attempt has failed.
    const avoided = avoidAsLead(method, params, exclude);
    for (const id of avoided) exclude.add(id);
    /** `exclude.size` while no endpoint has been tried yet in this round. */
    let untried = exclude.size;
    const errors: Error[] = [];
    const retries = idempotent || rebroadcast;
    const racing = idempotent && raceRivals > 0 && !background;
    const attempts = retries ? retryCount + 1 : 1;
    let previous: RankedEndpoint | undefined;
    let round = 0;
    let ejectionWaitMs = 0;
    const effectiveRouting = options.routing ?? (priority === "high" ? "best" : "p2c");
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (parent?.aborted) throw abortError(parent);
      /* v8 ignore else -- @preserve send always receives a registered signal */
      if (parent) operations.get(parent)?.check();
      let wait = attempt > 0 ? retryDelay : 0;
      let mode: "best" | "p2c" = attempt === 0 && !racing ? effectiveRouting : "best";
      let allowEjected = false;
      let newRound = false;
      let exhausted: BudgetExhaustedError | undefined;
      let endpoint: RankedEndpoint | undefined;
      for (;;) {
        const picked = pickVerified(method, exclude, mode, parent, errors, !allowEjected, priority);
        if (picked instanceof Promise) {
          progress();
          if (await picked) allowEjected = false;
          continue;
        }
        if (picked && wait > 0) {
          await pause(wait);
          wait = 0;
          continue;
        }
        const pickedTarget = picked ? byId.get(picked.id) : undefined;
        const neededMethod = pickedTarget && !pickedTarget.gate.verified ? policy.identityMethod : method;
        if (picked && budgets.has(picked.id, neededMethod)) {
          if (pickedTarget && !pickedTarget.gate.verified) {
            progress();
            const reason = await untilAborted(checkChain(pickedTarget, parent ? operations.get(parent) : /* v8 ignore next -- @preserve send always receives a registered signal */ undefined), parent);
            if (reason) {
              exclude.add(picked.id);
              errors.push(reason);
            }
            continue;
          }
          endpoint = picked;
          break;
        }
        if (picked) {
          const spent = spentPeers(picked, method, exclude);
          const refillMs = Math.max(1, budgets.refillMs(spent, neededMethod));
          if (!background && ejectionWaitMs + refillMs <= MAX_RETRY_BACKOFF_MS) {
            ejectionWaitMs += refillMs;
            await pause(refillMs);
            continue;
          }
          exhausted = new BudgetExhaustedError(spent, refillMs);
          if (exclude.size === untried || newRound) break;
        }
        if (attempt === 0 && !allowEjected && !newRound && errors.length === 0 && exclude.size === untried) {
          allowEjected = true;
          continue;
        }
        if (exclude.size > untried && !newRound) {
          exclude.clear();
          for (const id of barred) exclude.add(id);
          // An endpoint that refused this request shape would refuse it again.
          for (const id of restrictedFor(method, params)) exclude.add(id);
          untried = exclude.size;
          const candidate = pickFromBoard(method, exclude, "best", priority);
          if (!candidate || ejectionWaitMs + breaker.remaining(candidate.id) > MAX_RETRY_BACKOFF_MS) break;
          await pause(backoffMs(round, retryBackoff, random));
          round += 1;
          wait = 0;
          mode = "best";
          newRound = true;
          continue;
        }
        const candidate = pickFromBoard(method, exclude, "best", priority);
        const leftMs = candidate ? breaker.remaining(candidate.id) : 0;
        if (leftMs <= 0 || ejectionWaitMs + leftMs > MAX_RETRY_BACKOFF_MS) break;
        ejectionWaitMs += leftMs;
        await pause(leftMs);
      }
      if (!endpoint) {
        if (exhausted) errors.push(exhausted);
        break;
      }
      if (
        attempt === 0 &&
        hasVerifiedIdentity &&
        cache !== undefined &&
        identityParamsEmpty &&
        method === policy.identityMethod &&
        (params === undefined || (Array.isArray(params) && params.length === 0))
      ) {
        return verifiedIdentityValue;
      }
      exclude.add(endpoint.id);
      if (previous && previous.id !== endpoint.id) {
        emit({ type: "failover", from: previous.url, to: endpoint.url, method });
      }
      progress();
      try {
        const result = await dispatch(
          endpoint,
          method,
          params,
          parent,
          idempotent && !background,
          exclude,
          errors,
          attempt === 0 && racing,
          priority,
          background,
        );
        if (stateful?.create.includes(method) && typeof result === "string") {
          const handle = generateOpaqueHandle();
          handles.set(handle, { endpoint: endpoint.id, upstream: result, expiresAt: now() + STATEFUL_HANDLE_IDLE_TTL_MS });
          if (handles.size > MAX_STATEFUL_HANDLES) handles.evict();
          return handle;
        }
        return result;
      } catch (error: unknown) {
        const wrapped = toError(error);
        errors.push(wrapped);
        if (rebroadcast && attempt > 0 && alreadyKnown(wrapped)) {
          const hash = policy.rebroadcastResult?.(method, params);
          if (hash !== undefined) return hash;
        }
        const stop = parent?.aborted === true || wrapped instanceof OperationBudgetExceededError || !retries ||
          (!failoverOf(wrapped) && !isUnsupportedMethod(wrapped)) || options.shouldThrow?.(wrapped) === true;
        if (stop) throw wrapped;
        previous = endpoint;
        // Avoided endpoints only lose the lead. The failover may use them.
        if (attempt === 0 && avoided.size > 0) {
          const refused = restrictedFor(method, params);
          for (const id of avoided) if (!refused.has(id) && exclude.delete(id)) untried -= 1;
        }
      }
    }
    if (errors.length === 1) {
      const only = errors[0];
      /* v8 ignore else -- @preserve a single collected error is always defined */
      if (only) throw only;
    }
    throw new AllEndpointsFailedError(errors);
  };

  /**
   * Errors from shared runs that ended for the starter's reasons (its operation ran out of time or attempts, or
   * a background refresh had no spare budget), so a joiner retries under its own.
   */
  const endedRuns = new WeakSet<object>();
  const sendShared = (
    method: string,
    params: unknown,
    signal: AbortSignal | undefined,
    idempotent: boolean,
    rebroadcast: boolean,
    barred: ReadonlySet<string>,
    getBatchOperation?: () => Operation,
    background = false,
    priority?: RpcPriority,
    precomputedBaseKey?: string,
  ): Promise<unknown> => {
    // The coalescer runs the closure of whichever caller started the shared request.
    let ranHere = false;
    const run = async (caller: AbortSignal | undefined, progress = noProgress): Promise<unknown> => {
      ranHere = true;
      const batchOperation = getBatchOperation?.();
      const operation = batchOperation ?? new Operation(options.operationBudget, timeout, caller);
      const signal = batchOperation && caller ? AbortSignal.any([operation.signal, caller]) : operation.signal;
      operations.set(signal, operation);
      try {
        const result = await send(method, params, signal, idempotent, rebroadcast, barred, progress, background, priority);
        if (cache && key !== undefined && coalescer.waiting(key) > 1) cache.answered(result);
        return result;
      }
      catch (error) {
        // The starter's own deadline or attempt ceiling ended this run, not the request itself. Likewise a
        // background refresh, which spends spare tokens only, refused for budget: a caller may wait for a refill.
        if (
          typeof error === "object" && error !== null &&
          ((operation.signal.aborted && caller?.aborted !== true) || operation.remaining === 0 ||
            (background && error instanceof BudgetExhaustedError))
        ) {
          endedRuns.add(error);
        }
        throw error;
      }
      finally { if (!batchOperation) operation.close(); }
    };
    const share = (options.coalesce ?? true) && isCoalescableMethod(method, idempotent, policy.uncoalescedMethods);
    const baseKey = share ? (precomputedBaseKey ?? coalesceKey(method, params)) : undefined;
    // Two calls can have identical params while barring different endpoints (for example, per-request capability
    // filters or pinning) or routing at different priorities. Sharing across those would route one caller by
    // another's rules. A background refresh is shared on purpose; see `endedRuns` for its budget refusals.
    const routed = priority ?? board.priority();
    const flavor = routed === "normal" ? "" : `\u0001${routed}`;
    const key = baseKey === undefined
      ? undefined
      : barred.size === 0
        ? baseKey + flavor
        : `${baseKey}\u0000${[...barred].sort().join("\u0000")}${flavor}`;
    if (key === undefined) return run(signal);
    return coalescer.request(
      key,
      signal,
      (sharedSignal, progress) => run(sharedSignal, progress),
      () => { if (hasListeners) emit({ type: "coalesce", method }); },
    ).catch((error: unknown) => {
      // A joiner keeps its own deadline and attempt ceiling. When the run it joined ended because the
      // starter's operation (often another batch's) ran out, it runs once more under its own.
      // WeakSet.has is false for a non-object reason.
      if (ranHere || !endedRuns.has(error as object)) throw error;
      // An aborted caller's own run rejects with its abort before any upstream call.
      return run(signal);
    });
  };

  const probeCall = (useBlockHash: boolean): { method: string; params: unknown } =>
    useBlockHash
      ? { method: "eth_getBlockByNumber", params: ["latest", false] }
      : { method: policy.probeMethod, params: policy.probeParams };

  const hashProbeIds = (): ReadonlySet<string> | undefined => {
    if (!policy.blockHashProbe || policy.blockHashProbeTop === undefined) return undefined;
    const top = policy.blockHashProbeTop;
    if (top === 0) return NO_BAR;
    const ranked = board
      .snapshot(policy.probeMethod)
      .filter((entry) => !quarantined(entry.id) && !breaker.isOpen(entry.id))
      .sort((left, right) => left.score - right.score);
    return new Set(ranked.slice(0, top).map((entry) => entry.id));
  };

  let closed = false;
  let probing: Promise<void> | undefined;
  let lastProbeAt = Number.NEGATIVE_INFINITY;
  const runProbe = (reserveToken: boolean): Promise<void> => {
    if (closed) return Promise.resolve();
    if (probing) return probing;
    lastProbeAt = now();
    // Background maintenance leaves one token for a foreground call. This matters
    // for low-quota public RPCs whose refill is slower than the probe interval.
    const funded = (id: string, method: string): boolean => budgets.has(id, method, reserveToken ? 1 : 0);
    const hashTargets = hashProbeIds();
    const pending = built.map(async (endpoint) => {
      const useBlockHash = policy.blockHashProbe === true && (hashTargets === undefined || hashTargets.has(endpoint.id));
      const probe = probeCall(useBlockHash);
      if (breaker.isOpen(endpoint.id) || !endpoint.supports(probe.method) || !funded(endpoint.id, probe.method)) return;
      // Skip redundant background head probes when foreground traffic or a cache tick just updated this endpoint's head.
      if (reserveToken && probeEvery > 0 && endpoint.gate.verified && now() - endpoint.gate.verifiedAt < identityRefreshMs) {
        const ageMs = board.headAgeMs(endpoint.id);
        if (ageMs !== undefined && ageMs < probeEvery / 2) return;
      }
      // An identity re-check runs only when the probe it precedes stays funded too.
      const refreshBudget = budgets.has(endpoint.id, probe.method, reserveToken ? 1 : 0, policy.identityMethod);
      const cold = !endpoint.gate.verified && !endpoint.gate.pending;
      const check = checkChain(endpoint, undefined, refreshBudget);
      // Check again after charging identity. A burst of one cannot pay for a second RPC item.
      const pair = cold && endpoint.batchProbe && endpoint.gate.pending && policy.isSafeMethod(probe.method)
        && funded(endpoint.id, probe.method);
      if (!pair && await check) return;
      if (!funded(endpoint.id, probe.method)) return;
      await start(endpoint, probe.method, probe.params, undefined, "probe", pair ? check : undefined).promise.then(
        () => undefined,
        () => undefined,
      );
    });
    const done = Promise.allSettled(pending).then(() => undefined);
    probing = done;
    void done.finally(() => {
      /* v8 ignore else -- @preserve probing is only assigned while undefined */
      if (probing === done) probing = undefined;
    });
    return done;
  };
  const probe = (): Promise<void> => runProbe(false);

  const warmup = async (warmupOptions?: WarmupOptions): Promise<void> => {
    if (closed) return;
    const maxEndpoints = warmupOptions?.maxEndpoints ?? built.length;
    if (!Number.isSafeInteger(maxEndpoints) || maxEndpoints < 0) {
      throw new Error(`smart-rpc warmup.maxEndpoints must be a non-negative safe integer, got ${String(maxEndpoints)}.`);
    }
    const waitFor = warmupOptions?.waitFor ?? "all";
    if (waitFor !== "first" && waitFor !== "all") {
      throw new Error('smart-rpc warmup.waitFor must be "first" or "all".');
    }
    if (waitFor === "first" && built.some((endpoint) =>
      endpoint.gate.verified && !breaker.isOpen(endpoint.id) && budgets.has(endpoint.id))) return;
    const candidates: BuiltEndpoint[] = [];
    for (const endpoint of built) {
      if (candidates.length >= maxEndpoints) break;
      const gate = endpoint.gate;
      if (
        gate.verified ||
        gate.mismatch !== undefined ||
        breaker.isOpen(endpoint.id) ||
        !endpoint.supports(policy.identityMethod) ||
        (!gate.pending && !budgets.has(endpoint.id, policy.identityMethod))
      ) {
        continue;
      }
      candidates.push(endpoint);
    }
    const checks = candidates.map((endpoint) => checkChain(endpoint));
    if (waitFor === "first") {
      // checkChain fulfills with an Error on failure. Only a match may win, and the remaining
      // shared checks stay alive for other callers. Warmup is best effort even if all checks fail.
      await Promise.any(checks.map(async (check) => {
        const error = await check;
        if (error) throw error;
      })).catch(() => undefined);
    } else {
      await Promise.allSettled(checks);
    }
  };

  /** One head sample from the best verified, closed, funded endpoint for cache ticks. */
  const probeBest = async (): Promise<void> => {
    /* v8 ignore next -- @preserve a closed cache never asks for a probe */
    if (closed) return;
    const probe = probeCall(policy.blockHashProbe === true && policy.blockHashProbeTop !== 0);
    const picked = pickFromBoard(probe.method, NO_BAR, "best");
    // A cache head tick is background work: it may run only when a token remains for a caller.
    if (!picked || breaker.isOpen(picked.id) || !spare(picked.id, probe.method)) return;
    const target = byId.get(picked.id);
    /* v8 ignore next -- @preserve the pick already filtered on the probe method */
    if (target?.supports(probe.method) !== true) return;
    const reason = await checkChain(target, undefined, true);
    if (reason || closed || breaker.isOpen(picked.id) || !spare(picked.id, probe.method)) return;
    await start(picked, probe.method, probe.params, undefined, "probe").promise.then(
      () => undefined,
      () => undefined,
    );
  };

  const probeEvery =
    headLag.enabled && headLag.probeInterval !== false && headLag.probeInterval > 0 ? headLag.probeInterval : 0;
  let probeTimer: ReturnType<typeof setInterval> | undefined;
  let lastRequestAt = 0;
  const activity = new Activity(options.isActive);
  const stopProbes = (): void => {
    if (probeTimer === undefined) return;
    clearInterval(probeTimer);
    probeTimer = undefined;
    activity.unwatch();
  };
  const probeTick = (): void => {
    const idle = headLag.probeIdleTimeout;
    if (idle !== false && now() - lastRequestAt >= idle) {
      stopProbes();
      return;
    }
    if (!activity.active()) return;
    void runProbe(true);
  };
  const probeOnVisible = (): void => {
    if (probing !== undefined || now() - lastProbeAt < probeEvery) return;
    probeTick();
  };
  const touch = (): void => {
    lastRequestAt = now();
    if (probeEvery === 0 || probeTimer !== undefined) return;
    probeTimer = setInterval(probeTick, probeEvery);
    unrefTimer(probeTimer);
    activity.watch(probeOnVisible);
  };

  const newestHead = (method: string): { block: number; ageMs: number; external?: boolean } | undefined => {
    const peerBest = headLag.enabled ? board.newestHead((id) => servable(id, method)) : undefined;
    if (externalHead !== undefined) {
      const ageMs = Math.max(0, now() - externalHead.at);
      if (ageMs <= headLag.staleMs) {
        if (!peerBest) return { block: externalHead.block, ageMs, external: true };
        if (
          externalHead.block > peerBest.block &&
          externalHead.block <= peerBest.block + peerBest.ageMs * unitsPerMs + headLag.maxAhead
        ) {
          return { block: externalHead.block, ageMs };
        }
      }
    }
    return peerBest;
  };

  const observeHead = (head: ObservedHead): void => {
    if (closed) throw new TransportClosedError();
    if (typeof head !== "object" || head === null || !Number.isSafeInteger(head.number) || head.number < 0) return;
    const currentTime = now();
    const peerBest = headLag.enabled ? board.newestHead(() => true) : undefined;
    if (peerBest !== undefined && head.number > peerBest.block + peerBest.ageMs * unitsPerMs + headLag.maxAhead) {
      return;
    }
    if (externalHead !== undefined) {
      const elapsed = Math.max(0, currentTime - externalHead.at);
      if (elapsed <= headLag.staleMs && head.number > externalHead.block + elapsed * unitsPerMs + headLag.maxAhead) {
        return;
      }
    }
    const hex = toHexQuantity(head.number);
    if (head.hash !== undefined) {
      noteBlockIdentity({ number: hex, hash: head.hash, parentHash: head.parentHash });
    }
    if (externalHead !== undefined && head.number < externalHead.block) {
      cache?.invalidate();
      pin?.reset();
      observedHashes.clear();
      lastBestHead = undefined;
    }
    externalHead = { block: head.number, at: currentTime };
    if (pin?.answersBlockNumber && peerBest !== undefined) pin.observe(hex);
    if (head.number > (lastBestHead ?? -1)) {
      lastBestHead = head.number;
      cache?.headChanged();
    }
  };

  const heldHead = (method: string): number | undefined => board.heldHead((id) => servable(id, method));

  const executeMiss = async (
    method: string,
    params: unknown,
    signal: AbortSignal | undefined,
    idempotent: boolean,
    rebroadcast: boolean,
    callPriority: RpcPriority,
    owner: { endpoint: string; upstream: unknown } | undefined,
    handle: string | undefined,
    cached: Exclude<ReturnType<ReadCache["lookup"]>, { hit: true }>,
    getBatchOperation: (() => Operation) | undefined,
  ): Promise<unknown> => {
    if (cached && cached.fetch) {
      const fetch = cached.fetch;
      try {
        const read = await routeCacheRead(
          method,
          fetch.params,
          fetch.originalParams,
          fetch.pinRequired,
          signal,
          getBatchOperation,
          false,
          callPriority,
        );
        if (signal?.aborted) throw abortError(signal);
        const batchOp = getBatchOperation?.();
        if (batchOp?.signal.aborted) throw abortError(batchOp.signal);
        const completed = fetch.complete(read.result);
        if (completed !== undefined) return completed;
      } catch (error: unknown) {
        const wrapped = toError(error);
        const batchOp = getBatchOperation?.();
        if (
          !fetch.pinRequired || signal?.aborted || batchOp?.signal.aborted || isAbortError(wrapped) ||
          wrapped instanceof OperationBudgetExceededError || wrapped instanceof TransportClosedError
        ) {
          throw wrapped;
        }
        // Only a latest-derived miss has a distinct, unchanged original query to use as its fallback.
      }
    }
    const pinned = cached && cached.fetch
      ? { params, holders: undefined, block: undefined }
      : (pin?.pin(method, params, idempotent) ?? { params, holders: undefined, block: undefined });
    const holders = pinned.holders;
    const requestView = { method, params: pinned.params };
    let barred: Set<string> | undefined;
    let capable = false;
    for (let i = 0; i < built.length; i += 1) {
      const endpoint = built[i]!;
      if (
        (holders !== undefined && !holders.has(endpoint.id)) ||
        (owner && owner.endpoint !== endpoint.id) ||
        (endpoint.supportsRequest !== undefined && !endpoint.supportsRequest(requestView))
      ) {
        (barred ??= new Set()).add(endpoint.id);
      } else if (!capable && supports(endpoint, method)) {
        capable = true;
      }
    }
    if (!capable) throw new EndpointCapabilityError(method);
    const precomputedKey = cached && !cached.hit && pinned.params === params ? cached.coalesceKey : undefined;
    const result = await sendShared(method, pinned.params, signal, idempotent, rebroadcast, barred ?? NO_BAR, getBatchOperation, false, callPriority, precomputedKey);
    if (handle && statefulRelease !== undefined && statefulRelease.has(method) && result === true) handles.delete(handle);
    if (!cached) {
      return method === policy.probeMethod && pin?.answersBlockNumber ? pin.observe(result) : result;
    }
    cached.fill(result, pinned.block);
    return method === policy.probeMethod && pin?.answersBlockNumber ? pin.observe(result) : result;
  };

  const executeReady = (
    request: RpcRequest,
    callPriority: RpcPriority,
    getBatchOperation?: () => Operation,
  ): Promise<unknown> => {
    try {
      if (closed) throw new TransportClosedError();
      const method = request.method;
      const idempotent = !isStateful(method) && policy.isSafeMethod(method);
      const rebroadcast = policy.isRebroadcastMethod?.(method) ?? false;
      let params = request.params;
      let owner: { endpoint: string; upstream: unknown } | undefined;
      let handle: string | undefined;
      if (statefulUseOrRelease !== undefined && statefulUseOrRelease.has(method)) {
        handle = Array.isArray(params) && typeof params[0] === "string" ? params[0] : undefined;
        const entry = handle === undefined ? undefined : handles.use(handle);
        if (entry && entry.expiresAt <= now()) {
          handles.delete(handle!);
        } else if (entry) {
          entry.expiresAt = now() + STATEFUL_HANDLE_IDLE_TTL_MS;
          owner = entry;
        }
        if (!owner || !Array.isArray(params)) throw new Error("Unknown or expired RPC stateful handle.");
        params = [owner.upstream, ...params.slice(1)];
      }
      const signal = request.signal;
      if (signal?.aborted) throw abortError(signal);
      if (method === "eth_blockNumber" && method === policy.probeMethod && idempotent && (pin?.answersBlockNumber || cache || externalHead !== undefined)) {
        const pinned = pin?.blockNumber();
        if (pinned !== undefined) return Promise.resolve(pinned);
        const local = cache?.blockNumber() ?? (
          externalHead !== undefined && Math.max(0, now() - externalHead.at) <= cacheConfig.maxAgeMs
            ? toHexQuantity(externalHead.block)
            : undefined
        );
        if (local !== undefined) return Promise.resolve(local);
        const upstream = sendShared(method, params, signal, idempotent, rebroadcast, NO_BAR, getBatchOperation, false, callPriority);
        return pin?.answersBlockNumber ? upstream.then((value) => pin.observe(value)) : upstream;
      }
      const cached = cache?.lookup(method, params, idempotent, newestHead);
      if (cached?.hit) {
        if (hasListeners) emit({ type: "cache", method, outcome: "hit", stale: cached.stale });
        return Promise.resolve(cached.result);
      }
      if (cached && hasListeners) emit({ type: "cache", method, outcome: "miss", stale: null });
      return executeMiss(method, params, signal, idempotent, rebroadcast, callPriority, owner, handle, cached, getBatchOperation);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  };

  const execute = (request: RpcRequest, getBatchOperation?: () => Operation): Promise<unknown> => {
    try {
      if (closed) throw new TransportClosedError();
      if (typeof request !== "object" || request === null) {
        throw new Error("smart-rpc request must be an object.");
      }
      if (typeof request.method !== "string") {
        throw new Error("smart-rpc request.method must be a string.");
      }
      if (request.chainId !== undefined && !policy.chainIds.includes(request.chainId)) {
        throw new UnknownChainError(request.chainId);
      }
      const callPriority = request.priority === undefined
        ? board.priority()
        : validatePriority(request.priority, "smart-rpc request.priority");
      touch();
      cache?.touch();
      const warming = warm.touch();
      if (warming) return warming.then(() => executeReady(request, callPriority, getBatchOperation));
      return executeReady(request, callPriority, getBatchOperation);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  };

  const pool: RpcPool = {
    chainIds: policy.chainIds,
    endpoints: built.map((endpoint) => ({ id: endpoint.id, url: endpoint.url, weight: endpoint.weight })),
    onEvent(listener: (event: RpcEvent) => void): () => void {
      listeners.add(listener);
      hasListeners = true;
      return () => {
        listeners.delete(listener);
        hasListeners = options.onEvent !== undefined || listeners.size > 0;
      };
    },
    snapshot: (method = policy.probeMethod, priority?: RpcPriority): readonly EndpointSnapshot[] =>
      board.snapshot(method, priority === undefined ? undefined : validatePriority(priority, "smart-rpc snapshot priority")).map((entry) => ({
        ...entry,
        quarantined: quarantined(entry.id),
        ejected: breaker.isOpen(entry.id),
        tokens: budgets.remaining(entry.id),
        throttledMs: budgets.heldMs(entry.id),
      })),
    priority: (): RpcPriority => board.priority(),
    setPriority(next: RpcPriority): void {
      if (closed) throw new TransportClosedError();
      const previous = board.setPriority(next);
      if (previous !== next) emit({ type: "priority", previous, priority: next });
    },
    scores: (): ScoreSnapshot => warm.scores(),
    restoreScores: (snapshot: unknown): boolean => warm.restore(snapshot),
    probe,
    warmup,
    observeHead,
    cacheStats: (): CacheStats => cache?.stats() ?? { hits: 0, misses: 0, refreshes: 0, entries: 0, bytes: 0, hotKeys: 0 },
    close(): void {
      if (closed) return;
      closed = true;
      stopProbes();
      cache?.close();
      warm.close();
      handles.clear();
      for (const endpoint of built) endpoint.close?.();
    },
    request: (request: RpcRequest): Promise<unknown> => execute(request),
    async requestBatch(requests: readonly RpcRequest[]): Promise<PromiseSettledResult<unknown>[]> {
      if (!Array.isArray(requests)) {
        throw new Error("smart-rpc requestBatch requires an array of requests.");
      }
      let operation: Operation | undefined;
      const getOperation = (): Operation => (operation ??= new Operation(options.operationBudget, timeout));
      try { return await Promise.allSettled(requests.map((request) => execute(request, getOperation))); }
      finally { operation?.close(); }
    }
  };
  return pool;
}

function resolveHeadLag(value: boolean | HeadLagOptions | undefined, blockTimeMs: number | undefined): ResolvedHeadLag {
  if (value === false) {
    return {
      enabled: false,
      maxLag: DEFAULT_MAX_LAG,
      pinMaxLag: DEFAULT_MAX_LAG,
      probeInterval: false,
      probeIdleTimeout: DEFAULT_PROBE_IDLE_MS,
      staleMs: DEFAULT_STALE_MS,
      maxAhead: DEFAULT_MAX_AHEAD,
    };
  }
  const options = typeof value === "object" && value !== null ? value : {};
  const derived = blockTimeMs === undefined ? undefined : blockCadence(blockTimeMs).maxLag;
  const maxLag = options.maxLag ?? derived ?? DEFAULT_MAX_LAG;
  const pinMaxLag = options.maxLag ?? Math.max(derived ?? DEFAULT_MAX_LAG, DEFAULT_MAX_LAG);
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const maxAhead = options.maxAhead ?? DEFAULT_MAX_AHEAD;
  const probeInterval = options.probeInterval === undefined ? DEFAULT_PROBE_MS : options.probeInterval;
  const probeIdleTimeout = options.probeIdleTimeout === undefined ? DEFAULT_PROBE_IDLE_MS : options.probeIdleTimeout;
  assertNonNegative(maxLag, "smart-rpc headLag.maxLag");
  assertNonNegative(staleMs, "smart-rpc headLag.staleMs");
  assertNonNegative(maxAhead, "smart-rpc headLag.maxAhead");
  if (probeInterval !== false) {
    if (!Number.isFinite(probeInterval) || probeInterval < 0 || probeInterval > MAX_TIMER_MS) {
      throw new Error(`smart-rpc headLag.probeInterval must be a finite delay from 0 to ${MAX_TIMER_MS} milliseconds, or false, got ${String(probeInterval)}.`);
    }
  }
  if (probeIdleTimeout !== false) assertNonNegative(probeIdleTimeout, "smart-rpc headLag.probeIdleTimeout");
  return {
    enabled: true,
    maxLag,
    pinMaxLag,
    probeInterval,
    probeIdleTimeout,
    staleMs,
    maxAhead,
  };
}

function resolveHedge(value: boolean | HedgeOptions | undefined): ResolvedHedge {
  if (!value) return { enabled: false, minDelay: 250, multiplier: 2 };
  const options = value === true ? {} : value;
  const minDelay = options.minDelay ?? 250;
  const multiplier = options.multiplier ?? 2;
  assertTimerMs(minDelay, "smart-rpc hedge.minDelay", true);
  if (!Number.isFinite(multiplier) || multiplier < 0) {
    throw new Error(`smart-rpc hedge.multiplier must be a finite number, 0 or more, got ${String(multiplier)}.`);
  }
  return { enabled: true, minDelay, multiplier };
}

function assertNonNegative(value: number, where: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${where} must be a finite number, 0 or more, got ${String(value)}.`);
  }
}

/** Ignore a non-finite sample and a step backwards. Later finite time still refills budgets and ages heads. */
function monotonicClock(now: () => number): () => number {
  let last = 0;
  let seen = false;
  return () => {
    const sample = now();
    if (!Number.isFinite(sample)) return seen ? last : 0;
    if (!seen || sample >= last) {
      last = sample;
      seen = true;
    }
    return last;
  };
}

function poolFingerprint(options: PoolOptions): string {
  return stableStringify({
    endpoints: options.endpoints.map((endpoint) => ({
      id: endpoint.id ?? null,
      url: endpoint.url,
      weight: endpoint.weight ?? 1,
      weighting: endpoint.weighting ?? null,
      tier: endpoint.tier ?? "free",
      transport: endpoint.transport ?? inferEndpointTransport(endpoint.url),
      batchProbe: endpoint.batchProbe === true,
      rps: endpoint.rps ?? null,
      burst: endpoint.burst ?? null,
      pinning: endpoint.pinning !== false,
      providerGroup: endpoint.providerGroup ?? null,
      providerBudget: endpoint.providerBudget ?? null,
      crossChainBudget: endpoint.crossChainBudget === true,
      budget: endpoint.budget ?? null,
      credentials: endpoint.credentials ?? null,
    })),
    policy: {
      chainIds: options.policy.chainIds,
      probeMethod: options.policy.probeMethod,
      probeParams: options.policy.probeParams ?? null,
      identityMethod: options.policy.identityMethod,
      identityParams: options.policy.identityParams ?? null,
      expectedIdentity: options.policy.expectedIdentity ?? null,
      maxUnitsPerSecond: options.policy.maxUnitsPerSecond ?? null,
      blockTimeMs: options.policy.blockTimeMs ?? null,
      pin: options.policy.pin ?? null,
      shareId: options.policy.shareId ?? null,
      blockHashProbe: options.policy.blockHashProbe === true,
      blockHashProbeTop: options.policy.blockHashProbeTop ?? null,
    },
    retryCount: options.retryCount ?? null,
    retryDelay: options.retryDelay ?? null,
    timeout: options.timeout ?? null,
    perMethod: options.perMethod ?? null,
    headLag: options.headLag ?? null,
    hedge: options.hedge ?? null,
    race: options.race ?? null,
    routing: options.routing ?? null,
    coldStart: options.coldStart ?? "weighted",
    weighting: options.weighting ?? "fixed",
    breaker: options.breaker ?? null,
    budget: options.budget ?? null,
    operationBudget: options.operationBudget ?? null,
    coalesce: options.coalesce ?? null,
    cache: options.cache ?? null,
    verifyIdentity: options.verifyIdentity ?? null,
    identityRefreshMs: options.identityRefreshMs ?? null,
    mode: options.mode ?? "default",
    score: options.score ?? null,
    onDemand: options.onDemand === true,
    priority: options.priority ?? "normal",
    priorityMultipliers: options.priorityMultipliers ?? null,
  });
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortFingerprint(value));
}

function sortFingerprint(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "number" && !Number.isFinite(value)) return String(value);
  if (typeof value !== "object" || value === null) return value ?? null;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => sortFingerprint(item, seen));
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      Object.defineProperty(out, key, {
        value: sortFingerprint((value as Record<string, unknown>)[key], seen),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function buildEndpoints(options: PoolOptions, verifyIdentity: boolean): BuiltEndpoint[] {
  if (options.endpoints.length === 0) throw new Error("smart-rpc requires at least one endpoint.");
  const fallback = resolveDefaultBudget(options.budget);
  const urlCounts = new Map<string, number>();
  for (const endpoint of options.endpoints) {
    if (endpoint.id === undefined) urlCounts.set(endpoint.url, (urlCounts.get(endpoint.url) ?? 0) + 1);
  }
  const ids = new Set<string>();
  const snapshotLabels = new Set(options.endpoints.flatMap((endpoint) => endpoint.id === undefined ? [] : [endpoint.id]));
  return options.endpoints.map((endpoint, index) => {
    const hashKey = endpoint.credentials !== undefined ? `${endpoint.url}\u0000${endpoint.credentials}` : endpoint.url;
    const sharedUrl = endpoint.id === undefined && urlCounts.get(endpoint.url)! > 1 && endpoint.credentials !== undefined;
    const id = endpoint.id ?? (sharedUrl ? `endpoint:${urlHash(hashKey)}` : endpoint.url);
    if (id.trim() === "") throw new Error(`smart-rpc endpoints[${index}].id must not be empty.`);
    if (ids.has(id)) throw new Error(`smart-rpc endpoint "${id}" is used more than once.`);
    ids.add(id);
    const snapshotLabel = endpoint.id ?? uniqueSnapshotLabel(hashKey, snapshotLabels);
    const weight = endpoint.weight ?? 1;
    if (!(Number.isFinite(weight) && weight > 0)) {
      throw new Error(`smart-rpc endpoints[${index}].weight must be a finite number above 0.`);
    }
    if (endpoint.weighting !== undefined && endpoint.weighting !== "fixed" && endpoint.weighting !== "prior") {
      throw new Error(`smart-rpc endpoints[${index}].weighting must be "fixed" or "prior".`);
    }
    const tier = endpoint.tier === undefined
      ? "free"
      : validateEndpointTier(endpoint.tier, `smart-rpc endpoints[${index}].tier`);
    const transport = endpoint.transport === undefined
      ? inferEndpointTransport(endpoint.url)
      : validateEndpointTransport(endpoint.transport, `smart-rpc endpoints[${index}].transport`);
    const budget =
      fallback === false
        ? undefined
        : endpoint.budget !== undefined
          ? resolveDefaultBudget(endpoint.budget, `smart-rpc endpoints[${index}].budget`)
          : resolveEndpointBudget(endpoint, fallback, `smart-rpc endpoints[${index}]`);
    return {
      id,
      snapshotLabel,
      url: endpoint.url,
      weight,
      weighting: endpoint.weighting,
      tier,
      transport,
      call: endpoint.call,
      batchProbe: endpoint.batchProbe === true,
      supports: endpoint.supports ?? ((): boolean => true),
      supportsRequest: endpoint.supportsRequest,
      pinning: endpoint.pinning !== false,
      providerGroup: endpoint.providerGroup,
      providerBudget: options.budget === false ? undefined : resolveEndpointBudget(endpoint.providerBudget ?? {}, undefined, `smart-rpc endpoints[${index}].providerBudget`),
      crossChainBudget: endpoint.crossChainBudget === true,
      close: endpoint.close,
      retryAfter: endpoint.retryAfter ?? ((): number => 0),
      budget,
      gate: {
        verified: !verifyIdentity,
        verifiedAt: 0,
        mismatch: undefined,
        pending: undefined,
      },
      learnedUnsupported: undefined,
    };
  });
}

function uniqueSnapshotLabel(url: string, used: Set<string>): string {
  const base = `endpoint:${urlHash(url)}`;
  let label = base;
  for (let suffix = 2; used.has(label); suffix += 1) label = `${base}:${suffix}`;
  used.add(label);
  return label;
}

/** Stable across sessions without exposing userinfo, query parameters, paths, or hostnames from credentialed URLs. */
function urlHash(url: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= BigInt(url.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

function raceHedge(
  primary: Inflight,
  waitMs: number,
  startHedge: (active: () => boolean) => Inflight | undefined | Promise<Inflight | undefined>,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let pending = 1;
    let settled = false;
    let hedge: Inflight | undefined;
    let primaryError: Error | undefined;
    const track = (call: Inflight | undefined): void => {
      if (!call) {
        fail(undefined, new Error("The hedge did not start."), false);
        return;
      }
      hedge = call;
      call.promise.then(
        (result) => finish(result, primary),
        (error: unknown) => fail(call, toError(error), false),
      );
    };
    const timer = setTimeout(() => {
      /* v8 ignore next -- @preserve settling clears the hedge timer first */
      if (settled) return;
      let started: Inflight | undefined | Promise<Inflight | undefined>;
      try {
        started = startHedge(() => !settled);
      } catch {
        return;
      }
      if (started === undefined) return;
      pending += 1;
      if (started instanceof Promise) {
        started.then(track, (error: unknown) => fail(undefined, toError(error), false));
      } else {
        track(started);
      }
    }, boundedTimer(waitMs));
    unrefTimer(timer);
    const finish = (result: unknown, loser: Inflight | undefined): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      loser?.cancel();
      resolve(result);
    };
    const fail = (call: Inflight | undefined, error: Error, isPrimary: boolean): void => {
      if (call?.cancelled()) return;
      if (settled) return;
      if (isPrimary) primaryError = error;
      pending -= 1;
      if (pending > 0) return;
      settled = true;
      clearTimeout(timer);
      hedge?.cancel();
      reject(/* v8 ignore next -- @preserve pending reaches zero only after the primary failed */ primaryError ?? error);
    };
    primary.promise.then(
      (result) => finish(result, hedge),
      (error: unknown) => {
        clearTimeout(timer);
        fail(primary, toError(error), true);
      },
    );
  });
}

function boundedTimer(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return ms > MAX_TIMER_MS ? MAX_TIMER_MS : ms;
}

function delay(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal ? abortError(signal) : /* v8 ignore next -- @preserve the listener is only registered on a defined signal */ new Error("This operation was aborted"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, boundedTimer(ms));
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), boundedTimer(ms));
    unrefTimer(timer);
    promise.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  /* v8 ignore next -- @preserve every caller passes the operation signal */
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function createCallSettledError(): Error {
  return Object.freeze(Object.assign(new Error("The RPC call already settled."), { name: "AbortError" }));
}

/** The abort reason a finished call's signal carries: an `AbortError`, built once rather than once per call. */
const CALL_SETTLED: Error = /* @__PURE__ */ createCallSettledError();

function unrefTimer(timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>): void {
  if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
}

function isUnsupportedMethod(error: Error): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth += 1) {
    if ("code" in current && current.code === -32601) return true;
    current = "cause" in current ? current.cause : undefined;
  }
  return false;
}

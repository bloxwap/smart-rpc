/**
 * Freshness-bounded read cache with canonical chain-policy plans and hot-key refresh.
 *
 * Sends, errors, filters, subscriptions, nonces at `"latest"`, and gas estimates are not cached.
 * Recently used log filters keep rolling indexes; exact numeric gaps are fetched through the pool.
 * @module
 */

import { coalesceKey } from "./coalesce.js";
import { MAX_TIMER_MS } from "./constants.js";
import type { RpcEvent } from "./events.js";
import type {
  LogIndex,
  LogIndexFetch,
  LogIndexOptions,
  LogRange,
  LogValue,
  RollingLogQueryPlan,
} from "./log-index.js";
import { LruMap } from "./lru.js";
import { parseQuantity, toHexQuantity } from "./quantity.js";

/** Freshness units a cached `"latest"` answer may trail the newest head. */
export const DEFAULT_CACHE_MAX_STALE_BLOCKS = 1;

/** Milliseconds a cached fresh answer may be served. */
export const DEFAULT_CACHE_MAX_AGE_MS = 2_000;

/** Milliseconds between best-endpoint head ticks while keys are hot. */
export const DEFAULT_CACHE_REFRESH_INTERVAL_MS = 1_000;

/** Keys refreshed in the background. */
export const DEFAULT_CACHE_HOT_KEYS = 64;

/** Reads of a key before it enters the hot set for background refresh. */
export const DEFAULT_CACHE_HOT_MIN_READS = 2;

/** A key not read for this long is no longer refreshed. */
export const DEFAULT_CACHE_HOT_IDLE_MS = 30_000;

/** Maximum background refreshes launched in one refresh round. */
export const DEFAULT_CACHE_MAX_REFRESHES_PER_TICK = 64;

/** Entries kept, least recently used first out. */
export const DEFAULT_CACHE_MAX_ENTRIES = 1_000;

/** Approximate bytes kept. */
export const DEFAULT_CACHE_MAX_BYTES = 8 * 1024 * 1024;

/** Blocks retained by each rolling log filter index. */
export const DEFAULT_CACHE_LOGS_WINDOW = 1_000;

export interface CacheOptions {
  /** Units a cached fresh answer may trail the newest known head. Default: 1. */
  maxStaleBlocks?: number | undefined;
  /** Milliseconds a cached fresh answer may be served. Default: 2000. */
  maxAgeMs?: number | undefined;
  /** Milliseconds a cached timed answer (such as a precompile call) may be served. `0` disables caching timed calls. Default: `maxAgeMs`. */
  timedMaxAgeMs?: number | undefined;
  /**
   * Milliseconds between head ticks while keys are hot. `false` disables ticks; observed heads still refresh keys.
   * Default: 1000.
   */
  refreshInterval?: number | false | undefined;
  /** Keys kept hot, least recently read first out. Default: 64. */
  hotKeys?: number | undefined;
  /** Reads of a key required before it enters the hot set for background refresh. Default: 2. */
  hotMinReads?: number | undefined;
  /** A key not read for this many milliseconds stops being refreshed. Default: 30000. */
  hotIdleMs?: number | undefined;
  /** Maximum background refreshes launched in a single refresh round. Default: 64. */
  maxRefreshesPerTick?: number | undefined;
  /** Entries kept. Default: 1000. */
  maxEntries?: number | undefined;
  /** Approximate bytes kept. Default: 8 MiB. */
  maxBytes?: number | undefined;
  /** Blocks retained by each rolling log filter index. Default: 1000. */
  logsWindow?: number | undefined;
  /** Deep-copy answers when they are stored and returned. Default: true. */
  copyResults?: boolean | undefined;
  /**
   * Reuse a cache plan when the same params array is passed again. The array and every nested value must never be
   * mutated, since identity is what detects reuse. Default: false.
   */
  immutableParams?: boolean | undefined;
}

export interface CacheConfig {
  enabled: boolean;
  maxStaleBlocks: number;
  maxAgeMs: number;
  timedMaxAgeMs: number;
  refreshInterval: number | false;
  hotKeys: number;
  hotMinReads: number;
  hotIdleMs: number;
  maxRefreshesPerTick: number;
  maxEntries: number;
  maxBytes: number;
  logsWindow: number;
  copyResults: boolean;
  immutableParams: boolean;
}

export interface CacheStats {
  hits: number;
  misses: number;
  /** Background reads started. */
  refreshes: number;
  entries: number;
  bytes: number;
  hotKeys: number;
}

/** `"fresh"` is bounded by head lag and age. `"immutable"` is kept until eviction. */
export type CacheKind = "fresh" | "immutable";

export type CachePlanKind = "latest" | "timed" | "number" | "immutable" | "logs";

/** A canonical cache key and the normalized params used for background reads. */
export interface CachePlan {
  kind: CachePlanKind;
  method: string;
  key: string;
  params: unknown;
  /** Rolling filter and bounds for an `eth_getLogs` plan. */
  log?: RollingLogQueryPlan | undefined;
  /** Explicit block for a numbered plan. */
  block?: number | undefined;
  /** Separate exact-block key for a numbered plan. */
  exact?: string | undefined;
  /** True when every servable endpoint must hold an explicit block before its result is stored. */
  guard?: boolean | undefined;
  /** Chain-opt-in permanent storage for a confirmed numbered result. */
  immutable?: boolean | undefined;
}

/** Rolling log-index operations supplied by cache policies that produce `"logs"` plans. */
export interface CacheLogSupport {
  create(options: LogIndexOptions): LogIndex;
  resolveRange(plan: RollingLogQueryPlan, head: number | undefined): LogRange | undefined;
  completeResult(result: unknown, from: number, to: number, copyResults: boolean): LogValue[] | undefined;
}

export interface CachePolicy {
  /** False when the method must never be cached. */
  classify(method: string, params: unknown): CacheKind | false;
  /** Canonical plans override the generic `classify` plus serialized-params fallback. */
  plan?: ((method: string, params: unknown) => CachePlan | undefined) | undefined;
  /** Rolling log index factory and helpers, populated only by policies that emit `"logs"` plans. */
  logIndex?: CacheLogSupport | undefined;
}

export function resolveCache(value: boolean | CacheOptions | undefined): CacheConfig {
  const options = typeof value === "object" && value !== null ? value : {};
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_CACHE_MAX_AGE_MS;
  const config: CacheConfig = {
    enabled: value !== false,
    maxStaleBlocks: options.maxStaleBlocks ?? DEFAULT_CACHE_MAX_STALE_BLOCKS,
    maxAgeMs,
    timedMaxAgeMs: options.timedMaxAgeMs ?? maxAgeMs,
    refreshInterval:
      options.refreshInterval === undefined ? DEFAULT_CACHE_REFRESH_INTERVAL_MS : options.refreshInterval,
    hotKeys: options.hotKeys ?? DEFAULT_CACHE_HOT_KEYS,
    hotMinReads: options.hotMinReads ?? DEFAULT_CACHE_HOT_MIN_READS,
    hotIdleMs: options.hotIdleMs ?? DEFAULT_CACHE_HOT_IDLE_MS,
    maxRefreshesPerTick: options.maxRefreshesPerTick ?? DEFAULT_CACHE_MAX_REFRESHES_PER_TICK,
    maxEntries: options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES,
    maxBytes: options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES,
    logsWindow: options.logsWindow ?? DEFAULT_CACHE_LOGS_WINDOW,
    copyResults: options.copyResults ?? true,
    immutableParams: options.immutableParams ?? false,
  };
  for (const name of ["maxStaleBlocks", "maxAgeMs", "timedMaxAgeMs", "hotKeys", "hotIdleMs", "maxEntries", "maxBytes"] as const) {
    if (!Number.isFinite(config[name]) || config[name] < 0) {
      throw new Error(`smart-rpc cache.${name} must be a finite number, 0 or more, got ${String(config[name])}.`);
    }
  }
  for (const name of ["logsWindow", "hotMinReads", "maxRefreshesPerTick"] as const) {
    if (!Number.isInteger(config[name]) || config[name] < 1) {
      throw new Error(`smart-rpc cache.${name} must be a positive integer, got ${String(config[name])}.`);
    }
  }
  if (
    config.refreshInterval !== false &&
    !(Number.isFinite(config.refreshInterval) && config.refreshInterval > 0 && config.refreshInterval <= MAX_TIMER_MS)
  ) {
    throw new Error(
      `smart-rpc cache.refreshInterval must be a positive number up to ${MAX_TIMER_MS}ms or false, got ${String(config.refreshInterval)}.`,
    );
  }
  return config;
}

export interface CacheHit {
  hit: true;
  result: unknown;
  stale: number | null;
}

/** An exact numeric log fetch for the pool to execute, and its full-query completion on success. */
export interface CacheLogFetch {
  params: unknown;
  originalParams: unknown;
  /** True when a latest-derived numeric fetch requires a pinned, known head. */
  pinRequired: boolean;
  /** Merge a complete successful response and answer the original query, or return undefined to use its fallback. */
  complete: (result: unknown) => unknown | undefined;
}

export interface CacheMiss {
  hit: false;
  fill: (result: unknown, block: number | undefined) => void;
  fetch?: CacheLogFetch | undefined;
  /** Precomputed `coalesceKey(method, params)` when the generic `classify` path already serialized it. */
  coalesceKey?: string | undefined;
}

interface Stored {
  kind: "latest" | "timed" | "number" | "immutable";
  result: unknown;
  at: number;
  wallAt: number;
  block: number | undefined;
  /** True only when a pin or the result itself proves `block` is the execution height. */
  exact?: boolean | undefined;
  bytes: number;
}

/** A cached result and its approximate size. Never mutated: hits copy it again. */
interface StoredCopy {
  readonly result: unknown;
  readonly bytes: number;
}

export interface CacheLookupContext {
  now: number;
  /** Newest trusted head, when the pool has one. */
  head: { block: number; ageMs: number; external?: boolean | undefined } | undefined;
}

/** A background read's answer and the block it was pinned to. */
export interface CacheRead {
  result: unknown;
  block: number | undefined;
}

export interface CacheReadOptions {
  /** Original canonical params before a log index generated an exact numeric fetch. */
  originalParams?: unknown | undefined;
  /** Require a known pinned head for latest-derived numeric log fetches. */
  pinRequired?: boolean | undefined;
}

/** What the cache reads from, and sends through, its pool. */
export interface CacheSource {
  now: () => number;
  head: (method: string) => { block: number; ageMs: number; external?: boolean | undefined } | undefined;
  /** The block every endpoint that may serve `method` is known to hold. */
  held: (method: string) => number | undefined;
  active: () => boolean;
  /** Send one head probe to the best endpoint with budget. */
  probe: () => Promise<void>;
  probeMethod: string;
  /** A read pinned to the newest servable head and coalesced, but never raced or hedged. */
  read: (method: string, params: unknown, options?: CacheReadOptions) => Promise<CacheRead>;
  /** True when an endpoint can take this read now without waiting for a budget token. */
  ready: (method: string) => boolean;
  emit: (event: RpcEvent) => void;
}

interface HotKey {
  plan: CachePlan;
  lastReadAt: number;
  refreshing: boolean;
  /** A foreground miss is in flight or failed; do not duplicate it in the background. */
  pending: boolean;
}

/** One pool's read cache. */
export class ReadCache {
  readonly #config: CacheConfig;
  readonly #policy: CachePolicy;
  readonly #source: CacheSource | undefined;
  readonly #entries = new LruMap<Stored>();
  readonly #hot = new Map<string, HotKey>();
  #newestHotKey: string | undefined;
  readonly #reads = new LruMap<number>();
  /** Upstream answers being handed to several callers now, with the copy the first of their fills made. */
  readonly #answers = new Map<object, StoredCopy | undefined>();
  #answersQueued = false;
  readonly #plans = new WeakMap<object, Map<string, CachePlan | null>>();
  readonly #logSupport: CacheLogSupport | undefined;
  readonly #logIndex: LogIndex | undefined;
  #lookupHeadRead = false;
  #lookupHeadValue: CacheLookupContext["head"];
  #bytes = 0;
  #hits = 0;
  #misses = 0;
  #refreshes = 0;
  #generation = 0;
  #servedHead = -1;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #armedAt = 0;
  #dueAt = 0;
  #warm = false;
  #roundQueued = false;
  #closed = false;

  constructor(config: CacheConfig, policy: CachePolicy, source?: CacheSource) {
    this.#config = config;
    this.#policy = policy;
    this.#source = source;
    this.#logSupport = policy.logIndex;
    this.#logIndex = policy.logIndex?.create({
      window: config.logsWindow,
      maxEntries: config.maxEntries,
      maxBytes: config.maxBytes,
      copyResults: config.copyResults,
    });
  }

  /** Discard state after an observed reorg, including fills begun before that observation. */
  invalidate(): void {
    this.#generation += 1;
    this.#entries.clear();
    this.#reads.clear();
    this.#logIndex?.invalidate();
    this.#bytes = 0;
    this.#servedHead = -1;
  }

  /**
   * Note an upstream answer that several callers wait for, before they receive it. Each fills with this same
   * object, so it is copied and measured once and the rest reuse that copy. Their fills all run before the next
   * timer, which forgets the answer: a copy never outlives the cache's own limits because a caller kept its result.
   */
  answered(result: unknown): void {
    if (typeof result !== "object" || result === null) return;
    this.#answers.set(result, undefined);
    this.#logIndex?.answered(result);
    if (this.#answersQueued) return;
    this.#answersQueued = true;
    unrefTimer(setTimeout(() => {
      this.#answersQueued = false;
      this.#answers.clear();
      this.#logIndex?.forgetAnswers();
    }, 0));
  }

  stats(): CacheStats {
    const logs = this.#logIndex?.stats();
    return {
      hits: this.#hits,
      misses: this.#misses,
      refreshes: this.#refreshes,
      entries: this.#entries.size + (logs?.entries ?? 0),
      bytes: this.#bytes + (logs?.bytes ?? 0),
      hotKeys: this.#hot.size,
    };
  }

  /** The newest fresh trusted EVM head, never lower than one already returned. */
  blockNumber(): string | undefined {
    const head = this.#source?.head("eth_blockNumber");
    if (!head || head.ageMs > this.#config.maxAgeMs) return undefined;
    if (head.external === true) {
      return toHexQuantity(Math.max(head.block, this.#servedHead));
    }
    if (head.block > this.#servedHead) this.#servedHead = head.block;
    return toHexQuantity(this.#servedHead);
  }

  /** A pool may pass its live head reader to capture a request-time fallback only when needed. */
  lookup(
    method: string,
    params: unknown,
    idempotent: boolean,
    context?: CacheLookupContext | CacheSource["head"],
  ): CacheHit | CacheMiss | undefined {
    if (!idempotent || this.#closed) return undefined;
    const plan = this.#plan(method, params);
    if (!plan) return undefined;
    const isReader = typeof context === "function";
    const supplied = isReader ? undefined : context;
    const source = this.#source;
    const now = source ? source.now() : (supplied?.now ?? Date.now());

    this.#lookupHeadRead = false;
    this.#lookupHeadValue = undefined;
    let log: ReturnType<LogIndex["lookup"]>;
    let hit: CacheHit | undefined;

    if (plan.kind === "logs") {
      const head = this.#resolveLookupHead(plan, method, context, supplied);
      log = this.#lookupLogs(plan, now, head?.block);
      if (log?.hit) hit = { hit: true, result: log.result, stale: log.stale };
    } else {
      hit = this.#serve(plan, method, now, context, supplied);
    }

    if (source) {
      const hot =
        plan.kind === "latest" || plan.kind === "logs" || (plan.kind === "timed" && this.#refreshesTimed())
          ? this.#watch(plan, now)
          : undefined;
      if (hot) {
        hot.pending = !hit;
        this.touch();
      }
    }

    if (hit) {
      this.#hits += 1;
      return hit;
    }

    this.#misses += 1;
    const generation = this.#generation;
    const fillContext = isReader && plan.kind !== "logs"
      ? { now, head: this.#readRequestHead(method, context, supplied) }
      : supplied;
    const miss: CacheMiss = {
      hit: false,
      fill: (result: unknown, block: number | undefined): void => {
        if (generation !== this.#generation || this.#closed) return;
        if (plan.kind === "logs") {
          if (log && !log.hit) this.#fillLog(plan, log.fetch, result, block, now);
        } else {
          this.#fill(plan, result, block, fillContext);
        }
      },
      ...(this.#policy.plan === undefined ? { coalesceKey: plan.key } : {}),
    };
    if (plan.kind === "logs" && log && !log.hit) miss.fetch = this.#logFetch(plan, log.fetch, now);
    return miss;
  }

  /** Re-arm a tick timer a Worker runtime dropped with the invocation that set it. */
  touch(): void {
    const source = this.#source;
    const interval = this.#config.refreshInterval;
    if (interval === false || this.#hot.size === 0 || this.#closed || !source) return;
    if (!this.#warm && source.head(source.probeMethod) === undefined) return;
    if (this.#timer !== undefined && Date.now() < this.#dueAt) return;
    this.#arm(source, interval);
  }

  /** A head moved. Refresh hot keys behind it once the current task yields. */
  headChanged(): void {
    if (this.#roundQueued || this.#closed || this.#hot.size === 0) return;
    this.#roundQueued = true;
    queueMicrotask(() => {
      this.#roundQueued = false;
      this.#round(false);
    });
  }

  /** Stop ticks. Existing entries remain for calls already in flight, but new fills are ignored. */
  close(): void {
    this.#closed = true;
    this.#reads.clear();
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #readRequestHead(
    method: string,
    context: CacheLookupContext | CacheSource["head"] | undefined,
    supplied: CacheLookupContext | undefined,
  ): CacheLookupContext["head"] {
    if (typeof context !== "function") return supplied?.head;
    if (!this.#lookupHeadRead) {
      this.#lookupHeadRead = true;
      this.#lookupHeadValue = context(method);
    }
    return this.#lookupHeadValue;
  }

  #resolveLookupHead(
    plan: CachePlan,
    method: string,
    context: CacheLookupContext | CacheSource["head"] | undefined,
    supplied: CacheLookupContext | undefined,
  ): CacheLookupContext["head"] {
    const headMethod = plan.kind === "logs" ? "eth_getLogs" : plan.method;
    if (typeof context === "function" && headMethod === method) {
      return this.#readRequestHead(method, context, supplied);
    }
    return this.#source?.head(headMethod) ?? this.#readRequestHead(method, context, supplied);
  }

  #computePlan(method: string, params: unknown): CachePlan | undefined {
    const planned = this.#policy.plan?.(method, params);
    if (planned) return planned;
    if (this.#policy.plan) return undefined;
    const kind = this.#policy.classify(method, params);
    if (kind === false) return undefined;
    const key = coalesceKey(method, params);
    if (key === undefined) return undefined;
    const copied = copyWithSize(params);
    return copied === undefined
      ? undefined
      : { kind: kind === "immutable" ? "immutable" : "latest", method, key, params: copied.result };
  }

  #plan(method: string, params: unknown): CachePlan | undefined {
    if (!this.#config.immutableParams || !Array.isArray(params)) return this.#computePlan(method, params);
    let methods = this.#plans.get(params);
    if (!methods) {
      methods = new Map();
      this.#plans.set(params, methods);
    }
    if (methods.has(method)) return methods.get(method) ?? undefined;
    const plan = this.#computePlan(method, params);
    methods.set(method, plan ?? null);
    return plan;
  }

  #lookupLogs(plan: CachePlan, now: number, head: number | undefined) {
    if (!plan.log || !this.#logIndex) return undefined;
    return this.#logIndex.lookup(plan.log, {
      head,
      now,
      maxStaleBlocks: this.#config.maxStaleBlocks,
      maxAgeMs: this.#config.maxAgeMs,
    });
  }

  #logFetch(plan: CachePlan, fetch: LogIndexFetch, now: number): CacheLogFetch {
    const logPlan = plan.log!;
    const logIndex = this.#logIndex!;
    const logSupport = this.#logSupport!;
    return {
      params: fetch.params,
      originalParams: plan.params,
      pinRequired: logPlan.from === "latest" || logPlan.to === "latest",
      complete: (result: unknown): unknown | undefined => {
        const stored = this.#storeLogFetch(plan, fetch, result, now);
        // A coalesced caller may have merged this range first. Serve its coverage instead of repeating the query.
        const completed = logIndex.lookup(logPlan, {
          head: logPlan.to === "latest" ? fetch.to : undefined,
          now: this.#source?.now() ?? now,
          maxStaleBlocks: this.#config.maxStaleBlocks,
          maxAgeMs: this.#config.maxAgeMs,
        });
        if (completed?.hit) return completed.result;
        // Eviction or the rolling window may discard part of a successful full-query fetch. Return that response
        // directly instead of repeating the RPC. Partial tails and invalidated fills still require the fallback.
        const range = logSupport.resolveRange(logPlan, fetch.to);
        return stored && range?.from === fetch.from && range.to === fetch.to
          ? logSupport.completeResult(result, fetch.from, fetch.to, this.#config.copyResults)
          : undefined;
      },
    };
  }

  #fillLog(
    plan: CachePlan,
    fetch: LogIndexFetch,
    result: unknown,
    block: number | undefined,
    now: number,
  ): void {
    if (plan.log?.from === "latest" && block !== fetch.from) return;
    if (plan.log?.to === "latest" && block !== fetch.to) return;
    this.#storeLogFetch(plan, fetch, result, now);
  }

  #storeLogFetch(plan: CachePlan, fetch: LogIndexFetch, result: unknown, now: number): boolean {
    if (this.#closed || !fetch.fill(result, this.#source?.now() ?? now)) return false;
    this.#warm = true;
    const hot = this.#hot.get(plan.key);
    if (hot) {
      hot.pending = false;
      this.touch();
    }
    this.#accountLogs();
    return true;
  }

  #accountLogs(): void {
    const logs = this.#logIndex!.stats();
    while (
      this.#entries.size + logs.entries > this.#config.maxEntries ||
      this.#bytes + logs.bytes > this.#config.maxBytes
    ) {
      const evicted = this.#entries.evict();
      /* v8 ignore next -- @preserve the index trims itself to the same limits, so entries remain */
      if (evicted === undefined) break;
      this.#bytes -= evicted.bytes;
    }
  }

  #serve(
    plan: CachePlan,
    method: string,
    now: number,
    context: CacheLookupContext | CacheSource["head"] | undefined,
    supplied: CacheLookupContext | undefined,
  ): CacheHit | undefined {
    if (plan.kind === "latest") {
      const entry = this.#value(plan.key, "latest");
      if (!entry || now - entry.at > this.#config.maxAgeMs) return undefined;
      return this.#freshHit(entry, plan, method, context, supplied);
    }
    if (plan.kind === "timed") {
      if (this.#config.timedMaxAgeMs === 0) return undefined;
      const entry = this.#value(plan.key, "timed");
      if (!entry || now - entry.at > this.#config.timedMaxAgeMs) return undefined;
      return { hit: true, result: this.#copy(entry.result), stale: null };
    }
    if (plan.kind === "immutable") {
      const entry = this.#value(plan.key, "immutable");
      return entry ? { hit: true, result: this.#copy(entry.result), stale: 0 } : undefined;
    }
    if (plan.block === undefined || plan.exact === undefined) return undefined;
    const latest = this.#value(plan.key, "latest");
    if (latest?.block === plan.block && latest.exact === true) {
      if (plan.immutable) return { hit: true, result: this.#copy(latest.result), stale: 0 };
      if (now - latest.at > this.#config.maxAgeMs) return undefined;
      return this.#freshHit(latest, plan, method, context, supplied);
    }
    const entry = this.#entries.peek(plan.exact);
    if (entry?.kind === "immutable") {
      this.#entries.use(plan.exact);
      return { hit: true, result: this.#copy(entry.result), stale: 0 };
    }
    if (entry?.kind !== "number") return undefined;
    this.#entries.use(plan.exact);
    if (now - entry.at > this.#config.maxAgeMs) return undefined;
    return this.#freshHit(entry, plan, method, context, supplied);
  }

  #freshHit(
    entry: Stored,
    plan: CachePlan,
    method: string,
    context: CacheLookupContext | CacheSource["head"] | undefined,
    supplied: CacheLookupContext | undefined,
  ): CacheHit | undefined {
    if (entry.block === undefined) {
      return { hit: true, result: this.#copy(entry.result), stale: null };
    }
    const head = this.#resolveLookupHead(plan, method, context, supplied);
    if (!head) {
      return { hit: true, result: this.#copy(entry.result), stale: null };
    }
    const stale = head.block - entry.block;
    if (stale < 0 || stale > this.#config.maxStaleBlocks) return undefined;
    return { hit: true, result: this.#copy(entry.result), stale };
  }

  #fill(
    plan: CachePlan,
    result: unknown,
    block: number | undefined,
    context: CacheLookupContext | undefined,
  ): void {
    if (this.#closed || result === null || result === undefined) return;
    // Fresh block-hash logs need a trusted observation head; HyperEVM alone may keep them without one.
    if (plan.method === "eth_getLogs" && plan.kind === "latest" && !this.#head(plan.method, context)) return;
    // Pending inclusion is mutable even on a chain whose confirmed results are immutable.
    if (INCLUSION.has(plan.method) && blockOf(result) === null) return;
    const now = this.#source?.now() ?? context?.now ?? Date.now();
    const stored = this.#store(result);
    if (!stored) return;
    if (plan.kind === "timed") {
      if (this.#config.timedMaxAgeMs === 0) return;
      this.#set(plan.key, {
        kind: "timed",
        result: stored.result,
        block: this.#head(plan.method, context)?.block ?? -1,
        at: now,
        bytes: stored.bytes,
      });
      return;
    }
    if (plan.kind === "immutable") {
      this.#set(plan.key, {
        kind: "immutable",
        result: stored.result,
        block: this.#head(plan.method, context)?.block ?? -1,
        at: now,
        bytes: stored.bytes,
      });
      return;
    }
    if (plan.kind === "number") {
      if (plan.block === undefined || plan.exact === undefined) return;
      const held = this.#source?.held(plan.method) ?? context?.head?.block;
      if (plan.guard && (held === undefined || held < plan.block)) return;
      this.#set(plan.exact, {
        kind: plan.immutable ? "immutable" : "number",
        result: stored.result,
        block: plan.immutable ? plan.block : (held ?? plan.block),
        at: now,
        bytes: stored.bytes,
      });
      return;
    }
    const ownBlock = plan.method === "eth_getBlockByNumber" ? blockOf(result) : null;
    const stamped = ownBlock ?? block ?? this.#source?.held(plan.method) ?? context?.head?.block;
    this.#set(plan.key, {
      kind: "latest",
      result: stored.result,
      block: stamped,
      exact: ownBlock !== null || block !== undefined,
      at: now,
      bytes: stored.bytes,
    });
  }

  /**
   * Timed answers are refreshed on head ticks only when a refreshed answer outlives the tick that fetched it.
   * A shorter lifetime (HyperEVM precompiles: 500ms against a 1s tick) would spend a background read per key
   * per tick on answers that mostly expire before they are read; those keys are served from foreground fills.
   */
  #refreshesTimed(): boolean {
    const { timedMaxAgeMs, refreshInterval } = this.#config;
    return timedMaxAgeMs > 0 && (refreshInterval === false || timedMaxAgeMs > refreshInterval);
  }

  #watch(plan: CachePlan, now: number): HotKey | undefined {
    if (this.#config.hotKeys === 0 || this.#config.maxEntries === 0 || this.#config.maxBytes === 0) return undefined;
    const existing = this.#hot.get(plan.key);
    if (existing) {
      existing.lastReadAt = now;
      if (plan.kind === "logs") {
        // Materialize params snapshot before storing so caller mutations cannot affect background refreshes.
        void plan.params;
        existing.plan = plan;
      }
      if (this.#newestHotKey !== plan.key) {
        this.#hot.delete(plan.key);
        this.#hot.set(plan.key, existing);
        this.#newestHotKey = plan.key;
      }
      return existing;
    }
    if (this.#config.hotMinReads > 1) {
      const reads = (this.#reads.peek(plan.key) ?? 0) + 1;
      if (reads < this.#config.hotMinReads) {
        this.#reads.set(plan.key, reads);
        if (this.#reads.size > this.#config.maxEntries) this.#reads.evict();
        return undefined;
      }
      this.#reads.delete(plan.key);
    }
    // Materialize normalized params snapshot once on hot-key enrollment.
    void plan.params;
    const entry: HotKey = { plan, lastReadAt: now, refreshing: false, pending: false };
    this.#hot.set(plan.key, entry);
    this.#newestHotKey = plan.key;
    if (this.#hot.size > this.#config.hotKeys) {
      this.#hot.delete(this.#hot.keys().next().value as string);
    }
    return entry;
  }

  #arm(source: CacheSource, interval: number): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#armedAt = source.now();
    this.#dueAt = Date.now() + interval;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#tick(source, interval);
    }, interval);
    unrefTimer(this.#timer);
  }

  async #tick(source: CacheSource, interval: number): Promise<void> {
    this.#expireHot(source.now());
    if (this.#hot.size === 0 || this.#closed) return;
    const armedAt = this.#armedAt;
    this.#arm(source, interval);
    if (!source.active()) return;
    this.#round(true);
    if (source.ready(source.probeMethod)) {
      const head = source.head(source.probeMethod);
      if (!head || head.ageMs >= interval || (head.ageMs === 0 && source.now() === armedAt)) {
        await source.probe();
      }
    }
  }

  #round(tick: boolean): void {
    const source = this.#source;
    if (!source || this.#closed) return;
    this.#expireHot(source.now());
    if (!source.active()) return;
    let started = 0;
    for (const hot of [...this.#hot.values()]) {
      if (started >= this.#config.maxRefreshesPerTick) break;
      if (hot.refreshing || hot.pending) continue;
      if (hot.plan.kind === "logs") {
        if (hot.plan.log?.to !== "latest" || !source.ready(hot.plan.method)) continue;
        const pending = this.#lookupLogs(hot.plan, source.now(), source.head("eth_getLogs")?.block);
        if (!pending || pending.hit) continue;
        started += 1;
        hot.refreshing = true;
        void this.#readLog(source, hot.plan, pending.fetch).finally(() => {
          hot.refreshing = false;
        });
        continue;
      }
      const params = this.#stale(source, hot.plan, tick);
      if (params === undefined || !source.ready(hot.plan.method)) continue;
      started += 1;
      hot.refreshing = true;
      void this.#read(source, hot.plan, params).finally(() => {
        hot.refreshing = false;
      });
    }
  }

  #expireHot(now: number): void {
    for (const [key, hot] of this.#hot) {
      if (now - hot.lastReadAt > this.#config.hotIdleMs) {
        this.#hot.delete(key);
        this.#newestHotKey = undefined;
      }
    }
  }

  #stale(source: CacheSource, plan: CachePlan, tick: boolean): unknown {
    const interval = this.#config.refreshInterval === false ? 0 : this.#config.refreshInterval;
    if (plan.kind === "timed") {
      if (!tick) return undefined;
      const entry = this.#value(plan.key, "timed");
      if (entry) {
        const age = Math.max(source.now() - entry.at, Date.now() - entry.wallAt);
        if (age + interval < this.#config.timedMaxAgeMs) return undefined;
      }
      return plan.params;
    }
    const head = source.head(plan.method)?.block;
    const entry = this.#value(plan.key, "latest");
    if (head === undefined) return undefined;
    if (entry?.block !== undefined && entry.block >= head && source.now() - entry.at + interval <= this.#config.maxAgeMs) {
      return undefined;
    }
    return plan.params;
  }

  async #read(source: CacheSource, plan: CachePlan, params: unknown): Promise<boolean> {
    const generation = this.#generation;
    this.#refreshes += 1;
    source.emit({ type: "cache", method: plan.method, outcome: "refresh", stale: null });
    try {
      const read = await source.read(plan.method, params);
      if (generation === this.#generation) this.#fill(plan, read.result, read.block, undefined);
      return generation === this.#generation;
    } catch {
      // A failed refresh leaves the previous, still-valid entry in place.
      return false;
    }
  }

  async #readLog(source: CacheSource, plan: CachePlan, fetch: LogIndexFetch): Promise<boolean> {
    this.#refreshes += 1;
    source.emit({ type: "cache", method: "eth_getLogs", outcome: "refresh", stale: null });
    try {
      const read = await source.read("eth_getLogs", fetch.params, {
        originalParams: plan.params,
        pinRequired: true,
      });
      return this.#storeLogFetch(plan, fetch, read.result, source.now());
    } catch {
      return false;
    }
  }

  #head(
    method: string,
    context: CacheLookupContext | undefined,
  ): { block: number; ageMs: number } | undefined {
    return this.#source?.head(method) ?? context?.head;
  }

  #value(key: string, kind: Stored["kind"]): Stored | undefined {
    const entry = this.#entries.peek(key);
    if (entry?.kind !== kind) return undefined;
    return this.#entries.use(key);
  }

  #set(key: string, entry: Omit<Stored, "wallAt">): void {
    this.#warm = true;
    const hot = this.#hot.get(key);
    if (hot) {
      hot.pending = false;
      this.touch();
    }
    const previous = this.#entries.peek(key);
    if (previous) this.#bytes -= previous.bytes;
    this.#entries.set(key, { ...entry, wallAt: entry.kind === "timed" ? Date.now() : 0 });
    this.#bytes += entry.bytes;
    while (this.#entries.size > this.#config.maxEntries || this.#bytes > this.#config.maxBytes) {
      this.#bytes -= this.#entries.evict()!.bytes;
    }
    this.#logIndex?.trim(
      Math.max(0, this.#config.maxEntries - this.#entries.size),
      Math.max(0, this.#config.maxBytes - this.#bytes),
    );
  }

  #store(value: unknown): StoredCopy | undefined {
    const answer = typeof value === "object" && value !== null && this.#answers.has(value) ? value : undefined;
    const known = answer && this.#answers.get(answer);
    if (known) return known;
    const stored = this.#config.copyResults ? copyWithSize(value) : sizeOfStored(value);
    if (!stored) return undefined;
    if (answer) this.#answers.set(answer, stored);
    return stored;
  }

  #copy(value: unknown): unknown {
    return typeof value === "object" && value !== null && this.#config.copyResults ? copy(value) : value;
  }
}

const INCLUSION: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getTransactionByBlockHashAndIndex",
  "eth_getTransactionByBlockNumberAndIndex",
]);

/** The block number of a block or transaction result, or null when it has none. */
function blockOf(result: unknown): number | null {
  if (!isRecord(result)) return null;
  const field = "number" in result ? result.number : result.blockNumber;
  return parseQuantity(field);
}

const MAX_COPY_DEPTH = 64;

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

function copy(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map(copy);
  const out: Record<string, unknown> = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    setOwn(out, key, copy((value as Record<string, unknown>)[key]));
  }
  return out;
}

interface CopyState {
  bytes: number;
  valid: boolean;
}

function walkCopyWithSize(item: unknown, depth: number, path: Set<object>, state: CopyState): unknown {
  if (typeof item === "string") {
    state.bytes += 16 + item.length * 2;
    return item;
  }
  if (typeof item !== "object" || item === null) {
    state.bytes += 8;
    return item;
  }
  if (depth >= MAX_COPY_DEPTH || path.has(item)) {
    state.valid = false;
    return undefined;
  }
  path.add(item);
  if (Array.isArray(item)) {
    state.bytes += 16;
    const len = item.length;
    const out = new Array<unknown>(len);
    for (let i = 0; i < len; i += 1) {
      out[i] = walkCopyWithSize(item[i], depth + 1, path, state);
      if (!state.valid) break;
    }
    path.delete(item);
    return out;
  }
  state.bytes += 32;
  const out: Record<string, unknown> = {};
  const keys = Object.keys(item);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    state.bytes += key.length * 2;
    setOwn(out, key, walkCopyWithSize((item as Record<string, unknown>)[key], depth + 1, path, state));
    if (!state.valid) break;
  }
  path.delete(item);
  return out;
}

function copyWithSize(value: unknown): StoredCopy | undefined {
  if (typeof value === "string") return { result: value, bytes: 16 + value.length * 2 };
  const state: CopyState = { bytes: 0, valid: true };
  const result = walkCopyWithSize(value, 0, new Set(), state);
  return state.valid ? { result, bytes: state.bytes } : undefined;
}

function walkSizeOf(item: unknown, depth: number, path: Set<object>, state: CopyState): void {
  if (typeof item === "string") {
    state.bytes += 16 + item.length * 2;
    return;
  }
  if (typeof item !== "object" || item === null) {
    state.bytes += 8;
    return;
  }
  if (depth >= MAX_COPY_DEPTH || path.has(item)) {
    state.valid = false;
    return;
  }
  path.add(item);
  if (Array.isArray(item)) {
    state.bytes += 16;
    for (let i = 0; i < item.length; i += 1) {
      walkSizeOf(item[i], depth + 1, path, state);
      if (!state.valid) break;
    }
  } else {
    state.bytes += 32;
    const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      state.bytes += key.length * 2;
      walkSizeOf((item as Record<string, unknown>)[key], depth + 1, path, state);
      if (!state.valid) break;
    }
  }
  path.delete(item);
}

function sizeOfStored(value: unknown): StoredCopy | undefined {
  if (typeof value === "string") return { result: value, bytes: 16 + value.length * 2 };
  const state: CopyState = { bytes: 0, valid: true };
  walkSizeOf(value, 0, new Set(), state);
  return state.valid ? { result: value, bytes: state.bytes } : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
}

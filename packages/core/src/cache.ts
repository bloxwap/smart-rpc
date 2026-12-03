/**
 * Freshness-bounded read cache with canonical chain-policy plans and hot-key refresh.
 *
 * Sends, errors, filters, subscriptions, nonces at `"latest"`, and gas estimates are not cached.
 * Recently used log filters keep rolling indexes; exact numeric gaps are fetched through the pool.
 * @module
 */

import { coalesceKey } from "./coalesce.js";
import type { RpcEvent } from "./events.js";
import {
  completeLogResult,
  DEFAULT_LOG_INDEX_WINDOW,
  LogIndex,
  planLogQuery,
  resolveLogRange,
  type LogIndexFetch,
  type RollingLogQueryPlan,
} from "./log-index.js";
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
export const DEFAULT_CACHE_HOT_MIN_READS = 1;

/** A key not read for this long is no longer refreshed. */
export const DEFAULT_CACHE_HOT_IDLE_MS = 30_000;

/** Maximum background refreshes launched in one refresh round. */
export const DEFAULT_CACHE_MAX_REFRESHES_PER_TICK = 64;

/** Entries kept, least recently used first out. */
export const DEFAULT_CACHE_MAX_ENTRIES = 1_000;

/** Approximate bytes kept. */
export const DEFAULT_CACHE_MAX_BYTES = 8 * 1024 * 1024;

/** Blocks retained by each rolling log filter index. */
export const DEFAULT_CACHE_LOGS_WINDOW = DEFAULT_LOG_INDEX_WINDOW;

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
  /** Reads of a key required before it enters the hot set for background refresh. Default: 1. */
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

export interface CachePolicy {
  /** False when the method must never be cached. */
  classify(method: string, params: unknown): CacheKind | false;
  /** Canonical plans override the generic `classify` plus serialized-params fallback. */
  plan?: ((method: string, params: unknown) => CachePlan | undefined) | undefined;
}

export function resolveCache(value: boolean | CacheOptions | undefined): CacheConfig {
  const options = typeof value === "object" ? value : {};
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
  if (config.refreshInterval !== false && !(Number.isFinite(config.refreshInterval) && config.refreshInterval > 0)) {
    throw new Error(
      `smart-rpc cache.refreshInterval must be a positive number or false, got ${String(config.refreshInterval)}.`,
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

export interface CacheLookupContext {
  now: number;
  /** Newest trusted head, when the pool has one. */
  head: { block: number; ageMs: number } | undefined;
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
  head: (method: string) => { block: number; ageMs: number } | undefined;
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

const HEX = /^0x[0-9a-f]*$/i;

/** One pool's read cache. */
export class ReadCache {
  readonly #config: CacheConfig;
  readonly #policy: CachePolicy;
  readonly #source: CacheSource | undefined;
  readonly #entries = new Map<string, Stored>();
  /** A consecutive hit is already newest; avoid rebuilding the Map's insertion order. */
  #newestKey: string | undefined;
  readonly #hot = new Map<string, HotKey>();
  readonly #reads = new Map<string, number>();
  readonly #plans = new WeakMap<object, Map<string, CachePlan | null>>();
  readonly #logIndex: LogIndex;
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
    this.#logIndex = new LogIndex({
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
    this.#newestKey = undefined;
    this.#logIndex.invalidate();
    this.#bytes = 0;
    this.#servedHead = -1;
  }

  stats(): CacheStats {
    const logs = this.#logIndex.stats();
    return {
      hits: this.#hits,
      misses: this.#misses,
      refreshes: this.#refreshes,
      entries: this.#entries.size + logs.entries,
      bytes: this.#bytes + logs.bytes,
      hotKeys: this.#hot.size,
    };
  }

  /** The newest fresh trusted EVM head, never lower than one already returned. */
  blockNumber(): string | undefined {
    const head = this.#source?.head("eth_blockNumber");
    if (!head || head.ageMs > this.#config.maxAgeMs) return undefined;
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
    const supplied = typeof context === "object" ? context : undefined;
    const now = this.#source?.now() ?? supplied?.now ?? Date.now();
    // The pool supplies its head reader lazily. A miss retains the request-time
    // observation for its fill, even when that observation is undefined.
    let observedHead: CacheLookupContext["head"] | null = null;
    const requestHead = (): CacheLookupContext["head"] => {
      if (typeof context !== "function") return supplied?.head;
      if (observedHead === null) observedHead = context(method);
      return observedHead;
    };
    const lookupHead = (): CacheLookupContext["head"] => {
      const headMethod = plan.kind === "logs" ? "eth_getLogs" : plan.method;
      if (typeof context === "function" && headMethod === method) return requestHead();
      return this.#source?.head(headMethod) ?? requestHead();
    };
    const log = plan.kind === "logs" ? this.#lookupLogs(plan, now, lookupHead()?.block) : undefined;
    const hit = log?.hit
      ? { result: log.result, stale: log.stale }
      : plan.kind === "logs"
        ? undefined
        : this.#serve(plan, now, lookupHead);
    const source = this.#source;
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
      // LogIndex already applies this cache's copyResults policy when selecting logs.
      return { hit: true, result: log?.hit ? hit.result : this.#copy(hit.result), stale: hit.stale };
    }
    this.#misses += 1;
    const generation = this.#generation;
    const fillContext = typeof context === "function" && plan.kind !== "logs" ? { now, head: requestHead() } : supplied;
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
    };
    if (plan.kind === "logs" && log && !log.hit) miss.fetch = this.#logFetch(plan, log.fetch, now);
    return miss;
  }

  /** Re-arm a tick timer a Worker runtime dropped with the invocation that set it. */
  touch(): void {
    if (this.#hot.size === 0 || this.#closed) return;
    /* v8 ignore next -- @preserve hot keys are only added when a source exists */
    if (!this.#source) return;
    if (!this.#warm && this.#source.head(this.#source.probeMethod) === undefined) return;
    if (this.#timer !== undefined && Date.now() < this.#dueAt) return;
    this.#arm(this.#source);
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

  #plan(method: string, params: unknown): CachePlan | undefined {
    const compute = (): CachePlan | undefined => {
      const planned = this.#policy.plan?.(method, params);
      if (planned) return planned;
      if (this.#policy.plan) return undefined;
      const kind = this.#policy.classify(method, params);
      if (kind === false) return undefined;
      const key = coalesceKey(method, params);
      return key === undefined
        ? undefined
        : { kind: kind === "immutable" ? "immutable" : "latest", method, key, params: copy(params) };
    };
    if (!this.#config.immutableParams || !Array.isArray(params)) return compute();
    let methods = this.#plans.get(params);
    if (!methods) {
      methods = new Map();
      this.#plans.set(params, methods);
    }
    if (methods.has(method)) return methods.get(method) ?? undefined;
    const plan = compute();
    methods.set(method, plan ?? null);
    return plan;
  }

  #lookupLogs(plan: CachePlan, now: number, head: number | undefined) {
    if (!plan.log) return undefined;
    return this.#logIndex.lookup(plan.log, {
      head,
      now,
      maxStaleBlocks: this.#config.maxStaleBlocks,
      maxAgeMs: this.#config.maxAgeMs,
    });
  }

  #logFetch(plan: CachePlan, fetch: LogIndexFetch, now: number): CacheLogFetch {
    return {
      params: fetch.params,
      originalParams: plan.params,
      pinRequired: plan.log?.from === "latest" || plan.log?.to === "latest",
      complete: (result: unknown): unknown | undefined => {
        const stored = this.#storeLogFetch(plan, fetch, result, now);
        /* v8 ignore next -- @preserve a fetch is only attached to a plan that has a log query */
        if (!plan.log) return undefined;
        // A coalesced caller may have merged this range first. Serve its coverage instead of repeating the query.
        const completed = this.#logIndex.lookup(plan.log, {
          head: plan.log.to === "latest" ? fetch.to : undefined,
          now: this.#source?.now() ?? now,
          maxStaleBlocks: this.#config.maxStaleBlocks,
          maxAgeMs: this.#config.maxAgeMs,
        });
        if (completed?.hit) return completed.result;
        // Eviction or the rolling window may discard part of a successful full-query fetch. Return that response
        // directly instead of repeating the RPC. Partial tails and invalidated fills still require the fallback.
        const range = resolveLogRange(plan.log, fetch.to);
        return stored && range?.from === fetch.from && range.to === fetch.to
          ? completeLogResult(result, fetch.from, fetch.to, this.#config.copyResults)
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
    const logs = this.#logIndex.stats();
    while (
      this.#entries.size + logs.entries > this.#config.maxEntries ||
      this.#bytes + logs.bytes > this.#config.maxBytes
    ) {
      const oldest = this.#entries.keys().next().value;
      /* v8 ignore next -- @preserve the index trims itself to the same limits, so entries remain */
      if (oldest === undefined) break;
      const entry = this.#entries.get(oldest);
      this.#entries.delete(oldest);
      /* v8 ignore else -- @preserve the key was just read from this map */
      if (entry) this.#bytes -= entry.bytes;
    }
  }

  #serve(
    plan: CachePlan,
    now: number,
    head: () => CacheLookupContext["head"],
  ): { result: unknown; stale: number | null } | undefined {
    if (plan.kind === "timed") {
      if (this.#config.timedMaxAgeMs === 0) return undefined;
      const entry = this.#value(plan.key, "timed");
      if (!entry || now - entry.at > this.#config.timedMaxAgeMs) return undefined;
      return { result: entry.result, stale: null };
    }
    if (plan.kind === "immutable") {
      const entry = this.#value(plan.key, "immutable");
      return entry ? { result: entry.result, stale: 0 } : undefined;
    }
    if (plan.kind === "number") {
      if (plan.block === undefined || plan.exact === undefined) return undefined;
      const latest = this.#value(plan.key, "latest");
      if (latest?.block === plan.block && latest.exact === true) {
        return plan.immutable
          ? { result: latest.result, stale: 0 }
          : this.#fresh(latest, now, head());
      }
      const entry = this.#entries.get(plan.exact);
      if (entry?.kind === "immutable") {
        this.#value(plan.exact, "immutable");
        return { result: entry.result, stale: 0 };
      }
      if (entry?.kind !== "number") return undefined;
      this.#value(plan.exact, "number");
      return this.#fresh(entry, now, head());
    }
    const entry = this.#value(plan.key, "latest");
    return entry ? this.#fresh(entry, now, head()) : undefined;
  }

  #fresh(
    entry: Stored,
    now: number,
    head: { block: number; ageMs: number } | undefined,
  ): { result: unknown; stale: number | null } | undefined {
    if (now - entry.at > this.#config.maxAgeMs) return undefined;
    if (!head || entry.block === undefined) return { result: entry.result, stale: null };
    const stale = head.block - entry.block;
    if (stale < 0 || stale > this.#config.maxStaleBlocks) return undefined;
    return { result: entry.result, stale };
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
      this.#hot.delete(plan.key);
      existing.lastReadAt = now;
      existing.plan = plan;
      this.#hot.set(plan.key, existing);
      return existing;
    }
    if (this.#config.hotMinReads > 1) {
      const reads = (this.#reads.get(plan.key) ?? 0) + 1;
      if (reads < this.#config.hotMinReads) {
        this.#reads.delete(plan.key);
        this.#reads.set(plan.key, reads);
        if (this.#reads.size > this.#config.maxEntries) {
          this.#reads.delete(this.#reads.keys().next().value as string);
        }
        return undefined;
      }
      this.#reads.delete(plan.key);
    }
    const entry: HotKey = { plan, lastReadAt: now, refreshing: false, pending: false };
    this.#hot.set(plan.key, entry);
    if (this.#hot.size > this.#config.hotKeys) {
      this.#hot.delete(this.#hot.keys().next().value as string);
    }
    return entry;
  }

  #arm(source: CacheSource): void {
    if (this.#config.refreshInterval === false) return;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#armedAt = source.now();
    this.#dueAt = Date.now() + this.#config.refreshInterval;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#tick();
    }, this.#config.refreshInterval);
    unrefTimer(this.#timer);
  }

  async #tick(): Promise<void> {
    const source = this.#source;
    const interval = this.#config.refreshInterval;
    /* v8 ignore next -- @preserve the timer is only armed when a source and interval exist */
    if (!source || interval === false) return;
    this.#expireHot(source.now());
    if (this.#hot.size === 0 || this.#closed) return;
    const armedAt = this.#armedAt;
    this.#arm(source);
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
        void this.#readLog(hot.plan, pending.fetch).finally(() => {
          hot.refreshing = false;
        });
        continue;
      }
      const params = this.#stale(hot.plan, tick);
      if (params === undefined || !source.ready(hot.plan.method)) continue;
      started += 1;
      hot.refreshing = true;
      void this.#read(hot.plan.method, params).finally(() => {
        hot.refreshing = false;
      });
    }
  }

  #expireHot(now: number): void {
    for (const [key, hot] of this.#hot) {
      if (now - hot.lastReadAt > this.#config.hotIdleMs) this.#hot.delete(key);
    }
  }

  #stale(plan: CachePlan, tick: boolean): unknown {
    const source = this.#source;
    /* v8 ignore next -- @preserve the caller returns first when there is no source */
    if (!source) return undefined;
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
    /* v8 ignore next -- @preserve logs and timed plans are handled before this call */
    if (plan.kind !== "latest") return undefined;
    const head = source.head(plan.method)?.block;
    const entry = this.#value(plan.key, "latest");
    if (head === undefined) return undefined;
    if (entry?.block !== undefined && entry.block >= head && source.now() - entry.at + interval <= this.#config.maxAgeMs) {
      return undefined;
    }
    return plan.params;
  }

  async #read(method: string, params: unknown): Promise<boolean> {
    const source = this.#source;
    const plan = this.#plan(method, params);
    /* v8 ignore next -- @preserve the round checks source, plan and closed synchronously first */
    if (!source || !plan || this.#closed) return false;
    const generation = this.#generation;
    this.#refreshes += 1;
    source.emit({ type: "cache", method, outcome: "refresh", stale: null });
    try {
      const read = await source.read(method, params);
      if (generation === this.#generation) this.#fill(plan, read.result, read.block, undefined);
      return generation === this.#generation;
    } catch {
      // A failed refresh leaves the previous, still-valid entry in place.
      return false;
    }
  }

  async #readLog(plan: CachePlan, fetch: LogIndexFetch): Promise<boolean> {
    const source = this.#source;
    /* v8 ignore next -- @preserve the round checks source and closed synchronously first */
    if (!source || this.#closed) return false;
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
    const entry = this.#entries.get(key);
    if (entry?.kind !== kind) return undefined;
    if (this.#newestKey !== key) {
      this.#entries.delete(key);
      this.#entries.set(key, entry);
      this.#newestKey = key;
    }
    return entry;
  }

  #set(key: string, entry: Omit<Stored, "wallAt">): void {
    this.#warm = true;
    const hot = this.#hot.get(key);
    if (hot) {
      hot.pending = false;
      this.touch();
    }
    const previous = this.#entries.get(key);
    if (previous) {
      this.#bytes -= previous.bytes;
      this.#entries.delete(key);
    }
    this.#entries.set(key, { ...entry, wallAt: Date.now() });
    this.#newestKey = key;
    this.#bytes += entry.bytes;
    for (const [oldest, old] of this.#entries) {
      if (this.#entries.size <= this.#config.maxEntries && this.#bytes <= this.#config.maxBytes) break;
      this.#entries.delete(oldest);
      this.#bytes -= old.bytes;
    }
    this.#logIndex.trim(
      Math.max(0, this.#config.maxEntries - this.#entries.size),
      Math.max(0, this.#config.maxBytes - this.#bytes),
    );
  }

  #store(value: unknown): { result: unknown; bytes: number } {
    return this.#config.copyResults ? copyWithSize(value) : { result: value, bytes: sizeOf(value) };
  }

  #copy(value: unknown): unknown {
    return this.#config.copyResults ? copy(value) : value;
  }
}

/** Where an EVM method carries its block tag and whether an omitted tag means latest. */
interface BlockSlot {
  index: number;
  implied: boolean;
  latest: boolean;
  state: boolean;
}

const BLOCK_SLOTS: ReadonlyMap<string, BlockSlot> = new Map([
  ["eth_call", { index: 1, implied: true, latest: true, state: true }],
  ["eth_getBalance", { index: 1, implied: true, latest: true, state: true }],
  ["eth_getCode", { index: 1, implied: true, latest: true, state: true }],
  ["eth_getStorageAt", { index: 2, implied: true, latest: true, state: true }],
  ["eth_getTransactionCount", { index: 1, implied: true, latest: false, state: true }],
  ["eth_getBlockByNumber", { index: 0, implied: false, latest: true, state: false }],
  ["eth_getSystemTxsByBlockNumber", { index: 0, implied: false, latest: true, state: false }],
  ["eth_getBlockTransactionCountByNumber", { index: 0, implied: false, latest: false, state: false }],
  ["eth_getTransactionByBlockNumberAndIndex", { index: 0, implied: false, latest: false, state: false }],
]);

const BY_HASH: ReadonlySet<string> = new Set([
  "eth_getBlockByHash",
  "eth_getSystemTxsByBlockHash",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getBlockTransactionCountByHash",
  "eth_getTransactionByBlockHashAndIndex",
]);

const INCLUSION: ReadonlySet<string> = new Set([
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getTransactionByBlockHashAndIndex",
  "eth_getTransactionByBlockNumberAndIndex",
]);

const ALWAYS_IMMUTABLE: ReadonlySet<string> = new Set([
  "eth_getBlockByHash",
  "eth_getSystemTxsByBlockHash",
  "eth_getBlockTransactionCountByHash",
  "eth_getTransactionByBlockHashAndIndex",
]);

const NEVER: ReadonlySet<string> = new Set([
  "eth_subscribe",
  "eth_unsubscribe",
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_feeHistory",
  "eth_maxPriorityFeePerGas",
  "eth_blobBaseFee",
  "eth_sendRawTransaction",
  "eth_sendRawTransactionSync",
  "eth_sendTransaction",
  "eth_sign",
  "eth_signTransaction",
]);

export interface EvmCachePolicyOptions {
  /** Allow rolling and block-hash log plans. Disable for chains with nonstandard empty-log finality. Default: true. */
  logs?: boolean | undefined;
  /**
   * Keep finalized-tag results, EIP-1898 hash results, and block-hash logs until eviction.
   * Numbered state, receipts, and transactions stay fresh: a height can be replaced without repeating its block object.
   * Default: false.
   */
  immutable?: boolean | undefined;
  /** Return true for `eth_call` targets whose block tag is ignored and whose entries are bounded only by age. */
  isTimedCall?: ((call: unknown) => boolean) | undefined;
}

/** Compute one canonical EVM plan. Safe/finalized stay distinct and fresh; pending is never cached. */
export function evmCachePlan(
  method: string,
  params: unknown,
  options: EvmCachePolicyOptions = {},
): CachePlan | undefined {
  if (NEVER.has(method)) return undefined;
  if (method === "eth_chainId") {
    return { kind: "immutable", method, key: "eth_chainId", params: [] };
  }
  if (!Array.isArray(params)) return undefined;
  const normalized = normalize(params) as unknown[];
  if (method === "eth_getLogs") {
    if (options.logs === false) return undefined;
    const log = planLogQuery(normalized);
    if (log?.kind === "rolling") {
      return { kind: "logs", method, key: log.key, params: rollingLogParams(log), log };
    }
    if (log?.kind === "blockHash") {
      return {
        kind: options.immutable ? "immutable" : "latest",
        method,
        key: log.key,
        params: [log.filter],
      };
    }
    return undefined;
  }
  if (BY_HASH.has(method)) {
    const key = coalesceKey(method, normalized);
    if (key === undefined) return undefined;
    // A transaction hash can leave the canonical chain. Only hash-identified block reads are permanent.
    const immutable = ALWAYS_IMMUTABLE.has(method);
    return { kind: immutable ? "immutable" : "latest", method, key, params: normalized };
  }
  const slot = BLOCK_SLOTS.get(method);
  if (!slot || normalized.length < slot.index) return undefined;
  if (method === "eth_call" && options.isTimedCall?.(normalized[0])) {
    const key = coalesceKey(method, withTag(normalized, slot.index, "latest"));
    return key === undefined ? undefined : { kind: "timed", method, key, params: normalized };
  }
  const tag = readTag(normalized[slot.index], slot.implied);
  if (tag === undefined) return undefined;
  if (tag === "hash" || tag === "fresh" || tag === "finalized" || tag === "earliest") {
    const key = coalesceKey(method, normalized);
    if (key === undefined) return undefined;
    // `earliest` stays on its own key. It is not block 0 until a node says so, and a later prune can move it.
    const immutable =
      options.immutable === true && (tag === "finalized" || tag === "hash");
    return { kind: immutable ? "immutable" : "latest", method, key, params: normalized };
  }
  const key = coalesceKey(method, withTag(normalized, slot.index, "latest"));
  if (key === undefined) return undefined;
  if (tag === "latest") {
    return slot.latest ? { kind: "latest", method, key, params: normalized } : undefined;
  }
  const exact = coalesceKey(method, withTag(normalized, slot.index, toHexQuantity(tag)));
  /* v8 ignore next -- @preserve the exact key differs from a serializable key by one string */
  if (exact === undefined) return undefined;
  return {
    kind: "number",
    method,
    key,
    params: normalized,
    block: tag,
    exact,
    guard: slot.state,
    immutable: false,
  };
}

/** EVM cache policy. Numbered state stays fresh unless a no-reorg chain explicitly opts into immutable results. */
export function evmCachePolicy(options: EvmCachePolicyOptions = {}): CachePolicy {
  const plan = (method: string, params: unknown): CachePlan | undefined => evmCachePlan(method, params, options);
  return {
    plan,
    classify(method: string, params: unknown): CacheKind | false {
      const planned = plan(method, params);
      if (!planned) return false;
      return planned.kind === "immutable" || planned.immutable === true ? "immutable" : "fresh";
    },
  };
}

/** A finality tag, latest, a block number, EIP-1898 hash, or undefined for a tag that is never cached. */
function readTag(tag: unknown, implied: boolean): "latest" | "fresh" | "finalized" | "earliest" | "hash" | number | undefined {
  if (tag === undefined) return implied ? "latest" : undefined;
  if (tag === "latest") return "latest";
  if (tag === "safe") return "fresh";
  if (tag === "finalized") return "finalized";
  if (tag === "earliest") return "earliest";
  if (typeof tag === "string") return parseQuantity(tag) ?? undefined;
  if (!isRecord(tag)) return undefined;
  if (typeof tag.blockHash === "string") return "hash";
  return readTag(tag.blockNumber, false);
}

function withTag(params: readonly unknown[], index: number, tag: string): unknown[] {
  const next = params.slice();
  next[index] = tag;
  return next;
}

function rollingLogParams(plan: RollingLogQueryPlan): unknown {
  return [{
    ...plan.filter,
    fromBlock: plan.from === "latest" ? "latest" : toHexQuantity(plan.from),
    toBlock: plan.to === "latest" ? "latest" : toHexQuantity(plan.to),
  }];
}

/** The block number of a block or transaction result, or null when it has none. */
function blockOf(result: unknown): number | null {
  if (!isRecord(result)) return null;
  const field = "number" in result ? result.number : result.blockNumber;
  return parseQuantity(field);
}

/** A deep copy of JSON params with every hex string lower-cased. */
function normalize(value: unknown): unknown {
  if (typeof value === "string") return HEX.test(value) ? value.toLowerCase() : value;
  if (Array.isArray(value)) return value.map(normalize);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = normalize(value[key]);
    return out;
  }
  return value;
}

function copy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copy);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) out[key] = copy(value[key]);
    return out;
  }
  return value;
}

function copyWithSize(value: unknown): { result: unknown; bytes: number } {
  let bytes = 0;
  const walk = (item: unknown): unknown => {
    if (typeof item === "string") {
      bytes += 16 + item.length * 2;
      return item;
    }
    if (Array.isArray(item)) {
      bytes += 16;
      return item.map(walk);
    }
    if (isRecord(item)) {
      bytes += 32;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(item)) {
        bytes += key.length * 2;
        out[key] = walk(item[key]);
      }
      return out;
    }
    bytes += 8;
    return item;
  };
  return { result: walk(value), bytes };
}

function sizeOf(value: unknown): number {
  if (typeof value === "string") return 16 + value.length * 2;
  if (Array.isArray(value)) {
    let total = 16;
    for (const item of value) total += sizeOf(item);
    return total;
  }
  if (isRecord(value)) {
    let total = 32;
    for (const key of Object.keys(value)) total += key.length * 2 + sizeOf(value[key]);
    return total;
  }
  return 8;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
}

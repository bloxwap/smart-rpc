/**
 * Canonical EVM cache planning and policy.
 *
 * Kept in its own module so non-EVM transports (Solana, Tron) and the package root
 * do not pay for EVM planning tables in split ESM bundles.
 * @module
 */

import type { CacheKind, CacheLogSupport, CachePlan, CachePlanKind, CachePolicy } from "./cache.js";
import { normalizedKey, normalizedTaggedKey, normalizedTaggedPair } from "./coalesce.js";
import {
  completeLogResult,
  LogIndex,
  planLogQuery,
  resolveLogRange,
  type RollingLogQueryPlan,
} from "./log-index.js";
import { parseQuantity, toHexQuantity } from "./quantity.js";

const EVM_LOG_SUPPORT: CacheLogSupport = {
  create: (options) => new LogIndex(options),
  resolveRange: resolveLogRange,
  completeResult: completeLogResult,
};

/** Where an EVM method carries its block tag and whether an omitted tag means latest. */
interface BlockSlot {
  index: number;
  implied: boolean;
  latest: boolean;
  state: boolean;
}

const BLOCK_SLOTS: ReadonlyMap<string, BlockSlot> = /* @__PURE__ */ new Map([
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

const BY_HASH: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "eth_getBlockByHash",
  "eth_getSystemTxsByBlockHash",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_getBlockTransactionCountByHash",
  "eth_getTransactionByBlockHashAndIndex",
]);

const ALWAYS_IMMUTABLE: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "eth_getBlockByHash",
  "eth_getSystemTxsByBlockHash",
  "eth_getBlockTransactionCountByHash",
  "eth_getTransactionByBlockHashAndIndex",
]);

const NEVER: ReadonlySet<string> = /* @__PURE__ */ new Set([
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

const HEX = /^0x[0-9a-f]*$/i;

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

/**
 * Monomorphic cache plan with a prototype `params` getter so cache hits avoid deep-cloning
 * normalized params AND avoid V8 slow-mode `Object.defineProperty` transitions.
 */
class EvmCachePlan implements CachePlan {
  readonly kind: CachePlanKind;
  readonly method: string;
  readonly key: string;
  readonly log: RollingLogQueryPlan | undefined;
  readonly block: number | undefined;
  readonly exact: string | undefined;
  readonly guard: boolean | undefined;
  readonly immutable: boolean | undefined;
  #raw: unknown;
  #params: unknown;
  #ready: boolean;

  constructor(
    kind: CachePlanKind,
    method: string,
    key: string,
    raw: unknown,
    log?: RollingLogQueryPlan,
    block?: number,
    exact?: string,
    guard?: boolean,
    immutable?: boolean,
  ) {
    this.kind = kind;
    this.method = method;
    this.key = key;
    this.log = log;
    this.block = block;
    this.exact = exact;
    this.guard = guard;
    this.immutable = immutable;
    this.#raw = raw;
    this.#params = undefined;
    this.#ready = false;
  }

  get params(): unknown {
    if (!this.#ready) {
      this.#ready = true;
      this.#params = this.log ? rollingLogParams(this.log) : normalize(this.#raw);
      this.#raw = undefined;
    }
    return this.#params;
  }
}

/** Compute one canonical EVM plan. Safe/finalized stay distinct and fresh; pending is never cached. */
export function evmCachePlan(
  method: string,
  params: unknown,
  options: EvmCachePolicyOptions = {},
): CachePlan | undefined {
  if (NEVER.has(method)) return undefined;
  if (method === "eth_chainId") {
    return new EvmCachePlan("immutable", method, "eth_chainId", []);
  }
  if (!Array.isArray(params)) return undefined;
  if (method === "eth_getLogs") {
    if (options.logs === false) return undefined;
    const log = planLogQuery(params);
    if (log?.kind === "rolling") {
      return new EvmCachePlan("logs", method, log.key, params, log);
    }
    if (log?.kind === "blockHash") {
      return new EvmCachePlan(options.immutable ? "immutable" : "latest", method, log.key, params);
    }
    return undefined;
  }
  if (BY_HASH.has(method)) {
    const key = normalizedKey(method, params);
    if (key === undefined) return undefined;
    // A transaction hash can leave the canonical chain. Only hash-identified block reads are permanent.
    const immutable = ALWAYS_IMMUTABLE.has(method);
    return new EvmCachePlan(immutable ? "immutable" : "latest", method, key, params);
  }
  const slot = BLOCK_SLOTS.get(method);
  if (!slot || params.length < slot.index) return undefined;
  if (method === "eth_call" && options.isTimedCall?.(params[0])) {
    const key = normalizedTaggedKey(method, params, slot.index, "latest");
    return key === undefined ? undefined : new EvmCachePlan("timed", method, key, params);
  }
  const tag = readTag(params[slot.index], slot.implied);
  if (tag === undefined) return undefined;
  if (tag === "hash" || tag === "fresh" || tag === "finalized" || tag === "earliest") {
    const key = normalizedKey(method, params);
    if (key === undefined) return undefined;
    // `earliest` stays on its own key. It is not block 0 until a node says so, and a later prune can move it.
    const immutable =
      options.immutable === true && (tag === "finalized" || tag === "hash");
    return new EvmCachePlan(immutable ? "immutable" : "latest", method, key, params);
  }
  if (tag === "latest") {
    if (!slot.latest) return undefined;
    const key = normalizedTaggedKey(method, params, slot.index, "latest");
    return key === undefined ? undefined : new EvmCachePlan("latest", method, key, params);
  }
  const pair = normalizedTaggedPair(method, params, slot.index, toHexQuantity(tag));
  if (pair === undefined) return undefined;
  return new EvmCachePlan("number", method, pair.key, params, undefined, tag, pair.exact, slot.state, false);
}

/** EVM cache policy. Numbered state stays fresh unless a no-reorg chain explicitly opts into immutable results. */
export function evmCachePolicy(options: EvmCachePolicyOptions = {}): CachePolicy {
  const plan = (method: string, params: unknown): CachePlan | undefined => evmCachePlan(method, params, options);
  return {
    plan,
    logIndex: options.logs === false ? undefined : EVM_LOG_SUPPORT,
    classify(method: string, params: unknown): CacheKind | false {
      const planned = plan(method, params);
      if (!planned) return false;
      return planned.kind === "immutable" || planned.immutable === true ? "immutable" : "fresh";
    },
  };
}

const MAX_NORMALIZE_DEPTH = 64;

/** A finality tag, latest, a block number, EIP-1898 hash, or undefined for a tag that is never cached. */
function readTag(tag: unknown, implied: boolean): "latest" | "fresh" | "finalized" | "earliest" | "hash" | number | undefined {
  if (tag === undefined) return implied ? "latest" : undefined;
  if (typeof tag === "string") return readStringTag(tag);
  if (!isRecord(tag)) return undefined;
  if (typeof tag.blockHash === "string") return "hash";
  return typeof tag.blockNumber === "string" ? readStringTag(tag.blockNumber) : undefined;
}

function readStringTag(tag: string): "latest" | "fresh" | "finalized" | "earliest" | number | undefined {
  if (tag === "latest") return "latest";
  if (tag === "safe") return "fresh";
  if (tag === "finalized") return "finalized";
  if (tag === "earliest") return "earliest";
  return parseQuantity(tag) ?? undefined;
}

function rollingLogParams(plan: RollingLogQueryPlan): unknown {
  return [{
    ...plan.filter,
    fromBlock: plan.from === "latest" ? "latest" : toHexQuantity(plan.from),
    toBlock: plan.to === "latest" ? "latest" : toHexQuantity(plan.to),
  }];
}

function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

/** A deep copy of JSON params with every hex string lower-cased. */
function normalize(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return HEX.test(value) ? value.toLowerCase() : value;
  if (typeof value !== "object" || value === null) return value;
  if (depth >= MAX_NORMALIZE_DEPTH) return undefined;
  const toJson: unknown = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJson === "function") return normalize(toJson.call(value), depth + 1);
  if (Array.isArray(value)) return value.map((item) => normalize(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) setOwn(out, key, normalize((value as Record<string, unknown>)[key], depth + 1));
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

import { coalesceKey, normalizedFilterKey } from "./coalesce.js";
import { LruMap } from "./lru.js";
import { parseQuantity, toHexQuantity } from "./quantity.js";

/** Blocks retained by each rolling filter index. */
export const DEFAULT_LOG_INDEX_WINDOW = 1_000;

/** Filter indexes retained, least recently used first out. */
export const DEFAULT_LOG_INDEX_MAX_ENTRIES = 1_000;

/** Approximate bytes retained across all filter indexes. */
export const DEFAULT_LOG_INDEX_MAX_BYTES = 8 * 1024 * 1024;

export type LogFilter = Record<string, unknown>;
export type LogValue = Record<string, unknown>;
export type LogBlockBound = number | "latest";

export interface RollingLogQueryPlan {
  kind: "rolling";
  /** Canonical identity of address/topics and all other non-range filter fields. */
  key: string;
  /** Normalized filter without `fromBlock` or `toBlock`. */
  filter: LogFilter;
  from: LogBlockBound;
  to: LogBlockBound;
}

export interface BlockHashLogQueryPlan {
  kind: "blockHash";
  /** Canonical identity including the block hash, suitable for a separate immutable cache. */
  key: string;
  filter: LogFilter;
}

export type LogQueryPlan = RollingLogQueryPlan | BlockHashLogQueryPlan;

export interface LogIndexOptions {
  /** Inclusive block span retained per filter. Default: 1000. */
  window?: number | undefined;
  /** Maximum number of filter indexes. Default: 1000. */
  maxEntries?: number | undefined;
  /** Approximate memory budget across indexes and their logs. Default: 8 MiB. */
  maxBytes?: number | undefined;
  /**
   * Deep-copy logs on input and output. When false, input logs and selected logs are shared and must be treated as
   * immutable by both the provider and caller. Default: true.
   */
  copyResults?: boolean | undefined;
}

export interface LogIndexConfig {
  window: number;
  maxEntries: number;
  maxBytes: number;
  copyResults: boolean;
}

export interface LogRange {
  from: number;
  to: number;
}

export interface LogIndexLookupContext {
  /** Newest trusted chain head. Required when either filter bound is `latest`. */
  head: number | undefined;
  /** Allowed head lag for a latest-ended hit. Numeric ranges never use this slack. Default: 0. */
  maxStaleBlocks?: number | undefined;
  /** Maximum age of a latest-ended hit. Numeric ranges do not expire by age. Default: Infinity. */
  maxAgeMs?: number | undefined;
  /** Clock reading used for freshness checks. Default: Date.now(). */
  now?: number | undefined;
}

export interface LogIndexHit {
  hit: true;
  result: LogValue[];
  /** Blocks behind the supplied head for a latest-ended query; always zero for a numeric end. */
  stale: number;
  /** The exact inclusive range answered, which can end before the head when stale hits are allowed. */
  range: LogRange;
}

export interface LogIndexFetch {
  kind: "seed" | "range" | "tail" | "refresh";
  key: string;
  filter: LogFilter;
  from: number;
  to: number;
  /** Numeric, closed-range params for the pool to fetch. No network request is made by this module. */
  params: [LogFilter & { fromBlock: string; toBlock: string }];
  /**
   * Merge a successful response for exactly this fetch. Returns false for malformed/out-of-range results, a changed
   * base index, or invalidation while the request was in flight. `at` defaults to Date.now().
   */
  fill: (result: unknown, at?: number) => boolean;
}

export interface LogIndexMiss {
  hit: false;
  fetch: LogIndexFetch;
}

export interface LogIndexStats {
  /** Number of filter indexes, not the number of logs. */
  entries: number;
  logs: number;
  bytes: number;
}

interface StoredLog {
  blockNumber: number;
  logIndex: number;
  value: LogValue;
  bytes: number;
  flatTopics: boolean;
}

interface Entry {
  from: number;
  to: number;
  logs: StoredLog[];
  bytes: number;
  updatedAt: number;
}

/** What the first fill of a shared upstream answer produced, for the callers that fill with the same answer. */
interface SharedFill {
  readonly key: string;
  readonly from: number;
  readonly to: number;
  readonly incoming: StoredLog[];
  /** The index entry this answer was last merged into. While it is current, merging again changes nothing. */
  entry: Entry | undefined;
}

interface ParsedLog extends StoredLog {
  fingerprint: string | undefined;
}

class RollingLogPlan implements RollingLogQueryPlan {
  readonly kind = "rolling" as const;
  readonly key: string;
  readonly from: LogBlockBound;
  readonly to: LogBlockBound;
  #raw: LogFilter | undefined;
  #filter: LogFilter | undefined;

  constructor(key: string, from: LogBlockBound, to: LogBlockBound, raw: LogFilter) {
    this.key = key;
    this.from = from;
    this.to = to;
    this.#raw = raw;
  }

  get filter(): LogFilter {
    if (this.#filter === undefined) {
      this.#filter = normalizeFilter(this.#raw!, true);
      this.#raw = undefined;
    }
    return this.#filter;
  }
}

class BlockHashLogPlan implements BlockHashLogQueryPlan {
  readonly kind = "blockHash" as const;
  readonly key: string;
  #raw: LogFilter | undefined;
  #filter: LogFilter | undefined;

  constructor(key: string, raw: LogFilter) {
    this.key = key;
    this.#raw = raw;
  }

  get filter(): LogFilter {
    if (this.#filter === undefined) {
      this.#filter = normalizeFilter(this.#raw!, false);
      this.#raw = undefined;
    }
    return this.#filter;
  }
}

/** Parse an eth_getLogs argument into a rolling plan or an explicitly separate block-hash plan. */
export function planLogQuery(params: unknown): LogQueryPlan | undefined {
  if (!Array.isArray(params) || params.length !== 1 || !isRecord(params[0])) return undefined;
  const raw = params[0];
  if (raw.blockHash !== undefined && raw.blockHash !== null) {
    if (typeof raw.blockHash !== "string") return undefined;
    const key = normalizedFilterKey(raw, false);
    return key === undefined ? undefined : new BlockHashLogPlan(key, raw);
  }
  const from = readBound(raw.fromBlock);
  const to = readBound(raw.toBlock);
  if (from === undefined || to === undefined) return undefined;
  const key = normalizedFilterKey(raw, true);
  if (key === undefined) return undefined;
  return new RollingLogPlan(key, from, to, raw);
}

export function resolveLogIndexConfig(options: LogIndexOptions = {}): LogIndexConfig {
  const config: LogIndexConfig = {
    window: options.window ?? DEFAULT_LOG_INDEX_WINDOW,
    maxEntries: options.maxEntries ?? DEFAULT_LOG_INDEX_MAX_ENTRIES,
    maxBytes: options.maxBytes ?? DEFAULT_LOG_INDEX_MAX_BYTES,
    copyResults: options.copyResults ?? true,
  };
  if (!Number.isInteger(config.window) || config.window < 1) {
    throw new Error(`smart-rpc logIndex.window must be a positive integer, got ${String(config.window)}.`);
  }
  if (!Number.isInteger(config.maxEntries) || config.maxEntries < 0) {
    throw new Error(`smart-rpc logIndex.maxEntries must be a non-negative integer, got ${String(config.maxEntries)}.`);
  }
  if (!Number.isFinite(config.maxBytes) || config.maxBytes < 0) {
    throw new Error(`smart-rpc logIndex.maxBytes must be a finite number, 0 or more, got ${String(config.maxBytes)}.`);
  }
  return config;
}

/** Resolve omitted/latest bounds against a trusted head, rejecting inverted ranges. */
export function resolveLogRange(plan: RollingLogQueryPlan, head: number | undefined): LogRange | undefined {
  if (head !== undefined && (!Number.isSafeInteger(head) || head < 0)) return undefined;
  const from = plan.from === "latest" ? head : plan.from;
  const to = plan.to === "latest" ? head : plan.to;
  if (from === undefined || to === undefined || from > to) return undefined;
  return { from, to };
}

/**
 * Chain-local rolling log indexes. Use one instance per pool/chain and invalidate it on observed reorgs.
 * All fetch execution, endpoint capability checks, cancellation, and retry policy remain with the integrator.
 */
export class LogIndex {
  readonly #config: LogIndexConfig;
  readonly #entries = new LruMap<Entry>();
  readonly #answers = new Map<object, SharedFill | undefined>();
  #bytes = 0;
  #logs = 0;
  #generation = 0;

  constructor(options: LogIndexOptions | LogIndexConfig = {}) {
    this.#config = resolveLogIndexConfig(options);
  }

  stats(): LogIndexStats {
    return { entries: this.#entries.size, logs: this.#logs, bytes: this.#bytes };
  }

  /**
   * Answer a covered range or describe the exact range to fetch. Latest-ended hits obey freshness bounds; numeric
   * hits require complete coverage. A miss retains the old index until `fetch.fill` succeeds.
   */
  lookup(plan: RollingLogQueryPlan, context: LogIndexLookupContext): LogIndexHit | LogIndexMiss | undefined {
    const range = resolveLogRange(plan, context.head);
    if (!range) return undefined;
    const now = context.now ?? Date.now();
    const maxStale = context.maxStaleBlocks ?? 0;
    const maxAge = context.maxAgeMs ?? Number.POSITIVE_INFINITY;
    const entry = this.#entries.use(plan.key);

    if (entry) {
      const startsCovered = range.from >= entry.from && range.from <= entry.to;
      const stale = Math.max(0, range.to - entry.to);
      const endCovered = range.to <= entry.to || (plan.to === "latest" && stale <= maxStale);
      const fresh = plan.to !== "latest" || now - entry.updatedAt <= maxAge;
      if (startsCovered && endCovered && fresh) {
        const servedTo = range.to < entry.to ? range.to : entry.to;
        return {
          hit: true,
          result: selectLogs(entry.logs, range.from, servedTo, this.#config.copyResults),
          stale: plan.to === "latest" ? stale : 0,
          range: { from: range.from, to: servedTo },
        };
      }
    }

    let kind: LogIndexFetch["kind"] = entry ? "range" : "seed";
    let from = range.from;
    if (entry && range.from >= entry.from && range.from <= entry.to + 1 && range.to > entry.to) {
      kind = "tail";
      from = entry.to + 1;
    } else if (entry && plan.to === "latest" && range.from >= entry.from && range.to <= entry.to) {
      kind = "refresh";
    }

    const filter = copy(plan.filter) as LogFilter;
    const fetchFilter = {
      ...filter,
      fromBlock: toHexQuantity(from),
      toBlock: toHexQuantity(range.to),
    };
    const generation = this.#generation;
    return {
      hit: false,
      fetch: {
        kind,
        key: plan.key,
        filter,
        from,
        to: range.to,
        params: [fetchFilter],
        fill: (result: unknown, at: number = Date.now()): boolean =>
          this.#merge(plan.key, from, range.to, result, entry, generation, at, filter),
      },
    };
  }

  /** Discard all chain data and prevent every outstanding pre-invalidation fill from being stored. */
  invalidate(): void {
    this.#generation += 1;
    this.#entries.clear();
    this.#bytes = 0;
    this.#logs = 0;
  }

  /** Note a new upstream answer, so callers that fill with the same object parse and merge it once. */
  answered(result: object): void {
    this.#answers.set(result, undefined);
  }

  /** Release every noted answer once its callers have filled. */
  forgetAnswers(): void {
    this.#answers.clear();
  }

  /** Evict least-recently-used indexes until both supplied shared-cache allowances are met. */
  trim(maxEntries: number, maxBytes: number): void {
    while (this.#entries.size > maxEntries || this.#bytes > maxBytes) {
      const old = this.#entries.evict();
      /* v8 ignore next -- @preserve an empty index holds no bytes, so it is within every non-negative allowance */
      if (old === undefined) return;
      this.#bytes -= old.bytes;
      this.#logs -= old.logs.length;
    }
  }

  #merge(
    key: string,
    from: number,
    to: number,
    result: unknown,
    expected: Entry | undefined,
    generation: number,
    updatedAt: number,
    filter: LogFilter,
  ): boolean {
    if (generation !== this.#generation) return false;
    const base = this.#entries.peek(key);
    // A replaced base makes a tail stale. Concurrent first seeds may still merge into the base created by a sibling.
    if (expected !== undefined && base !== expected) return false;
    const answer = typeof result === "object" && result !== null && this.#answers.has(result) ? result : undefined;
    const known = answer && this.#answers.get(answer);
    const shared = known && known.key === key && known.from === from && known.to === to ? known : undefined;
    if (shared && base && shared.entry === base) {
      // This answer already produced the current entry: only its age and recency change.
      const entry: Entry = { ...base, updatedAt };
      this.#set(key, entry);
      shared.entry = entry;
      return true;
    }
    const incoming = shared?.incoming ?? parseLogs(result, from, to, this.#config.copyResults, filter);
    if (!incoming) return false;

    let low = from;
    let high = to;
    let logs: StoredLog[];
    if (base && from === base.to + 1) {
      low = Math.max(base.from, high - this.#config.window + 1);
      logs = concatWindow(base.logs, incoming, low);
    } else if (base && to === base.from - 1) {
      high = base.to;
      low = Math.max(from, high - this.#config.window + 1);
      logs = concatWindow(incoming, base.logs, low);
    } else if (base && from <= base.to && to >= base.from) {
      high = Math.max(to, base.to);
      low = Math.max(Math.min(from, base.from), high - this.#config.window + 1);
      const retained: StoredLog[] = [];
      for (let i = firstAtBlock(base.logs, low); i < base.logs.length; i += 1) {
        const log = base.logs[i]!;
        if (log.blockNumber < from || log.blockNumber > to) retained.push(log);
      }
      const inStart = firstAtBlock(incoming, low);
      for (let i = inStart; i < incoming.length; i += 1) retained.push(incoming[i]!);
      logs = retained.sort(byPosition);
    } else {
      low = Math.max(low, high - this.#config.window + 1);
      const start = firstAtBlock(incoming, low);
      logs = start === 0 ? incoming : incoming.slice(start);
    }

    const entry: Entry = { from: low, to: high, logs, bytes: entryBytes(key, logs), updatedAt };
    this.#set(key, entry);
    if (answer) this.#answers.set(answer, { key, from, to, incoming, entry });
    return true;
  }

  #set(key: string, entry: Entry): void {
    const previous = this.#entries.peek(key);
    if (previous) {
      this.#bytes -= previous.bytes;
      this.#logs -= previous.logs.length;
    }
    this.#entries.set(key, entry);
    this.#bytes += entry.bytes;
    this.#logs += entry.logs.length;
    this.trim(this.#config.maxEntries, this.#config.maxBytes);
  }
}

/** Concatenate two sorted log arrays keeping only entries at or above `low` in a single allocation. */
function concatWindow(left: readonly StoredLog[], right: readonly StoredLog[], low: number): StoredLog[] {
  const leftStart = firstAtBlock(left, low);
  const leftCount = left.length - leftStart;
  const rightStart = leftCount === 0 ? firstAtBlock(right, low) : 0;
  const rightCount = right.length - rightStart;
  const out = new Array<StoredLog>(leftCount + rightCount);
  for (let i = 0; i < leftCount; i += 1) out[i] = left[leftStart + i]!;
  for (let i = 0; i < rightCount; i += 1) out[leftCount + i] = right[rightStart + i]!;
  return out;
}

function readBound(bound: unknown): LogBlockBound | undefined {
  if (bound === undefined || bound === null || bound === "latest") return "latest";
  // `earliest` is not genesis on a pruned node. Leave the tag unindexed so the request is sent unchanged.
  if (bound === "earliest") return undefined;
  const parsed = parseQuantity(bound);
  return parsed === null ? undefined : parsed;
}

const MAX_LOG_DEPTH = 64;

function setOwn(target: LogFilter, key: string, value: unknown): void {
  if (key === "__proto__") {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  } else {
    target[key] = value;
  }
}

function normalizeFilter(filter: LogFilter, omitRange: boolean): LogFilter {
  const out: LogFilter = {};
  for (const key of Object.keys(filter)) {
    if (omitRange && (key === "fromBlock" || key === "toBlock")) continue;
    setOwn(out, key, normalizeValue(filter[key], 1));
  }
  return out;
}

function normalizeValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return /^0x[0-9a-f]*$/i.test(value) ? value.toLowerCase() : value;
  if (typeof value !== "object" || value === null) return value;
  if (depth >= MAX_LOG_DEPTH) return undefined;
  const toJson: unknown = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJson === "function") return normalizeValue(toJson.call(value), depth + 1);
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item, depth + 1));
  const out: LogFilter = {};
  for (const key of Object.keys(value)) setOwn(out, key, normalizeValue((value as LogFilter)[key], depth + 1));
  return out;
}

/** Normalize a complete response even when the cache cannot retain its full range. */
export function completeLogResult(result: unknown, from: number, to: number, copyResults: boolean): LogValue[] | undefined {
  const logs = parseLogs(result, from, to, false);
  return logs ? selectLogs(logs, from, to, copyResults) : undefined;
}

interface CompiledFilter {
  /** `undefined` = unrestricted; `null` = matches nothing; `string` = single lowercased addr; `Set` = list. */
  readonly address: string | ReadonlySet<string> | null | undefined;
  /** `undefined` = unrestricted; `null` = invalid/matches nothing; array of per-slot matchers. */
  readonly topics: readonly (string | ReadonlySet<string> | null)[] | null | undefined;
}

function compileLogFilter(filter: LogFilter): CompiledFilter {
  let address: CompiledFilter["address"] = undefined;
  const rawAddress = filter.address;
  if (rawAddress !== undefined && rawAddress !== null) {
    if (typeof rawAddress === "string") {
      address = rawAddress.toLowerCase();
    } else if (Array.isArray(rawAddress)) {
      const set = new Set<string>();
      for (const item of rawAddress) {
        if (typeof item === "string") set.add(item.toLowerCase());
      }
      address = set.size === 0 ? null : set;
    } else {
      address = null;
    }
  }

  let topics: CompiledFilter["topics"] = undefined;
  const rawTopics = filter.topics;
  if (rawTopics !== undefined && rawTopics !== null) {
    if (!Array.isArray(rawTopics)) {
      topics = null;
    } else {
      const slots: (string | ReadonlySet<string> | null)[] = [];
      let impossible = false;
      for (let i = 0; i < rawTopics.length; i += 1) {
        const want: unknown = rawTopics[i];
        if (want === null || want === undefined) {
          slots.push(null);
        } else if (typeof want === "string") {
          slots.push(want.toLowerCase());
        } else if (Array.isArray(want)) {
          const alts = new Set<string>();
          for (const item of want) {
            if (typeof item === "string") alts.add(item.toLowerCase());
          }
          if (alts.size === 0) {
            impossible = true;
            break;
          }
          slots.push(alts);
        } else {
          impossible = true;
          break;
        }
      }
      topics = impossible ? null : slots;
    }
  }

  return { address, topics };
}

function matchesCompiledFilter(log: Record<string, unknown>, filter: CompiledFilter): boolean {
  const addr = filter.address;
  if (addr !== undefined) {
    if (addr === null || typeof log.address !== "string") return false;
    const raw = log.address;
    if (typeof addr === "string") {
      if (raw !== addr && raw.toLowerCase() !== addr) return false;
    } else if (!addr.has(raw) && !addr.has(raw.toLowerCase())) {
      return false;
    }
  }
  const topics = filter.topics;
  if (topics !== undefined) {
    if (topics === null || !Array.isArray(log.topics)) return false;
    const actual = log.topics;
    for (let index = 0; index < topics.length; index += 1) {
      const want = topics[index];
      if (want === null) continue;
      const got: unknown = actual[index];
      if (typeof got !== "string") return false;
      if (typeof want === "string") {
        if (got !== want && got.toLowerCase() !== want) return false;
      } else if (!want.has(got) && !want.has(got.toLowerCase())) {
        return false;
      }
    }
  }
  return true;
}

function insertBlockLog(
  byBlock: Map<number, ParsedLog | Map<number, ParsedLog>>,
  parsed: ParsedLog,
): void {
  const slot = byBlock.get(parsed.blockNumber);
  if (slot === undefined) {
    byBlock.set(parsed.blockNumber, parsed);
  } else if (slot instanceof Map) {
    slot.set(parsed.logIndex, parsed);
  } else {
    const bucket = new Map<number, ParsedLog>();
    bucket.set(slot.logIndex, slot);
    bucket.set(parsed.logIndex, parsed);
    byBlock.set(parsed.blockNumber, bucket);
  }
}

function parseLogs(
  result: unknown,
  from: number,
  to: number,
  copyResults: boolean,
  filter?: LogFilter,
): StoredLog[] | undefined {
  if (!Array.isArray(result)) return undefined;
  const compiled = filter ? compileLogFilter(filter) : undefined;
  let byBlock: Map<number, ParsedLog | Map<number, ParsedLog>> | undefined;
  const out: ParsedLog[] = [];
  let path: Set<object> | undefined;
  let prevBlock = -1;
  let prevIndex = -1;
  let sorted = true;

  for (let i = 0; i < result.length; i += 1) {
    const item: unknown = result[i];
    if (!isRecord(item)) return undefined;
    if (compiled && !matchesCompiledFilter(item, compiled)) return undefined;
    const blockNumber = parseQuantity(item.blockNumber);
    const logIndex = parseQuantity(item.logIndex);
    if (blockNumber === null || logIndex === null || blockNumber < from || blockNumber > to) return undefined;

    let previous: ParsedLog | undefined;
    if (byBlock === undefined) {
      if (blockNumber > prevBlock || (blockNumber === prevBlock && logIndex > prevIndex)) {
        // Strictly ascending order cannot collide with any earlier log; skip Map bookkeeping.
      } else if (blockNumber === prevBlock && logIndex === prevIndex) {
        previous = out[out.length - 1];
      } else {
        sorted = false;
        byBlock = new Map();
        for (let j = 0; j < out.length; j += 1) insertBlockLog(byBlock, out[j]!);
        const slot = byBlock.get(blockNumber);
        if (slot !== undefined) {
          if (slot instanceof Map) previous = slot.get(logIndex);
          else if (slot.logIndex === logIndex) previous = slot;
        }
      }
    } else {
      const slot = byBlock.get(blockNumber);
      if (slot !== undefined) {
        if (slot instanceof Map) previous = slot.get(logIndex);
        else if (slot.logIndex === logIndex) previous = slot;
      }
    }
    if (previous) {
      previous.fingerprint ??= coalesceKey("log", previous.value);
      const currentFingerprint = coalesceKey("log", item);
      if (previous.fingerprint === undefined || previous.fingerprint !== currentFingerprint) return undefined;
      continue;
    }

    const stored = copyResults ? copyWithSize(item, (path ??= new Set())) : sizeOf(item, (path ??= new Set()));
    if (!stored) return undefined;
    const parsed: ParsedLog = {
      blockNumber,
      logIndex,
      value: (copyResults ? stored.value : item) as LogValue,
      bytes: stored.bytes + 48,
      flatTopics: stored.flatTopics,
      fingerprint: undefined,
    };

    if (byBlock !== undefined) insertBlockLog(byBlock, parsed);
    prevBlock = blockNumber;
    prevIndex = logIndex;
    out.push(parsed);
  }
  return sorted ? out : out.sort(byPosition);
}

function selectLogs(logs: readonly StoredLog[], from: number, to: number, copyResults: boolean): LogValue[] {
  const start = firstAtBlock(logs, from);
  const end = firstAtBlock(logs, to + 1);
  const count = end - start;
  const out = new Array<LogValue>(count);
  if (copyResults) {
    for (let i = 0; i < count; i += 1) {
      const stored = logs[start + i]!;
      out[i] = copyLogValue(stored.value, stored.flatTopics);
    }
  } else {
    for (let i = 0; i < count; i += 1) out[i] = logs[start + i]!.value;
  }
  return out;
}

function firstAtBlock(logs: readonly StoredLog[], block: number): number {
  let low = 0;
  let high = logs.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (logs[middle]!.blockNumber < block) low = middle + 1;
    else high = middle;
  }
  return low;
}

function byPosition(left: StoredLog, right: StoredLog): number {
  return left.blockNumber - right.blockNumber || left.logIndex - right.logIndex;
}

function entryBytes(key: string, logs: readonly StoredLog[]): number {
  let bytes = 64 + key.length * 2;
  for (let i = 0; i < logs.length; i += 1) bytes += logs[i]!.bytes;
  return bytes;
}

function copyLogValue(value: LogValue, flatTopics: boolean): LogValue {
  if (flatTopics) {
    const topics = value.topics;
    return Array.isArray(topics) ? { ...value, topics: topics.slice() } : { ...value };
  }
  const out: LogValue = {};
  const keys = Object.keys(value);
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k]!;
    const field = value[key];
    if (typeof field !== "object" || field === null) {
      setOwn(out, key, field);
    } else if (Array.isArray(field)) {
      const len = field.length;
      const arr = new Array<unknown>(len);
      for (let i = 0; i < len; i += 1) {
        const item: unknown = field[i];
        arr[i] = typeof item === "object" && item !== null ? copy(item) : item;
      }
      setOwn(out, key, arr);
    } else {
      setOwn(out, key, copy(field));
    }
  }
  return out;
}

function copy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(copy);
  if (isRecord(value)) {
    const out: LogFilter = {};
    const keys = Object.keys(value);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      setOwn(out, key, copy(value[key]));
    }
    return out;
  }
  return value;
}

interface WalkState {
  bytes: number;
  valid: boolean;
}

function walkCopyWithSize(item: unknown, path: Set<object>, state: WalkState, depth: number): unknown {
  if (typeof item === "string") {
    state.bytes += 16 + item.length * 2;
    return item;
  }
  if (typeof item !== "object" || item === null) {
    state.bytes += 8;
    return item;
  }
  if (depth >= MAX_LOG_DEPTH || path.has(item)) {
    state.valid = false;
    return null;
  }
  path.add(item);
  if (Array.isArray(item)) {
    state.bytes += 16;
    const len = item.length;
    const arr = new Array<unknown>(len);
    for (let i = 0; i < len; i += 1) {
      arr[i] = walkCopyWithSize(item[i], path, state, depth + 1);
      if (!state.valid) break;
    }
    path.delete(item);
    return arr;
  }
  state.bytes += 32;
  const out: LogFilter = {};
  const keys = Object.keys(item);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i]!;
    state.bytes += key.length * 2;
    setOwn(out, key, walkCopyWithSize((item as LogFilter)[key], path, state, depth + 1));
    if (!state.valid) break;
  }
  path.delete(item);
  return out;
}

function copyWithSize(
  value: LogFilter,
  path: Set<object>,
): { value: LogValue; bytes: number; flatTopics: boolean } | undefined {
  const state: WalkState = { bytes: 32, valid: true };
  let flatTopics = true;
  let enteredPath = false;
  const out: LogFilter = {};
  const keys = Object.keys(value);
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k]!;
    state.bytes += key.length * 2;
    const field = value[key];
    if (typeof field === "string") {
      state.bytes += 16 + field.length * 2;
      setOwn(out, key, field);
    } else if (typeof field !== "object" || field === null) {
      state.bytes += 8;
      setOwn(out, key, field);
    } else if (key === "topics" && Array.isArray(field)) {
      const len = field.length;
      const arr = new Array<unknown>(len);
      let flat = true;
      state.bytes += 16;
      for (let i = 0; i < len; i += 1) {
        const entry: unknown = field[i];
        if (typeof entry === "string") {
          state.bytes += 16 + entry.length * 2;
          arr[i] = entry;
        } else {
          flat = false;
          if (!enteredPath) {
            enteredPath = true;
            path.add(value);
          }
          path.add(field);
          for (let j = i; j < len; j += 1) {
            arr[j] = walkCopyWithSize(field[j], path, state, 2);
            if (!state.valid) break;
          }
          path.delete(field);
          break;
        }
      }
      if (!flat) flatTopics = false;
      setOwn(out, key, arr);
    } else {
      flatTopics = false;
      if (!enteredPath) {
        enteredPath = true;
        path.add(value);
      }
      setOwn(out, key, walkCopyWithSize(field, path, state, 1));
    }
    if (!state.valid) break;
  }
  if (enteredPath) path.delete(value);
  return state.valid ? { value: out, bytes: state.bytes, flatTopics } : undefined;
}

function walkSizeOf(item: unknown, path: Set<object>, state: WalkState, depth: number): number {
  if (typeof item === "string") return 16 + item.length * 2;
  if (typeof item !== "object" || item === null) return 8;
  if (depth >= MAX_LOG_DEPTH || path.has(item)) {
    state.valid = false;
    return 0;
  }
  path.add(item);
  let bytes = Array.isArray(item) ? 16 : 32;
  if (Array.isArray(item)) {
    for (let i = 0; i < item.length; i += 1) {
      bytes += walkSizeOf(item[i], path, state, depth + 1);
      if (!state.valid) break;
    }
  } else {
    const keys = Object.keys(item);
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      bytes += key.length * 2 + walkSizeOf((item as LogFilter)[key], path, state, depth + 1);
      if (!state.valid) break;
    }
  }
  path.delete(item);
  return bytes;
}

function sizeOf(
  value: LogFilter,
  path: Set<object>,
): { value: unknown; bytes: number; flatTopics: boolean } | undefined {
  const state: WalkState = { bytes: 32, valid: true };
  let flatTopics = true;
  let enteredPath = false;
  const keys = Object.keys(value);
  for (let k = 0; k < keys.length; k += 1) {
    const key = keys[k]!;
    state.bytes += key.length * 2;
    const field = value[key];
    if (typeof field === "string") {
      state.bytes += 16 + field.length * 2;
    } else if (typeof field !== "object" || field === null) {
      state.bytes += 8;
    } else if (key === "topics" && Array.isArray(field)) {
      state.bytes += 16;
      for (let i = 0; i < field.length; i += 1) {
        const entry: unknown = field[i];
        if (typeof entry === "string") {
          state.bytes += 16 + entry.length * 2;
        } else {
          flatTopics = false;
          if (!enteredPath) {
            enteredPath = true;
            path.add(value);
          }
          path.add(field);
          for (let j = i; j < field.length; j += 1) {
            state.bytes += walkSizeOf(field[j], path, state, 2);
            if (!state.valid) break;
          }
          path.delete(field);
          break;
        }
      }
    } else {
      flatTopics = false;
      if (!enteredPath) {
        enteredPath = true;
        path.add(value);
      }
      state.bytes += walkSizeOf(field, path, state, 1);
    }
    if (!state.valid) break;
  }
  if (enteredPath) path.delete(value);
  return state.valid ? { value, bytes: state.bytes, flatTopics } : undefined;
}

function isRecord(value: unknown): value is LogFilter {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

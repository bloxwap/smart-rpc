/**
 * In-flight coalescing: identical concurrent reads share one upstream request.
 *
 * An entry lives only while its request is in flight. Each caller waits under its own signal.
 * The shared request is cancelled only once every waiting caller has stopped waiting.
 * @module
 */

import { MAX_TIMER_MS } from "./constants.js";

/**
 * Idempotent methods that still never coalesce. A subscription belongs to one caller, and a filter's
 * id and its polls are state on one node. Transports may pass more.
 */
export const DEFAULT_UNCOALESCED_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "eth_subscribe",
  "eth_unsubscribe",
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
]);

/** True when concurrent identical calls of `method` may share one request. */
export function isCoalescableMethod(
  method: string,
  idempotent: boolean,
  extra: ReadonlySet<string> = DEFAULT_UNCOALESCED_METHODS,
): boolean {
  return idempotent && !extra.has(method);
}

/**
 * `method` plus params serialized with sorted object keys. Undefined when the params cannot be serialized
 * (a cycle, or nesting deeper than {@link MAX_KEY_DEPTH}).
 *
 * This runs on every cache lookup and coalesced call, so it avoids the generic costs that dominated it: no
 * cycle-tracking set (a depth bound ends a cycle instead), an insertion sort for the few keys an RPC param
 * object has, and plain quoting for strings that need no JSON escaping.
 */
export function coalesceKey(method: string, params: unknown): string | undefined {
  const value = writeValue(params, 0, false);
  return value === undefined ? undefined : `${method}:${value}`;
}

/**
 * Canonical key with on-the-fly hex lowercasing, without cloning `params`.
 * @internal
 */
export function normalizedKey(method: string, params: unknown): string | undefined {
  const value = writeValue(params, 0, true);
  return value === undefined ? undefined : `${method}:${value}`;
}

/**
 * Canonical key for an array `params` with `slotIndex` replaced by plain ASCII `tag`,
 * with on-the-fly hex lowercasing and no array cloning.
 * @internal
 */
export function normalizedTaggedKey(
  method: string,
  params: readonly unknown[],
  slotIndex: number,
  tag: string,
): string | undefined {
  if (slotIndex === 1 && params.length <= 2) {
    const first = writeValue(params[0], 1, true);
    return first === undefined ? undefined : `${method}:[${first},"${tag}"]`;
  }
  const len = params.length > slotIndex ? params.length : slotIndex + 1;
  let result = "[";
  for (let index = 0; index < len; index += 1) {
    const item = index === slotIndex ? `"${tag}"` : writeValue(params[index], 1, true);
    if (item === undefined) return undefined;
    result += index > 0 ? `,${item}` : item;
  }
  return `${method}:${result}]`;
}

/**
 * Compute both the `"latest"` key and the exact-block key for a numbered call in one pass.
 * @internal
 */
export function normalizedTaggedPair(
  method: string,
  params: readonly unknown[],
  slotIndex: number,
  exactTag: string,
): { key: string; exact: string } | undefined {
  const len = params.length;
  let prefix = `${method}:[`;
  for (let index = 0; index < slotIndex; index += 1) {
    const item = writeValue(params[index], 1, true);
    if (item === undefined) return undefined;
    prefix += index > 0 ? `,${item}` : item;
  }
  const sep = slotIndex > 0 ? "," : "";
  let suffix = "";
  for (let index = slotIndex + 1; index < len; index += 1) {
    const item = writeValue(params[index], 1, true);
    if (item === undefined) return undefined;
    suffix += `,${item}`;
  }
  return {
    key: `${prefix}${sep}"latest"${suffix}]`,
    exact: `${prefix}${sep}"${exactTag}"${suffix}]`,
  };
}

/**
 * Canonical `eth_getLogs` filter key with on-the-fly hex lowercasing, optionally omitting range fields.
 * @internal
 */
export function normalizedFilterKey(
  filter: Record<string, unknown>,
  omitRange: boolean,
): string | undefined {
  const keys = sortedKeys(filter);
  let result = "{";
  let written = 0;
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index]!;
    if (omitRange && (key === "fromBlock" || key === "toBlock")) continue;
    const item = writeValue(filter[key], 1, true);
    if (item === undefined) return undefined;
    result += `${written > 0 ? "," : ""}${writeString(key, false)}:${item}`;
    written += 1;
  }
  return `eth_getLogs:${result}}`;
}

/** Deeper params are not keyed: no RPC param nests this far, and a cycle reaches it. */
const MAX_KEY_DEPTH = 64;

/** Printable ASCII other than a quote or backslash: JSON quotes these strings unchanged. */
function isPlainString(value: string): boolean {
  const len = value.length;
  if (len > 256) return false;
  for (let index = 0; index < len; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e || code === 0x22 || code === 0x5c) return false;
  }
  return true;
}

function writeString(value: string, lowerHex: boolean): string {
  if (lowerHex) {
    const len = value.length;
    if (len >= 2 && value.charCodeAt(0) === 48) {
      const prefix = value.charCodeAt(1);
      if (prefix === 120 || prefix === 88) {
        let upper = prefix === 88;
        let hex = true;
        for (let i = 2; i < len; i += 1) {
          const code = value.charCodeAt(i);
          if ((code >= 48 && code <= 57) || (code >= 97 && code <= 102)) continue;
          if (code >= 65 && code <= 70) {
            upper = true;
          } else {
            hex = false;
            break;
          }
        }
        if (hex) return upper ? `"${value.toLowerCase()}"` : `"${value}"`;
      }
    }
  }
  return isPlainString(value) ? `"${value}"` : JSON.stringify(value);
}

function writeValue(value: unknown, depth: number, lowerHex: boolean): string | undefined {
  switch (typeof value) {
    case "string": return writeString(value, lowerHex);
    case "number": return String(value);
    case "boolean": return value ? "true" : "false";
    case "undefined": return "u";
    case "bigint": return `${value}n`;
    case "object": break;
    default: return `<${typeof value}>`;
  }
  if (value === null) return "null";
  if (depth >= MAX_KEY_DEPTH) return undefined;
  try {
    const toJson: unknown = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJson === "function") return writeValue(toJson.call(value), depth + 1, lowerHex);
  } catch {
    return undefined;
  }
  if (Array.isArray(value)) {
    let result = "[";
    for (let index = 0; index < value.length; index += 1) {
      const item = writeValue(value[index], depth + 1, lowerHex);
      if (item === undefined) return undefined;
      result += index > 0 ? `,${item}` : item;
    }
    return `${result}]`;
  }
  const keys = Object.keys(value);
  const len = keys.length;
  if (len === 0) return "{}";
  const record = value as Record<string, unknown>;
  if (len === 1) {
    const k0 = keys[0]!;
    const v0 = writeValue(record[k0], depth + 1, lowerHex);
    return v0 === undefined ? undefined : `{${writeString(k0, false)}:${v0}}`;
  }
  if (len === 2) {
    let k0 = keys[0]!;
    let k1 = keys[1]!;
    if (k0 > k1) {
      const swap = k0;
      k0 = k1;
      k1 = swap;
    }
    const v0 = writeValue(record[k0], depth + 1, lowerHex);
    if (v0 === undefined) return undefined;
    const v1 = writeValue(record[k1], depth + 1, lowerHex);
    if (v1 === undefined) return undefined;
    return `{${writeString(k0, false)}:${v0},${writeString(k1, false)}:${v1}}`;
  }
  sortKeys(keys);
  let result = "{";
  for (let index = 0; index < len; index += 1) {
    const key = keys[index]!;
    const item = writeValue(record[key], depth + 1, lowerHex);
    if (item === undefined) return undefined;
    result += `${index > 0 ? "," : ""}${writeString(key, false)}:${item}`;
  }
  return `${result}}`;
}

/** Sort keys in code-unit order, the order `Array.prototype.sort` gives, without its overhead for small objects. */
function sortKeys(keys: string[]): string[] {
  if (keys.length > 16) return keys.sort();
  for (let index = 1; index < keys.length; index += 1) {
    const key = keys[index]!;
    let at = index - 1;
    while (at >= 0 && keys[at]! > key) {
      keys[at + 1] = keys[at]!;
      at -= 1;
    }
    keys[at + 1] = key;
  }
  return keys;
}

function sortedKeys(value: object): string[] {
  return sortKeys(Object.keys(value));
}

interface Entry {
  promise: Promise<unknown>;
  cancel: AbortController;
  waiting: number;
  deadline: number;
  waiters: Set<() => void> | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

type Run = (signal: AbortSignal | undefined, progress: (waitMs?: number) => void) => Promise<unknown>;

/** One pool's table of shared in-flight reads. */
export class Coalescer {
  readonly #entries = new Map<string, Entry>();
  readonly #maxWaitMs: number;
  readonly #now: () => number;

  constructor(maxWaitMs: number, now: () => number = () => Date.now()) {
    this.#maxWaitMs = maxWaitMs;
    this.#now = now;
  }

  /** Callers waiting for the in-flight request for `key`. */
  waiting(key: string): number {
    return this.#entries.get(key)?.waiting ?? 0;
  }

  /**
   * Join the in-flight request for `key`, or start one with `run`.
   * `onJoin` fires for a caller that joined an existing request.
   */
  request(key: string, signal: AbortSignal | undefined, run: Run, onJoin: () => void): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const now = this.#now();
    const existing = this.#entries.get(key);
    if (existing && now < existing.deadline) {
      onJoin();
      return this.#wait(key, existing, signal, () => this.request(key, signal, run, ignore), now);
    }
    return this.#wait(key, this.#start(key, run, now), signal, undefined, now);
  }

  #start(key: string, run: Run, now: number): Entry {
    const cancel = new AbortController();
    const entry: Entry = {
      promise: undefined as unknown as Promise<unknown>,
      cancel,
      waiting: 0,
      deadline: now + this.#maxWaitMs,
      waiters: undefined,
      timer: undefined,
    };
    const progress = (waitMs = 0): void => {
      entry.deadline = Math.max(entry.deadline, this.#now() + waitMs + this.#maxWaitMs);
    };
    let started: Promise<unknown>;
    try {
      started = run(cancel.signal, progress);
    } catch (error) {
      started = Promise.reject(error);
    }
    entry.promise = started.finally(() => {
      this.#clearTimer(entry);
      entry.waiters?.clear();
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
    });
    entry.promise.catch(ignore);
    this.#entries.set(key, entry);
    return entry;
  }

  #clearTimer(entry: Entry): void {
    if (entry.timer === undefined) return;
    clearTimeout(entry.timer);
    entry.timer = undefined;
  }

  #armTimer(key: string, entry: Entry, now: number): void {
    if (entry.timer !== undefined) return;
    const timer = setTimeout(() => {
      entry.timer = undefined;
      const waiters = entry.waiters;
      /* v8 ignore next -- @preserve settling clears entry.timer before waiters empty */
      if (!waiters || waiters.size === 0) return;
      const current = this.#now();
      if (current < entry.deadline) {
        this.#armTimer(key, entry, current);
        return;
      }
      this.#entries.delete(key);
      const snapshot = [...waiters];
      waiters.clear();
      for (let i = 0; i < snapshot.length; i += 1) snapshot[i]!();
    }, Math.min(MAX_TIMER_MS, Math.max(0, entry.deadline - now)));
    unrefTimer(timer);
    entry.timer = timer;
  }

  #wait(
    key: string,
    entry: Entry,
    signal: AbortSignal | undefined,
    retry: (() => Promise<unknown>) | undefined,
    now: number,
  ): Promise<unknown> {
    // An abort inside the coalesce notification lands before this listener exists.
    // That caller is not a waiter, so the shared request can still be cancelled.
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    entry.waiting += 1;
    if (!signal && !retry) return entry.promise;
    return new Promise((resolve, reject) => {
      let done = false;
      let onTimeout: (() => void) | undefined;
      const settle = (then: () => void): void => {
        if (done) return;
        done = true;
        if (onTimeout && entry.waiters) {
          entry.waiters.delete(onTimeout);
          if (entry.waiters.size === 0) this.#clearTimer(entry);
        }
        signal?.removeEventListener("abort", onAbort);
        then();
      };
      const onAbort = (): void =>
        settle(() => {
          this.#leave(key, entry);
          reject(abortReason(signal));
        });
      signal?.addEventListener("abort", onAbort, { once: true });
      if (retry) {
        onTimeout = (): void =>
          settle(() => {
            this.#leave(key, entry);
            retry().then(resolve, reject);
          });
        (entry.waiters ??= new Set()).add(onTimeout);
        this.#armTimer(key, entry, now);
      }
      entry.promise.then(
        (result) => settle(() => resolve(result)),
        (error: unknown) => settle(() => reject(error)),
      );
    });
  }

  #leave(key: string, entry: Entry): void {
    entry.waiting -= 1;
    if (entry.waiting > 0) return;
    if (this.#entries.get(key) === entry) this.#entries.delete(key);
    entry.cancel.abort();
  }
}

const ignore = (): void => undefined;

function abortReason(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error("This operation was aborted");
  error.name = "AbortError";
  return error;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
}

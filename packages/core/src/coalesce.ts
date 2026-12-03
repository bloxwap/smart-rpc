/**
 * In-flight coalescing: identical concurrent reads share one upstream request.
 *
 * An entry lives only while its request is in flight. Each caller waits under its own signal.
 * The shared request is cancelled only once every waiting caller has stopped waiting.
 * @module
 */

/**
 * Idempotent methods that still never coalesce. A subscription belongs to one caller, and a filter's
 * id and its polls are state on one node. Transports may pass more.
 */
export const DEFAULT_UNCOALESCED_METHODS: ReadonlySet<string> = new Set([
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
  const value = writeValue(params, 0);
  return value === undefined ? undefined : `${method}:${value}`;
}

/** Deeper params are not keyed: no RPC param nests this far, and a cycle reaches it. */
const MAX_KEY_DEPTH = 64;

/** Printable ASCII other than a quote or backslash: JSON quotes these strings unchanged. */
const PLAIN_STRING = /^[\x20\x21\x23-\x5b\x5d-\x7e]*$/;

function writeString(value: string): string {
  return value.length <= 256 && PLAIN_STRING.test(value) ? `"${value}"` : JSON.stringify(value);
}

function writeValue(value: unknown, depth: number): string | undefined {
  switch (typeof value) {
    case "string": return writeString(value);
    case "number": return String(value);
    case "boolean": return value ? "true" : "false";
    case "undefined": return "u";
    case "bigint": return `${value}n`;
    case "object": break;
    default: return `<${typeof value}>`;
  }
  if (value === null) return "null";
  if (depth >= MAX_KEY_DEPTH) return undefined;
  const toJson: unknown = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJson === "function") return writeValue(toJson.call(value), depth + 1);
  if (Array.isArray(value)) {
    let result = "[";
    for (let index = 0; index < value.length; index += 1) {
      const item = writeValue(value[index], depth + 1);
      if (item === undefined) return undefined;
      result += index > 0 ? `,${item}` : item;
    }
    return `${result}]`;
  }
  const keys = sortedKeys(value);
  let result = "{";
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index] as string;
    const item = writeValue((value as Record<string, unknown>)[key], depth + 1);
    if (item === undefined) return undefined;
    result += `${index > 0 ? "," : ""}${writeString(key)}:${item}`;
  }
  return `${result}}`;
}

/** Own enumerable keys in code-unit order, the order `Array.prototype.sort` gives, without its overhead. */
function sortedKeys(value: object): string[] {
  const keys = Object.keys(value);
  if (keys.length > 16) return keys.sort();
  for (let index = 1; index < keys.length; index += 1) {
    const key = keys[index] as string;
    let at = index - 1;
    while (at >= 0 && (keys[at] as string) > key) {
      keys[at + 1] = keys[at] as string;
      at -= 1;
    }
    keys[at + 1] = key;
  }
  return keys;
}

interface Entry {
  promise: Promise<unknown>;
  cancel: AbortController;
  waiting: number;
  deadline: number;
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

  get size(): number {
    return this.#entries.size;
  }

  /**
   * Join the in-flight request for `key`, or start one with `run`.
   * `onJoin` fires for a caller that joined an existing request.
   */
  request(key: string, signal: AbortSignal | undefined, run: Run, onJoin: () => void): Promise<unknown> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    const existing = this.#entries.get(key);
    if (existing && this.#now() < existing.deadline) {
      onJoin();
      return this.#wait(key, existing, signal, () => this.request(key, signal, run, ignore));
    }
    return this.#wait(key, this.#start(key, run), signal, undefined);
  }

  #start(key: string, run: Run): Entry {
    const cancel = new AbortController();
    const entry: Entry = {
      promise: Promise.resolve(),
      cancel,
      waiting: 0,
      deadline: this.#now() + this.#maxWaitMs,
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
      if (this.#entries.get(key) === entry) this.#entries.delete(key);
    });
    entry.promise.catch(ignore);
    this.#entries.set(key, entry);
    return entry;
  }

  #wait(
    key: string,
    entry: Entry,
    signal: AbortSignal | undefined,
    retry: (() => Promise<unknown>) | undefined,
  ): Promise<unknown> {
    // An abort inside the coalesce notification lands before this listener exists.
    // That caller is not a waiter, so the shared request can still be cancelled.
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    entry.waiting += 1;
    if (!signal && !retry) return entry.promise;
    return new Promise((resolve, reject) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (then: () => void): void => {
        if (done) return;
        done = true;
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        then();
      };
      const onAbort = (): void =>
        settle(() => {
          this.#leave(key, entry);
          reject(abortReason(signal));
        });
      signal?.addEventListener("abort", onAbort, { once: true });
      const arm = (): void => {
        if (!retry) return;
        timer = setTimeout(
          () => {
            if (this.#now() < entry.deadline) {
              arm();
              return;
            }
            settle(() => {
              if (this.#entries.get(key) === entry) this.#entries.delete(key);
              this.#leave(key, entry);
              retry().then(resolve, reject);
            });
          },
          Math.max(0, entry.deadline - this.#now()),
        );
        unrefTimer(timer);
      };
      arm();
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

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
 * `method` plus params serialized with sorted object keys. Undefined when the params cannot be serialized.
 */
export function coalesceKey(method: string, params: unknown): string | undefined {
  const value = writeValue(params, new Set());
  return value === undefined ? undefined : `${method}:${value}`;
}

function writeValue(value: unknown, path: Set<object>): string | undefined {
  if (value === undefined) return "u";
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") return String(value);
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value !== "object") return `<${typeof value}>`;
  if (path.has(value)) return undefined;
  path.add(value);
  let result: string | undefined;
  const toJson: unknown = (value as { toJSON?: unknown }).toJSON;
  if (typeof toJson === "function") {
    result = writeValue(toJson.call(value), path);
  } else if (Array.isArray(value)) {
    result = "[";
    for (let index = 0; index < value.length; index += 1) {
      const item = writeValue(value[index], path);
      if (item === undefined) { result = undefined; break; }
      result += (index > 0 ? "," : "") + item;
    }
    if (result !== undefined) result += "]";
  } else {
    result = "{";
    const keys = Object.keys(value).sort();
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index] as string;
      const item = writeValue((value as Record<string, unknown>)[key], path);
      if (item === undefined) { result = undefined; break; }
      result += (index > 0 ? "," : "") + JSON.stringify(key) + ":" + item;
    }
    if (result !== undefined) result += "}";
  }
  path.delete(value);
  return result;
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

/**
 * Child connections for EVM endpoints.
 * HTTP uses viem `http()`. WebSocket uses viem `webSocket()`. The pool does not open its own sockets.
 * @module
 */

import { http, webSocket, type WebSocketTransport, type WebSocketTransportConfig } from "viem";

import { retryAfterMs } from "@smart-rpc/core/breaker";
import { abortError } from "@smart-rpc/core/error-util";
import { isIdempotentMethod } from "@smart-rpc/core/evm-methods";
import { parseQuantity } from "@smart-rpc/core/quantity";
import type { EndpointCall } from "@smart-rpc/core/types";

type SocketValue = NonNullable<ReturnType<WebSocketTransport>["value"]>;
export type EthereumSubscriptionOptions = Parameters<SocketValue["subscribe"]>[0];
export type EthereumSubscription = Awaited<ReturnType<SocketValue["subscribe"]>>;

export interface ViemConnectionOptions {
  timeout: number;
  /** Redacted display URL scrubbed into thrown errors when different from `url`. */
  publicUrl?: string | undefined;
  batch?: boolean | { batchSize?: number; wait?: number } | undefined;
  fetchFn?: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  headers?: Readonly<Record<string, string>> | undefined;
  /** Required for a dedicated subscription session, verified on its own connection. */
  expectedChainId?: number | undefined;
  /** Methods allowed into an HTTP wire batch. Default: {@link isIdempotentMethod}. */
  isBatchable?: ((method: string) => boolean) | undefined;
  reconnect?: WebSocketTransportConfig["reconnect"] | undefined;
}

export interface ViemConnection {
  url: string;
  kind: "http" | "websocket";
  call: EndpointCall;
  /** Milliseconds left of a recorded `Retry-After`. Reading it clears it. */
  retryAfter: () => number;
  /** Dedicated WS session: viem owns reconnect/resubscribe on this same endpoint. */
  subscribe: (options: EthereumSubscriptionOptions) => Promise<EthereumSubscription>;
  /** Stop owned subscriptions; never close viem's URL-shared socket for other clients. */
  close: () => void;
}

/** Build the viem child transport for one URL and adapt it to a pool call. */
export function connectViem(url: string, options: ViemConnectionOptions): ViemConnection {
  const parsed = new URL(url);
  const websocket = parsed.protocol === "wss:" || parsed.protocol === "ws:";
  const httpProtocol = parsed.protocol === "https:" || parsed.protocol === "http:";
  if (!websocket && !httpProtocol) {
    throw new Error(`RPC URL must be http(s) or ws(s): ${parsed.protocol}`);
  }
  const hint = retryHint();
  if (websocket && options.headers && Object.keys(options.headers).length > 0) {
    throw new Error("WebSocket headers are not supported by viem's browser-compatible transport. Use a provider's documented authenticated WS URL.");
  }
  const transport = websocket
    ? webSocket(url, { retryCount: 0, timeout: options.timeout, reconnect: options.reconnect ?? true })
    : http(url, {
        batch: options.batch,
        fetchFn: options.fetchFn,
        fetchOptions: { headers: options.headers },
        onFetchResponse: hint.record,
        retryCount: 0,
        timeout: options.timeout,
      });
  const instance = transport({ retryCount: 0, timeout: options.timeout });
  const request = instance.request.bind(instance);
  const isBatchable = options.isBatchable ?? isIdempotentMethod;
  const batches = new BatchCancellation(options.batch);
  const subscriptions = new Set<EthereumSubscription>();
  let closed = false;
  let identityVerified = false;
  let identityPending: Promise<void> | undefined;
  let watcher: SocketWatcher | undefined;

  const resetIdentity = (): void => {
    identityVerified = false;
    identityPending = undefined;
  };

  const ensureIdentity = (): Promise<void> => {
    if (identityVerified) return Promise.resolve();
    if (identityPending) return identityPending;
    let pending: Promise<void> | undefined;
    pending = (async (): Promise<void> => {
      const identity = await request({ method: "eth_chainId" });
      if (parseQuantity(identity) !== options.expectedChainId) {
        throw new Error("Subscription endpoint returned a different chain identity.");
      }
      if (identityPending === pending) identityVerified = true;
    })().finally(() => {
      if (identityPending === pending) identityPending = undefined;
    });
    identityPending = pending;
    return pending;
  };

  return {
    url,
    kind: websocket ? "websocket" : "http",
    retryAfter: hint.take,
    close(): void {
      if (closed) return;
      closed = true;
      batches.close();
      watcher?.stop();
      for (const subscription of subscriptions) void subscription.unsubscribe().catch(() => undefined);
      subscriptions.clear();
    },
    async subscribe(args): Promise<EthereumSubscription> {
      if (closed) throw new Error("Connection is closed.");
      const value = instance.value;
      if (!websocket || !value || !("subscribe" in value)) throw new Error("Subscriptions require a documented WebSocket endpoint.");
      if (options.expectedChainId === undefined) throw new Error("Subscriptions require expectedChainId for connection identity verification.");
      watcher ??= watchSocket(value, resetIdentity);
      watcher.check();
      await ensureIdentity();
      if (closed) throw new Error("Connection is closed.");
      watcher.acquire();
      let released = false;
      let upstream: Awaited<ReturnType<typeof value.subscribe>>;
      try {
        upstream = await value.subscribe({
          ...args,
          onData: (...params: Parameters<EthereumSubscriptionOptions["onData"]>) => {
            if (released || closed) return;
            watcher?.check();
            if (!identityVerified) {
              void ensureIdentity().then(
                () => { if (!released && !closed) args.onData(...params); },
                () => undefined,
              );
              return;
            }
            args.onData(...params);
          },
        });
      } catch (error) {
        released = true;
        watcher.release();
        throw error;
      }
      const owned: EthereumSubscription = {
        get subscriptionId() { return upstream.subscriptionId; },
        unsubscribe() {
          if (!released) {
            released = true;
            subscriptions.delete(owned);
            watcher?.release();
          }
          return upstream.unsubscribe();
        },
      };
      if (closed) {
        await owned.unsubscribe();
        throw new Error("Connection closed while subscribing.");
      }
      subscriptions.add(owned);
      return owned;
    },
    call: async (args, callOptions) => {
      if (closed) throw new Error("Connection is closed.");
      try {
        const body = { method: args.method, params: args.params ?? [] } as Parameters<typeof request>[0];
        if (!websocket && options.batch && isBatchable(args.method)) {
          // viem groups by URL and signal. A connection-local shared signal permits a
          // real wire batch without one cancelled caller aborting its live neighbors.
          return await batches.run(callOptions?.signal, (signal) => request(body, { signal }));
        }
        return await request(
          body,
          // Stateful calls and writes never join another caller's cancellation group.
          // A unique signal also prevents viem mixing credentials across connections.
          { signal: callOptions?.signal ?? new AbortController().signal },
        );
      } catch (error) {
        if (options.publicUrl && options.publicUrl !== url) redactError(error, url, options.publicUrl);
        const waited = hint.take();
        if (waited > 0) attachRetryAfter(error, waited);
        throw error;
      }
    },
  };
}

interface BatchGroup {
  controller: AbortController;
  members: number;
  scheduled: number;
  timer?: ReturnType<typeof setTimeout> | undefined;
}

/** Cancellation ownership around viem's scheduler, without implementing another batcher. */
class BatchCancellation {
  #current: BatchGroup | undefined;
  readonly #groups = new Set<BatchGroup>();
  readonly #wait: number;
  readonly #size: number;

  constructor(options: ViemConnectionOptions["batch"]) {
    const config = typeof options === "object" ? options : {};
    this.#wait = config.wait ?? 0;
    this.#size = config.batchSize ?? 1_000; // viem's default wire batch size.
    if (!Number.isFinite(this.#wait) || this.#wait < 0) throw new Error("batch.wait must be a non-negative finite number.");
    if (!Number.isSafeInteger(this.#size) || this.#size < 1) throw new Error("batch.batchSize must be a positive safe integer.");
  }

  #seal(group: BatchGroup): void {
    if (this.#current === group) this.#current = undefined;
    if (group.timer !== undefined) clearTimeout(group.timer);
    group.timer = undefined;
  }

  #open(): BatchGroup {
    const group: BatchGroup = { controller: new AbortController(), members: 0, scheduled: 0 };
    this.#current = group;
    this.#groups.add(group);
    // This boundary is scheduled before viem's dispatch timer, so a later window
    // can never reuse the signal belonging to an already-dispatched HTTP batch.
    group.timer = setTimeout(() => this.#seal(group), this.#wait);
    return group;
  }

  close(): void {
    for (const group of this.#groups) {
      this.#seal(group);
      group.controller.abort(new Error("Connection is closed."));
    }
    this.#groups.clear();
  }

  run<T>(signal: AbortSignal | undefined, send: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    const group = this.#current ?? this.#open();
    group.members += 1;
    group.scheduled += 1;
    if (group.scheduled === this.#size) this.#seal(group);
    return new Promise<T>((resolve, reject) => {
      let released = false;
      const release = (): void => {
        if (released) return;
        released = true;
        signal?.removeEventListener("abort", onAbort);
        group.members -= 1;
        if (group.members === 0) {
          this.#seal(group);
          this.#groups.delete(group);
          // Completed participants no longer need the request either. Only the last
          // participant can abort the single wire batch owned by this group.
          group.controller.abort();
        }
      };
      const onAbort = (): void => {
        reject(signal ? abortError(signal) : /* v8 ignore next -- @preserve the listener is only registered on a defined signal */ new Error("This operation was aborted"));
        release();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      Promise.resolve().then(() => send(group.controller.signal)).then(
        (value) => { resolve(value); release(); },
        (error: unknown) => { reject(error); release(); },
      );
    });
  }
}

interface SocketLike {
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

interface RpcClientLike {
  readonly socket?: unknown;
}

interface SocketWatcher {
  acquire: () => void;
  check: () => void;
  release: () => void;
  stop: () => void;
}

function asSocket(value: unknown): SocketLike | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (
    "addEventListener" in value &&
    typeof value.addEventListener === "function" &&
    "removeEventListener" in value &&
    typeof value.removeEventListener === "function"
  ) {
    return value as SocketLike;
  }
  return undefined;
}

/**
 * Watch the socket viem shares for this URL using one shared close listener per connection.
 * Supports both viem's async `getRpcClient()` / `getSocket()` and synchronous test doubles.
 */
function watchSocket(value: object, onReplace: () => void): SocketWatcher {
  let current: SocketLike | undefined;
  let rpcClient: RpcClientLike | undefined;
  let loadingClient = false;
  let refs = 0;
  const onClose = (): void => onReplace();
  const attach = (socket: SocketLike | undefined): void => {
    if (refs === 0 || !socket || socket === current) return;
    if (current) {
      current.removeEventListener("close", onClose);
      onReplace();
    }
    current = socket;
    socket.addEventListener("close", onClose);
  };
  const detach = (): void => {
    current?.removeEventListener("close", onClose);
    current = undefined;
  };
  const check = (): void => {
    if (refs === 0) return;
    if (rpcClient) {
      attach(asSocket(rpcClient.socket));
      return;
    }
    if ("getRpcClient" in value && typeof value.getRpcClient === "function") {
      if (loadingClient) return;
      loadingClient = true;
      try {
        const raw: unknown = value.getRpcClient();
        void Promise.resolve(raw)
          .then((client) => {
            if (typeof client === "object" && client !== null && "socket" in client) {
              rpcClient = client as RpcClientLike;
              attach(asSocket(rpcClient.socket));
            }
          })
          .catch(() => undefined)
          .finally(() => { loadingClient = false; });
      } catch {
        loadingClient = false;
      }
      return;
    }
    if (!("getSocket" in value) || typeof value.getSocket !== "function") return;
    let raw: unknown;
    try {
      raw = value.getSocket();
    } catch {
      return;
    }
    const sync = asSocket(raw);
    if (sync) {
      attach(sync);
      return;
    }
    if (typeof raw === "object" && raw !== null && "then" in raw && typeof raw.then === "function") {
      void Promise.resolve(raw).then((resolved) => attach(asSocket(resolved)), () => undefined);
    }
  };
  return {
    acquire(): void {
      refs += 1;
      check();
    },
    check,
    release(): void {
      if (refs === 0) return;
      refs -= 1;
      if (refs === 0) detach();
    },
    stop(): void {
      refs = 0;
      detach();
    },
  };
}

const MAX_RATE_LIMIT_RESET_MS = 300_000;
const UNIX_EPOCH_SECONDS_THRESHOLD = 1_000_000_000;
/** Above this a reset is an epoch in milliseconds (an epoch in seconds stays below it until the year 33658). */
const UNIX_EPOCH_MILLISECONDS_THRESHOLD = 1_000_000_000_000;

function rateLimitResetMs(headers: Headers, now: number): number {
  const raw = headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset");
  if (raw === null) return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const ms = n > UNIX_EPOCH_MILLISECONDS_THRESHOLD
    ? Math.max(0, Math.ceil(n - now))
    : n > UNIX_EPOCH_SECONDS_THRESHOLD
      ? Math.max(0, Math.ceil(n * 1_000 - now))
      : Math.ceil(n * 1_000);
  return Math.min(MAX_RATE_LIMIT_RESET_MS, ms);
}

function retryHint(): { record: (response: Response) => void; take: () => number } {
  let until = 0;
  return {
    record(response: Response): void {
      if (response.status !== 429 && response.status !== 503) return;
      const now = Date.now();
      const asked = retryAfterMs({ headers: response.headers }, now) || rateLimitResetMs(response.headers, now);
      if (asked > 0) until = Math.max(until, now + asked);
    },
    take(): number {
      const left = Math.max(0, until - Date.now());
      until = 0;
      return left;
    },
  };
}

function attachRetryAfter(error: unknown, ms: number): void {
  if (typeof error !== "object" || error === null) return;
  if (retryAfterMs(error) > 0) return;
  const seconds = Math.max(1, Math.ceil(ms / 1_000));
  Object.defineProperty(error, "headers", {
    configurable: true,
    value: new Headers({ "retry-after": String(seconds) }),
  });
}

function redactError(error: unknown, secretUrl: string, publicUrl: string): void {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth += 1) {
    const record = current as Record<string, unknown>;
    if (typeof record.url === "string") record.url = record.url.replaceAll(secretUrl, publicUrl);
    if (typeof record.message === "string") record.message = record.message.replaceAll(secretUrl, publicUrl);
    if (Array.isArray(record.metaMessages)) {
      record.metaMessages = record.metaMessages.map((entry) =>
        typeof entry === "string" ? entry.replaceAll(secretUrl, publicUrl) : /* v8 ignore next -- @preserve viem metaMessages are strings */ entry,
      );
    }
    current = record.cause;
  }
}

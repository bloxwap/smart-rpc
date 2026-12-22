/**
 * Child connections for EVM endpoints.
 * HTTP uses the native JSON-RPC 2.0 client in `./http-client.ts` (zero `viem` import).
 * WebSocket lazily loads viem `webSocket()` on first use so HTTP-only callers never pay `viem`'s import cost.
 * @module
 */

import type { WebSocketTransport, WebSocketTransportConfig } from "viem";

import { defaultPublicUrl, redactError as coreRedactError, urlRedactionPairs } from "@smart-rpc/core/http-util";
import { parseQuantity } from "@smart-rpc/core/quantity";
import type { EndpointCall } from "@smart-rpc/core/types";

import { createHttpConnection } from "./http-client.js";

type WebSocketInstance = ReturnType<WebSocketTransport>;
type SocketValue = NonNullable<WebSocketInstance["value"]>;
export type EthereumSubscriptionOptions = Parameters<SocketValue["subscribe"]>[0];
export type EthereumSubscription = Awaited<ReturnType<SocketValue["subscribe"]>>;

export interface ViemConnectionOptions {
  timeout: number;
  /** Redacted display URL scrubbed into thrown errors when different from `url`. */
  publicUrl?: string | undefined;
  batch?: boolean | { batchSize?: number; wait?: number } | undefined;
  fetchFn?: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  /** Maximum HTTP response body size in bytes before aborting and failing over. Default: 16 MiB. */
  maxResponseBytes?: number | undefined;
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

/** Build the child transport for one EVM URL and adapt it to a pool call. */
export function connectViem(url: string, options: ViemConnectionOptions): ViemConnection {
  const parsed = new URL(url);
  const websocket = parsed.protocol === "wss:" || parsed.protocol === "ws:";
  const httpProtocol = parsed.protocol === "https:" || parsed.protocol === "http:";
  if (!websocket && !httpProtocol) {
    throw new Error(`RPC URL must be http(s) or ws(s): ${parsed.protocol}`);
  }
  if (!websocket) {
    return createHttpConnection(url, parsed, options);
  }
  if (options.headers && Object.keys(options.headers).length > 0) {
    throw new Error("WebSocket headers are not supported by viem's browser-compatible transport. Use a provider's documented authenticated WS URL.");
  }

  let instancePromise: Promise<WebSocketInstance> | undefined;
  const getInstance = (): Promise<WebSocketInstance> => {
    if (!instancePromise) {
      instancePromise = import("viem").then(({ webSocket }) => {
        const transport = webSocket(url, {
          retryCount: 0,
          timeout: options.timeout,
          reconnect: options.reconnect ?? true,
        });
        return transport({ retryCount: 0, timeout: options.timeout });
      });
    }
    return instancePromise;
  };

  const subscriptions = new Set<EthereumSubscription>();
  const effectivePublicUrl = options.publicUrl ?? defaultPublicUrl(url);
  const redactionPairs = effectivePublicUrl !== undefined && effectivePublicUrl !== url
    ? urlRedactionPairs(url, effectivePublicUrl)
    : [];
  const redact = (error: unknown): unknown =>
    redactionPairs.length > 0 ? coreRedactError(error, redactionPairs) : error;
  let closed = false;
  let identityVerified = false;
  let identityPending: Promise<void> | undefined;
  let watcher: SocketWatcher | undefined;

  const resetIdentity = (): void => {
    identityVerified = false;
    identityPending = undefined;
  };

  const ensureIdentity = (instance: WebSocketInstance): Promise<void> => {
    if (identityVerified) return Promise.resolve();
    if (identityPending) return identityPending;
    let pending: Promise<void> | undefined;
    pending = (async (): Promise<void> => {
      const identity = await instance.request({ method: "eth_chainId" });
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
    kind: "websocket",
    retryAfter: () => 0,
    close(): void {
      if (closed) return;
      closed = true;
      watcher?.stop();
      for (const subscription of subscriptions) void subscription.unsubscribe().catch(() => undefined);
      subscriptions.clear();
    },
    async subscribe(args): Promise<EthereumSubscription> {
      if (closed) throw new Error("Connection is closed.");
      if (options.expectedChainId === undefined) {
        throw new Error("Subscriptions require expectedChainId for connection identity verification.");
      }
      let instance: WebSocketInstance;
      try {
        instance = await getInstance();
      } catch (error) {
        throw redact(error);
      }
      if (closed) throw new Error("Connection is closed.");
      const value = instance.value;
      if (!value || !("subscribe" in value)) {
        throw new Error("Subscriptions require a documented WebSocket endpoint.");
      }
      watcher ??= watchSocket(value, resetIdentity);
      watcher.check();
      try {
        await ensureIdentity(instance);
      } catch (error) {
        throw redact(error);
      }
      if (closed) throw new Error("Connection is closed.");
      watcher.acquire();
      let released = false;
      let upstream: Awaited<ReturnType<typeof value.subscribe>>;
      try {
        upstream = await value.subscribe({
          ...args,
          ...(args.onError
            ? {
                onError: (error: Parameters<NonNullable<EthereumSubscriptionOptions["onError"]>>[0]) => {
                  args.onError!(redact(error) as Parameters<NonNullable<EthereumSubscriptionOptions["onError"]>>[0]);
                },
              }
            : {}),
          onData: (...params: Parameters<EthereumSubscriptionOptions["onData"]>) => {
            if (released || closed) return;
            watcher?.check();
            if (!identityVerified) {
              void ensureIdentity(instance).then(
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
        throw redact(error);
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
        const instance = await getInstance();
        if (closed) throw new Error("Connection is closed.");
        const body = { method: args.method, params: args.params ?? [] } as Parameters<WebSocketInstance["request"]>[0];
        return await instance.request(
          body,
          { signal: callOptions?.signal ?? new AbortController().signal },
        );
      } catch (error) {
        throw redact(error);
      }
    },
  };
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
      if (rpcClient.socket === current) return;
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

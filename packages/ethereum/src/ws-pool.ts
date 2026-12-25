/**
 * Multi-endpoint WebSocket failover and automatic subscription replay.
 *
 * Wraps verified {@link connectViem} WebSocket connections so callers keep a stable
 * subscription handle across endpoint failures while never exposing raw secret URLs.
 * @module
 */

import { DEFAULT_MAX_AHEAD, MAX_TIMER_MS } from "@smart-rpc/core/constants";
import { toError } from "@smart-rpc/core/error-util";
import { redactToError, urlRedactionPairs } from "@smart-rpc/core/http-util";
import { parseQuantity } from "@smart-rpc/core/quantity";
import { unitRandom } from "@smart-rpc/core/retry";

import {
  connectViem,
  type EthereumSubscription,
  type EthereumSubscriptionOptions,
  type ViemConnection,
  type ViemConnectionOptions,
} from "./viem.js";

/** One WebSocket endpoint with optional redacted display URL and label. */
export interface WebSocketPoolEndpoint {
  url: string;
  /** Redacted display URL for events, errors, and `activeEndpoint()`. Default: URL origin. */
  publicUrl?: string | undefined;
  /** Public display label. Default: `publicUrl`. */
  label?: string | undefined;
}

/** Parsed head payload emitted to {@link WebSocketPoolOptions.onHead}. */
export interface WebSocketPoolHead {
  number: number;
  hash?: string | undefined;
  parentHash?: string | undefined;
}

/** Lifecycle events emitted by a {@link WebSocketPool}. Endpoint fields are always redacted labels. */
export type WebSocketPoolEvent =
  | { type: "connect"; endpoint: string }
  | { type: "failover"; from: string; to: string; reason: string; resubscribed: number }
  | { type: "error"; endpoint: string; error: Error }
  | { type: "close" };

export interface WebSocketPoolOptions {
  /** Non-empty list of `ws:` / `wss:` endpoints to fail over across. */
  endpoints: readonly (string | WebSocketPoolEndpoint)[];
  /** Numeric EIP-155 chain id verified on each WebSocket connection. */
  expectedChainId: number;
  /** Connection and request timeout in milliseconds. Default: 10000. */
  timeout?: number | undefined;
  /** Connection factory (defaults to {@link connectViem}). */
  connect?: ((url: string, options: ViemConnectionOptions) => ViemConnection) | undefined;
  /** Optional lifecycle event listener. Never receives raw secret URLs. */
  onEvent?: ((event: WebSocketPoolEvent) => void) | undefined;
  /**
   * Optional hook receiving parsed `newHeads` blocks (e.g. `pool.observeHead`). Heads below the highest number
   * already forwarded are dropped (a lagging endpoint after failover); same-height heads still pass for reorgs.
   * A throwing hook never blocks the subscriber's `onData`.
   */
  onHead?: ((head: WebSocketPoolHead) => void) | undefined;
  /** Jitter source in [0, 1] for the reconnect backoff after every endpoint failed. Default: `Math.random`. */
  random?: (() => number) | undefined;
  /**
   * Milliseconds of silence before probing the active WebSocket with `eth_chainId` to detect
   * silent half-open / blackholed sockets. Resets on every received event. Pass `false` to disable.
   * Default: 15000.
   */
  heartbeatInterval?: number | false | undefined;
  /** Milliseconds to wait for a heartbeat reply before failing over. Default: `min(timeout, 5000)`. */
  heartbeatTimeout?: number | undefined;
}

export interface WebSocketPool {
  /** Subscribe on the active WS endpoint with automatic failover and resubscribe. */
  subscribe: (options: EthereumSubscriptionOptions) => Promise<EthereumSubscription>;
  /** Redacted display label or `publicUrl` of the active endpoint, or undefined when inactive/closed. */
  activeEndpoint: () => string | undefined;
  /**
   * Rotate to the next healthy WS endpoint and replay all active subscriptions. When every endpoint fails while
   * subscriptions exist, the pool retries on a capped, jittered exponential backoff until one connects or `close()`.
   */
  failover: () => Promise<void>;
  /**
   * Unsubscribe all active subscriptions and release this pool's connections. Idempotent. viem shares one socket
   * per URL across the process, so the socket itself stays with viem for any other user of that URL.
   */
  close: () => void;
}

interface NormalizedEndpoint {
  readonly url: string;
  readonly publicUrl: string;
  readonly label: string;
}

interface TrackedSubscription {
  readonly options: EthereumSubscriptionOptions;
  upstream: EthereumSubscription | undefined;
  lastId: EthereumSubscription["subscriptionId"];
  unsubscribed: boolean;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 15_000;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 5_000;
const RECONNECT_BASE_MS = 250;
const RECONNECT_MAX_MS = 30_000;
/** Generous upper bound on WebSocket block production rate when guarding against forged `newHeads` jumps. */
const MAX_WS_HEAD_RATE_PER_SEC = 10;

/** Create a multi-endpoint WebSocket subscription pool with failover and auto-resubscribe. */
export function createWebSocketPool(options: WebSocketPoolOptions): WebSocketPool {
  if (options.endpoints.length === 0) {
    throw new Error("createWebSocketPool() requires at least one WebSocket endpoint.");
  }
  if (!Number.isSafeInteger(options.expectedChainId) || options.expectedChainId <= 0) {
    throw new Error(
      `createWebSocketPool() expectedChainId must be a positive safe integer, got ${String(options.expectedChainId)}.`,
    );
  }
  const timeout = options.timeout ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > MAX_TIMER_MS) {
    throw new Error(`createWebSocketPool() timeout must be a positive finite number up to ${MAX_TIMER_MS}ms, got ${String(timeout)}.`);
  }
  const heartbeatInterval =
    options.heartbeatInterval === undefined ? DEFAULT_HEARTBEAT_INTERVAL_MS : options.heartbeatInterval;
  if (heartbeatInterval !== false && (!Number.isFinite(heartbeatInterval) || heartbeatInterval <= 0 || heartbeatInterval > MAX_TIMER_MS)) {
    throw new Error(
      `createWebSocketPool() heartbeatInterval must be a positive finite number up to ${MAX_TIMER_MS}ms or false, got ${String(heartbeatInterval)}.`,
    );
  }
  const heartbeatTimeout = options.heartbeatTimeout ?? Math.min(timeout, DEFAULT_HEARTBEAT_TIMEOUT_MS);
  if (!Number.isFinite(heartbeatTimeout) || heartbeatTimeout <= 0 || heartbeatTimeout > MAX_TIMER_MS) {
    throw new Error(
      `createWebSocketPool() heartbeatTimeout must be a positive finite number up to ${MAX_TIMER_MS}ms, got ${String(heartbeatTimeout)}.`,
    );
  }

  const endpoints = options.endpoints.map(normalizeEndpoint);
  const connect = options.connect ?? connectViem;
  const expectedChainId = options.expectedChainId;
  const onHead = options.onHead;
  const random = options.random ?? Math.random;
  const subscriptions = new Set<TrackedSubscription>();

  let activeIndex = 0;
  let activeConnection: ViemConnection | undefined;
  let inFlightFailover: Promise<void> | undefined;
  let closed = false;
  let highestHead: number | undefined;
  let highestHeadAt = 0;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatProbeTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatAbort: AbortController | undefined;
  let lastActivityAt = 0;

  const emit = (event: WebSocketPoolEvent): void => {
    try {
      options.onEvent?.(event);
    } catch {
      // A failing listener must never corrupt connection state, failover, or close().
    }
  };

  const stopHeartbeat = (): void => {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = undefined;
    clearTimeout(heartbeatProbeTimer);
    heartbeatProbeTimer = undefined;
    heartbeatAbort?.abort();
    heartbeatAbort = undefined;
  };

  const scheduleHeartbeat = (delayMs: number, intervalMs: number): void => {
    const conn = activeConnection!;
    const endpoint = endpoints[activeIndex]!;
    heartbeatTimer = setTimeout(() => {
      heartbeatTimer = undefined;
      /* v8 ignore next -- @preserve stopHeartbeat clears heartbeatTimer on close/disconnect/empty */
      if (closed || conn !== activeConnection || subscriptions.size === 0) return;
      const elapsed = Date.now() - lastActivityAt;
      if (elapsed < intervalMs) {
        scheduleHeartbeat(Math.min(intervalMs, intervalMs - elapsed), intervalMs);
        return;
      }
      const controller = new AbortController();
      heartbeatAbort = controller;
      let settled = false;
      const failHeartbeat = (raw: unknown): void => {
        if (settled || closed || conn !== activeConnection) return;
        settled = true;
        stopHeartbeat();
        const error = scrubError(raw, endpoint.url, endpoint.publicUrl);
        emit({ type: "error", endpoint: endpoint.label, error });
        void runFailover(error.message).catch(ignore);
      };
      heartbeatProbeTimer = setTimeout(() => {
        controller.abort();
        failHeartbeat(new Error(`WebSocket heartbeat timed out after ${heartbeatTimeout}ms.`));
      }, heartbeatTimeout);
      heartbeatProbeTimer.unref?.();
      void Promise.resolve()
        .then(() => conn.call({ method: "eth_chainId", params: [] }, { signal: controller.signal }))
        .then(
          (identity) => {
            if (settled || closed || conn !== activeConnection) return;
            if (parseQuantity(identity) !== expectedChainId) {
              failHeartbeat(new Error("WebSocket heartbeat returned a different chain identity."));
              return;
            }
            settled = true;
            clearTimeout(heartbeatProbeTimer);
            heartbeatProbeTimer = undefined;
            heartbeatAbort = undefined;
            armHeartbeat();
          },
          (err: unknown) => failHeartbeat(err),
        );
    }, delayMs);
    heartbeatTimer.unref?.();
  };

  const armHeartbeat = (): void => {
    stopHeartbeat();
    if (closed || heartbeatInterval === false || !activeConnection || subscriptions.size === 0) return;
    lastActivityAt = Date.now();
    scheduleHeartbeat(heartbeatInterval, heartbeatInterval);
  };

  const noteActivity = (): void => {
    lastActivityAt = Date.now();
    if (heartbeatAbort !== undefined) armHeartbeat();
  };

  const subscribeOn = (
    conn: ViemConnection,
    endpoint: NormalizedEndpoint,
    entry: TrackedSubscription,
  ): Promise<EthereumSubscription> =>
    conn.subscribe({
      ...entry.options,
      onData: (data) => {
        if (closed || conn !== activeConnection || entry.unsubscribed) return;
        noteActivity();
        if (onHead && Array.isArray(entry.options.params) && entry.options.params[0] === "newHeads") {
          const head = extractHead(data);
          if (head) {
            const nowMs = Date.now();
            const maxJump = DEFAULT_MAX_AHEAD + Math.ceil((Math.max(0, nowMs - highestHeadAt) / 1_000) * MAX_WS_HEAD_RATE_PER_SEC);
            if (highestHead === undefined || (head.number >= highestHead && head.number <= highestHead + maxJump)) {
              highestHead = head.number;
              highestHeadAt = nowMs;
              try {
                onHead(head);
              } catch {
                // The head sink (e.g. a closed RPC pool) must not block delivery to the subscriber.
              }
            }
          }
        }
        entry.options.onData(data);
      },
      onError: (err) => {
        if (closed || conn !== activeConnection || entry.unsubscribed) return;
        const error = scrubError(err, endpoint.url, endpoint.publicUrl);
        emit({ type: "error", endpoint: endpoint.label, error });
        entry.options.onError?.(error);
        void runFailover(error.message).catch(ignore);
      },
    });

  const rotate = async (reason: string): Promise<void> => {
    stopHeartbeat();
    const hasActive = activeConnection !== undefined;
    if (hasActive && reason !== "manual") {
      highestHead = undefined;
      highestHeadAt = 0;
    }
    let fromLabel = hasActive ? endpoints[activeIndex]!.label : undefined;
    let failoverReason = reason;
    const candidates = candidateOrder(endpoints.length, activeIndex, hasActive);
    let lastError: Error | undefined;

    for (const candidateIndex of candidates) {
      const candidate = endpoints[candidateIndex]!;
      let conn: ViemConnection | undefined;
      try {
        conn = connect(candidate.url, {
          timeout,
          expectedChainId,
          publicUrl: candidate.publicUrl,
        });
        const snapshot = [...subscriptions];
        const settled = await Promise.allSettled(
          snapshot.map((entry) => subscribeOn(conn!, candidate, entry)),
        );
        const nextSubs = new Map<TrackedSubscription, EthereumSubscription>();
        let firstFailure: unknown;
        let hasFailure = false;
        for (let i = 0; i < snapshot.length; i += 1) {
          const outcome = settled[i]!;
          if (outcome.status === "fulfilled") {
            nextSubs.set(snapshot[i]!, outcome.value);
          } else if (!hasFailure) {
            hasFailure = true;
            firstFailure = outcome.reason;
          }
        }
        if (closed || hasFailure) {
          for (const sub of nextSubs.values()) safeUnsubscribe(sub);
          throw closed ? new Error("WebSocket pool is closed.") : firstFailure;
        }
        let resubscribed = 0;
        for (const [entry, sub] of nextSubs) {
          if (entry.unsubscribed) {
            safeUnsubscribe(sub);
            continue;
          }
          entry.upstream = sub;
          entry.lastId = sub.subscriptionId;
          resubscribed += 1;
        }
        const previous = activeConnection;
        activeConnection = conn;
        activeIndex = candidateIndex;
        previous?.close();
        reconnectAttempt = 0;
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
        armHeartbeat();
        emit({ type: "connect", endpoint: candidate.label });
        if (fromLabel !== undefined) {
          emit({
            type: "failover",
            from: fromLabel,
            to: candidate.label,
            reason: failoverReason,
            resubscribed,
          });
        }
        return;
      } catch (err) {
        conn?.close();
        if (closed) throw toError(err);
        const error = scrubError(err, candidate.url, candidate.publicUrl);
        emit({ type: "error", endpoint: candidate.label, error });
        if (fromLabel === undefined) {
          fromLabel = candidate.label;
          failoverReason = error.message;
        }
        lastError = error;
      }
    }

    activeConnection?.close();
    activeConnection = undefined;
    // Upstream handles died with the connection; replay re-creates them on reconnect.
    for (const entry of subscriptions) entry.upstream = undefined;
    scheduleReconnect();
    throw lastError!;
  };

  const scheduleReconnect = (): void => {
    clearTimeout(reconnectTimer);
    const ceiling = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** reconnectAttempt);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      if (subscriptions.size === 0) return;
      void runFailover("reconnect").catch(ignore);
    }, Math.round(ceiling * (0.5 + unitRandom(random) * 0.5)));
    reconnectTimer.unref?.();
  };

  const runFailover = (reason: string): Promise<void> => {
    if (inFlightFailover) return inFlightFailover;
    const pending = rotate(reason).finally(() => {
      inFlightFailover = undefined;
    });
    inFlightFailover = pending;
    return pending;
  };

  /**
   * Attach a tracked subscription to the current connection. Waits out any failover in flight (whose replay
   * snapshot may predate the entry), and drops an upstream subscription that landed on a connection a failover
   * replaced while it was being opened.
   */
  const attach = async (entry: TrackedSubscription): Promise<void> => {
    for (;;) {
      if (closed) throw new Error("WebSocket pool is closed.");
      if (entry.upstream) return;
      if (inFlightFailover) {
        await inFlightFailover.catch(ignore);
        continue;
      }
      const conn = activeConnection;
      if (!conn) {
        await runFailover("initial");
        continue;
      }
      const endpoint = endpoints[activeIndex]!;
      let sub: EthereumSubscription;
      try {
        sub = await subscribeOn(conn, endpoint, entry);
      } catch (err) {
        if (closed) throw toError(err);
        const error = scrubError(err, endpoint.url, endpoint.publicUrl);
        emit({ type: "error", endpoint: endpoint.label, error });
        if (conn === activeConnection) await runFailover(error.message);
        continue;
      }
      if (closed || conn !== activeConnection || inFlightFailover) {
        safeUnsubscribe(sub);
        continue;
      }
      entry.upstream = sub;
      entry.lastId = sub.subscriptionId;
      if (heartbeatTimer === undefined) armHeartbeat();
      return;
    }
  };

  return {
    activeEndpoint(): string | undefined {
      return activeConnection ? endpoints[activeIndex]!.label : undefined;
    },

    async subscribe(subOptions: EthereumSubscriptionOptions): Promise<EthereumSubscription> {
      if (closed) throw new Error("WebSocket pool is closed.");

      const entry: TrackedSubscription = {
        options: subOptions,
        upstream: undefined,
        lastId: "0x",
        unsubscribed: false,
      };
      const handle: EthereumSubscription = {
        get subscriptionId() {
          return entry.upstream ? entry.upstream.subscriptionId : entry.lastId;
        },
        async unsubscribe() {
          if (entry.unsubscribed) {
            return { result: true } as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>;
          }
          entry.unsubscribed = true;
          subscriptions.delete(entry);
          if (subscriptions.size === 0) stopHeartbeat();
          const current = entry.upstream;
          entry.upstream = undefined;
          if (!current) return { result: true } as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>;
          return await current.unsubscribe();
        },
      };

      subscriptions.add(entry);
      try {
        await attach(entry);
        return handle;
      } catch (err) {
        entry.unsubscribed = true;
        subscriptions.delete(entry);
        throw err;
      }
    },

    async failover(): Promise<void> {
      if (closed) throw new Error("WebSocket pool is closed.");
      await runFailover("manual");
    },

    close(): void {
      if (closed) return;
      closed = true;
      stopHeartbeat();
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      highestHead = undefined;
      highestHeadAt = 0;
      for (const entry of subscriptions) {
        entry.unsubscribed = true;
        const upstream = entry.upstream;
        entry.upstream = undefined;
        if (upstream) safeUnsubscribe(upstream);
      }
      subscriptions.clear();
      activeConnection?.close();
      activeConnection = undefined;
      emit({ type: "close" });
    },
  };
}

function normalizeEndpoint(input: string | WebSocketPoolEndpoint): NormalizedEndpoint {
  const config = typeof input === "string" ? { url: input } : input;
  let parsed: URL;
  try {
    parsed = new URL(config.url);
  } catch {
    throw new Error("WebSocket pool endpoint URL is invalid.");
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error(`WebSocket pool endpoint must use ws: or wss:, got ${parsed.protocol}`);
  }
  const publicUrl = config.publicUrl ?? parsed.origin;
  const label = config.label ?? publicUrl;
  return { url: config.url, publicUrl, label };
}

function candidateOrder(count: number, activeIndex: number, hasActive: boolean): number[] {
  const start = hasActive ? (activeIndex + 1) % count : activeIndex;
  const total = hasActive && count > 1 ? count - 1 : count;
  const order: number[] = [];
  for (let i = 0; i < total; i += 1) {
    order.push((start + i) % count);
  }
  return order;
}

function extractHead(data: unknown): WebSocketPoolHead | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const source =
    "result" in data && typeof data.result === "object" && data.result !== null
      ? (data.result as Record<string, unknown>)
      : (data as Record<string, unknown>);
  const number = parseQuantity(source.number);
  if (number === null) return undefined;
  const head: WebSocketPoolHead = { number };
  if (typeof source.hash === "string") head.hash = source.hash;
  if (typeof source.parentHash === "string") head.parentHash = source.parentHash;
  return head;
}

function ignore(): undefined {
  return undefined;
}

function safeUnsubscribe(subscription: EthereumSubscription): void {
  void subscription.unsubscribe().catch(ignore);
}

function scrubError(raw: unknown, secretUrl: string, publicUrl: string): Error {
  return redactToError(raw, urlRedactionPairs(secretUrl, publicUrl));
}

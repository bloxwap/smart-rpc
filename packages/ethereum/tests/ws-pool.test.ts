import { afterEach, describe, expect, test, vi } from "vitest";

import {
  connectViem,
  type EthereumSubscription,
  type EthereumSubscriptionOptions,
  type ViemConnection,
  type ViemConnectionOptions,
} from "../src/viem.js";
import {
  createWebSocketPool,
  type WebSocketPoolEvent,
  type WebSocketPoolHead,
} from "../src/ws-pool.js";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface MockSubRecord {
  id: `0x${string}`;
  options: EthereumSubscriptionOptions;
  unsubscribe: ReturnType<typeof vi.fn>;
}

interface MockConnectionControl {
  url: string;
  options: ViemConnectionOptions;
  connection: ViemConnection;
  subs: MockSubRecord[];
  closeSpy: ReturnType<typeof vi.fn>;
}

function makeMockConnect(
  behavior?: (url: string, options: ViemConnectionOptions, attempt: number) => {
    connectError?: unknown;
    subscribeImpl?: (args: EthereumSubscriptionOptions, index: number) => Promise<EthereumSubscription>;
    unsubscribeError?: unknown;
  },
) {
  const controls: MockConnectionControl[] = [];
  let subSeq = 0;

  const connect = vi.fn((url: string, options: ViemConnectionOptions): ViemConnection => {
    const attempt = controls.length;
    const spec = behavior?.(url, options, attempt) ?? {};
    if (spec.connectError !== undefined) throw spec.connectError;

    const subs: MockSubRecord[] = [];
    const closeSpy = vi.fn();

    const connection: ViemConnection = {
      url,
      kind: "websocket",
      call: vi.fn(async () => "0x1"),
      retryAfter: () => 0,
      close: closeSpy,
      subscribe: vi.fn(async (args: EthereumSubscriptionOptions) => {
        const index = subs.length;
        if (spec.subscribeImpl) return await spec.subscribeImpl(args, index);
        subSeq += 1;
        const id = `0x${subSeq.toString(16)}` as `0x${string}`;
        const unsubscribe = vi.fn(async () => {
          if (spec.unsubscribeError !== undefined) throw spec.unsubscribeError;
          return { result: true } as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>;
        });
        subs.push({ id, options: args, unsubscribe });
        return { subscriptionId: id, unsubscribe };
      }),
    };

    controls.push({ url, options, connection, subs, closeSpy });
    return connection;
  });

  return { connect, controls };
}

const flush = async (): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("viem x-ratelimit-reset / ratelimit-reset headers", () => {
  const NOW = 1_700_000_000_000;

  async function callWithResponse(status: number, headers: Record<string, string>): Promise<Error & { headers?: Headers }> {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    const fetchFn = vi.fn(async () => new Response("rate limited", { status, headers }));
    const conn = connectViem("https://ratelimit.example/rpc", { timeout: 1_000, fetchFn });
    let caught: unknown;
    try {
      await conn.call({ method: "eth_blockNumber" });
    } catch (error) {
      caught = error;
    } finally {
      conn.close();
    }
    return caught as Error & { headers?: Headers };
  }

  test("parses relative x-ratelimit-reset seconds on 429", async () => {
    const error = await callWithResponse(429, { "x-ratelimit-reset": "12.3" });
    expect(error.headers?.get("retry-after")).toBe("13");
  });

  test("parses Unix epoch x-ratelimit-reset seconds relative to now on 503", async () => {
    const futureEpoch = String(NOW / 1_000 + 25);
    const error = await callWithResponse(503, { "x-ratelimit-reset": futureEpoch });
    expect(error.headers?.get("retry-after")).toBe("25");
  });

  test("parses Unix epoch x-ratelimit-reset milliseconds relative to now", async () => {
    const future = await callWithResponse(429, { "x-ratelimit-reset": String(NOW + 4_000) });
    expect(future.headers?.get("retry-after")).toBe("4");
    const past = await callWithResponse(429, { "x-ratelimit-reset": String(NOW - 4_000) });
    expect(past.headers?.get("retry-after")).toBeNull();
  });

  test("clamps past Unix epoch x-ratelimit-reset to 0", async () => {
    const pastEpoch = String(NOW / 1_000 - 30);
    const error = await callWithResponse(429, { "x-ratelimit-reset": pastEpoch });
    expect(error.headers?.get("retry-after")).toBeNull();
  });

  test("caps huge x-ratelimit-reset values at 300_000 ms (300s)", async () => {
    const hugeRelative = await callWithResponse(429, { "x-ratelimit-reset": "999" });
    expect(hugeRelative.headers?.get("retry-after")).toBe("300");

    const farEpoch = await callWithResponse(429, { "x-ratelimit-reset": String(NOW / 1_000 + 3_600) });
    expect(farEpoch.headers?.get("retry-after")).toBe("300");
  });

  test("falls back to ratelimit-reset when x-ratelimit-reset is absent", async () => {
    const error = await callWithResponse(429, { "ratelimit-reset": "8" });
    expect(error.headers?.get("retry-after")).toBe("8");
  });

  test("prefers retry-after over x-ratelimit-reset when both are present", async () => {
    const error = await callWithResponse(429, {
      "retry-after": "4",
      "x-ratelimit-reset": "60",
    });
    expect(error.headers?.get("retry-after")).toBe("4");
  });

  test.each([
    ["missing headers", {}],
    ["non-numeric", { "x-ratelimit-reset": "soon" }],
    ["zero", { "x-ratelimit-reset": "0" }],
    ["negative", { "x-ratelimit-reset": "-5" }],
    ["empty", { "x-ratelimit-reset": "   " }],
    ["Infinity", { "x-ratelimit-reset": "Infinity" }],
  ])("ignores invalid reset header (%s)", async (_label, headers) => {
    const error = await callWithResponse(429, headers);
    expect(error.headers?.get("retry-after")).toBeNull();
  });
});

describe("createWebSocketPool validation", () => {
  test("rejects empty endpoints, invalid URLs, non-ws protocols, chainId, and timeout", () => {
    expect(() => createWebSocketPool({ endpoints: [], expectedChainId: 1 })).toThrow("at least one");
    expect(() =>
      createWebSocketPool({ endpoints: ["not-a-valid-url-secret-key"], expectedChainId: 1 }),
    ).toThrow("invalid");
    expect(() =>
      createWebSocketPool({ endpoints: ["not-a-valid-url-secret-key"], expectedChainId: 1 }),
    ).not.toThrow("secret-key");
    expect(() =>
      createWebSocketPool({ endpoints: ["https://eth.example/v2/SECRET_TOKEN"], expectedChainId: 1 }),
    ).toThrow("ws: or wss:, got https:");
    expect(() =>
      createWebSocketPool({ endpoints: ["https://eth.example/v2/SECRET_TOKEN"], expectedChainId: 1 }),
    ).not.toThrow("SECRET_TOKEN");
    expect(() => createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 0 })).toThrow("expectedChainId");
    expect(() => createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1.5 })).toThrow("expectedChainId");
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, timeout: 0 }),
    ).toThrow("timeout");
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, timeout: Number.POSITIVE_INFINITY }),
    ).toThrow("timeout");
  });

  test("uses connectViem by default when connect option is omitted", () => {
    const pool = createWebSocketPool({ endpoints: ["ws://localhost:8546"], expectedChainId: 1 });
    expect(pool.activeEndpoint()).toBeUndefined();
    pool.close();
  });
});

describe("createWebSocketPool subscriptions, redaction, and head piping", () => {
  test("redacts raw secret URLs in activeEndpoint, events, and errors (including nested causes)", async () => {
    const events: WebSocketPoolEvent[] = [];
    const secretA = "wss://a.example/v2/TOP_SECRET_A?key=123";
    const secretB = "wss://b.example/v2/TOP_SECRET_B";
    const { connect, controls } = makeMockConnect((url) => {
      if (url === secretA) {
        const c4 = new Error(`depth4 ${secretA}`);
        const c3 = new Error(`depth3 ${secretA}`, { cause: c4 });
        const c2 = new Error(`depth2 ${secretA}`, { cause: c3 });
        const c1 = new Error(`depth1 ${secretA}`, { cause: c2 });
        return { connectError: new Error(`failed ${secretA}`, { cause: c1 }) };
      }
      return {};
    });

    const pool = createWebSocketPool({
      endpoints: [
        secretA,
        { url: secretB, publicUrl: "wss://b.example/v2/[redacted]", label: "provider-b" },
      ],
      expectedChainId: 1,
      timeout: 5_000,
      connect,
      onEvent: (event) => events.push(event),
    });

    expect(pool.activeEndpoint()).toBeUndefined();
    const sub = await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    expect(pool.activeEndpoint()).toBe("provider-b");
    expect(sub.subscriptionId).toBe("0x1");
    expect(connect).toHaveBeenCalledWith(secretA, {
      timeout: 5_000,
      expectedChainId: 1,
      publicUrl: "wss://a.example",
    });
    expect(connect).toHaveBeenCalledWith(secretB, {
      timeout: 5_000,
      expectedChainId: 1,
      publicUrl: "wss://b.example/v2/[redacted]",
    });

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain("TOP_SECRET_A");
    expect(serialized).not.toContain("key=123");
    expect(serialized).not.toContain("TOP_SECRET_B");
    expect(events[0]).toMatchObject({ type: "error", endpoint: "wss://a.example" });
    if (events[0]?.type === "error") {
      expect(events[0].error.message).toBe("failed wss://a.example");
      const c1 = events[0].error.cause as Error;
      expect(c1.message).toBe("depth1 wss://a.example");
      const c2 = c1.cause as Error;
      expect(c2.message).toBe("depth2 wss://a.example");
      const c3 = c2.cause as Error;
      expect(c3.message).toBe("depth3 wss://a.example");
    }
    expect(events[1]).toEqual({ type: "connect", endpoint: "provider-b" });
    expect(events[2]).toEqual({
      type: "failover",
      from: "wss://a.example",
      to: "provider-b",
      reason: "failed wss://a.example",
      resubscribed: 1,
    });

    expect(controls).toHaveLength(1);
    pool.close();
  });

  test("pipes newHeads payloads into onHead and ignores non-newHeads or invalid payloads", async () => {
    const heads: WebSocketPoolHead[] = [];
    const receivedHeads: unknown[] = [];
    const receivedLogs: unknown[] = [];
    const { connect, controls } = makeMockConnect();

    const pool = createWebSocketPool({
      endpoints: ["wss://heads.example"],
      expectedChainId: 1,
      connect,
      onHead: (head) => heads.push(head),
    });

    await pool.subscribe({ params: ["newHeads"], onData: (d) => receivedHeads.push(d) });
    await pool.subscribe({ params: ["logs", {}], onData: (d) => receivedLogs.push(d) });

    const headSub = controls[0]!.subs[0]!;
    const logSub = controls[0]!.subs[1]!;

    // Wrapped JSON-RPC result with hash & parentHash
    headSub.options.onData({
      result: { number: "0x10", hash: "0xabc", parentHash: "0xdef" },
    } as never);
    // Direct head object without hash / parentHash
    headSub.options.onData({ number: "0x11" } as never);
    // Invalid payloads
    headSub.options.onData(null as never);
    headSub.options.onData({ result: null } as never);
    headSub.options.onData({ number: "not-hex" } as never);
    // Non-newHeads subscription
    logSub.options.onData({ number: "0x99", hash: "0x1" } as never);

    expect(heads).toEqual([
      { number: 16, hash: "0xabc", parentHash: "0xdef" },
      { number: 17 },
    ]);
    expect(receivedHeads).toHaveLength(5);
    expect(receivedLogs).toHaveLength(1);

    pool.close();
  });

  test("unsubscribe is idempotent, keeps last subscriptionId, and prevents replay on failover", async () => {
    const { connect, controls } = makeMockConnect();
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
    });

    const onData1 = vi.fn();
    const onData2 = vi.fn();
    const sub1 = await pool.subscribe({ params: ["newHeads"], onData: onData1 });
    const sub2 = await pool.subscribe({ params: ["newPendingTransactions"], onData: onData2 });
    const firstId = sub1.subscriptionId;

    await expect(sub1.unsubscribe()).resolves.toEqual({ result: true });
    await expect(sub1.unsubscribe()).resolves.toEqual({ result: true });
    expect(controls[0]!.subs[0]!.unsubscribe).toHaveBeenCalledTimes(1);
    expect(sub1.subscriptionId).toBe(firstId);

    // Late events on unsubscribed handle are ignored
    controls[0]!.subs[0]!.options.onData({ number: "0x5" } as never);
    controls[0]!.subs[0]!.options.onError?.(new Error("late error"));
    expect(onData1).not.toHaveBeenCalled();

    // Failover only replays sub2
    await pool.failover();
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    expect(controls[1]!.subs).toHaveLength(1);
    expect(controls[1]!.subs[0]!.options.params).toEqual(["newPendingTransactions"]);
    expect(sub2.subscriptionId).toBe(controls[1]!.subs[0]!.id);

    pool.close();
  });
});

describe("createWebSocketPool failover and recovery", () => {
  test("fails over on onError, coalesces concurrent errors, replays subscriptions, and ignores stale sockets", async () => {
    const events: WebSocketPoolEvent[] = [];
    const { connect, controls } = makeMockConnect();
    const pool = createWebSocketPool({
      endpoints: [
        { url: "wss://a.example", label: "a" },
        { url: "wss://b.example", label: "b" },
      ],
      expectedChainId: 1,
      connect,
      onEvent: (event) => events.push(event),
    });

    const onData1 = vi.fn();
    const onError1 = vi.fn();
    const onData2 = vi.fn();
    const sub1 = await pool.subscribe({ params: ["newHeads"], onData: onData1, onError: onError1 });
    const sub2 = await pool.subscribe({ params: ["syncing"], onData: onData2 });
    const oldId1 = sub1.subscriptionId;
    const oldId2 = sub2.subscriptionId;

    // Both subscriptions fire onError simultaneously on dead connection A
    controls[0]!.subs[0]!.options.onError?.(new Error("socket dropped"));
    controls[0]!.subs[1]!.options.onError?.(new Error("socket dropped 2"));
    await flush();

    // Coalesced into a single failover to B
    expect(connect).toHaveBeenCalledTimes(2);
    expect(pool.activeEndpoint()).toBe("b");
    expect(controls[0]!.closeSpy).toHaveBeenCalledTimes(1);
    expect(onError1).toHaveBeenCalledTimes(1);
    expect(sub1.subscriptionId).not.toBe(oldId1);
    expect(sub2.subscriptionId).not.toBe(oldId2);

    // Late data/error from old connection A are ignored
    controls[0]!.subs[0]!.options.onData({ number: "0x1" } as never);
    controls[0]!.subs[0]!.options.onError?.(new Error("stale error"));
    expect(onData1).not.toHaveBeenCalled();

    // New data from B is delivered
    controls[1]!.subs[0]!.options.onData({ number: "0x2" } as never);
    controls[1]!.subs[1]!.options.onData({ result: false } as never);
    expect(onData1).toHaveBeenCalledTimes(1);
    expect(onData2).toHaveBeenCalledTimes(1);

    expect(events.filter((e) => e.type === "failover")).toEqual([
      { type: "failover", from: "a", to: "b", reason: "socket dropped", resubscribed: 2 },
    ]);

    pool.close();
  });

  test("fails over when subscribing on an active connection throws, replaying existing and new subscriptions", async () => {
    let failSecondOnA = true;
    const { connect, controls } = makeMockConnect((url) => {
      if (url === "wss://a.example") {
        return {
          subscribeImpl: async (args, index) => {
            if (index === 1 && failSecondOnA) {
              failSecondOnA = false;
              throw new Error("A subscribe failed");
            }
            const unsubscribe = vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>);
            controls[0]?.subs.push({ id: "0xa1", options: args, unsubscribe });
            return { subscriptionId: "0xa1", unsubscribe };
          },
        };
      }
      return {};
    });

    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
    });

    const sub1 = await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    expect(pool.activeEndpoint()).toBe("wss://a.example");

    const sub2 = await pool.subscribe({ params: ["syncing"], onData: () => undefined });
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    expect(controls[1]!.subs).toHaveLength(2);
    expect(sub1.subscriptionId).toBe(controls[1]!.subs[0]!.id);
    expect(sub2.subscriptionId).toBe(controls[1]!.subs[1]!.id);

    pool.close();
  });

  test("clears activeEndpoint and rejects cleanly when all endpoints fail", async () => {
    const { connect } = makeMockConnect(() => ({
      connectError: new Error("unreachable"),
    }));
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
    });

    await expect(pool.subscribe({ params: ["newHeads"], onData: () => undefined })).rejects.toThrow("unreachable");
    expect(pool.activeEndpoint()).toBeUndefined();
    pool.close();
  });

  test("rolls back pending subscription when active subscribe and failover both fail", async () => {
    let aSubs = 0;
    const { connect } = makeMockConnect((url) => {
      if (url === "wss://a.example") {
        return {
          subscribeImpl: async () => {
            aSubs += 1;
            if (aSubs === 1) {
              return {
                subscriptionId: "0x1",
                unsubscribe: vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>),
              };
            }
            throw new Error("A broke");
          },
        };
      }
      return { connectError: new Error("B down") };
    });

    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
    });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    await expect(pool.subscribe({ params: ["syncing"], onData: () => undefined })).rejects.toThrow("B down");
    expect(pool.activeEndpoint()).toBeUndefined();
    pool.close();
  });

  test("onError when all backups fail does not cause unhandled rejection", async () => {
    vi.useFakeTimers();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    let pool: ReturnType<typeof createWebSocketPool> | undefined;
    try {
      const { connect, controls } = makeMockConnect((url) =>
        url === "wss://b.example" ? { connectError: new Error("B offline") } : {},
      );
      pool = createWebSocketPool({
        endpoints: ["wss://a.example", "wss://b.example"],
        expectedChainId: 1,
        connect,
      });

      await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
      controls[0]!.subs[0]!.options.onError?.(new Error("A died"));
      await vi.advanceTimersByTimeAsync(0);

      expect(pool.activeEndpoint()).toBeUndefined();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      pool?.close();
      process.off("unhandledRejection", unhandled);
    }
  });

  test("explicit failover rotates round-robin, works with 0 subscriptions, and reconnects single endpoint", async () => {
    const events: WebSocketPoolEvent[] = [];
    const { connect } = makeMockConnect();
    const pool = createWebSocketPool({
      endpoints: [
        { url: "wss://a.example", label: "a" },
        { url: "wss://b.example", label: "b" },
      ],
      expectedChainId: 1,
      connect,
      onEvent: (event) => events.push(event),
    });

    await pool.failover();
    expect(pool.activeEndpoint()).toBe("a");
    await pool.failover();
    expect(pool.activeEndpoint()).toBe("b");
    await pool.failover();
    expect(pool.activeEndpoint()).toBe("a");
    expect(events.filter((e) => e.type === "failover")).toEqual([
      { type: "failover", from: "a", to: "b", reason: "manual", resubscribed: 0 },
      { type: "failover", from: "b", to: "a", reason: "manual", resubscribed: 0 },
    ]);
    pool.close();

    // Single endpoint reconnects itself
    const singleMock = makeMockConnect();
    const single = createWebSocketPool({
      endpoints: ["wss://only.example"],
      expectedChainId: 1,
      connect: singleMock.connect,
    });
    await single.subscribe({ params: ["newHeads"], onData: () => undefined });
    await single.failover();
    expect(singleMock.connect).toHaveBeenCalledTimes(2);
    expect(single.activeEndpoint()).toBe("wss://only.example");
    single.close();
  });
});

describe("createWebSocketPool close and concurrency races", () => {
  test("subscribe waits for in-flight failover before subscribing (and rejects if closed while waiting)", async () => {
    const gate = deferred<EthereumSubscription>();
    let bCalls = 0;
    const { connect } = makeMockConnect((url) => {
      if (url === "wss://b.example") {
        return {
          subscribeImpl: async () => {
            bCalls += 1;
            if (bCalls === 1) return await gate.promise;
            return {
              subscriptionId: "0xb2",
              unsubscribe: vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>),
            };
          },
        };
      }
      return {};
    });

    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
    });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const failingOver = pool.failover();
    await flush();

    // Concurrent subscribe waits on in-flight failover
    const pendingSub = pool.subscribe({ params: ["syncing"], onData: () => undefined });
    gate.resolve({
      subscriptionId: "0xb1",
      unsubscribe: vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>),
    });

    await failingOver;
    const sub2 = await pendingSub;
    expect(sub2.subscriptionId).toBe("0xb2");
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    pool.close();

    // Rejects if pool closes while subscribe is waiting on in-flight failover
    const gate2 = deferred<EthereumSubscription>();
    const mock2 = makeMockConnect((url) =>
      url === "wss://b.example"
        ? { subscribeImpl: () => gate2.promise }
        : {},
    );
    const pool2 = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect: mock2.connect,
    });
    await pool2.subscribe({ params: ["newHeads"], onData: () => undefined });
    const fo2 = pool2.failover();
    await flush();
    const waitingSub = pool2.subscribe({ params: ["syncing"], onData: () => undefined });
    pool2.close();
    gate2.resolve({
      subscriptionId: "0xdead",
      unsubscribe: vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>),
    });
    await expect(fo2).rejects.toThrow("closed");
    await expect(waitingSub).rejects.toThrow("closed");
  });

  test("unsubscribing mid-failover releases the newly opened upstream subscription", async () => {
    const gate = deferred<EthereumSubscription>();
    const lateUnsub = vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>);
    const { connect } = makeMockConnect((url) =>
      url === "wss://b.example"
        ? { subscribeImpl: () => gate.promise }
        : {},
    );

    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
    });

    const sub = await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const failingOver = pool.failover();
    await flush();
    await sub.unsubscribe();
    gate.resolve({ subscriptionId: "0xnew", unsubscribe: lateUnsub });
    await failingOver;

    expect(lateUnsub).toHaveBeenCalledTimes(1);
    pool.close();
  });

  test("closing while initial or active subscribe is pending releases late upstream subscription", async () => {
    // 1. Closing during initial subscribe
    const gate1 = deferred<EthereumSubscription>();
    const unsub1 = vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>);
    const mock1 = makeMockConnect(() => ({ subscribeImpl: () => gate1.promise }));
    const pool1 = createWebSocketPool({
      endpoints: ["wss://a.example"],
      expectedChainId: 1,
      connect: mock1.connect,
    });
    const pending1 = pool1.subscribe({ params: ["newHeads"], onData: () => undefined });
    await flush();
    pool1.close();
    gate1.resolve({ subscriptionId: "0x1", unsubscribe: unsub1 });
    await expect(pending1).rejects.toThrow("closed");
    expect(unsub1).toHaveBeenCalledTimes(1);

    // 2. Closing during active-connection subscribe
    const gate2 = deferred<EthereumSubscription>();
    const unsub2 = vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>);
    let callCount = 0;
    const mock2 = makeMockConnect(() => ({
      subscribeImpl: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            subscriptionId: "0x1",
            unsubscribe: vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>),
          };
        }
        return await gate2.promise;
      },
    }));
    const pool2 = createWebSocketPool({
      endpoints: ["wss://a.example"],
      expectedChainId: 1,
      connect: mock2.connect,
    });
    await pool2.subscribe({ params: ["newHeads"], onData: () => undefined });
    const pending2 = pool2.subscribe({ params: ["syncing"], onData: () => undefined });
    await flush();
    pool2.close();
    gate2.resolve({ subscriptionId: "0x2", unsubscribe: unsub2 });
    await expect(pending2).rejects.toThrow("closed");
    expect(unsub2).toHaveBeenCalledTimes(1);
  });

  test("close is idempotent, survives unsubscribe rejection, and rejects further operations", async () => {
    const events: WebSocketPoolEvent[] = [];
    const { connect, controls } = makeMockConnect(() => ({
      unsubscribeError: new Error("already closed"),
    }));
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example"],
      expectedChainId: 1,
      connect,
      onEvent: (event) => events.push(event),
    });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    pool.close();
    pool.close();
    await flush();

    expect(controls[0]!.subs[0]!.unsubscribe).toHaveBeenCalledTimes(1);
    expect(controls[0]!.closeSpy).toHaveBeenCalledTimes(1);
    expect(pool.activeEndpoint()).toBeUndefined();
    expect(events.filter((e) => e.type === "close")).toHaveLength(1);
    await expect(pool.subscribe({ params: ["newHeads"], onData: () => undefined })).rejects.toThrow("closed");
    await expect(pool.failover()).rejects.toThrow("closed");
  });
});

const okUnsub = () => vi.fn(async () => ({ result: true }) as Awaited<ReturnType<EthereumSubscription["unsubscribe"]>>);

describe("createWebSocketPool subscribe racing a failover", () => {
  test("a subscribe whose active subscribe fails during an in-flight failover is replayed by that failover", async () => {
    const aGate = deferred<EthereumSubscription>();
    const bGate = deferred<void>();
    let aCalls = 0;
    const { connect, controls } = makeMockConnect((url) =>
      url === "wss://a.example"
        ? {
          subscribeImpl: async () => {
            aCalls += 1;
            if (aCalls === 1) return { subscriptionId: "0xa1", unsubscribe: okUnsub() };
            return await aGate.promise;
          },
        }
        : {
          subscribeImpl: async (args, index) => {
            await bGate.promise;
            const unsubscribe = okUnsub();
            const id = `0xb${index + 1}` as `0x${string}`;
            controls[1]!.subs.push({ id, options: args, unsubscribe });
            return { subscriptionId: id, unsubscribe };
          },
        });
    const pool = createWebSocketPool({ endpoints: ["wss://a.example", "wss://b.example"], expectedChainId: 1, connect });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const pending = pool.subscribe({ params: ["syncing"], onData: () => undefined });
    await flush();
    const failingOver = pool.failover();
    await flush();
    aGate.reject(new Error("A subscribe failed"));
    await flush();
    bGate.resolve();
    await failingOver;

    const sub = await pending;
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    expect(connect).toHaveBeenCalledTimes(2);
    expect(controls[1]!.subs.map((s) => s.options.params[0])).toEqual(["newHeads", "syncing"]);
    expect(sub.subscriptionId).toBe(controls[1]!.subs[1]!.id);
    await expect(sub.unsubscribe()).resolves.toEqual({ result: true });
    expect(controls[1]!.subs[1]!.unsubscribe).toHaveBeenCalledTimes(1);
    pool.close();
  });

  test("a subscribe that lands on a connection a completed failover replaced is dropped and the replay kept", async () => {
    const aGate = deferred<EthereumSubscription>();
    const staleUnsub = okUnsub();
    let aCalls = 0;
    const { connect, controls } = makeMockConnect((url) =>
      url === "wss://a.example"
        ? {
          subscribeImpl: async () => {
            aCalls += 1;
            if (aCalls === 1) return { subscriptionId: "0xa1", unsubscribe: okUnsub() };
            return await aGate.promise;
          },
        }
        : {});
    const pool = createWebSocketPool({ endpoints: ["wss://a.example", "wss://b.example"], expectedChainId: 1, connect });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const pending = pool.subscribe({ params: ["syncing"], onData: () => undefined });
    await flush();
    await pool.failover();
    aGate.resolve({ subscriptionId: "0xstale", unsubscribe: staleUnsub });

    const sub = await pending;
    expect(staleUnsub).toHaveBeenCalledTimes(1);
    expect(sub.subscriptionId).toBe(controls[1]!.subs[1]!.id);
    expect(controls[1]!.url).toBe("wss://b.example");
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    pool.close();
  });

  test("a subscribe that resolves while a failover is still running waits for it instead of keeping the old socket", async () => {
    const aGate = deferred<EthereumSubscription>();
    const bGate = deferred<void>();
    const staleUnsub = okUnsub();
    let aCalls = 0;
    const { connect } = makeMockConnect((url) =>
      url === "wss://a.example"
        ? {
          subscribeImpl: async () => {
            aCalls += 1;
            if (aCalls === 1) return { subscriptionId: "0xa1", unsubscribe: okUnsub() };
            return await aGate.promise;
          },
        }
        : {
          subscribeImpl: async (_args, index) => {
            await bGate.promise;
            return { subscriptionId: `0xb${index + 1}` as `0x${string}`, unsubscribe: okUnsub() };
          },
        });
    const pool = createWebSocketPool({ endpoints: ["wss://a.example", "wss://b.example"], expectedChainId: 1, connect });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const pending = pool.subscribe({ params: ["syncing"], onData: () => undefined });
    await flush();
    const failingOver = pool.failover();
    await flush();
    aGate.resolve({ subscriptionId: "0xstale", unsubscribe: staleUnsub });
    await flush();
    expect(staleUnsub).toHaveBeenCalledTimes(1);
    bGate.resolve();
    await failingOver;

    const sub = await pending;
    expect(sub.subscriptionId).toMatch(/^0xb/);
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    pool.close();
  });

  test("a subscribe whose active subscribe fails after a failover already moved on does not rotate again", async () => {
    const aGate = deferred<EthereumSubscription>();
    let aCalls = 0;
    const { connect } = makeMockConnect((url) =>
      url === "wss://a.example"
        ? {
          subscribeImpl: async () => {
            aCalls += 1;
            if (aCalls === 1) return { subscriptionId: "0xa1", unsubscribe: okUnsub() };
            return await aGate.promise;
          },
        }
        : {});
    const pool = createWebSocketPool({ endpoints: ["wss://a.example", "wss://b.example"], expectedChainId: 1, connect });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const pending = pool.subscribe({ params: ["syncing"], onData: () => undefined });
    await flush();
    await pool.failover();
    aGate.reject(new Error("A closed under us"));

    await expect(pending).resolves.toBeDefined();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    pool.close();
  });

  test("closing while an active subscribe is pending surfaces its rejection without a failover or error event", async () => {
    const gate = deferred<EthereumSubscription>();
    const events: WebSocketPoolEvent[] = [];
    let calls = 0;
    const { connect } = makeMockConnect(() => ({
      subscribeImpl: async () => {
        calls += 1;
        if (calls === 1) return { subscriptionId: "0x1", unsubscribe: okUnsub() };
        return await gate.promise;
      },
    }));
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
      onEvent: (event) => events.push(event),
    });

    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    const pending = pool.subscribe({ params: ["syncing"], onData: () => undefined });
    await flush();
    pool.close();
    gate.reject(new Error("socket closed"));

    await expect(pending).rejects.toThrow("socket closed");
    expect(connect).toHaveBeenCalledTimes(1);
    expect(events.map((e) => e.type)).toEqual(["connect", "close"]);
  });

  test("unsubscribing after every endpoint failed resolves without touching the dead upstream", async () => {
    vi.useFakeTimers();
    const { connect, controls } = makeMockConnect((url) =>
      url === "wss://b.example" ? { connectError: new Error("B offline") } : {},
    );
    const pool = createWebSocketPool({ endpoints: ["wss://a.example", "wss://b.example"], expectedChainId: 1, connect });
    try {
      const sub = await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
      controls[0]!.subs[0]!.options.onError?.(new Error("A died"));
      await vi.advanceTimersByTimeAsync(0);
      expect(pool.activeEndpoint()).toBeUndefined();

      await expect(sub.unsubscribe()).resolves.toEqual({ result: true });
      expect(controls[0]!.subs[0]!.unsubscribe).not.toHaveBeenCalled();
      expect(sub.subscriptionId).toBe(controls[0]!.subs[0]!.id);
    } finally {
      pool.close();
    }
  });
});

describe("createWebSocketPool head forwarding", () => {
  test("drops lower heads from a lagging endpoint but forwards same-height reorgs and higher heads", async () => {
    const heads: WebSocketPoolHead[] = [];
    const onData = vi.fn();
    const { connect, controls } = makeMockConnect();
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      connect,
      onHead: (head) => heads.push(head),
    });

    await pool.subscribe({ params: ["newHeads"], onData });
    controls[0]!.subs[0]!.options.onData({ number: "0x10", hash: "0xa" } as never);
    await pool.failover();
    const lagging = controls[1]!.subs[0]!;
    lagging.options.onData({ number: "0xe", hash: "0xb" } as never);
    lagging.options.onData({ number: "0x10", hash: "0xc" } as never);
    lagging.options.onData({ number: "0x11", hash: "0xd" } as never);

    expect(heads.map((h) => [h.number, h.hash])).toEqual([[16, "0xa"], [16, "0xc"], [17, "0xd"]]);
    expect(onData).toHaveBeenCalledTimes(4);
    pool.close();
  });

  test("still delivers onData when the head hook throws (e.g. the RPC pool closed first)", async () => {
    const onData = vi.fn();
    const onHead = vi.fn(() => {
      throw new Error("RPC transport is closed.");
    });
    const { connect, controls } = makeMockConnect();
    const pool = createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, connect, onHead });

    await pool.subscribe({ params: ["newHeads"], onData });
    controls[0]!.subs[0]!.options.onData({ number: "0x1" } as never);
    expect(onHead).toHaveBeenCalledTimes(1);
    expect(onData).toHaveBeenCalledTimes(1);
    pool.close();
  });
});

describe("createWebSocketPool reconnect backoff", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("retries with capped, jittered exponential backoff while subscriptions exist and resets after connecting", async () => {
    vi.useFakeTimers();
    let up = false;
    const events: WebSocketPoolEvent[] = [];
    const { connect, controls } = makeMockConnect((url) =>
      url === "wss://a.example" && controls.length === 0 ? {} : up ? {} : { connectError: new Error("offline") },
    );
    const pool = createWebSocketPool({
      endpoints: [{ url: "wss://a.example", label: "a" }, { url: "wss://b.example", label: "b" }],
      expectedChainId: 1,
      connect,
      random: () => 1,
      onEvent: (event) => events.push(event),
    });

    const onData = vi.fn();
    const sub = await pool.subscribe({ params: ["newHeads"], onData });
    controls[0]!.subs[0]!.options.onError?.(new Error("A died"));
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(2); // A initial, B failed
    expect(pool.activeEndpoint()).toBeUndefined();

    // Attempt 0: 250ms. Attempt 1: 500ms. Both endpoints tried each round.
    await vi.advanceTimersByTimeAsync(249);
    expect(connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(499);
    expect(connect).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(6);

    // The delay doubles (1s, 2s, 4s, 8s, 16s), then holds at the 30s cap instead of 32s.
    await vi.advanceTimersByTimeAsync(1_000 + 2_000 + 4_000 + 8_000 + 16_000);
    const capped = connect.mock.calls.length;
    expect(capped).toBe(16);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(connect).toHaveBeenCalledTimes(capped);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(capped + 2);

    up = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(pool.activeEndpoint()).toBe("a");
    expect(events.at(-1)).toEqual({ type: "connect", endpoint: "a" });
    const live = controls.at(-1)!;
    expect(sub.subscriptionId).toBe(live.subs[0]!.id);
    live.subs[0]!.options.onData({ number: "0x1" } as never);
    expect(onData).toHaveBeenCalledTimes(1);

    // Backoff resets: the next outage starts again at 250ms.
    up = false;
    live.subs[0]!.options.onError?.(new Error("A died again"));
    await vi.advanceTimersByTimeAsync(0);
    const afterOutage = connect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(250);
    expect(connect).toHaveBeenCalledTimes(afterOutage + 2);
    pool.close();
  });

  test("jitter scales the delay between half and all of the ceiling", async () => {
    vi.useFakeTimers();
    const { connect, controls } = makeMockConnect((_url, _options, attempt) =>
      attempt === 0 ? {} : { connectError: new Error("offline") },
    );
    const pool = createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, connect, random: () => 0 });
    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    controls[0]!.subs[0]!.options.onError?.(new Error("A died"));
    await vi.advanceTimersByTimeAsync(0);
    expect(connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(124);
    expect(connect).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(connect).toHaveBeenCalledTimes(3);
    pool.close();
  });

  test("does not retry once no subscriptions remain, and close() cancels a pending retry", async () => {
    vi.useFakeTimers();
    const { connect } = makeMockConnect(() => ({ connectError: new Error("offline") }));
    const pool = createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, connect, random: () => 1 });

    // The failed subscribe is rolled back, so the scheduled retry finds nothing to restore.
    await expect(pool.subscribe({ params: ["newHeads"], onData: () => undefined })).rejects.toThrow("offline");
    expect(connect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(1);

    // A failed retry with a live subscription is cancelled by close().
    const mock2 = makeMockConnect((_url, _options, attempt) => (attempt === 0 ? {} : { connectError: new Error("offline") }));
    const pool2 = createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, connect: mock2.connect, random: () => 1 });
    await pool2.subscribe({ params: ["newHeads"], onData: () => undefined });
    mock2.controls[0]!.subs[0]!.options.onError?.(new Error("A died"));
    await vi.advanceTimersByTimeAsync(0);
    expect(mock2.connect).toHaveBeenCalledTimes(2);
    pool2.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mock2.connect).toHaveBeenCalledTimes(2);
    pool.close();
  });
});

describe("createWebSocketPool parallel replay and idle heartbeat", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("validates heartbeatInterval and heartbeatTimeout options", () => {
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, heartbeatInterval: 0 }),
    ).toThrow("heartbeatInterval");
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, heartbeatInterval: Number.POSITIVE_INFINITY }),
    ).toThrow("heartbeatInterval");
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, heartbeatTimeout: 0 }),
    ).toThrow("heartbeatTimeout");
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, heartbeatTimeout: Number.NaN }),
    ).toThrow("heartbeatTimeout");
  });

  test("parallel failover replay cleans up fulfilled subscriptions if another subscription rejects", async () => {
    const leakedUnsub = okUnsub();
    let bCalls = 0;
    const { connect } = makeMockConnect((url) => {
      if (url === "wss://b.example") {
        return {
          subscribeImpl: async () => {
            bCalls += 1;
            if (bCalls === 1) return { subscriptionId: "0xb1", unsubscribe: leakedUnsub };
            throw new Error(`B sub ${bCalls} failed`);
          },
        };
      }
      return {};
    });
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example", "wss://c.example"],
      expectedChainId: 1,
      connect,
    });
    await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    await pool.subscribe({ params: ["syncing"], onData: () => undefined });
    await pool.subscribe({ params: ["newPendingTransactions"], onData: () => undefined });
    await pool.failover();
    expect(leakedUnsub).toHaveBeenCalledTimes(1);
    expect(pool.activeEndpoint()).toBe("wss://c.example");
    pool.close();
  });

  test("idle heartbeat probes silent connections, resets on data, and fails over on timeout, error, or chain mismatch", async () => {
    vi.useFakeTimers();
    const events: WebSocketPoolEvent[] = [];
    let callMode: "ok" | "hang" | "throw" | "mismatch" = "ok";
    const callMock = vi.fn(async () => {
      if (callMode === "hang") return await new Promise<string>(() => undefined);
      if (callMode === "throw") throw new Error("heartbeat socket dead");
      if (callMode === "mismatch") return "0x2";
      return "0x1";
    });
    const { connect, controls } = makeMockConnect();
    const wrappedConnect = vi.fn((url: string, opts: ViemConnectionOptions) => {
      const conn = connect(url, opts);
      conn.call = callMock;
      return conn;
    });

    const pool = createWebSocketPool({
      endpoints: [
        { url: "wss://a.example", label: "a" },
        { url: "wss://b.example", label: "b" },
      ],
      expectedChainId: 1,
      heartbeatInterval: 100,
      heartbeatTimeout: 50,
      connect: wrappedConnect,
      onEvent: (e) => events.push(e),
    });

    // Manual failover with 0 subscriptions sets activeConnection without arming heartbeat; subscribing then arms it.
    await pool.failover();
    expect(pool.activeEndpoint()).toBe("a");
    await vi.advanceTimersByTimeAsync(300);
    expect(callMock).toHaveBeenCalledTimes(0);

    const sub = await pool.subscribe({ params: ["newHeads"], onData: () => undefined });

    // Receiving data resets the idle timer so no probe fires during active delivery.
    await vi.advanceTimersByTimeAsync(80);
    controls[0]!.subs[0]!.options.onData({ number: "0x1" } as never);
    await vi.advanceTimersByTimeAsync(80);
    expect(callMock).toHaveBeenCalledTimes(0);

    // Silence past heartbeatInterval triggers a probe; healthy response re-arms.
    await vi.advanceTimersByTimeAsync(20);
    expect(callMock).toHaveBeenCalledTimes(1);

    // Silent blackhole (hung probe) triggers failover after heartbeatTimeout.
    callMode = "hang";
    await vi.advanceTimersByTimeAsync(150);
    expect(pool.activeEndpoint()).toBe("b");

    // Chain mismatch on heartbeat triggers failover back to a.
    callMode = "mismatch";
    await vi.advanceTimersByTimeAsync(100);
    expect(pool.activeEndpoint()).toBe("a");

    // Probe error triggers failover back to b.
    callMode = "throw";
    await vi.advanceTimersByTimeAsync(100);
    expect(pool.activeEndpoint()).toBe("b");

    // Late resolution / rejection after close or failover is ignored cleanly.
    const lateResolve = deferred<string>();
    const lateReject = deferred<string>();
    let probeIdx = 0;
    callMock.mockImplementation(() => {
      probeIdx += 1;
      return probeIdx === 1 ? lateResolve.promise : lateReject.promise;
    });
    await vi.advanceTimersByTimeAsync(100);
    await pool.failover(); // moves off b while lateResolve is in flight
    lateResolve.resolve("0x1");
    await vi.advanceTimersByTimeAsync(0);

    await vi.advanceTimersByTimeAsync(100);
    await sub.unsubscribe(); // unsubscribing last sub stops heartbeat
    pool.close();
    lateReject.reject(new Error("late failure"));
    await vi.advanceTimersByTimeAsync(0);
    expect(events.some((e) => e.type === "failover" && e.reason.includes("heartbeat timed out"))).toBe(true);

    // heartbeatInterval: false disables probes entirely.
    callMock.mockClear();
    const quietPool = createWebSocketPool({
      endpoints: ["wss://quiet.example"],
      expectedChainId: 1,
      heartbeatInterval: false,
      connect: wrappedConnect,
    });
    await quietPool.subscribe({ params: ["newHeads"], onData: () => undefined });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(callMock).not.toHaveBeenCalled();
    quietPool.close();
  });

  test("rejects timer options exceeding MAX_TIMER_MS and guards non-array subscription params in onData", async () => {
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, timeout: 3_000_000_000 }),
    ).toThrow(/timeout/);
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, heartbeatInterval: 3_000_000_000 }),
    ).toThrow(/heartbeatInterval/);
    expect(() =>
      createWebSocketPool({ endpoints: ["wss://a.example"], expectedChainId: 1, heartbeatTimeout: 3_000_000_000 }),
    ).toThrow(/heartbeatTimeout/);

    let pushData: ((d: unknown) => void) | undefined;
    const received: unknown[] = [];
    const onHead = vi.fn();
    const pool = createWebSocketPool({
      endpoints: ["wss://ws.example"],
      expectedChainId: 1,
      heartbeatInterval: false,
      onHead,
      connect: (url) => ({
        url,
        kind: "websocket",
        call: async () => "0x1",
        retryAfter: () => 0,
        close: () => undefined,
        subscribe: async (opts) => {
          pushData = opts.onData as (d: unknown) => void;
          return { subscriptionId: "0x1", unsubscribe: async () => ({ result: true }) as never };
        },
      }),
    });
    try {
      await pool.subscribe({ params: undefined as never, onData: (d) => received.push(d) });
      expect(() => pushData?.({ number: "0x1" })).not.toThrow();
      expect(onHead).not.toHaveBeenCalled();
      expect(received).toEqual([{ number: "0x1" }]);
    } finally {
      pool.close();
    }
  });

  test("isolates throwing onEvent listeners during connect, failover, and close", async () => {
    const { connect } = makeMockConnect();
    const pool = createWebSocketPool({
      endpoints: ["wss://a.example", "wss://b.example"],
      expectedChainId: 1,
      heartbeatInterval: false,
      onEvent: () => { throw new Error("listener boom"); },
      connect,
    });
    const sub = await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
    expect(pool.activeEndpoint()).toBe("wss://a.example");
    await pool.failover();
    expect(pool.activeEndpoint()).toBe("wss://b.example");
    await sub.unsubscribe();
    expect(() => pool.close()).not.toThrow();
  });
});

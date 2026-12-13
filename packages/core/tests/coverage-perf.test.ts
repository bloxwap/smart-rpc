import { afterEach, describe, expect, test, vi } from "vitest";

import {
  createPool,
  createSmartRpc,
  LatestPin,
  LogIndex,
  parseQuantity,
  planLogQuery,
  resolvePin,
  Scoreboard,
  type PoolEndpointConfig,
  type RpcPool,
  type RpcRequest,
  type SmartRpcTransport,
} from "../src/index.js";
import { Operation } from "../src/operation.js";
import { evmPolicy, pool } from "./helpers.js";

function node(
  id: string,
  handler: (request: RpcRequest) => unknown | Promise<unknown>,
  extra: Partial<PoolEndpointConfig> = {},
): { config: PoolEndpointConfig; calls: RpcRequest[] } {
  const calls: RpcRequest[] = [];
  return {
    calls,
    config: {
      id,
      url: id,
      ...extra,
      call: async (request) => {
        calls.push(request);
        return await handler(request);
      },
    },
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("quantity and operation fast paths", () => {
  test("parseQuantity accepts uppercase hex prefix and digits, and rejects bad prefixes", () => {
    expect(parseQuantity("0X1A")).toBe(26);
    expect(parseQuantity("0xABCDEF")).toBe(0xabcdef);
    expect(parseQuantity("0a10")).toBeNull();
    expect(parseQuantity("1x10")).toBeNull();
    expect(parseQuantity("0x1g")).toBeNull();
  });

  test("Operation.onAbort notifies immediately when already aborted and returns a safe noop unsubscribe", () => {
    const controller = new AbortController();
    const reason = new Error("already done");
    controller.abort(reason);
    const op = new Operation({ timeout: 500 }, 500, controller.signal);
    const seen: unknown[] = [];
    const unlink = op.onAbort((err) => seen.push(err));
    expect(seen).toEqual([reason]);
    expect(() => unlink()).not.toThrow();
    op.close();
  });
});

describe("scoreboard head helpers and lag detection", () => {
  test("anyLagging, lagging, and #heads cover disabled headLag, unknown ids, liars, and honest gaps", () => {
    let now = 0;
    const ep = (id: string, index: number) => ({ id, url: id, weight: 1, index, supports: () => true });
    const noLag = new Scoreboard([ep("a", 0)], { perMethod: true, headLag: false, maxLag: 2, staleMs: 10_000, now: () => now });
    expect(noLag.anyLagging()).toBe(false);
    expect(noLag.lagging("a")).toBe(false);

    const board = new Scoreboard(
      [ep("a", 0), ep("b", 1), ep("c", 2)],
      { perMethod: true, headLag: true, maxLag: 2, maxAhead: 5, staleMs: 10_000, maxUnitsPerSecond: 10, now: () => now },
    );
    expect(board.lagging("unknown")).toBe(false);
    expect(board.anyLagging()).toBe(false);

    // Honest large gap (> maxAhead) with 0 liars: a reported 100 at t=0, b reports 120 at t=2000ms (10 units/s => allowed!).
    // Time-aligned lag for `a` is 0 (b had not reported at t=0), so anyLagging() traverses loop and returns false!
    board.noteHead("a", 100);
    now = 2_000;
    board.noteHead("b", 120);
    expect(board.anyLagging()).toBe(false);
    expect(board.lagging("a")).toBe(false);
    expect(board.lagging("b")).toBe(false);

    // Now `c` reports 100 at t=2000ms (same time as b's 120) -> c genuinely lags by 20 > maxLag!
    board.noteHead("c", 100);
    expect(board.anyLagging()).toBe(true);
    expect(board.lagging("c")).toBe(true);

    // Trigger an actual liar so anyLagging() hits the liars.size > 0 branch and pick skips liars in both best and p2c.
    now = 3_000;
    board.noteHead("a", 121);
    board.noteHead("b", 121);
    board.noteHead("c", 121);
    now = 3_100;
    board.noteHead("c", 500);
    expect(board.anyLagging()).toBe(true);
    expect(board.newestHead(() => true)?.block).toBe(121);
    expect(board.heldHead(() => true)).toBeUndefined();
    expect(board.pick("eth_blockNumber", new Set(), "best", () => 0)?.id).not.toBe("c");
    expect(board.pick("eth_blockNumber", new Set(), "p2c", () => 0)?.id).not.toBe("c");
    // Unsampled head still counts cleanly inside anyLagging when all sampled heads are within maxLag.
    const small = new Scoreboard([ep("x", 0), ep("y", 1)], {
      perMethod: true,
      headLag: true,
      maxLag: 2,
      staleMs: 10_000,
      now: () => now,
    });
    small.noteHead("x", 100);
    expect(small.anyLagging()).toBe(false);
  });
});

describe("LatestPin fast-path guards", () => {
  test("skips target lookup for non-latest object tags, covers both eth_getLogs bounds, and leaves precompiles unpinned", () => {
    const source = {
      heads: () => [{ id: "a", head: 100, ageMs: 0, trusted: true }, { id: "b", head: 100, ageMs: 0, trusted: true }],
      forEachHead: (_maxAgeMs: number, visit: (id: string, head: number, ageMs: number, trusted: boolean) => void) => {
        visit("a", 100, 0, true);
        visit("b", 100, 0, true);
      },
      maxLag: 2,
      servable: () => true,
    };
    const pin = new LatestPin(resolvePin({ skipPrecompiles: true }), source);
    expect(pin.pin("eth_call", [{ to: "0x1" }, { blockHash: "0xabc" }], true).block).toBeUndefined();
    expect(pin.pin("eth_call", [{ to: "0x1" }, { blockNumber: "0x10" }], true).block).toBeUndefined();
    expect(pin.pin("eth_call", [{ to: "0x1" }, { blockNumber: "latest" }], true).block).toBe(100);
    expect(pin.pin("eth_call", [{ to: "0x1" }, {}], true).block).toBeUndefined();
    // eth_getLogs with latest on fromBlock or toBlock or omitted
    expect(pin.pin("eth_getLogs", [{ fromBlock: "0x1", toBlock: "latest" }], true).block).toBe(100);
    expect(pin.pin("eth_getLogs", [{ fromBlock: "latest", toBlock: "0x64" }], true).block).toBe(100);
    expect(pin.pin("eth_getLogs", [{ fromBlock: "0x1" }], true).block).toBe(100);
    expect(pin.pin("eth_getLogs", [{}], true).block).toBe(100);
    expect(pin.pin("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x2" }], true).block).toBeUndefined();
    // Precompile eth_call skips pinning when skipPrecompiles is true.
    const precompile = [{ to: "0x0000000000000000000000000000000000000800", data: "0x01" }, "latest"];
    const result = pin.pin("eth_call", precompile, true);
    expect(result.params).toBe(precompile);
    expect(result.block).toBeUndefined();
  });
});

describe("LogIndex fast paths and out-of-order collision handling", () => {
  test("handles address-array misses, out-of-order collisions, and multi-nested fields with/without copying", () => {
    const addrA = "0x000000000000000000000000000000000000000a";
    const addrB = "0x000000000000000000000000000000000000000b";
    const addrC = "0x000000000000000000000000000000000000000c";

    for (const copyResults of [true, false]) {
      const index = new LogIndex({ copyResults });
      const plan = planLogQuery([{ address: [addrA, addrB], fromBlock: "0x1", toBlock: "0x5" }])!;
      if (plan.kind !== "rolling") throw new Error("expected rolling");
      // Miss on address array rejects ingest
      const miss1 = index.lookup(plan, { head: 5, now: 0 });
      if (!miss1 || miss1.hit) throw new Error("expected miss");
      expect(miss1.fetch.fill([{ address: addrC, blockNumber: "0x2", logIndex: "0x0", topics: [] }], 0)).toBe(false);

      // Out-of-order logs triggering Map bucket + duplicate collision + nested topics after object field
      const nestedTopicLog = {
        address: addrA,
        blockNumber: "0x3",
        logIndex: "0x0",
        extra: { nested: true },
        topics: [["0x1"], "0x2"],
      };
      const logBlock2Idx0 = {
        address: addrA,
        blockNumber: "0x2",
        logIndex: "0x0",
        topics: ["0x1"],
        extra: { a: 1 },
        extra2: { b: 2 },
      };
      const logBlock2Idx1 = {
        address: addrB,
        blockNumber: "0x2",
        logIndex: "0x1",
        topics: ["0x1"],
      };
      // 1) First out-of-order log collides with a single-slot earlier block
      const miss2 = index.lookup(plan, { head: 5, now: 0 });
      if (!miss2 || miss2.hit) throw new Error("expected miss");
      expect(miss2.fetch.fill([logBlock2Idx0, nestedTopicLog, { ...logBlock2Idx0 }], 0)).toBe(true);
      index.invalidate();

      // 2) First out-of-order log collides with a Map-bucket earlier block (2 logs at block 2)
      const miss3 = index.lookup(plan, { head: 5, now: 0 });
      if (!miss3 || miss3.hit) throw new Error("expected miss");
      const ok = miss3.fetch.fill(
        [
          logBlock2Idx0,
          logBlock2Idx1,
          nestedTopicLog,
          { ...logBlock2Idx0 },
          { ...logBlock2Idx1 },
          { address: addrA, blockNumber: "0x1", logIndex: "0x0", topics: ["0x1"] },
          { address: addrA, blockNumber: "0x1", logIndex: "0x0", topics: ["0x1"] },
        ],
        0,
      );
      expect(ok).toBe(true);
      const hit = index.lookup(plan, { head: 5, now: 0 });
      expect(hit?.hit).toBe(true);
    }
  });
});

describe("router uniform-chain requestBatch fast path", () => {
  test("slices oversized batch results, fills omitted results, and handles transport batch rejection", async () => {
    const exact: SmartRpcTransport = {
      chainIds: ["eip155:1"],
      request: async () => "0x1",
      requestBatch: async () => [
        { status: "fulfilled", value: "0x1" },
        { status: "fulfilled", value: "0x2" },
      ],
    };
    const r0 = createSmartRpc({ transports: [exact] });
    expect(await r0.requestBatch([
      { chainId: "eip155:1", method: "eth_blockNumber" },
      { chainId: "eip155:1", method: "eth_gasPrice" },
    ])).toEqual([
      { status: "fulfilled", value: "0x1" },
      { status: "fulfilled", value: "0x2" },
    ]);

    const oversize: SmartRpcTransport = {
      chainIds: ["eip155:1"],
      request: async () => "0x1",
      requestBatch: async () => [
        { status: "fulfilled", value: "0x1" },
        { status: "fulfilled", value: "0x2" },
        { status: "fulfilled", value: "0xextra" },
      ],
    };
    const r1 = createSmartRpc({ transports: [oversize] });
    const res1 = await r1.requestBatch([
      { chainId: "eip155:1", method: "eth_blockNumber" },
      { chainId: "eip155:1", method: "eth_gasPrice" },
    ]);
    expect(res1).toEqual([
      { status: "fulfilled", value: "0x1" },
      { status: "fulfilled", value: "0x2" },
    ]);

    const short: SmartRpcTransport = {
      chainIds: ["eip155:1"],
      request: async () => "0x1",
      requestBatch: async () => [{ status: "fulfilled", value: "0x1" }],
    };
    const r2 = createSmartRpc({ transports: [short] });
    const res2 = await r2.requestBatch([
      { chainId: "eip155:1", method: "eth_blockNumber" },
      { chainId: "eip155:1", method: "eth_gasPrice" },
    ]);
    expect(res2[0]).toEqual({ status: "fulfilled", value: "0x1" });
    expect(res2[1]).toMatchObject({ status: "rejected", reason: { message: "Transport omitted a batch result." } });

    const failing: SmartRpcTransport = {
      chainIds: ["eip155:1"],
      request: async () => "0x1",
      requestBatch: async () => {
        throw new Error("batch exploded");
      },
    };
    const r3 = createSmartRpc({ transports: [failing] });
    const res3 = await r3.requestBatch([
      { chainId: "eip155:1", method: "eth_blockNumber" },
      { chainId: "eip155:1", method: "eth_gasPrice" },
    ]);
    expect(res3.every((item) => item.status === "rejected" && (item.reason as Error).message === "batch exploded")).toBe(true);

    // Multi-chain batch where one transport omits a result (exercises non-uniform group fallback)
    const other: SmartRpcTransport = {
      chainIds: ["eip155:10"],
      request: async () => "0xa",
      requestBatch: async () => [{ status: "fulfilled", value: "0xa" }],
    };
    const r4 = createSmartRpc({ transports: [short, other] });
    const res4 = await r4.requestBatch([
      { chainId: "eip155:1", method: "eth_blockNumber" },
      { chainId: "eip155:10", method: "eth_blockNumber" },
      { chainId: "eip155:1", method: "eth_gasPrice" },
    ]);
    expect(res4[0]).toEqual({ status: "fulfilled", value: "0x1" });
    expect(res4[1]).toEqual({ status: "fulfilled", value: "0xa" });
    expect(res4[2]).toMatchObject({ status: "rejected", reason: { message: "Transport omitted a batch result." } });
  });
});

describe("pool cold-start metered hedge, eth_chainId shortcut, probe skip, and start() edge cases", () => {
  test("eth_chainId resolves in a single RTT on cold start for both omitted and empty params", async () => {
    for (const params of [undefined, []]) {
      const a = node("a", () => "0x1");
      const client = createPool({
        endpoints: [a.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        headLag: false,
        race: false,
        cache: { refreshInterval: false },
      });
      try {
        await expect(client.request({ method: "eth_chainId", params })).resolves.toBe("0x1");
        expect(a.calls.filter((c) => c.method === "eth_chainId")).toHaveLength(1);
      } finally {
        client.close();
      }
    }
  });

  test("metered cold-start hedge escapes a stalled primary, handles primary/backup failure combinations, budget skip, and abort", async () => {
    // 1. Primary stalls past delay -> backup verifies and wins; primary settles later harmlessly.
    {
      vi.useFakeTimers();
      const gateA = deferred<string>();
      const a = node("a", (req) => (req.method === "eth_chainId" ? gateA.promise : "0xa"));
      const b = node("b", (req) => (req.method === "eth_chainId" ? "0x1" : "0xb"));
      const client = createPool({
        endpoints: [a.config, b.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 20 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        const pending = client.request({ method: "eth_blockNumber" });
        await vi.advanceTimersByTimeAsync(25);
        await expect(pending).resolves.toBe("0xb");
        gateA.resolve("0x1");
        await Promise.resolve();
      } finally {
        client.close();
      }
    }

    // 2. Primary fails BEFORE hedge timer fires -> immediate failover without waiting for backup hedge.
    {
      vi.useFakeTimers();
      const a = node("a", (req) => {
        if (req.method === "eth_chainId") throw new Error("a down");
        return "0xa";
      });
      const b = node("b", (req) => (req.method === "eth_chainId" ? "0x1" : "0xb"));
      const client = createPool({
        endpoints: [a.config, b.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 200 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0xb");
      } finally {
        client.close();
      }
    }

    // 3. Primary stalls -> backup starts -> backup fails -> primary resolves (or both fail!).
    {
      vi.useFakeTimers();
      const gateA = deferred<string>();
      const gateB = deferred<string>();
      const a = node("a", (req) => (req.method === "eth_chainId" ? gateA.promise : "0xa"));
      const b = node("b", (req) => (req.method === "eth_chainId" ? gateB.promise : "0xb"));
      const c = node("c", (req) => (req.method === "eth_chainId" ? "0x1" : "0xc"));
      const client = createPool({
        endpoints: [a.config, b.config, c.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 20 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        const pending = client.request({ method: "eth_blockNumber" });
        await vi.advanceTimersByTimeAsync(25);
        // Primary fails first while backup is still in flight -> waits for backup -> backup fails -> falls over to c!
        gateA.reject(new Error("a failed"));
        await Promise.resolve();
        gateB.reject(new Error("b failed"));
        await expect(pending).resolves.toBe("0xc");
      } finally {
        client.close();
      }
    }

    // 4. Backup fails BEFORE primary fails (primaryDone was false when backup failed, then primary fails -> done(true)).
    {
      vi.useFakeTimers();
      const gateA = deferred<string>();
      const gateB = deferred<string>();
      const a = node("a", (req) => (req.method === "eth_chainId" ? gateA.promise : "0xa"));
      const b = node("b", (req) => (req.method === "eth_chainId" ? gateB.promise : "0xb"));
      const c = node("c", (req) => (req.method === "eth_chainId" ? "0x1" : "0xc"));
      const client = createPool({
        endpoints: [a.config, b.config, c.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 20 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        const pending = client.request({ method: "eth_blockNumber" });
        await vi.advanceTimersByTimeAsync(25);
        gateB.reject(new Error("b failed first"));
        await Promise.resolve();
        gateA.reject(new Error("a failed second"));
        await expect(pending).resolves.toBe("0xc");
      } finally {
        client.close();
      }
    }

    // 5. Primary succeeds AFTER backup started -> backup resolving later hits settled guard.
    {
      vi.useFakeTimers();
      const gateA = deferred<string>();
      const gateB = deferred<string>();
      const a = node("a", (req) => (req.method === "eth_chainId" ? gateA.promise : "0xa"));
      const b = node("b", (req) => (req.method === "eth_chainId" ? gateB.promise : "0xb"));
      const client = createPool({
        endpoints: [a.config, b.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 20 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        const pending = client.request({ method: "eth_blockNumber" });
        await vi.advanceTimersByTimeAsync(25);
        gateA.resolve("0x1");
        await expect(pending).resolves.toBe("0xa");
        gateB.resolve("0x1");
        await Promise.resolve();
      } finally {
        client.close();
      }
    }

    // 6. Caller aborts before cold hedge timer fires -> stops timer cleanly; AND backup budget spent before timer fires.
    {
      vi.useFakeTimers();
      const gateA = deferred<string>();
      const a = node("a", (req) => (req.method === "eth_chainId" ? gateA.promise : "0xa"));
      const b = node("b", (req) => (req.method === "eth_chainId" ? "0x1" : "0xb"));
      const client = createPool({
        endpoints: [a.config, b.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 50 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        const ac = new AbortController();
        const pending = client.request({ method: "eth_blockNumber", signal: ac.signal });
        ac.abort(new Error("cancelled"));
        await expect(pending).rejects.toThrow("cancelled");
        await vi.advanceTimersByTimeAsync(100);
      } finally {
        client.close();
      }
    }

    // 7. Backup's shared provider token spent while primary is stalled -> cold hedge timer skips launching backup.
    {
      vi.useFakeTimers();
      const gateA = deferred<string>();
      const gateC = deferred<string>();
      const a = node("a", (req) => (req.method === "eth_chainId" ? gateA.promise : "0xa"), {
        providerGroup: "shared",
        providerBudget: { rps: 0.001, burst: 3 },
        supports: (m) => m === "eth_chainId" || m === "eth_blockNumber",
      });
      const b = node("b", (req) => (req.method === "eth_chainId" ? "0x1" : "0xb"), {
        providerGroup: "shared",
        providerBudget: { rps: 0.001, burst: 3 },
        supports: (m) => m === "eth_chainId" || m === "eth_blockNumber",
      });
      const c = node("c", (req) => (req.method === "eth_chainId" ? gateC.promise : "0xc"), {
        providerGroup: "shared",
        providerBudget: { rps: 0.001, burst: 3 },
        supports: (m) => m === "eth_chainId" || m === "eth_getCode",
      });
      const client = createPool({
        endpoints: [a.config, b.config, c.config],
        policy: evmPolicy(1, true),
        verifyIdentity: true,
        race: false,
        hedge: { minDelay: 20 },
        timeout: 1_000,
        routing: "best",
        headLag: false,
        cache: false,
      });
      try {
        // Call 1 starts checkChain(a) (tokens: 3 -> 2) and schedules backup check on b (spare(b) === true since 2 >= 2).
        const pending1 = client.request({ method: "eth_blockNumber" });
        // Call 2 targets c (eth_getCode), spending another shared token (tokens: 2 -> 1), so when hedge timer fires, spare(b) is false!
        const pending2 = client.request({ method: "eth_getCode", params: ["0x1", "latest"] });
        await vi.advanceTimersByTimeAsync(25);
        expect(b.calls).toHaveLength(0);
        gateA.resolve("0x1");
        gateC.resolve("0x1");
        await expect(pending1).resolves.toBe("0xa");
        await expect(pending2).rejects.toThrow(/budget exhausted/i);
      } finally {
        client.close();
      }
    }
  });

  test("background probe tick skips an endpoint whose head was just updated within half the probe interval", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const a = node("a", (req) => (req.method === "eth_chainId" ? "0x1" : "0x64"));
    const b = node("b", (req) => (req.method === "eth_chainId" ? "0x1" : "0x64"));
    const client = createPool({
      endpoints: [a.config, b.config],
      policy: evmPolicy(1, false),
      verifyIdentity: true,
      headLag: { probeInterval: 1_000 },
      race: false,
      cache: false,
      routing: "best",
      now: () => Date.now(),
    });
    try {
      await client.probe();
      // Foreground request at t=0 arms the 1000ms background probe interval (fires at t=1000ms).
      await client.request({ method: "eth_gasPrice" });
      const initialA = a.calls.filter((c) => c.method === "eth_blockNumber").length;
      const initialB = b.calls.filter((c) => c.method === "eth_blockNumber").length;
      // Advance 800ms, then refresh `a`'s head via a foreground call (making a's headAge 200ms < 500ms at t=1000ms).
      await vi.advanceTimersByTimeAsync(800);
      await client.request({ method: "eth_blockNumber" });
      const afterFgA = a.calls.filter((c) => c.method === "eth_blockNumber").length;
      expect(afterFgA).toBe(initialA + 1);
      // At t=1000ms, background probe tick runs: `a` is skipped (age 200ms < 500ms), `b` is probed (age 1000ms)!
      await vi.advanceTimersByTimeAsync(250);
      expect(a.calls.filter((c) => c.method === "eth_blockNumber").length).toBe(afterFgA);
      expect(b.calls.filter((c) => c.method === "eth_blockNumber").length).toBe(initialB + 1);
    } finally {
      client.close();
    }
  });

  test("start() handles synchronous call throws, throwing policy hooks, single-started race, and simultaneous hedge settlement", async () => {
    // 1. Synchronous throw from endpoint.call
    const syncThrow: PoolEndpointConfig = {
      id: "sync",
      url: "sync",
      call: (() => {
        throw new Error("sync boom");
      }) as PoolEndpointConfig["call"],
    };
    const p1 = pool([syncThrow], { retryCount: 0, race: false, cache: false, headLag: false });
    await expect(p1.request({ method: "eth_blockNumber" })).rejects.toThrow("sync boom");
    p1.close();

    // 2. Throwing policy hook on success (parseHead) and error (shouldFailover)
    const okNode = node("ok", () => "0x1");
    const p2 = pool(
      [okNode.config],
      { retryCount: 0, race: false, cache: false, headLag: { probeInterval: false } },
      { ...evmPolicy(1, false), parseHead: () => { throw new Error("parseHead boom"); } },
    );
    await expect(p2.request({ method: "eth_blockNumber" })).rejects.toThrow("parseHead boom");
    p2.close();

    const errNode = node("err", () => {
      throw new Error("rpc fail");
    });
    const p3 = pool(
      [errNode.config],
      { retryCount: 0, race: false, cache: false, headLag: false },
      { ...evmPolicy(1, false), shouldFailover: () => { throw new Error("shouldFailover boom"); } },
    );
    await expect(p3.request({ method: "eth_blockNumber" })).rejects.toThrow("shouldFailover boom");
    p3.close();

    const gA = node("ga", (req) => (req.method === "eth_chainId" ? "0x1" : "0xa"));
    const gC = node("gc", (req) => (req.method === "eth_chainId" ? "0x1" : "0xc"), {
      providerGroup: "grp",
      providerBudget: { rps: 2, burst: 2 },
    });
    const gB = node("gb", (req) => (req.method === "eth_chainId" ? "0x1" : "0xb"), {
      providerGroup: "grp",
      providerBudget: { rps: 2, burst: 2 },
      supports: (m) => m !== "eth_getCode",
    });
    let gNow = 0;
    const pSkip: RpcPool = createPool({
      endpoints: [gA.config, gC.config, gB.config],
      policy: evmPolicy(1, false),
      verifyIdentity: true,
      race: { width: 3 },
      cache: false,
      headLag: false,
      routing: "best",
      now: () => gNow,
    });
    // Call 1 (eth_getCode) verifies gA and gC (gB does not support eth_getCode so gB stays unverified).
    await expect(pSkip.request({ method: "eth_getCode", params: ["0x1", "latest"] })).resolves.toBe("0xa");
    // Refill grp to burst=2, then send eth_blockNumber: gA leads, pickRivals picks gC (ready, tokens=2)
    // and then verifies gB (spends grp 2->1), so dispatch loop skips gC (spare=false) -> started.length === 1!
    gNow += 2_000;
    await expect(pSkip.request({ method: "eth_blockNumber" })).resolves.toBe("0xa");
    pSkip.close();

    // 4. Simultaneous resolution of primary and hedge hits `if (settled) return;` in raceHedge.finish
    vi.useFakeTimers();
    const gPrimary = deferred<string>();
    const gHedge = deferred<string>();
    const hA = node("ha", () => gPrimary.promise);
    const hB = node("hb", () => gHedge.promise);
    const p6 = pool([hA.config, hB.config], {
      race: false,
      hedge: { minDelay: 10 },
      cache: false,
      headLag: false,
      routing: "best",
    });
    const req6 = p6.request({ method: "eth_blockNumber" });
    await vi.advanceTimersByTimeAsync(15);
    gPrimary.resolve("0x1");
    gHedge.resolve("0x2");
    await expect(req6).resolves.toBe("0x1");
    p6.close();
  });
});

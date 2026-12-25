import { afterEach, describe, expect, test, vi } from "vitest";

import {
  DEFAULT_CACHE_MAX_AGE_MS,
  DEFAULT_CACHE_MAX_STALE_BLOCKS,
  EndpointCapabilityError,
  evmCachePlan,
  evmCachePolicy,
  isPrecompileCall,
  ReadCache,
  resolveCache,
  Scoreboard,
  type CachePolicy,
  type CacheSource,
  type ChainPolicy,
  type PoolEndpointConfig,
  type PoolOptions,
  type RpcEvent,
  type RpcPool,
} from "../src/index.js";
import { evmPolicy, pool } from "./helpers.js";

const TX = { to: "0x000000000000000000000000000000000000dead", data: "0x" };
const PRECOMPILE = { to: "0x0000000000000000000000000000000000000809", data: "0x" };
const ADDRESS = "0x233ff29b239abc1d7748605da9b205c3e008626e";
const HASH = `0x${"ab".repeat(32)}`;

interface Call {
  id: string;
  method: string;
  params: unknown;
}

function node(
  id: string,
  head: { value: number },
  read: (method: string, params: unknown) => unknown | Promise<unknown> = () => "0x1",
): { config: PoolEndpointConfig; calls: Call[]; count: (method: string) => number } {
  const calls: Call[] = [];
  return {
    calls,
    config: {
      id,
      url: id,
      call: async (request) => {
        calls.push({ id, method: request.method, params: request.params });
        if (request.method === "eth_chainId") return "0x1";
        if (request.method === "eth_blockNumber") return `0x${head.value.toString(16)}`;
        return read(request.method, request.params);
      },
    },
    count: (method) => calls.filter((call) => call.method === method).length,
  };
}

const openPools: RpcPool[] = [];

function opened(
  nodes: readonly PoolEndpointConfig[],
  overrides: Partial<PoolOptions> = {},
  policy: ChainPolicy = evmPolicy(1, true),
) {
  const cache =
    overrides.cache === undefined
      ? { refreshInterval: false as const }
      : typeof overrides.cache === "object" && overrides.cache !== null
        ? { refreshInterval: false as const, ...overrides.cache }
        : overrides.cache;
  const client = pool(nodes, {
    coalesce: true,
    race: false,
    routing: "best",
    ...overrides,
    cache,
  }, policy);
  openPools.push(client);
  return client;
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

afterEach(() => {
  while (openPools.length > 0) openPools.pop()!.close();
  vi.useRealTimers();
});

describe("cache configuration and canonical plans", () => {
  test("resolves hot-key defaults and validates their bounds", () => {
    expect(DEFAULT_CACHE_MAX_STALE_BLOCKS).toBe(1);
    expect(DEFAULT_CACHE_MAX_AGE_MS).toBe(2_000);
    expect(resolveCache(true)).toEqual({
      enabled: true,
      maxStaleBlocks: 1,
      maxAgeMs: 2_000,
      timedMaxAgeMs: 2_000,
      refreshInterval: 1_000,
      hotKeys: 64,
      hotMinReads: 2,
      hotIdleMs: 30_000,
      maxRefreshesPerTick: 64,
      maxEntries: 1_000,
      maxBytes: 8 * 1024 * 1024,
      logsWindow: 1_000,
      copyResults: true,
      immutableParams: false,
    });
    expect(resolveCache({ refreshInterval: false }).refreshInterval).toBe(false);
    expect(() => resolveCache({ refreshInterval: 0 })).toThrow("cache.refreshInterval");
    expect(() => resolveCache({ hotKeys: -1 })).toThrow("cache.hotKeys");
    expect(() => resolveCache({ hotIdleMs: Number.NaN })).toThrow("cache.hotIdleMs");
    expect(() => resolveCache({ logsWindow: 0 })).toThrow("cache.logsWindow");
  });

  test("normalizes hex and aliases implied latest, explicit latest, and the same block", () => {
    const implied = evmCachePlan("eth_call", [TX]);
    const explicit = evmCachePlan("eth_call", [TX, "latest"]);
    const numbered = evmCachePlan("eth_call", [TX, "0X064"]);
    expect(implied?.kind).toBe("latest");
    expect(explicit?.key).toBe(implied?.key);
    expect(numbered).toMatchObject({ kind: "number", key: implied?.key, block: 100, guard: true });
    expect(numbered?.exact).toBe(evmCachePlan("eth_call", [TX, "0x64"])?.exact);
    expect(evmCachePlan("eth_call", [{ ...TX, to: TX.to.toUpperCase() }])?.key).toBe(implied?.key);
    expect(evmCachePlan("eth_call", [TX, "latest", { [ADDRESS]: {} }])?.key).not.toBe(implied?.key);
  });

  test("keeps finality tags in distinct fresh plans and pending out of the cache", () => {
    const latest = evmCachePlan("eth_call", [TX, "latest"]);
    const safe = evmCachePlan("eth_call", [TX, "safe"]);
    const finalized = evmCachePlan("eth_call", [TX, "finalized"]);
    expect(safe?.kind).toBe("latest");
    expect(finalized?.kind).toBe("latest");
    expect(new Set([latest?.key, safe?.key, finalized?.key]).size).toBe(3);
    expect(evmCachePlan("eth_call", [TX, "pending"])).toBeUndefined();
    const earliest = evmCachePlan("eth_call", [TX, "earliest"]);
    expect(earliest).toMatchObject({ kind: "latest", params: [TX, "earliest"] });
    expect(earliest?.key).not.toBe(evmCachePlan("eth_call", [TX, "0x0"])?.key);
    expect(evmCachePlan("eth_getTransactionCount", [ADDRESS])).toBeUndefined();
    expect(evmCachePlan("eth_getTransactionCount", [ADDRESS, "latest"])).toBeUndefined();
    expect(evmCachePlan("eth_getLogs", [{ fromBlock: "latest" }])).toMatchObject({ kind: "logs" });
    expect(evmCachePlan("eth_getLogs", [{ fromBlock: "pending" }])).toBeUndefined();
  });

  test("uses one timed precompile key and opts confirmed results into immutability", () => {
    const options = { immutable: true, isTimedCall: isPrecompileCall };
    expect(evmCachePlan("eth_call", [PRECOMPILE], options)?.kind).toBe("timed");
    expect(evmCachePlan("eth_call", [PRECOMPILE, "pending"], options)?.key).toBe(
      evmCachePlan("eth_call", [PRECOMPILE, "0x64"], options)?.key,
    );
    expect(evmCachePlan("eth_call", [PRECOMPILE, "pending"])).toBeUndefined();
    expect(evmCachePlan("eth_call", [PRECOMPILE, "0x64"])).toMatchObject({ kind: "number", block: 100 });
    expect(evmCachePlan("eth_getTransactionReceipt", [HASH])?.kind).toBe("latest");
    expect(evmCachePlan("eth_getTransactionReceipt", [HASH], options)?.kind).toBe("latest");
    expect(evmCachePlan("eth_call", [TX, { blockHash: HASH }])?.kind).toBe("latest");
    expect(evmCachePlan("eth_call", [TX, { blockHash: HASH }], options)?.kind).toBe("immutable");
    expect(evmCachePlan("eth_getBalance", [ADDRESS, "0x10"], options)).toMatchObject({
      kind: "number",
      block: 16,
      immutable: false,
    });
    expect(evmCachePlan("eth_call", [TX, "finalized"], options)?.kind).toBe("immutable");
    expect(evmCachePlan("eth_call", [TX, "finalized"])?.kind).toBe("latest");
    expect(evmCachePlan("eth_getSystemTxsByBlockHash", [HASH], options)?.kind).toBe("immutable");
    expect(evmCachePlan("eth_getSystemTxsByBlockHash", [HASH])?.kind).toBe("immutable");
    expect(evmCachePlan("eth_getSystemTxsByBlockNumber", ["0x64"], options)).toMatchObject({
      kind: "number",
      block: 100,
      guard: false,
    });
    expect(evmCachePlan("eth_getSystemTxsByBlockNumber", ["latest"], options)?.kind).toBe("latest");
  });

  test("memoizes plans by params-array and method identity only when enabled", () => {
    const base = evmCachePolicy();
    let computations = 0;
    const policy: CachePolicy = {
      classify: base.classify,
      plan(method, params) {
        computations += 1;
        return base.plan?.(method, params);
      },
    };
    const cache = new ReadCache(resolveCache({ immutableParams: true, refreshInterval: false }), policy);
    const params = [TX];
    const context = { now: 0, head: { block: 10, ageMs: 0 } };
    cache.lookup("eth_call", params, true, context);
    cache.lookup("eth_call", params, true, context);
    expect(computations).toBe(1);
    cache.lookup("eth_call", [TX], true, context);
    expect(computations).toBe(2);
    cache.lookup("eth_getBalance", params, true, context);
    expect(computations).toBe(3);
  });
});

describe("fresh and immutable entries", () => {
  test("a pool checks the head once on a latest hit and skips it on an immutable hit", async () => {
    const endpoint = node("a", { value: 100 });
    const client = opened([endpoint.config], { isActive: () => false, now: () => 0 }, evmPolicy(1, false));
    const newestHead = vi.spyOn(Scoreboard.prototype, "newestHead");
    const forEachHead = vi.spyOn(Scoreboard.prototype, "forEachHead");
    try {
      await client.probe();
      const latest = { method: "eth_getBalance", params: [ADDRESS, "latest"] };
      const immutable = { method: "eth_chainId", params: [] };
      await client.request(latest);
      await client.request(immutable);
      newestHead.mockClear();
      forEachHead.mockClear();
      await client.request(latest);
      expect(newestHead).toHaveBeenCalledTimes(1);
      expect(forEachHead).not.toHaveBeenCalled();
      newestHead.mockClear();
      await client.request(immutable);
      expect(newestHead).not.toHaveBeenCalled();
      expect(client.cacheStats().hits).toBe(2);
    } finally {
      newestHead.mockRestore();
      forEachHead.mockRestore();
      client.close();
    }
  });

  test("a miss retains its observed head when the head expires before the response arrives", async () => {
    let time = 0;
    const endpoint = node("a", { value: 100 }, () => {
      time = 10;
      return "0xaa";
    });
    const client = opened([endpoint.config], {
      now: () => time,
      headLag: { staleMs: 5, probeInterval: false },
      isActive: () => false,
    }, evmPolicy(1, false));
    try {
      await client.probe();
      const request = { method: "eth_getBalance", params: [ADDRESS, "0x64"] };
      await client.request(request);
      await client.request(request);
      expect(endpoint.count("eth_getBalance")).toBe(1);
      expect(client.cacheStats().hits).toBe(1);
    } finally {
      client.close();
    }
  });

  test("fills once and serves equivalent spellings as defensive copies", () => {
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const context = { now: 0, head: { block: 10, ageMs: 0 } };
    const miss = cache.lookup("eth_call", [TX], true, context);
    expect(miss?.hit).toBe(false);
    if (!miss || miss.hit) throw new Error("expected a miss");
    miss.fill({ nested: { value: 1 } }, 10);
    const hit = cache.lookup("eth_call", [{ ...TX, to: TX.to.toUpperCase() }, "latest"], true, {
      now: 100,
      head: { block: 11, ageMs: 0 },
    });
    expect(hit).toMatchObject({ hit: true, result: { nested: { value: 1 } }, stale: 1 });
    if (!hit?.hit) throw new Error("expected a hit");
    (hit.result as { nested: { value: number } }).nested.value = 99;
    expect(cache.lookup("eth_call", [TX, "0xa"], true, context)).toMatchObject({
      hit: true,
      result: { nested: { value: 1 } },
      stale: 0,
    });
    expect(cache.stats()).toMatchObject({ hits: 2, misses: 1, entries: 1 });
    expect(cache.lookup("eth_call", [TX, "0xa"], true, {
      now: 2_001,
      head: { block: 10, ageMs: 0 },
    })?.hit).toBe(false);
  });

  test("aliases latest entries to exact blocks only with a pin or result-proven height", async () => {
    const head = { value: 100 };
    const a = node("a", head, (_method, params) => Array.isArray(params) && params[1] === "latest" ? "0x65" : "0x64");
    const policy = evmPolicy(1, false);
    policy.cachePolicy = evmCachePolicy({ immutable: true });
    const client = opened([a.config], { isActive: () => false, now: () => 0 }, policy);
    await client.probe();
    await expect(client.request({ method: "eth_getBalance", params: [ADDRESS, "latest"] })).resolves.toBe("0x65");
    await expect(client.request({ method: "eth_getBalance", params: [ADDRESS, "0x64"] })).resolves.toBe("0x64");
    expect(a.count("eth_getBalance")).toBe(2);
    client.close();

    const latestOnly = node("latest-only", head, () => "0x65");
    latestOnly.config.pinning = false;
    latestOnly.config.supportsRequest = ({ method, params }) =>
      method !== "eth_getBalance" || (Array.isArray(params) && params[1] === "latest");
    const latestPolicy = evmPolicy(1, true);
    latestPolicy.cachePolicy = evmCachePolicy({ immutable: true });
    const restricted = opened([latestOnly.config], { isActive: () => false, now: () => 0 }, latestPolicy);
    await restricted.probe();
    await restricted.request({ method: "eth_getBalance", params: [ADDRESS, "latest"] });
    await expect(restricted.request({ method: "eth_getBalance", params: [ADDRESS, "0x64"] })).rejects.toBeInstanceOf(
      EndpointCapabilityError,
    );
    expect(latestOnly.count("eth_getBalance")).toBe(1);
    restricted.close();

    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy({ immutable: true }));
    const miss = cache.lookup("eth_getBlockByNumber", ["latest", false], true, {
      now: 0,
      head: { block: 100, ageMs: 0 },
    });
    if (!miss || miss.hit) throw new Error("expected a miss");
    miss.fill({ number: "0x64", hash: HASH }, undefined);
    expect(cache.lookup("eth_getBlockByNumber", ["0x64", false], true, {
      now: 100,
      head: { block: 100, ageMs: 0 },
    })).toMatchObject({ hit: true, result: { number: "0x64", hash: HASH } });
  });

  test("keeps numbered results fresh and a finalized tag immutable when the policy opts in", () => {
    const params = [ADDRESS, "0xa"];
    const fresh = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const first = fresh.lookup("eth_getBalance", params, true, { now: 0, head: { block: 10, ageMs: 0 } });
    if (!first || first.hit) throw new Error("expected a miss");
    first.fill("0x1", undefined);
    expect(fresh.lookup("eth_getBalance", params, true, { now: 100, head: { block: 11, ageMs: 0 } })).toMatchObject({
      hit: true,
      stale: 1,
    });
    expect(fresh.lookup("eth_getBalance", params, true, { now: 2_001, head: { block: 11, ageMs: 0 } })?.hit).toBe(false);

    const historical = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const old = historical.lookup("eth_getBalance", [ADDRESS, "0x1"], true, {
      now: 0,
      head: { block: 10, ageMs: 0 },
    });
    if (!old || old.hit) throw new Error("expected a miss");
    old.fill("0x1", undefined);
    expect(historical.lookup("eth_getBalance", [ADDRESS, "0x1"], true, {
      now: 100,
      head: { block: 10, ageMs: 0 },
    })).toMatchObject({ hit: true, stale: 0 });

    const immutable = new ReadCache(
      resolveCache({ refreshInterval: false }),
      evmCachePolicy({ immutable: true }),
    );
    const numbered = immutable.lookup("eth_getBalance", params, true, { now: 0, head: { block: 10, ageMs: 0 } });
    if (!numbered || numbered.hit) throw new Error("expected a miss");
    numbered.fill("0x1", undefined);
    expect(immutable.lookup("eth_getBalance", params, true, {
      now: 100_000,
      head: { block: 1_000, ageMs: 0 },
    })?.hit).toBe(false);
    const finalized = immutable.lookup("eth_getBalance", [ADDRESS, "finalized"], true, {
      now: 0,
      head: { block: 10, ageMs: 0 },
    });
    if (!finalized || finalized.hit) throw new Error("expected a miss");
    finalized.fill("0x1", undefined);
    expect(immutable.lookup("eth_getBalance", [ADDRESS, "finalized"], true, {
      now: 100_000,
      head: { block: 1_000, ageMs: 0 },
    })).toMatchObject({ hit: true, stale: 0 });
  });

  test("stamps fresh inclusion answers at the observation head, not their mined block", () => {
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const miss = cache.lookup("eth_getTransactionByHash", [HASH], true, {
      now: 0,
      head: { block: 10, ageMs: 0 },
    });
    if (!miss || miss.hit) throw new Error("expected a miss");
    miss.fill({ hash: HASH, blockNumber: "0x1" }, undefined);
    expect(cache.lookup("eth_getTransactionByHash", [HASH], true, {
      now: 100,
      head: { block: 11, ageMs: 0 },
    })).toMatchObject({ hit: true, stale: 1 });
  });

  test("never stores null or pending inclusion results", () => {
    for (const immutable of [false, true]) {
      const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy({ immutable }));
      for (const result of [null, { hash: HASH, blockNumber: null }]) {
        const miss = cache.lookup("eth_getTransactionByHash", [HASH], true, {
          now: 0,
          head: { block: 10, ageMs: 0 },
        });
        if (!miss || miss.hit) throw new Error("expected a miss");
        miss.fill(result, undefined);
      }
      expect(cache.stats().entries).toBe(0);
    }
  });

  test("an in-flight pre-reorg fill cannot repopulate the cache", () => {
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const miss = cache.lookup("eth_getBalance", [ADDRESS], true, { now: 0, head: undefined });
    if (!miss || miss.hit) throw new Error("expected a miss");
    cache.invalidate();
    miss.fill("old-fork", 10);
    expect(cache.stats().entries).toBe(0);
  });
});

describe("background refresh", () => {
  test.each([false, 1_000] as const)("expires idle keys before a head-driven refresh with interval %s", async (refreshInterval) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const head = { value: 100 };
    const a = node("a", head);
    const client = opened([a.config], {
      cache: { refreshInterval, hotIdleMs: 50 },
      now: () => Date.now(),
    });
    try {
      await client.probe();
      await client.request({ method: "eth_call", params: [TX] });
      await vi.advanceTimersByTimeAsync(51);
      head.value = 101;
      await client.probe();
      await vi.advanceTimersByTimeAsync(0);
      expect(a.count("eth_call")).toBe(1);
      expect(client.cacheStats()).toMatchObject({ hotKeys: 0, refreshes: 0 });
    } finally {
      client.close();
    }
  });

  test("pins to the newest servable head, coalesces, and never races a refresh", async () => {
    const headA = { value: 100 };
    const headB = { value: 100 };
    const a = node("a", headA);
    const b = node("b", headB);
    const events: RpcEvent[] = [];
    const refreshed = deferred<void>();
    const client = opened([a.config, b.config], {
      race: true,
      cache: { hotMinReads: 1 },
      now: () => 0,
      onEvent: (event) => {
        events.push(event);
        if (event.type === "success" && event.method === "eth_call" && a.count("eth_call") === 2) {
          refreshed.resolve();
        }
      },
    });
    await client.probe();
    await client.request({ method: "eth_call", params: [TX] });
    expect(a.count("eth_call") + b.count("eth_call")).toBe(2);

    headA.value = 101;
    await client.probe();
    await refreshed.promise;
    await settle();
    expect(a.calls.filter((call) => call.method === "eth_call").at(-1)?.params).toEqual([TX, "0x65"]);
    expect(b.count("eth_call")).toBe(1);
    expect(events.filter((event) => event.type === "race")).toHaveLength(1);
    expect(client.cacheStats()).toMatchObject({ refreshes: 1, hotKeys: 1 });
    expect(events).toContainEqual({ type: "cache", method: "eth_call", outcome: "refresh", stale: null });

    await client.request({ method: "eth_call", params: [TX, "latest"] });
    expect(a.count("eth_call") + b.count("eth_call")).toBe(3);
    client.close();
  });

  test("a caller joins a refresh and cancelling another caller does not abort it", async () => {
    const head = { value: 100 };
    const gate = deferred<string>();
    const refreshStarted = deferred<void>();
    const coalesced = deferred<void>();
    let reads = 0;
    const a = node("a", head, () => {
      reads += 1;
      if (reads === 2) refreshStarted.resolve();
      return reads === 1 ? "0x1" : gate.promise;
    });
    const events: RpcEvent[] = [];
    const client = opened([a.config], {
      cache: { maxStaleBlocks: 0, refreshInterval: false, hotMinReads: 1 },
      now: () => 0,
      onEvent: (event) => {
        events.push(event);
        if (events.filter((item) => item.type === "coalesce").length === 2) coalesced.resolve();
      },
    });
    await client.probe();
    await client.request({ method: "eth_call", params: [TX] });
    head.value = 101;
    await client.probe();
    await refreshStarted.promise;

    const controller = new AbortController();
    const cancelled = client.request({ method: "eth_call", params: [TX], signal: controller.signal }).catch(
      (error: unknown) => error,
    );
    const joined = client.request({ method: "eth_call", params: [TX] });
    await coalesced.promise;
    controller.abort();
    expect(await cancelled).toMatchObject({ name: "AbortError" });
    gate.resolve("0x2");
    await expect(joined).resolves.toBe("0x2");
    await expect(client.request({ method: "eth_call", params: [TX] })).resolves.toBe("0x2");
    expect(a.count("eth_call")).toBe(2);
    client.close();
  });

  test("activity and budget suppression send no background read", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const head = { value: 100 };
    const inactiveNode = node("inactive", head);
    let active = false;
    const inactive = opened([inactiveNode.config], { isActive: () => active, now: () => Date.now() });
    await inactive.probe();
    await inactive.request({ method: "eth_call", params: [TX] });
    head.value = 101;
    await inactive.probe();
    await vi.advanceTimersByTimeAsync(10);
    await settle();
    expect(inactiveNode.count("eth_call")).toBe(1);
    inactive.close();

    let now = 0;
    const budgetedNode = node("budgeted", head);
    budgetedNode.config.rps = 0.5;
    budgetedNode.config.burst = 2;
    const budgeted = opened([budgetedNode.config], { now: () => now }, evmPolicy(1, false));
    await budgeted.probe();
    await budgeted.request({ method: "eth_call", params: [TX] });
    expect(budgeted.snapshot()[0]?.tokens).toBe(0);
    now += 2_001;
    head.value = 102;
    await budgeted.request({ method: "eth_blockNumber" });
    expect(budgeted.snapshot()[0]?.tokens).toBe(0);
    await vi.advanceTimersByTimeAsync(10);
    await settle();
    expect(budgetedNode.count("eth_call")).toBe(1);
    expect(budgeted.cacheStats().refreshes).toBe(0);
    budgeted.close();
    active = true;
  });

  test("failure retains the old entry and the operation ceiling prevents refresh retries", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const head = { value: 100 };
    let fail = false;
    const refreshFailed = deferred<void>();
    const a = node("a", head, () => {
      if (fail) {
        refreshFailed.resolve();
        throw new Error("boom");
      }
      return "0x1";
    });
    const client = opened([a.config], {
      retryCount: 2,
      cache: { hotMinReads: 1 },
      operationBudget: { maxRequests: 1 },
      now: () => Date.now(),
    });
    await client.probe();
    await client.request({ method: "eth_call", params: [TX] });
    fail = true;
    head.value = 101;
    await client.probe();
    await refreshFailed.promise;
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(a.count("eth_call")).toBe(2);
    expect(client.cacheStats()).toMatchObject({ entries: 1, hotKeys: 1, refreshes: 1 });
    await expect(client.request({ method: "eth_call", params: [TX] })).resolves.toBe("0x1");
    client.close();
  });

  test.each([{ maxEntries: 0 }, { maxBytes: 0 }])("disables hot refresh with zero storage capacity: %o", async (capacity) => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const head = { value: 100 };
    const a = node("a", head);
    const policy = evmPolicy(1, true);
    policy.cachePolicy = evmCachePolicy({ isTimedCall: isPrecompileCall });
    const client = opened([a.config], {
      cache: { ...capacity, refreshInterval: 5 },
      now: () => Date.now(),
    }, policy);
    await client.probe();
    await client.request({ method: "eth_call", params: [TX] });
    await client.request({ method: "eth_call", params: [PRECOMPILE] });
    expect(a.count("eth_call")).toBe(2);
    await vi.advanceTimersByTimeAsync(50);
    expect(a.count("eth_call")).toBe(2);
    expect(a.count("eth_blockNumber")).toBe(1);
    expect(client.cacheStats()).toMatchObject({ entries: 0, bytes: 0, hotKeys: 0, refreshes: 0 });
    client.close();
  });

  test("bounds the hot list independently of retained entries", async () => {
    const a = node("a", { value: 100 });
    const client = opened([a.config], { cache: { hotKeys: 2, hotMinReads: 1, refreshInterval: false }, now: () => 0 });
    await client.probe();
    for (const data of ["0x01", "0x02", "0x03"]) {
      await client.request({ method: "eth_call", params: [{ ...TX, data }] });
    }
    expect(client.cacheStats()).toMatchObject({ hotKeys: 2, entries: 3 });
    client.close();
  });

  test("timed reads tick, idle keys stop all cache work, and close stops the timer", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const head = { value: 100 };
    const a = node("a", head);
    const b = node("b", head);
    const policy = evmPolicy(1, true);
    policy.cachePolicy = evmCachePolicy({ isTimedCall: isPrecompileCall });
    const client = opened([a.config, b.config], {
      cache: { refreshInterval: 10, timedMaxAgeMs: 15, hotIdleMs: 50, hotMinReads: 1 },
      now: () => Date.now(),
    }, policy);
    await client.probe();
    await client.request({ method: "eth_call", params: [PRECOMPILE] });
    await vi.advanceTimersByTimeAsync(25);
    expect(a.count("eth_call") + b.count("eth_call")).toBeGreaterThanOrEqual(3);
    expect(client.cacheStats().refreshes).toBeGreaterThanOrEqual(2);

    await vi.advanceTimersByTimeAsync(40);
    expect(client.cacheStats().hotKeys).toBe(0);
    const probes = a.count("eth_blockNumber") + b.count("eth_blockNumber");
    const reads = a.count("eth_call") + b.count("eth_call");
    await vi.advanceTimersByTimeAsync(50);
    expect(a.count("eth_blockNumber") + b.count("eth_blockNumber")).toBe(probes);
    expect(a.count("eth_call") + b.count("eth_call")).toBe(reads);
    client.close();
  });

  test("a request re-arms a dropped Worker timer and close prevents later ticks", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const head = { value: 100 };
    const a = node("a", head);
    const client = opened([a.config], {
      cache: { refreshInterval: 10 },
      now: () => Date.now(),
    });
    await client.probe();
    await client.request({ method: "eth_call", params: [TX] });
    vi.clearAllTimers();
    vi.setSystemTime(11);
    await client.request({ method: "eth_call", params: [TX] });
    await vi.advanceTimersByTimeAsync(10);
    expect(a.count("eth_blockNumber")).toBe(2);
    client.close();
    await vi.advanceTimersByTimeAsync(50);
    expect(a.count("eth_blockNumber")).toBe(2);
  });
});

describe("local eth_blockNumber", () => {
  test("uses a fresh head monotonically and goes stale by age", () => {
    let now = 0;
    let head = { block: 100, ageMs: 0 };
    const source: CacheSource = {
      now: () => now,
      head: () => head,
      held: () => head.block,
      active: () => false,
      probe: async () => undefined,
      probeMethod: "eth_blockNumber",
      read: async () => { throw new Error("unexpected read"); },
      ready: () => false,
      emit: () => undefined,
    };
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy(), source);
    expect(cache.blockNumber()).toBe("0x64");
    head = { block: 99, ageMs: 0 };
    expect(cache.blockNumber()).toBe("0x64");
    head = { block: 103, ageMs: 2_001 };
    expect(cache.blockNumber()).toBeUndefined();
    head = { block: 103, ageMs: 0 };
    expect(cache.blockNumber()).toBe("0x67");
    now = 100;
    cache.close();
  });

  test("the pool answers locally without another upstream probe", async () => {
    const head = { value: 100 };
    const a = node("a", head);
    const client = opened([a.config], { now: () => 0 }, evmPolicy(1, false));
    await client.probe();
    await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x64");
    expect(a.count("eth_blockNumber")).toBe(1);
    client.close();
  });
});

describe("fuzz regression: cache safety, depth bounds, and cyclic plans", () => {
  test("skips caching deeply nested and cyclic responses without overflowing stack (copyResults true and false)", async () => {
    const deepJson = "[".repeat(5_000) + "1" + "]".repeat(5_000);
    const parsedDeep = JSON.parse(deepJson) as unknown;
    const client = opened([
      { id: "deep", url: "https://deep.example", call: async ({ method }) => method === "eth_chainId" ? "0x1" : parsedDeep },
    ], { headLag: false });
    try {
      await expect(client.request({ method: "eth_call", params: [{ to: "0x01" }, "latest"] })).resolves.toBe(parsedDeep);
      expect(client.cacheStats().entries).toBe(0);
    } finally {
      client.close();
    }

    const cyclic: Record<string, unknown> = { a: [1] };
    cyclic.self = cyclic;
    const cyclicArr: unknown[] = [];
    cyclicArr.push(cyclicArr);

    for (const copyResults of [true, false]) {
      const cache = new ReadCache(resolveCache({ refreshInterval: false, copyResults }), evmCachePolicy());
      const ctx = { now: 0, head: { block: 1, ageMs: 0 } };
      for (const bad of [parsedDeep, cyclic, cyclicArr, { nested: parsedDeep }]) {
        const miss = cache.lookup("eth_call", [{ to: "0x01" }, "latest"], true, ctx);
        expect(miss?.hit).toBe(false);
        if (miss && !miss.hit) miss.fill(bad, 1);
        expect(cache.stats().entries).toBe(0);
      }
      // Valid string & structured results still cache with copyResults: false and true.
      const strMiss = cache.lookup("eth_call", [{ to: "0x02" }, "latest"], true, ctx);
      if (strMiss && !strMiss.hit) strMiss.fill("0xdead", 1);
      expect(cache.lookup("eth_call", [{ to: "0x02" }, "latest"], true, ctx)).toMatchObject({ hit: true, result: "0xdead" });

      const objMiss = cache.lookup("eth_call", [{ to: "0x03" }, "latest"], true, ctx);
      if (objMiss && !objMiss.hit) objMiss.fill({ arr: ["0x1", 2], flag: true }, 1);
      expect(cache.lookup("eth_call", [{ to: "0x03" }, "latest"], true, ctx)).toMatchObject({
        hit: true,
        result: { arr: ["0x1", 2], flag: true },
      });
    }

    // Generic classify policy rejects params whose copy fails (toJSON + cycle) without throwing.
    const tricky: Record<string, unknown> = { toJSON() { return "0x1"; } };
    tricky.self = tricky;
    const genericPolicy: CachePolicy = { classify: () => "fresh" };
    const genericCache = new ReadCache(resolveCache({ refreshInterval: false }), genericPolicy);
    expect(genericCache.lookup("custom_read", [tricky], true, { now: 0, head: undefined })).toBeUndefined();
  });

  test("preserves __proto__ as an own property without mutating returned object prototypes", () => {
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const ctx = { now: 0, head: { block: 1, ageMs: 0 } };
    const miss = cache.lookup("eth_call", [{ to: "0x02" }, "latest"], true, ctx);
    expect(miss?.hit).toBe(false);
    if (miss && !miss.hit) {
      miss.fill(JSON.parse('{"__proto__":{"isAdmin":true},"value":"0x1"}'), 1);
    }
    const hit = cache.lookup("eth_call", [{ to: "0x02" }, "latest"], true, ctx);
    expect(hit?.hit).toBe(true);
    if (hit?.hit) {
      const res = hit.result as Record<string, unknown>;
      expect(res.isAdmin).toBeUndefined();
      expect(Object.hasOwn(res, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(res)).toBe(Object.prototype);
      expect(res.value).toBe("0x1");
    }
  });

  test("handles cyclic EIP-1898 block tags, toJSON+cycle params, and __proto__ in evmCachePlan", () => {
    const cycTag: Record<string, unknown> = {};
    cycTag.blockNumber = cycTag;
    expect(evmCachePlan("eth_call", [{ to: "0x01" }, cycTag])).toBeUndefined();
    expect(evmCachePlan("eth_call", [{ to: "0x01" }, { blockNumber: "latest" }])?.kind).toBe("latest");

    const tricky: Record<string, unknown> = { toJSON() { return "0xAb"; } };
    tricky.self = tricky;
    const plan = evmCachePlan("eth_call", [tricky, "latest"]);
    expect(plan?.params).toEqual(["0xab", "latest"]);

    let calls = 0;
    const stateful: Record<string, unknown> = {
      toJSON() {
        calls += 1;
        return calls === 1 ? "0x1" : stateful;
      },
    };
    const statefulPlan = evmCachePlan("eth_call", [stateful, "latest"]);
    expect(statefulPlan?.params).toEqual([undefined, "latest"]);

    const protoParam = JSON.parse('{"__proto__":{"x":"0xAB"},"to":"0xCD"}') as Record<string, unknown>;
    const protoPlan = evmCachePlan("eth_call", [protoParam, "latest"]);
    const normalized = (protoPlan?.params as [Record<string, unknown>, string])[0];
    expect(Object.hasOwn(normalized, "__proto__")).toBe(true);
    expect(normalized.x).toBeUndefined();
    expect(normalized.to).toBe("0xcd");
  });

  test("validates refreshInterval against MAX_TIMER_MS and handles null cache options", () => {
    expect(() => resolveCache({ refreshInterval: 3_000_000_000 })).toThrow("cache.refreshInterval");
    expect(resolveCache(null as unknown as boolean)).toEqual(resolveCache(undefined));
  });
});

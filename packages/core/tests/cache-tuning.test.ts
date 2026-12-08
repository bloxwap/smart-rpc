import { afterEach, describe, expect, test, vi } from "vitest";

import {
  DEFAULT_CACHE_HOT_MIN_READS,
  DEFAULT_CACHE_MAX_REFRESHES_PER_TICK,
  ReadCache,
  resolveCache,
  type CacheMiss,
  type CacheOptions,
  type CachePolicy,
  type CacheRead,
  type CacheReadOptions,
  type CacheSource,
} from "../src/cache.js";
import { evmCachePolicy } from "../src/evm-cache.js";
import type { RpcEvent } from "../src/events.js";

const TX = { to: "0x000000000000000000000000000000000000dead", data: "0x" };
const ADDRESS = "0x233ff29b239abc1d7748605da9b205c3e008626e";

function tx(data: string): Record<string, string> {
  return { to: TX.to, data };
}

function log(block: number, logIndex: number): Record<string, unknown> {
  return {
    address: ADDRESS,
    blockNumber: `0x${block.toString(16)}`,
    logIndex: `0x${logIndex.toString(16)}`,
    topics: [],
    data: "0x",
  };
}

function missed(cache: ReadCache, method: string, params: unknown): CacheMiss {
  const found = cache.lookup(method, params, true);
  if (!found || found.hit) throw new Error(`expected a miss for ${method}`);
  return found;
}

interface ReadCall {
  method: string;
  params: unknown;
  options: CacheReadOptions | undefined;
}

function fakeSource(
  read: (method: string, params: unknown) => CacheRead | Promise<CacheRead> = () => ({
    result: "0x2",
    block: undefined,
  }),
) {
  const state: {
    now: number;
    head: number | undefined;
    headAt: number;
    active: boolean;
    ready: boolean;
  } = {
    now: 0,
    head: 100,
    headAt: 0,
    active: true,
    ready: true,
  };
  const reads: ReadCall[] = [];
  const events: RpcEvent[] = [];
  let probes = 0;
  const source: CacheSource = {
    now: () => state.now,
    head: () =>
      state.head === undefined
        ? undefined
        : { block: state.head, ageMs: Math.max(0, state.now - state.headAt) },
    held: () => state.head,
    active: () => state.active,
    probe: async () => {
      probes += 1;
    },
    probeMethod: "eth_blockNumber",
    read: async (method, params, options) => {
      reads.push({ method, params, options });
      return read(method, params);
    },
    ready: () => state.ready,
    emit: (event) => events.push(event),
  };
  return { source, state, reads, events, probes: () => probes };
}

function sourced(
  options: CacheOptions,
  fake: ReturnType<typeof fakeSource>,
  policy: CachePolicy = evmCachePolicy(),
): ReadCache {
  return new ReadCache(resolveCache(options), policy, fake.source);
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
});

describe("cache tuning configuration", () => {
  test("exports defaults and resolves timedMaxAgeMs from maxAgeMs unless overridden", () => {
    expect(DEFAULT_CACHE_HOT_MIN_READS).toBe(2);
    expect(DEFAULT_CACHE_MAX_REFRESHES_PER_TICK).toBe(64);
    expect(resolveCache(true)).toMatchObject({
      hotMinReads: 2,
      maxRefreshesPerTick: 64,
      timedMaxAgeMs: 2_000,
    });
    expect(resolveCache({ maxAgeMs: 500 })).toMatchObject({
      maxAgeMs: 500,
      timedMaxAgeMs: 500,
    });
    expect(resolveCache({ maxAgeMs: 2_000, timedMaxAgeMs: 0, hotMinReads: 2, maxRefreshesPerTick: 8 })).toMatchObject({
      maxAgeMs: 2_000,
      timedMaxAgeMs: 0,
      hotMinReads: 2,
      maxRefreshesPerTick: 8,
    });
  });

  test("validates hotMinReads, maxRefreshesPerTick, and timedMaxAgeMs bounds", () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => resolveCache({ hotMinReads: invalid })).toThrow("cache.hotMinReads");
      expect(() => resolveCache({ maxRefreshesPerTick: invalid })).toThrow("cache.maxRefreshesPerTick");
    }
    for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => resolveCache({ timedMaxAgeMs: invalid })).toThrow("cache.timedMaxAgeMs");
    }
  });
});

describe("hotMinReads", () => {
  test("keeps 1-shot reads out of the hot set until the read threshold is met", async () => {
    vi.useFakeTimers();
    const fake = fakeSource(() => ({ result: "0x2", block: fake.state.head }));
    const cache = sourced({ refreshInterval: 1_000, hotMinReads: 2 }, fake);

    missed(cache, "eth_call", [TX]).fill("0x1", 100);
    expect(cache.stats().hotKeys).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    fake.state.head = 101;
    cache.headChanged();
    await settle();
    expect(fake.reads).toEqual([]);

    // Second read hits the cache and promotes the key to the hot set, arming the timer.
    expect(cache.lookup("eth_call", [TX], true)).toMatchObject({ hit: true, result: "0x1", stale: 1 });
    expect(cache.stats().hotKeys).toBe(1);
    expect(vi.getTimerCount()).toBe(1);

    fake.state.head = 102;
    cache.headChanged();
    await settle();
    expect(fake.reads).toHaveLength(1);
    cache.close();
  });

  test("tracks multi-step candidate counts up to hotMinReads and bounds them by maxEntries", () => {
    const fake = fakeSource();
    const cache = sourced({ refreshInterval: false, hotMinReads: 3, maxEntries: 2 }, fake);

    // Key A read twice: still below threshold of 3.
    missed(cache, "eth_call", [tx("0x01")]).fill("0x1", 100);
    expect(cache.stats().hotKeys).toBe(0);
    expect(cache.lookup("eth_call", [tx("0x01")], true)?.hit).toBe(true);
    expect(cache.stats().hotKeys).toBe(0);

    // Reading two more distinct keys evicts key A's candidate count (bounded by maxEntries = 2).
    missed(cache, "eth_call", [tx("0x02")]).fill("0x2", 100);
    missed(cache, "eth_call", [tx("0x03")]).fill("0x3", 100);
    expect(cache.stats().hotKeys).toBe(0);

    // Key A must start counting again from 1 after eviction from the candidate map.
    missed(cache, "eth_call", [tx("0x01")]).fill("0x1", 100);
    expect(cache.stats().hotKeys).toBe(0);
    expect(cache.lookup("eth_call", [tx("0x01")], true)?.hit).toBe(true);
    expect(cache.stats().hotKeys).toBe(0);
    expect(cache.lookup("eth_call", [tx("0x01")], true)?.hit).toBe(true);
    expect(cache.stats().hotKeys).toBe(1);
    cache.close();
  });

  test("invalidate resets candidate read counts and hotKeys: 0 disables watching", () => {
    const fake = fakeSource();
    const cache = sourced({ refreshInterval: false, hotMinReads: 2 }, fake);
    missed(cache, "eth_call", [TX]).fill("0x1", 100);
    cache.invalidate();
    // First read after invalidate does not combine with the pre-invalidate read.
    missed(cache, "eth_call", [TX]).fill("0x2", 100);
    expect(cache.stats().hotKeys).toBe(0);
    cache.close();

    const noHot = sourced({ refreshInterval: 100, hotKeys: 0 }, fake);
    missed(noHot, "eth_call", [TX]).fill("0x1", 100);
    expect(noHot.stats().hotKeys).toBe(0);
    noHot.close();
  });
});

describe("maxRefreshesPerTick", () => {
  test("caps background refreshes launched per round and drains remaining keys on later rounds", async () => {
    const fake = fakeSource((method, params) => {
      if (method === "eth_getLogs") return { result: [log(fake.state.head ?? 101, 0)], block: undefined };
      return { result: params, block: fake.state.head };
    });
    const cache = sourced({ refreshInterval: false, maxRefreshesPerTick: 2, maxStaleBlocks: 0, hotMinReads: 1 }, fake);

    // 3 latest keys + 1 rolling log key = 4 hot keys.
    for (const data of ["0x01", "0x02", "0x03"]) {
      missed(cache, "eth_call", [tx(data)]).fill("0x0", 100);
    }
    const logFilter = { address: ADDRESS, fromBlock: "0x60", toBlock: "latest" };
    const logMiss = missed(cache, "eth_getLogs", [logFilter]);
    expect(logMiss.fetch?.complete([log(98, 0)])).toEqual([log(98, 0)]);
    expect(cache.stats().hotKeys).toBe(4);

    fake.state.head = 101;
    cache.headChanged();
    await settle();
    expect(fake.reads).toHaveLength(2);
    expect(cache.stats().refreshes).toBe(2);

    // Next round refreshes the remaining 2 keys (including the rolling log tail).
    cache.headChanged();
    await settle();
    expect(fake.reads).toHaveLength(4);
    expect(cache.stats().refreshes).toBe(4);

    // Once all 4 are current, another round launches nothing.
    cache.headChanged();
    await settle();
    expect(fake.reads).toHaveLength(4);
    cache.close();
  });
});

describe("timedMaxAgeMs", () => {
  test("enforces a separate TTL for timed calls independently of maxAgeMs", () => {
    const fake = fakeSource();
    const policy = evmCachePolicy({
      isTimedCall: (call) => (call as { data?: string }).data === "0x99",
    });
    const cache = sourced({ refreshInterval: false, maxAgeMs: 2_000, timedMaxAgeMs: 300 }, fake, policy);

    missed(cache, "eth_call", [tx("0x01")]).fill("0xlatest", 100);
    missed(cache, "eth_call", [tx("0x99")]).fill("0xtimed", undefined);

    fake.state.now = 300;
    expect(cache.lookup("eth_call", [tx("0x99")], true)).toEqual({ hit: true, result: "0xtimed", stale: null });

    fake.state.now = 301;
    expect(cache.lookup("eth_call", [tx("0x99")], true)?.hit).toBe(false);
    // Latest entry is still governed by maxAgeMs (2000ms).
    expect(cache.lookup("eth_call", [tx("0x01")], true)).toEqual({ hit: true, result: "0xlatest", stale: 0 });
    cache.close();
  });

  test("timedMaxAgeMs: 0 never caches, never hits, and never watches timed calls", async () => {
    vi.useFakeTimers();
    const fake = fakeSource(() => ({ result: "0xbb", block: undefined }));
    const cache = sourced(
      { refreshInterval: 100, timedMaxAgeMs: 0 },
      fake,
      evmCachePolicy({ isTimedCall: () => true }),
    );

    const miss = missed(cache, "eth_call", [TX]);
    miss.fill("0xaa", undefined);
    expect(cache.stats()).toMatchObject({ entries: 0, hotKeys: 0, misses: 1, hits: 0 });
    expect(vi.getTimerCount()).toBe(0);
    expect(cache.lookup("eth_call", [TX], true)?.hit).toBe(false);

    await vi.advanceTimersByTimeAsync(500);
    expect(fake.reads).toEqual([]);
    expect(fake.probes()).toBe(0);
    cache.close();
  });

  test("timed answers that expire within one tick are served from fills, not refreshed in the background", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const fake = fakeSource(() => ({ result: "0xbb", block: undefined }));
    const cache = sourced(
      { refreshInterval: 1_000, timedMaxAgeMs: 500 },
      fake,
      evmCachePolicy({ isTimedCall: () => true }),
    );
    fake.source.now = () => Date.now();
    missed(cache, "eth_call", [TX]).fill("0xaa", undefined);
    expect(cache.lookup("eth_call", [TX], true)).toMatchObject({ hit: true, result: "0xaa" });
    expect(cache.stats().hotKeys).toBe(0);

    await vi.advanceTimersByTimeAsync(3_000);
    expect(fake.reads).toEqual([]);
    expect(cache.lookup("eth_call", [TX], true)?.hit).toBe(false);
    cache.close();
  });

  test("does not blindly refresh fresh timed entries on every tick, and refreshes evicted ones", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const fake = fakeSource(() => ({ result: "0xbb", block: undefined }));
    const cache = sourced(
      { refreshInterval: 1_000, timedMaxAgeMs: 5_000, maxAgeMs: 5_000, hotMinReads: 1 },
      fake,
      evmCachePolicy({ isTimedCall: () => true }),
    );
    fake.source.now = () => Date.now();
    missed(cache, "eth_call", [TX]).fill("0xaa", undefined);

    // Ticks at 1s, 2s, 3s: entry age + interval < 5000, so no background refresh fires.
    await vi.advanceTimersByTimeAsync(3_500);
    expect(fake.reads).toEqual([]);

    // Tick at 4s: age (4000) + interval (1000) >= 5000, so it refreshes proactively once.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.reads).toHaveLength(1);
    expect(cache.lookup("eth_call", [TX], true)).toEqual({ hit: true, result: "0xbb", stale: null });
    cache.close();

    // When a hot timed entry is evicted from storage, the next tick refreshes it immediately.
    const evictedFake = fakeSource(() => ({ result: "0xcc", block: undefined }));
    evictedFake.source.now = () => Date.now();
    const policy = evmCachePolicy({
      isTimedCall: (call) => (call as { data?: string }).data === "0x99",
    });
    const evicted = sourced({ refreshInterval: 1_000, timedMaxAgeMs: 10_000, maxEntries: 1, hotMinReads: 1 }, evictedFake, policy);
    missed(evicted, "eth_call", [tx("0x99")]).fill("0xaa", undefined);
    // Evict the timed entry with another key while keeping the timed key hot.
    missed(evicted, "eth_call", [tx("0x01")]).fill("0x11", 100);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(evictedFake.reads).toEqual([{ method: "eth_call", params: [tx("0x99")], options: undefined }]);
    evicted.close();
  });
});

describe("cold-start tick and redundant probe suppression", () => {
  test("does not arm the tick timer on a cold miss before the first fill lands", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const fake = fakeSource();
    fake.state.head = undefined;
    fake.source.now = () => Date.now();
    const cache = sourced({ refreshInterval: 100, hotMinReads: 1 }, fake);

    const miss = missed(cache, "eth_call", [TX]);
    expect(vi.getTimerCount()).toBe(0);

    // Even if a second concurrent request calls touch() and lookup() before the first fill lands,
    // no premature tick or probe fires.
    cache.touch();
    missed(cache, "eth_call", [tx("0x02")]);
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(500);
    expect(fake.probes()).toBe(0);
    expect(fake.reads).toEqual([]);

    // Once the first fill lands, the timer is armed and probes after refreshInterval since head is absent.
    miss.fill("0x1", undefined);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(100);
    expect(fake.probes()).toBe(1);
    cache.close();
    // touch() is a no-op once closed.
    cache.touch();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("arms the tick timer when a cold-start log fetch completes", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const fake = fakeSource();
    fake.state.head = undefined;
    fake.source.now = () => Date.now();
    const cache = sourced({ refreshInterval: 100, hotMinReads: 1 }, fake);

    const filter = { address: ADDRESS, fromBlock: "0x60", toBlock: "0x64" };
    const miss = missed(cache, "eth_getLogs", [filter]);
    expect(vi.getTimerCount()).toBe(0);
    expect(miss.fetch?.complete([log(98, 0)])).toEqual([log(98, 0)]);
    expect(vi.getTimerCount()).toBe(1);
    cache.close();
  });

  test("skips probing in #tick() when a fresh head just arrived and probes once stale", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const fake = fakeSource();
    fake.source.now = () => Date.now();
    fake.source.head = () =>
      fake.state.head === undefined
        ? undefined
        : { block: fake.state.head, ageMs: Math.max(0, Date.now() - fake.state.headAt) };
    const cache = sourced({ refreshInterval: 1_000, hotMinReads: 1 }, fake);

    missed(cache, "eth_call", [TX]).fill("0x1", 100);

    // Head arrived 200ms before the tick (ageMs = 200 < 1000): skip redundant probe.
    await vi.advanceTimersByTimeAsync(800);
    fake.state.head = 100;
    fake.state.headAt = Date.now();
    await vi.advanceTimersByTimeAsync(200);
    expect(fake.probes()).toBe(0);

    // Head arrived at the exact tick instant (ageMs = 0, clock advanced): skip redundant probe.
    await vi.advanceTimersByTimeAsync(999);
    fake.state.headAt = 2_000;
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.probes()).toBe(0);

    // Next tick at t = 3000: ageMs = 1000 >= refreshInterval -> probe fires.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.probes()).toBe(1);
    cache.close();
  });
});

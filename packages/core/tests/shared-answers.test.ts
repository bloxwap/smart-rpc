import { afterEach, describe, expect, test, vi } from "vitest";

import { ReadCache, resolveCache } from "../src/cache.js";
import { Coalescer } from "../src/coalesce.js";
import { createPool } from "../src/create-pool.js";
import { evmCachePolicy } from "../src/evm-cache.js";
import { isIdempotentMethod } from "../src/evm-methods.js";
import { LogIndex, planLogQuery, type RollingLogQueryPlan } from "../src/log-index.js";
import { LruMap } from "../src/lru.js";
import { blockNumberFromResult, parseQuantity } from "../src/quantity.js";

const ADDRESS = `0x${"ab".repeat(20)}`;
const hex = (value: number): string => `0x${value.toString(16)}`;

afterEach(() => vi.useRealTimers());

/** A log whose `data` reads are counted, to tell one parse from many. */
function countedLogs(count: number, reads: { n: number }): Record<string, unknown>[] {
  return Array.from({ length: count }, (_, block) => ({
    address: ADDRESS,
    blockNumber: hex(block),
    logIndex: "0x0",
    topics: ["0x01"],
    get data(): string {
      reads.n += 1;
      return "0x";
    },
  }));
}

function plan(from: number, to: number, address = ADDRESS): RollingLogQueryPlan {
  const planned = planLogQuery([{ address, fromBlock: hex(from), toBlock: hex(to) }]);
  if (planned?.kind !== "rolling") throw new Error("expected a rolling plan");
  return planned;
}

function fetchOf(index: LogIndex, query: RollingLogQueryPlan) {
  const lookup = index.lookup(query, { head: 100, now: 0 });
  if (!lookup || lookup.hit) throw new Error("expected a miss");
  return lookup.fetch;
}

describe("LruMap", () => {
  test("evicts in recency order", () => {
    const lru = new LruMap<number>();
    expect(lru.evict()).toBeUndefined();
    for (const [key, value] of [["a", 1], ["b", 2], ["c", 3], ["d", 4]] as const) lru.set(key, value);
    expect(lru.use("missing")).toBeUndefined();
    expect(lru.use("a")).toBe(1); // oldest
    expect(lru.use("c")).toBe(3); // middle
    expect(lru.use("c")).toBe(3); // already newest
    expect(lru.peek("b")).toBe(2); // no promotion
    lru.set("d", 5); // replaced and promoted
    expect(lru.size).toBe(4);
    expect([lru.evict(), lru.evict(), lru.evict(), lru.evict(), lru.evict()]).toEqual([2, 1, 3, 5, undefined]);
    lru.set("e", 6);
    lru.clear();
    expect(lru.size).toBe(0);
    expect(lru.evict()).toBeUndefined();
  });

  test("matches a Map kept in insertion order under random operations", () => {
    const lru = new LruMap<number>();
    const model = new Map<string, number>();
    let seed = 7;
    const next = (bound: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor(seed / 65_536) % bound; // the low bits of this generator repeat
    };
    for (let step = 0; step < 5_000; step += 1) {
      const key = `k${next(40)}`;
      const action = next(4);
      if (action === 0) {
        lru.set(key, step);
        model.delete(key);
        model.set(key, step);
      } else if (action === 1) {
        const expected = model.get(key);
        expect(lru.use(key)).toBe(expected);
        if (expected !== undefined) {
          model.delete(key);
          model.set(key, expected);
        }
      } else if (action === 2) {
        lru.delete(key);
        model.delete(key);
      } else if (model.size > 5) {
        const [oldest, value] = model.entries().next().value!;
        model.delete(oldest);
        expect(lru.evict()).toBe(value);
      }
      expect(lru.size).toBe(model.size);
    }
  });
});

describe("LogIndex shared answers", () => {
  test("callers that share an answer parse it once and leave the same index as separate parses", () => {
    const reads = { n: 0 };
    const shared = new LogIndex();
    const separate = new LogIndex();
    const query = plan(0, 9);
    const raw = countedLogs(10, reads);
    const fetches = [fetchOf(shared, query), fetchOf(shared, query), fetchOf(shared, query)];
    const others = [fetchOf(separate, query), fetchOf(separate, query), fetchOf(separate, query)];
    shared.answered(raw);
    expect(fetches.map((fetch, at) => fetch.fill(raw, at))).toEqual([true, true, true]);
    const once = reads.n;
    expect(others.map((fetch, at) => fetch.fill(raw, at))).toEqual([true, true, true]);
    expect(reads.n - once).toBe(once * 3);
    const latestQuery = planLogQuery([{ address: ADDRESS, fromBlock: "0x0", toBlock: "latest" }]);
    if (latestQuery?.kind !== "rolling") throw new Error("expected a rolling plan");
    // Both indexes record updatedAt = 2 from the final fill: fresh at now = 12 (age 10 <= 10), stale at now = 13.
    expect(shared.lookup(latestQuery, { head: 9, now: 12, maxAgeMs: 10 })).toEqual(
      separate.lookup(latestQuery, { head: 9, now: 12, maxAgeMs: 10 }),
    );
    expect(shared.lookup(latestQuery, { head: 9, now: 12, maxAgeMs: 10 })?.hit).toBe(true);
    expect(shared.lookup(latestQuery, { head: 9, now: 13, maxAgeMs: 10 })?.hit).toBe(false);
    expect(separate.lookup(latestQuery, { head: 9, now: 13, maxAgeMs: 10 })?.hit).toBe(false);
    expect(shared.stats()).toEqual(separate.stats());
    expect(shared.lookup(query, { head: 100 })).toEqual(separate.lookup(query, { head: 100 }));
  });

  test("an evicted or replaced entry is rebuilt from the parsed answer", () => {
    const reads = { n: 0 };
    const raw = countedLogs(10, reads);
    const tooSmall = new LogIndex({ maxBytes: 100 });
    const query = plan(0, 9);
    const evicted = [fetchOf(tooSmall, query), fetchOf(tooSmall, query)];
    tooSmall.answered(raw);
    expect(evicted.map((fetch) => fetch.fill(raw))).toEqual([true, true]);
    expect(tooSmall.stats()).toEqual({ entries: 0, logs: 0, bytes: 0 });

    const index = new LogIndex();
    const replaced = [fetchOf(index, query), fetchOf(index, query), fetchOf(index, plan(10, 12))];
    const before = reads.n;
    index.answered(raw);
    expect(replaced[0]!.fill(raw)).toBe(true);
    const once = reads.n - before;
    expect(replaced[2]!.fill([])).toBe(true);
    expect(replaced[1]!.fill(raw)).toBe(true);
    expect(reads.n - before).toBe(once);
    const combined = index.lookup(plan(0, 12), { head: 100, now: 0 });
    expect(combined?.hit).toBe(true);
    if (combined?.hit) expect(combined.result).toHaveLength(10);
    expect(index.stats()).toMatchObject({ entries: 1, logs: 10 });
  });

  test("a different range, filter, or later answer is parsed again", () => {
    const reads = { n: 0 };
    const raw = countedLogs(3, reads);
    const index = new LogIndex();
    const wide = fetchOf(index, plan(0, 9));
    const longer = fetchOf(index, plan(0, 12));
    const later = fetchOf(index, plan(1, 9));
    const other = fetchOf(index, plan(0, 9, `0x${"cd".repeat(20)}`));
    index.answered(raw);
    expect(wide.fill(raw)).toBe(true);
    expect(other.fill(raw)).toBe(false);
    expect(later.fill(raw)).toBe(false);
    expect(longer.fill(raw)).toBe(true);
    raw.pop();
    index.answered(raw);
    expect(fetchOf(index, plan(0, 20)).fill([])).toBe(true);
    index.invalidate();
    expect(fetchOf(index, plan(0, 9)).fill(raw)).toBe(true);
    expect(index.stats().logs).toBe(2);
  });
});

describe("ReadCache shared answers", () => {
  const context = { now: 1_000, head: { block: 100, ageMs: 0 } };
  const lookup = (cache: ReadCache) => cache.lookup("eth_getBlockByHash", ["0x01", true], true, context);

  test.each([true, false])("copyResults %s: one answer is measured once and stays isolated", (copyResults) => {
    const cache = new ReadCache(resolveCache({ refreshInterval: false, copyResults }), evmCachePolicy());
    const reads = { n: 0 };
    const raw = { number: "0x1", get hash(): string { reads.n += 1; return "0xaa"; } };
    const misses = [lookup(cache), lookup(cache)];
    cache.answered("0x1");
    cache.answered(raw);
    for (const miss of misses) if (miss && !miss.hit) miss.fill(raw, undefined);
    expect(reads.n).toBe(1);
    const first = lookup(cache);
    const second = lookup(cache);
    if (!first?.hit || !second?.hit) throw new Error("expected hits");
    expect(first.result).toEqual({ number: "0x1", hash: "0xaa" });
    expect(first.result === second.result).toBe(!copyResults);
  });

  test("an answer is forgotten once its burst of fills is over, even while a caller keeps it", async () => {
    vi.useFakeTimers();
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const reads = { n: 0 };
    const block = { number: "0x1", get hash(): string { reads.n += 1; return "0xaa"; } };
    const logs = countedLogs(3, reads);
    const logParams = [{ address: ADDRESS, fromBlock: "0x0", toBlock: "0x9" }];
    const fill = (): number => {
      const before = reads.n;
      cache.invalidate();
      const blockMiss = lookup(cache);
      if (blockMiss && !blockMiss.hit) blockMiss.fill(block, undefined);
      const logMiss = cache.lookup("eth_getLogs", logParams, true, context);
      if (logMiss && !logMiss.hit) logMiss.fill(logs, undefined);
      return reads.n - before;
    };
    const separately = fill();
    cache.answered(block);
    cache.answered(logs);
    expect(fill()).toBe(separately);
    expect(fill()).toBe(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(fill()).toBe(separately);
  });

  test("the same object answered again is copied afresh", () => {
    const cache = new ReadCache(resolveCache({ refreshInterval: false }), evmCachePolicy());
    const raw = { number: "0x1", hash: "0xaa" };
    for (const hash of ["0xaa", "0xbb"]) {
      raw.hash = hash;
      cache.invalidate();
      const miss = lookup(cache);
      cache.answered(raw);
      if (miss && !miss.hit) miss.fill(raw, undefined);
      expect(lookup(cache)).toMatchObject({ hit: true, result: { hash } });
    }
  });
});

test("a pool ingests a coalesced log answer once and gives every caller its own copy", async () => {
  const parse = async (callers: number): Promise<{ reads: number; results: unknown[] }> => {
    const reads = { n: 0 };
    const pool = createPool({
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: { refreshInterval: false },
      endpoints: [{ id: "a", url: "https://a.example", call: async () => countedLogs(20, reads) }],
      policy: {
        chainIds: ["eip155:1"],
        probeMethod: "eth_blockNumber",
        parseHead: parseQuantity,
        headFromResult: blockNumberFromResult,
        identityMethod: "eth_chainId",
        expectedIdentity: 1,
        parseIdentity: parseQuantity,
        isSafeMethod: isIdempotentMethod,
        cachePolicy: evmCachePolicy(),
        pin: false,
      },
    });
    const request = { method: "eth_getLogs", params: [{ address: ADDRESS, fromBlock: "0x0", toBlock: "0x13" }] };
    const results = await Promise.all(Array.from({ length: callers }, () => pool.request(request)));
    pool.close();
    return { reads: reads.n, results };
  };
  const one = await parse(1);
  const many = await parse(25);
  expect(many.reads).toBe(one.reads);
  for (const result of many.results) expect(result).toEqual(one.results[0]);
  expect(new Set(many.results).size).toBe(25);
  expect(new Set(many.results.map((result) => (result as unknown[])[0])).size).toBe(25);
});

test("the coalescer counts the callers waiting for a key", async () => {
  const coalescer = new Coalescer(1_000);
  const run = (): Promise<unknown> => Promise.resolve("0x1");
  expect(coalescer.waiting("k")).toBe(0);
  const calls = [1, 2, 3].map(() => coalescer.request("k", undefined, run, () => undefined));
  expect(coalescer.waiting("k")).toBe(3);
  await Promise.all(calls);
  expect(coalescer.waiting("k")).toBe(0);
});

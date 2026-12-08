import { afterEach, describe, expect, test, vi } from "vitest";

import {
  BudgetExhaustedError,
  createPool,
  createPoolScope,
  DEFAULT_CACHE_HOT_MIN_READS,
  DEFAULT_CACHE_MAX_REFRESHES_PER_TICK,
  DEFAULT_IDENTITY_REFRESH_MS,
  TransportClosedError,
  type ObservedHead,
  type PoolEndpointConfig,
  type RpcEvent,
} from "../src/index.js";
import { MAX_TIMER_MS } from "../src/constants.js";
import { evmPolicy, pool } from "./helpers.js";

const HASH_A = `0x${"aa".repeat(32)}`;
const HASH_B = `0x${"bb".repeat(32)}`;
const PARENT_A = `0x${"11".repeat(32)}`;
const WRONG_PARENT = `0x${"dd".repeat(32)}`;

const READ = { method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000001", "latest"] };
const CALL = { method: "eth_call", params: [{ to: "0x000000000000000000000000000000000000dead", data: "0x" }, "latest"] };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

describe("exports", () => {
  test("exports new constants and cache tuning defaults from package index", () => {
    expect(DEFAULT_IDENTITY_REFRESH_MS).toBe(300_000);
    expect(DEFAULT_CACHE_HOT_MIN_READS).toBe(2);
    expect(DEFAULT_CACHE_MAX_REFRESHES_PER_TICK).toBe(64);
  });
});

describe("Win #2: identityRefreshMs decoupled from DEFAULT_PROBE_MS", () => {
  test("defaults to 300_000ms and only re-verifies after 5 minutes", async () => {
    let clock = 0;
    const calls: string[] = [];
    const client = pool(
      [{ id: "a", url: "https://a.example", call: async ({ method }) => { calls.push(method); return method === "eth_chainId" ? "0x1" : "0x10"; } }],
      { verifyIdentity: true, now: () => clock },
    );

    await client.probe();
    expect(calls).toEqual(["eth_chainId", "eth_blockNumber"]);

    clock = 4_000;
    await client.probe();
    clock = 299_999;
    await client.probe();
    expect(calls.filter((m) => m === "eth_chainId")).toHaveLength(1);

    clock = 300_000;
    await client.probe();
    expect(calls.filter((m) => m === "eth_chainId")).toHaveLength(2);
    client.close();
  });

  test("supports Infinity (verify once) and 0 (re-verify every probe)", async () => {
    let clock = 0;
    const onceCalls: string[] = [];
    const once = pool(
      [{ id: "a", url: "https://a.example", call: async ({ method }) => { onceCalls.push(method); return method === "eth_chainId" ? "0x1" : "0x10"; } }],
      { verifyIdentity: true, identityRefreshMs: Number.POSITIVE_INFINITY, now: () => clock },
    );
    await once.probe();
    clock = 86_400_000 * 10;
    await once.probe();
    expect(onceCalls.filter((m) => m === "eth_chainId")).toHaveLength(1);
    once.close();

    const alwaysCalls: string[] = [];
    const always = pool(
      [{ id: "a", url: "https://a.example", call: async ({ method }) => { alwaysCalls.push(method); return method === "eth_chainId" ? "0x1" : "0x10"; } }],
      { verifyIdentity: true, identityRefreshMs: 0, now: () => 0 },
    );
    await always.probe();
    await always.probe();
    expect(alwaysCalls.filter((m) => m === "eth_chainId")).toHaveLength(2);
    always.close();
  });

  test("validates identityRefreshMs and includes it in pool sharing fingerprint", () => {
    const ep: PoolEndpointConfig = { id: "a", url: "https://a.example", call: async () => "0x1" };
    for (const invalid of [-1, Number.NaN, Number.NEGATIVE_INFINITY, MAX_TIMER_MS + 1]) {
      expect(() => pool([ep], { identityRefreshMs: invalid })).toThrow("smart-rpc identityRefreshMs");
    }

    const scope = createPoolScope();
    const first = pool([ep], { identityRefreshMs: 10_000, sharing: { scope, key: "id-refresh" } });
    expect(() => pool([ep], { identityRefreshMs: Number.POSITIVE_INFINITY, sharing: { scope, key: "id-refresh" } }))
      .toThrow("already used by a pool with different");
    first.close();
    scope.close();
  });
});

describe("Win #3: guard cache.headChanged() on strictly advancing best head", () => {
  test("skips redundant headChanged rounds on identical, lower, or untrusted heads and resets on reorg", async () => {
    let clock = 0;
    let headA = "0x64"; // 100
    let headB = "0x63"; // 99 (lagging, never rolled back)
    let headC = "0x64"; // 100
    let balanceCalls = 0;
    const events: RpcEvent[] = [];

    const makeEp = (id: string, getHead: () => string): PoolEndpointConfig => ({
      id,
      url: `https://${id}.example`,
      call: async ({ method }) => {
        if (method === "eth_blockNumber") return getHead();
        balanceCalls += 1;
        return `0x${balanceCalls.toString(16)}`;
      },
    });

    const client = pool(
      [makeEp("a", () => headA), makeEp("b", () => headB), makeEp("c", () => headC)],
      {
        now: () => clock,
        routing: "best",
        cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 0, hotMinReads: 1 },
        headLag: { probeInterval: false, maxAhead: 10 },
        onEvent: (event) => events.push(event),
      },
    );

    // First probe sets best = 100 (a=100, b=99, c=100).
    await client.probe();
    await client.request(READ);
    expect(balanceCalls).toBe(1);
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBe(0);

    // Repeating same head (100) and lagging head (99) does NOT trigger a refresh round.
    await client.probe();
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBe(0);

    // An untrusted outlier head (200 > median 100 + maxAhead 10) does NOT trigger a refresh round.
    headC = "0xc8"; // 200 (liar)
    await client.probe();
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBe(0);

    // Advancing best head to 101 DOES trigger a refresh round.
    headA = "0x65"; // 101
    headB = "0x65";
    headC = "0x65";
    await client.probe();
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBe(1);

    // Rollback reorg on endpoint A (101 -> 98) invalidates cache and resets lastBestHead.
    headA = "0x62"; // 98
    headB = "0x62";
    headC = "0x62";
    await client.probe();
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBeGreaterThanOrEqual(2);
    client.close();
  });

  test("resets lastBestHead on chain mismatch quarantine", async () => {
    let clock = 0;
    let chainA = "0x1";
    const client = pool(
      [
        { id: "a", url: "https://a.example", call: async ({ method }) => (method === "eth_chainId" ? chainA : "0x64") },
        { id: "b", url: "https://b.example", call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0x64") },
      ],
      {
        verifyIdentity: true,
        identityRefreshMs: 1_000,
        now: () => clock,
        cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 0, hotMinReads: 1 },
      },
    );

    await client.probe();
    await client.request(READ);
    // Quarantine `a` on identity refresh: invalidates cache and resets lastBestHead.
    chainA = "0x2";
    clock = 1_000;
    await client.probe();
    await flushMicrotasks();
    expect(client.snapshot().find((s) => s.id === "a")?.quarantined).toBe(true);
    expect(client.cacheStats().refreshes).toBeGreaterThanOrEqual(1);
    client.close();
  });
});

describe("Win #4b: cross-chain shared providerBudget", () => {
  test("shares account-wide providerBudget across chains when crossChainBudget is true", async () => {
    const scope = createPoolScope();
    let clock = 0;
    const now = (): number => clock;
    const providerBudget = { rps: 1, burst: 2 };

    const eth = createPool({
      endpoints: [{
        id: "alchemy",
        url: "https://eth-mainnet.g.alchemy.com/v2/secret",
        providerGroup: "provider:alchemy",
        providerBudget,
        crossChainBudget: true,
        call: async () => "0x1",
      }],
      policy: evmPolicy(1),
      verifyIdentity: false,
      cache: false,
      coalesce: false,
      race: false,
      headLag: { probeInterval: false },
      now,
      sharing: { scope, key: "multi-chain" },
    });

    const hyper = createPool({
      endpoints: [{
        id: "alchemy",
        url: "https://hyper-mainnet.g.alchemy.com/v2/secret",
        providerGroup: "provider:alchemy",
        providerBudget,
        crossChainBudget: true,
        call: async () => "0x3e7",
      }],
      policy: evmPolicy(999),
      verifyIdentity: false,
      cache: false,
      coalesce: false,
      race: false,
      headLag: { probeInterval: false },
      now,
      sharing: { scope, key: "multi-chain" },
    });

    expect(eth.snapshot()[0]?.tokens).toBe(2);
    expect(hyper.snapshot()[0]?.tokens).toBe(2);

    // Spend 1 token on eip155:1 -> eip155:999 immediately sees 1 remaining.
    await eth.request(READ);
    expect(eth.snapshot()[0]?.tokens).toBe(1);
    expect(hyper.snapshot()[0]?.tokens).toBe(1);

    // Spend last token on eip155:999 -> both chains are now at 0.
    await hyper.request(READ);
    expect(eth.snapshot()[0]?.tokens).toBe(0);
    expect(hyper.snapshot()[0]?.tokens).toBe(0);

    // Refilling clock refills the shared provider bucket for both chains.
    clock = 1_000;
    expect(eth.snapshot()[0]?.tokens).toBe(1);
    expect(hyper.snapshot()[0]?.tokens).toBe(1);

    eth.close();
    hyper.close();
    scope.close();
  });

  test("isolates providerBudget per chain when crossChainBudget is false or omitted, and shares via budgetKey", async () => {
    const scope = createPoolScope();
    const now = (): number => 0;
    const providerBudget = { rps: 0.001, burst: 2 };
    const mk = (chainId: number, crossChainBudget?: boolean, key = "app", budgetKey?: string) =>
      createPool({
        endpoints: [{
          id: "p",
          url: `https://c${chainId}.example`,
          providerGroup: "provider:shared",
          providerBudget,
          crossChainBudget,
          call: async () => "0x1",
        }],
        policy: evmPolicy(chainId),
        verifyIdentity: false,
        cache: false,
        coalesce: false,
        race: false,
        headLag: { probeInterval: false },
        now,
        sharing: { scope, key, budgetKey },
      });

    // Without crossChainBudget, chains have separate provider buckets.
    const a1 = mk(1, false, "isolated");
    const a2 = mk(10, undefined, "isolated");
    await a1.request(READ);
    expect(a1.snapshot()[0]?.tokens).toBe(1);
    expect(a2.snapshot()[0]?.tokens).toBe(2);

    // With explicit budgetKey and crossChainBudget: true, different keys share the provider bucket.
    const b1 = mk(1, true, "fast", "acct");
    const b2 = mk(42161, true, "slow", "acct");
    await b1.request(READ);
    expect(b2.snapshot()[0]?.tokens).toBe(1);

    // Fingerprint rejects mismatched crossChainBudget under same sharing key.
    expect(() => mk(1, false, "fast", "acct")).toThrow("already used by a pool with different");

    // Non-shared pool with crossChainBudget: true still works locally.
    const solo = pool(
      [{ id: "p", url: "https://solo.example", providerGroup: "g", providerBudget, crossChainBudget: true, call: async () => "0x1" }],
      { now: () => 0 },
    );
    await solo.request(READ);
    expect(solo.snapshot()[0]?.tokens).toBe(1);
    solo.close();
    scope.close();
  });
});

describe("Win #5b: CU method-cost budgets wired into pool", () => {
  test("charges method CU costs, routes around under-funded endpoints, and enforces spare capacity", async () => {
    let clock = 0;
    const calls: string[] = [];
    const cuBudget = {
      rps: 100,
      burst: 100,
      costByMethod: { eth_getLogs: 75, eth_call: 26, eth_chainId: 10 },
      defaultCost: 10,
    };

    const client = pool(
      [
        { id: "a", url: "https://a.example", budget: cuBudget, call: async ({ method }) => { calls.push(`a:${method}`); return "0xa"; } },
        { id: "b", url: "https://b.example", budget: cuBudget, call: async ({ method }) => { calls.push(`b:${method}`); return "0xb"; } },
      ],
      { routing: "best", race: false, now: () => clock },
    );

    // Heavy 75-CU log query on `a` leaves 25 CU on `a`.
    await client.request({ method: "eth_getLogs", params: [{ fromBlock: "0x1", toBlock: "0x2" }] });
    expect(client.snapshot().find((s) => s.id === "a")?.tokens).toBe(25);
    expect(client.snapshot().find((s) => s.id === "b")?.tokens).toBe(100);

    // Second 75-CU log query routes straight to `b` because `a` lacks 75 CU (even though `a` has 25 >= defaultCost 10).
    await client.request({ method: "eth_getLogs", params: [{ fromBlock: "0x3", toBlock: "0x4" }] });
    expect(calls).toEqual(["a:eth_getLogs", "b:eth_getLogs"]);
    expect(client.snapshot().find((s) => s.id === "b")?.tokens).toBe(25);

    // A 10-CU eth_getBalance still fits on `a` (25 >= 10), leaving 15 CU.
    await client.request(READ);
    expect(client.snapshot().find((s) => s.id === "a")?.tokens).toBe(15);

    // Exhausting both endpoints below 75 CU throws BudgetExhaustedError with refillMs computed from 75 CU.
    const slowPool = pool(
      [{
        id: "s",
        url: "https://s.example",
        budget: { rps: 10, burst: 100, costByMethod: { eth_getLogs: 75 }, defaultCost: 10 },
        call: async () => "0x1",
      }],
      { retryCount: 0, now: () => 0 },
    );
    await slowPool.request({ method: "eth_getLogs", params: [{}] }); // 100 -> 25 remaining
    // Needs 50 more CU at 10 CU/s = 5000ms (> MAX_RETRY_BACKOFF_MS = 2000ms) -> fails immediately with BudgetExhaustedError.
    const err = await slowPool.request({ method: "eth_getLogs", params: [{}] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BudgetExhaustedError);
    expect((err as BudgetExhaustedError).refillMs).toBe(5_000);
    slowPool.close();
    client.close();
  });

  test("spare(id, method) prevents races and probes from consuming the last CU tokens needed for foreground calls", async () => {
    const events: RpcEvent[] = [];
    const calls: string[] = [];
    // Burst 26: enough for one 26-CU eth_call foreground request, NOT spare (needs 26 + 1 = 27).
    const client = pool(
      [
        {
          id: "a",
          url: "https://a.example",
          budget: { rps: 0.001, burst: 26, costByMethod: { eth_call: 26 } },
          call: async ({ method }) => { calls.push(`a:${method}`); return "0xa"; },
        },
        {
          id: "b",
          url: "https://b.example",
          budget: { rps: 0.001, burst: 26, costByMethod: { eth_call: 26 } },
          call: async ({ method }) => { calls.push(`b:${method}`); return "0xb"; },
        },
      ],
      { routing: "best", race: true, now: () => 0, onEvent: (event) => events.push(event) },
    );

    // `a` serves foreground call; `b` is NOT raced because 26 < 26 + 1 (not spare).
    await expect(client.request(CALL)).resolves.toBe("0xa");
    expect(calls).toEqual(["a:eth_call"]);
    expect(events.filter((e) => e.type === "race")).toEqual([]);
    client.close();
  });

  test("respects CU cost of identityMethod during verification and probes", async () => {
    const calls: string[] = [];
    // Burst 15: enough for eth_blockNumber (cost 5), NOT enough for eth_chainId (cost 20 -> clamped? No, burst 25).
    const client = pool(
      [{
        id: "a",
        url: "https://a.example",
        budget: { rps: 0.001, burst: 25, costByMethod: { eth_chainId: 20, eth_blockNumber: 10 }, defaultCost: 5 },
        call: async ({ method }) => { calls.push(method); return method === "eth_chainId" ? "0x1" : "0x10"; },
      }],
      { verifyIdentity: true, identityRefreshMs: 0, retryCount: 0, now: () => 0 },
    );
    // Probe has 25 CU: enough for eth_chainId (20), leaving 5 CU, which is NOT enough for eth_blockNumber (10).
    await client.probe();
    expect(calls).toEqual(["eth_chainId"]);
    expect(client.snapshot()[0]?.tokens).toBe(5);
    client.close();

    // Unverified endpoint where identityMethod costs more than the requested method:
    // burst 20, drain to 10 via unbudgeted? No, drain provider bucket to 10 -> eth_blockNumber (5) fits, eth_chainId (15) does not!
    const shared = pool(
      [
        {
          id: "verified",
          url: "https://v.example",
          providerGroup: "g",
          providerBudget: { rps: 0.001, burst: 20, costByMethod: { eth_chainId: 15, eth_call: 5 }, defaultCost: 5 },
          call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xv"),
        },
        {
          id: "cold",
          url: "https://c.example",
          providerGroup: "g",
          providerBudget: { rps: 0.001, burst: 20, costByMethod: { eth_chainId: 15, eth_call: 5 }, defaultCost: 5 },
          call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xc"),
        },
      ],
      { verifyIdentity: true, routing: "best", retryCount: 0, now: () => 0 },
    );
    // Drain 15 CU on `verified`'s eth_chainId -> 5 CU left on provider bucket `g`.
    await shared.request(CALL); // takes 15 (eth_chainId) + 5 (eth_call) = 20 -> 0 left!
    expect(shared.snapshot()[0]?.tokens).toBe(0);
    // Now asking `cold` (or `verified`) fails with BudgetExhaustedError without spending negative tokens.
    await expect(shared.request(CALL)).rejects.toBeInstanceOf(BudgetExhaustedError);
    shared.close();
  });
});

describe("Win #6: metered / adaptive-hedge preset", () => {
  test("mode: metered disables racing by default and enables hedging at { minDelay: 120, multiplier: 1.5 }", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const slow = deferred<string>();
    const events: RpcEvent[] = [];
    const calls: string[] = [];

    const client = pool(
      [
        { id: "a", url: "https://a.example", call: () => { calls.push("a"); return slow.promise; } },
        { id: "b", url: "https://b.example", call: async () => { calls.push("b"); return "0xb"; } },
      ],
      {
        mode: "metered",
        routing: "best",
        race: undefined,
        hedge: undefined,
        now: () => Date.now(),
        onEvent: (event) => events.push(event),
      },
    );

    const pending = client.request(READ);
    // Immediately after dispatch: no race, only `a` was called.
    await vi.advanceTimersByTimeAsync(119);
    expect(calls).toEqual(["a"]);
    expect(events.filter((e) => e.type === "race")).toEqual([]);
    expect(events.filter((e) => e.type === "hedge")).toEqual([]);

    // At 120ms: adaptive hedge fires on `b` and resolves!
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe("0xb");
    expect(calls).toEqual(["a", "b"]);
    expect(events.filter((e) => e.type === "hedge")).toHaveLength(1);
    client.close();
  });

  test("explicit race and hedge options override mode: metered, and invalid mode throws", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const events: RpcEvent[] = [];
    const client = pool(
      [
        { id: "a", url: "https://a.example", call: async () => "0xa" },
        { id: "b", url: "https://b.example", call: async () => "0xb" },
      ],
      {
        mode: "metered",
        race: true,
        hedge: false,
        routing: "best",
        onEvent: (event) => events.push(event),
      },
    );
    await client.request(READ);
    expect(events.filter((e) => e.type === "race")).toHaveLength(1);
    client.close();

    expect(() =>
      pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], { mode: "turbo" as "default" }),
    ).toThrow('smart-rpc mode must be "default" or "metered".');

    const scope = createPoolScope();
    const ep: PoolEndpointConfig = { id: "a", url: "https://a.example", call: async () => "0x1" };
    const first = pool([ep], { mode: "default", sharing: { scope, key: "mode-fp" } });
    expect(() => pool([ep], { mode: "metered", sharing: { scope, key: "mode-fp" } })).toThrow(
      "already used by a pool with different",
    );
    first.close();
    scope.close();
  });
});

describe("Win #7: WebSocket-to-Pool head/reorg bridge (observeHead)", () => {
  test("answers eth_blockNumber locally with zero upstream RPCs (with and without cache/pin) and respects staleness", async () => {
    let clock = 0;
    let upstreamCalls = 0;
    const ep: PoolEndpointConfig = {
      id: "a",
      url: "https://a.example",
      call: async () => { upstreamCalls += 1; return "0x999"; },
    };

    // With cache disabled:
    const noCache = pool([ep], { now: () => clock, cache: false });
    noCache.observeHead({ number: -1 });
    noCache.observeHead({ number: 1.5 });
    noCache.observeHead({ number: Number.NaN });
    noCache.observeHead({ number: Number.POSITIVE_INFINITY });
    // Invalid heads are ignored so eth_blockNumber still goes upstream.
    await expect(noCache.request({ method: "eth_blockNumber", params: [] })).resolves.toBe("0x999");
    expect(upstreamCalls).toBe(1);

    // Valid head at 0 and 500 answer locally!
    noCache.observeHead({ number: 0 });
    await expect(noCache.request({ method: "eth_blockNumber", params: [] })).resolves.toBe("0x0");
    noCache.observeHead({ number: 500 });
    await expect(noCache.request({ method: "eth_blockNumber", params: [] })).resolves.toBe("0x1f4");
    expect(upstreamCalls).toBe(1);

    // After maxAgeMs (2000ms), stale externalHead falls back to upstream.
    clock = 2_001;
    await expect(noCache.request({ method: "eth_blockNumber", params: [] })).resolves.toBe("0x999");
    expect(upstreamCalls).toBe(2);

    noCache.close();
    expect(() => noCache.observeHead({ number: 501 })).toThrow(TransportClosedError);

    // With cache + pin enabled:
    clock = 0;
    upstreamCalls = 0;
    const cached = pool([ep], { now: () => clock, cache: { refreshInterval: false, maxAgeMs: 2_000 } }, evmPolicy(1, true));
    cached.observeHead({ number: 600 });
    await expect(cached.request({ method: "eth_blockNumber", params: [] })).resolves.toBe("0x258");
    expect(upstreamCalls).toBe(0);
    cached.close();
  });

  test("triggers cache.headChanged on advancing head and invalidates cache on hash replacement, forward reorg, and rollback", async () => {
    let clock = 0;
    let reads = 0;
    const ep: PoolEndpointConfig = {
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => {
        if (method === "eth_blockNumber") return "0x64";
        reads += 1;
        return `0x${reads.toString(16)}`;
      },
    };
    const client = pool(
      [ep],
      { now: () => clock, cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 1, hotMinReads: 1 } },
      evmPolicy(1, true),
    );

    const head100: ObservedHead = { number: 100, hash: HASH_A, parentHash: PARENT_A };
    client.observeHead(head100);
    await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] })).resolves.toBe("0x1");
    await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] })).resolves.toBe("0x1");
    expect(reads).toBe(1);

    // Duplicate head 100 with same hash does not invalidate or spuriously refresh.
    client.observeHead(head100);
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBe(0);

    // Same-height hash replacement -> reorg invalidation!
    client.observeHead({ number: 100, hash: HASH_B, parentHash: PARENT_A });
    await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] })).resolves.toBe("0x2");
    expect(reads).toBe(2);

    // Forward reorg: block 101 whose parentHash !== HASH_B -> invalidation!
    client.observeHead({ number: 101, hash: HASH_A, parentHash: WRONG_PARENT });
    await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] })).resolves.toBe("0x3");
    expect(reads).toBe(3);

    // Rollback reorg without hash (101 -> 99) -> invalidation!
    client.observeHead({ number: 99 });
    await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] })).resolves.toBe("0x4");
    expect(reads).toBe(4);

    // Watch a latest key, then advance head 99 -> 102 -> cache.headChanged triggers background refresh.
    await client.request(READ);
    expect(client.cacheStats().refreshes).toBe(0);
    client.observeHead({ number: 102 });
    await flushMicrotasks();
    expect(client.cacheStats().refreshes).toBe(1);

    // When externalHead is behind a fresher HTTP endpoint's head (105 > 102), newestHead keeps 105.
    // And when externalHead ages past headLag.staleMs (30_000), newestHead ignores it.
    let httpHead = "0x69"; // 105
    const ep2: PoolEndpointConfig = {
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => (method === "eth_blockNumber" ? httpHead : "0x1"),
    };
    const cmp = pool(
      [ep2],
      { now: () => clock, cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 0 } },
    );
    clock = 0;
    await cmp.probe(); // HTTP endpoint at 105
    cmp.observeHead({ number: 102 }); // externalHead (102) <= HTTP best (105)
    await expect(cmp.request({ method: "eth_blockNumber", params: [] })).resolves.toBe("0x69");
    // Advance past headLag.staleMs (30_000): externalHead is stale and ignored by newestHead.
    clock = 35_000;
    httpHead = "0x70";
    await expect(cmp.request(READ)).resolves.toBe("0x1");
    cmp.close();

    client.close();
  });

  test("probeBest skips head probe when identity refresh fails with mismatch", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    let chain = "0x1";
    const calls: string[] = [];
    const client = pool(
      [{
        id: "a",
        url: "https://a.example",
        budget: { rps: 0.001, burst: 5 },
        call: async ({ method }) => {
          calls.push(method);
          return method === "eth_chainId" ? chain : "0x10";
        },
      }],
      { verifyIdentity: true, identityRefreshMs: 1_000, cache: { refreshInterval: 1_000, hotMinReads: 1 }, now: () => Date.now() },
    );
    await client.request(CALL);
    chain = "0x2";
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toEqual(["eth_chainId", "eth_call", "eth_chainId"]);
    expect(client.snapshot()[0]?.quarantined).toBe(true);
    client.close();
  });
});

describe("Win #8b & #16: pool.warmup() and Coalescer clock injection", () => {
  test("warmup verifies eligible unverified endpoints in parallel and honors maxEndpoints, breakers, budgets, and capability", async () => {
    const calls: string[] = [];
    const gateA = deferred<string>();
    const gateB = deferred<string>();

    const client = pool(
      [
        {
          id: "a",
          url: "https://a.example",
          call: ({ method }) => { calls.push(`a:${method}`); return method === "eth_chainId" ? gateA.promise : Promise.resolve("0xa"); },
        },
        {
          id: "b",
          url: "https://b.example",
          call: ({ method }) => { calls.push(`b:${method}`); return method === "eth_chainId" ? gateB.promise : Promise.resolve("0xb"); },
        },
        {
          id: "c",
          url: "https://c.example",
          call: async ({ method }) => { calls.push(`c:${method}`); return "0x1"; },
        },
      ],
      { verifyIdentity: true, routing: "best", race: false },
    );

    const warming = client.warmup({ maxEndpoints: 2 });
    await flushMicrotasks();
    // Both `a` and `b` started in parallel; `c` was capped by maxEndpoints: 2.
    expect(calls).toEqual(["a:eth_chainId", "b:eth_chainId"]);

    gateA.resolve("0x1");
    gateB.resolve("0x1");
    await warming;

    // First user call goes directly to READ without another eth_chainId.
    await expect(client.request(READ)).resolves.toBe("0xa");
    expect(calls).toEqual(["a:eth_chainId", "b:eth_chainId", "a:eth_getBalance"]);

    // Second warmup verifies only remaining unverified endpoint `c` (skips already verified `a`, `b`).
    await client.warmup();
    expect(calls).toEqual(["a:eth_chainId", "b:eth_chainId", "a:eth_getBalance", "c:eth_chainId"]);

    // Validation errors.
    await expect(client.warmup({ maxEndpoints: -1 })).rejects.toThrow("smart-rpc warmup.maxEndpoints");
    await expect(client.warmup({ maxEndpoints: 1.5 })).rejects.toThrow("smart-rpc warmup.maxEndpoints");

    // Closed pool warmup is a no-op.
    client.close();
    await expect(client.warmup()).resolves.toBeUndefined();
  });

  test("warmup skips quarantined, open-breaker, unsupported, and out-of-budget endpoints, and is a no-op when verifyIdentity is false", async () => {
    const calls: string[] = [];
    const client = pool(
      [
        {
          id: "wrong",
          url: "https://wrong.example",
          call: async () => { calls.push("wrong"); return "0x2"; },
        },
        {
          id: "no-id",
          url: "https://noid.example",
          supports: (m) => m !== "eth_chainId",
          call: async () => { calls.push("no-id"); return "0x1"; },
        },
        {
          id: "failing",
          url: "https://fail.example",
          call: async () => { calls.push("failing"); throw new Error("boom"); },
        },
        {
          id: "throttled",
          url: "https://throttled.example",
          budget: { rps: 0.001, burst: 1 },
          call: async () => { calls.push("throttled"); throw Object.assign(new Error("429"), { status: 429 }); },
        },
      ],
      { verifyIdentity: true, breaker: { threshold: 1, cooldown: 60_000 }, now: () => 0 },
    );

    // First warmup quarantines `wrong`, ejects `failing`, rate-limits `throttled`, skips `no-id`.
    await client.warmup();
    expect(calls).toEqual(["wrong", "failing", "throttled"]);

    // Second warmup skips all four (quarantined, unsupported, open breaker, out of budget / cooled down).
    await client.warmup();
    expect(calls).toEqual(["wrong", "failing", "throttled"]);
    client.close();

    // verifyIdentity: false -> no-op.
    const unverifiedOffCalls: string[] = [];
    const unverifiedOff = pool(
      [{ id: "a", url: "https://a.example", call: async () => { unverifiedOffCalls.push("a"); return "0x1"; } }],
      { verifyIdentity: false },
    );
    await unverifiedOff.warmup();
    expect(unverifiedOffCalls).toEqual([]);
    unverifiedOff.close();
  });

  test("passes options.now to Coalescer so deadline checks honor the injected clock when Date.now is frozen", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    let clock = 5_000;
    const first = deferred<string>();
    const second = deferred<string>();
    let count = 0;

    const client = pool(
      [{
        id: "a",
        url: "https://a.example",
        call: () => {
          count += 1;
          return count === 1 ? first.promise : second.promise;
        },
      }],
      { coalesce: true, timeout: 1_000, now: () => clock },
    );

    const a = client.request(READ);
    // Still before coalesceWait (1000 + 1000 = 2000ms) -> joins!
    clock = 6_000;
    const b = client.request(READ);
    await flushMicrotasks();
    expect(count).toBe(1);

    // Advance injected clock past coalesceWait while Date.now remains frozen at 1000 -> starts a new call!
    clock = 7_000;
    const c = client.request(READ);
    await flushMicrotasks();
    expect(count).toBe(2);

    first.resolve("0xfirst");
    second.resolve("0xsecond");
    await expect(Promise.all([a, b, c])).resolves.toEqual(["0xfirst", "0xfirst", "0xsecond"]);
    client.close();
  });
});

describe("Win #15: shared Coalescer between request() and requestBatch()", () => {
  test("coalesces concurrent request() and requestBatch() calls in both orders", async () => {
    const gate1 = deferred<string>();
    const gate2 = deferred<string>();
    let calls = 0;
    const events: RpcEvent[] = [];

    const client = pool(
      [{
        id: "a",
        url: "https://a.example",
        call: () => {
          calls += 1;
          return calls === 1 ? gate1.promise : gate2.promise;
        },
      }],
      { coalesce: true, onEvent: (event) => events.push(event) },
    );

    // Order 1: standalone request starts first, batch joins.
    const standalone = client.request(READ);
    const batch = client.requestBatch([READ, READ]);
    await flushMicrotasks();
    expect(calls).toBe(1);
    gate1.resolve("0x111");
    await expect(standalone).resolves.toBe("0x111");
    await expect(batch).resolves.toEqual([
      { status: "fulfilled", value: "0x111" },
      { status: "fulfilled", value: "0x111" },
    ]);
    expect(events.filter((e) => e.type === "coalesce")).toHaveLength(2);

    // Order 2: batch starts first, standalone request joins.
    const batch2 = client.requestBatch([CALL]);
    const standalone2 = client.request(CALL);
    await flushMicrotasks();
    expect(calls).toBe(2);
    gate2.resolve("0x222");
    await expect(batch2).resolves.toEqual([{ status: "fulfilled", value: "0x222" }]);
    await expect(standalone2).resolves.toBe("0x222");
    expect(events.filter((e) => e.type === "coalesce")).toHaveLength(3);

    client.close();
  });

  test("keeps barred endpoint differences distinct while coalescing identical barred sets", async () => {
    const gateA = deferred<string>();
    const gateB = deferred<string>();
    let callsA = 0;
    let callsB = 0;
    let callCount = 0;

    // Calls 1 & 2 allow only `a` (barred = {"b"}); call 3 allows only `b` (barred = {"a"}).
    const client = pool(
      [
        {
          id: "a",
          url: "https://a.example",
          supportsRequest: () => { callCount += 1; return callCount <= 2; },
          call: () => { callsA += 1; return gateA.promise; },
        },
        {
          id: "b",
          url: "https://b.example",
          supportsRequest: () => callCount > 2,
          call: () => { callsB += 1; return gateB.promise; },
        },
      ],
      { coalesce: true, routing: "best" },
    );

    const pending = client.requestBatch([READ, READ, READ]);
    await flushMicrotasks();
    expect(callsA).toBe(1);
    expect(callsB).toBe(1);
    gateA.resolve("0xa");
    gateB.resolve("0xb");
    await expect(pending).resolves.toEqual([
      { status: "fulfilled", value: "0xa" },
      { status: "fulfilled", value: "0xa" },
      { status: "fulfilled", value: "0xb" },
    ]);
    client.close();
  });
});

describe("Win #10a: selective blockHashProbeTop on ChainPolicy", () => {
  test("probes only top N healthy endpoints with eth_getBlockByNumber and remaining with probeMethod", async () => {
    let clock = 0;
    const seen = new Map<string, string[]>();
    const latencies: Record<string, number> = { a: 200, b: 150, c: 10, d: 20 };

    const makeEp = (id: string): PoolEndpointConfig => ({
      id,
      url: `https://${id}.example`,
      call: async ({ method }) => {
        const list = seen.get(id) ?? [];
        list.push(method);
        seen.set(id, list);
        clock += latencies[id] ?? 10;
        if (method === "eth_getBlockByNumber") return { number: "0x64", hash: HASH_A, parentHash: PARENT_A };
        if (method === "eth_blockNumber") return "0x64";
        return `0x${id}`;
      },
    });

    const policy = { ...evmPolicy(), blockHashProbe: true, blockHashProbeTop: 2 };
    const client = pool(
      [makeEp("a"), makeEp("b"), makeEp("c"), makeEp("d")],
      { now: () => clock, routing: "best", race: false },
      policy,
    );

    // Cold start: all scores equal -> top 2 in list order (`a`, `b`) get eth_getBlockByNumber; `c`, `d` get eth_blockNumber.
    await client.probe();
    expect(seen.get("a")).toEqual(["eth_getBlockByNumber"]);
    expect(seen.get("b")).toEqual(["eth_getBlockByNumber"]);
    expect(seen.get("c")).toEqual(["eth_blockNumber"]);
    expect(seen.get("d")).toEqual(["eth_blockNumber"]);

    // Seed latency samples so `c` (10ms) and `d` (20ms) outrank `a` (200ms) and `b` (150ms).
    client.restoreScores({
      version: 1,
      savedAt: clock,
      endpoints: {
        a: { "*": { ewma: 200, tail: 250, error: 0, n: 2 } },
        b: { "*": { ewma: 150, tail: 180, error: 0, n: 2 } },
        c: { "*": { ewma: 10, tail: 15, error: 0, n: 2 } },
        d: { "*": { ewma: 20, tail: 25, error: 0, n: 2 } },
      },
    });

    seen.clear();
    await client.probe();
    expect(seen.get("c")).toEqual(["eth_getBlockByNumber"]);
    expect(seen.get("d")).toEqual(["eth_getBlockByNumber"]);
    expect(seen.get("a")).toEqual(["eth_blockNumber"]);
    expect(seen.get("b")).toEqual(["eth_blockNumber"]);

    // When a top endpoint (`c`) is ejected, the next healthy endpoint (`b`) takes the block-hash probe slot.
    let failC = true;
    const ejectSeen = new Map<string, string[]>();
    const mk2 = (id: string): PoolEndpointConfig => ({
      id,
      url: `https://${id}.example`,
      call: async ({ method }) => {
        const list = ejectSeen.get(id) ?? [];
        list.push(method);
        ejectSeen.set(id, list);
        if (id === "c" && failC) throw new Error("c down");
        if (method === "eth_getBlockByNumber") return { number: "0x64", hash: HASH_A, parentHash: PARENT_A };
        return "0x64";
      },
    });
    const p2 = pool(
      [mk2("c"), mk2("a"), mk2("b")],
      { routing: "best", retryCount: 0, breaker: { threshold: 1, cooldown: 60_000 }, now: () => 0 },
      { ...evmPolicy(), blockHashProbe: true, blockHashProbeTop: 1 },
    );
    await expect(p2.request(READ)).rejects.toThrow("c down"); // ejects `c`
    failC = false;
    ejectSeen.clear();
    await p2.probe();
    expect(ejectSeen.get("c")).toBeUndefined();
    expect(ejectSeen.get("a")).toEqual(["eth_getBlockByNumber"]);
    expect(ejectSeen.get("b")).toEqual(["eth_blockNumber"]);
    p2.close();
    client.close();
  });

  test("handles blockHashProbeTop: 0 (including cache probeBest), skips invalid values, and fingerprints it", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const calls: string[] = [];
    const policy = { ...evmPolicy(), blockHashProbe: true, blockHashProbeTop: 0 };
    const client = pool(
      [{
        id: "a",
        url: "https://a.example",
        call: async ({ method }) => {
          calls.push(method);
          return method === "eth_blockNumber" ? "0x64" : "0x1";
        },
      }],
      { now: () => Date.now(), cache: { refreshInterval: 1_000 } },
      policy,
    );

    await client.probe();
    await client.request(CALL);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).not.toContain("eth_getBlockByNumber");
    expect(calls).toContain("eth_blockNumber");
    client.close();

    // Validation errors.
    const ep: PoolEndpointConfig = { id: "a", url: "https://a.example", call: async () => "0x1" };
    for (const invalid of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => pool([ep], {}, { ...evmPolicy(), blockHashProbe: true, blockHashProbeTop: invalid }))
        .toThrow("smart-rpc policy.blockHashProbeTop");
    }

    // Fingerprint includes blockHashProbeTop.
    const scope = createPoolScope();
    const first = pool([ep], { sharing: { scope, key: "bhp" } }, { ...evmPolicy(), blockHashProbe: true, blockHashProbeTop: 1 });
    expect(() =>
      pool([ep], { sharing: { scope, key: "bhp" } }, { ...evmPolicy(), blockHashProbe: true, blockHashProbeTop: 2 }),
    ).toThrow("already used by a pool with different");
    first.close();
    scope.close();
  });
});

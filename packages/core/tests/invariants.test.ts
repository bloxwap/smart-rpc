import { afterEach, describe, expect, test, vi } from "vitest";

import { Breaker, resolveBreaker, retryAfterMs } from "../src/breaker.js";
import { Budgets, resolveDefaultBudget } from "../src/budget.js";
import { blockCadence } from "../src/cadence.js";
import { coalesceKey, Coalescer } from "../src/coalesce.js";
import { BudgetExhaustedError, ChainMismatchError, TransportClosedError } from "../src/errors.js";
import { classifyRpcError, isRangeLimitError, shouldFailover } from "../src/evm-methods.js";
import { resolvePin } from "../src/pin.js";
import { createProviders } from "../src/providers.js";
import { raceCalls, resolveRace } from "../src/race.js";
import { createSmartRpc } from "../src/router.js";
import { categorizeRpcMethod } from "../src/scope.js";
import { validateRequestScope } from "../src/scope-common.js";
import { computeEndpointScore, defaultScoreConfig, emptyStat, inflation, observe, observeLiveness, serviceMs } from "../src/score.js";
import { Scoreboard } from "../src/scoreboard.js";
import { createPoolScope } from "../src/share.js";
import { backoffMs } from "../src/retry.js";
import { parseQuantity } from "../src/quantity.js";
import { WarmStart } from "../src/warmstart.js";
import { evmPolicy, pool } from "./helpers.js";

const HASH_A = `0x${"aa".repeat(32)}`;
const HASH_B = `0x${"bb".repeat(32)}`;
const PARENT = `0x${"cc".repeat(32)}`;

afterEach(() => {
  vi.useRealTimers();
});

describe("sharing fingerprints", () => {
  test("a repeated sharing key with a different endpoint url is rejected", () => {
    const scope = createPoolScope();
    const now = (): number => 0;
    const first = pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], {
      now,
      sharing: { scope, key: "app" },
    });
    expect(() => pool([{ id: "a", url: "https://b.example", call: async () => "0x1" }], {
      now,
      sharing: { scope, key: "app" },
    })).toThrow(/sharing key/);
    first.close();
    scope.close();
  });

  test("a repeated budgetKey with a different rps is rejected", () => {
    const scope = createPoolScope();
    const now = (): number => 0;
    const first = pool([{
      id: "limited",
      url: "https://limited.example",
      rps: 10,
      burst: 10,
      call: async () => "0x1",
    }], { now, sharing: { scope, key: "slow", budgetKey: "provider" } });
    expect(() => pool([{
      id: "limited",
      url: "https://limited.example",
      rps: 1,
      burst: 1,
      call: async () => "0x1",
    }], { now, sharing: { scope, key: "fast", budgetKey: "provider" } })).toThrow(/Conflicting request budgets/);
    first.close();
    scope.close();
  });

  test("a second acquire with a different now() is rejected", () => {
    const scope = createPoolScope();
    const first = pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], {
      now: () => 0,
      sharing: { scope, key: "app" },
    });
    expect(() => pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], {
      now: () => 1,
      sharing: { scope, key: "app" },
    })).toThrow(/now\(\)/);
    first.close();
    scope.close();
  });
});

describe("validated pool inputs", () => {
  test("retryCount rejects -1, 1.5, and NaN", () => {
    const endpoint = { id: "a", url: "https://a.example", call: async () => "0x1" };
    expect(() => pool([endpoint], { retryCount: -1 })).toThrow(/retryCount/);
    expect(() => pool([endpoint], { retryCount: 1.5 })).toThrow(/retryCount/);
    expect(() => pool([endpoint], { retryCount: Number.NaN })).toThrow(/retryCount/);
  });

  test("breaker rejects a non-positive cooldown that would hide a down endpoint", () => {
    const endpoint = { id: "a", url: "https://a.example", call: async () => "0x1" };
    expect(() => pool([endpoint], { breaker: { threshold: Number.NaN } })).toThrow(/threshold/);
    expect(() => pool([endpoint], { breaker: { cooldown: -1 } })).toThrow(/cooldown/);
    expect(() => pool([endpoint], { breaker: { maxCooldown: 0 } })).toThrow(/maxCooldown/);
    expect(() => pool([endpoint], { breaker: { threshold: 0 } })).toThrow(/threshold/);
    expect(() => pool([endpoint], { breaker: { cooldown: 120_000 } })).toThrow(/maxCooldown/);
  });

  test("a negative lagWeight is rejected", () => {
    const endpoint = { id: "a", url: "https://a.example", call: async () => "0x1" };
    expect(() => pool([endpoint], { score: { lagWeight: -1 } })).toThrow(/lagWeight/);
    expect(() => pool([endpoint], { score: { errorAlpha: -1 } })).toThrow(/errorAlpha/);
    expect(() => pool([endpoint], { score: { queueWeight: -1 } })).toThrow(/queueWeight/);
    expect(() => pool([endpoint], { score: { confidenceSamples: -1 } })).toThrow(/confidenceSamples/);
  });

  test("NaN maxUnitsPerSecond is rejected before a lying head can become the reference", () => {
    const endpoint = { id: "a", url: "https://a.example", call: async () => "0x1" };
    const policy = evmPolicy();
    policy.maxUnitsPerSecond = Number.NaN;
    expect(() => pool([endpoint], {}, policy)).toThrow(/maxUnitsPerSecond/);
    expect(() => pool([endpoint], { headLag: { maxLag: Number.NaN } })).toThrow(/maxLag/);
    expect(() => pool([endpoint], { headLag: { staleMs: -1 } })).toThrow(/staleMs/);
    expect(() => pool([endpoint], { headLag: { maxAhead: -1 } })).toThrow(/maxAhead/);
    const pinned = evmPolicy(1, { freshMs: -1 });
    expect(() => pool([endpoint], {}, pinned)).toThrow(/freshMs/);
  });

  test("timeout 3e9 and an infinite hedge delay are rejected", () => {
    const endpoint = { id: "a", url: "https://a.example", call: async () => "0x1" };
    expect(() => pool([endpoint], { timeout: 3e9 })).toThrow(/timeout/);
    expect(() => pool([endpoint], { hedge: { minDelay: Number.POSITIVE_INFINITY } })).toThrow(/minDelay/);
  });

  test("random() above 1 stays within the backoff cap", () => {
    expect(backoffMs(0, 2_000, () => 3)).toBeLessThanOrEqual(2_000);
    expect(backoffMs(0, 2_000, () => 3)).toBeGreaterThan(0);
    expect(backoffMs(0, 2_000, () => 1)).toBe(2_000);
  });
});

describe("clock, heads, and identity", () => {
  test("a NaN clock does not poison a burst of 1", async () => {
    vi.useFakeTimers();
    let now = Number.NaN;
    let calls = 0;
    const client = pool([{
      id: "a",
      url: "https://a.example",
      rps: 1,
      burst: 1,
      call: async () => {
        calls += 1;
        return "0x1";
      },
    }], { now: () => now });
    try {
      await expect(client.request({ method: "eth_chainId" })).resolves.toBe("0x1");
      expect(client.snapshot()[0]?.tokens).toBe(0);
      const exhausted = client.request({ method: "eth_chainId" });
      exhausted.catch(() => {});
      await vi.runAllTimersAsync();
      await expect(exhausted).rejects.toBeInstanceOf(BudgetExhaustedError);
      now = 1_000;
      await expect(client.request({ method: "eth_chainId" })).resolves.toBe("0x1");
      expect(calls).toBe(2);
    } finally {
      client.close();
      vi.useRealTimers();
    }
  });

  test("a negative or fractional head is ignored", async () => {
    let reported: unknown = -1;
    const policy = evmPolicy();
    policy.parseHead = (result: unknown) => typeof result === "number" ? result : parseQuantity(result);
    const client = pool([{
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => method === "eth_blockNumber" ? reported : "0x1",
    }], { headLag: { probeInterval: false } }, policy);
    await client.probe();
    expect(client.snapshot()[0]?.head).toBeNull();
    reported = 1.5;
    await client.probe();
    expect(client.snapshot()[0]?.head).toBeNull();
    reported = 10;
    await client.probe();
    expect(client.snapshot()[0]?.head).toBe(10);
    client.close();
  });

  test("a second eth_chainId that returns a different number quarantines the endpoint", async () => {
    let now = 0;
    let chain = "0x1";
    const client = pool([{
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => method === "eth_chainId" ? chain : "0x1",
    }], {
      now: () => now,
      verifyIdentity: true,
      headLag: { probeInterval: false },
      retryCount: 0,
      race: false,
    });
    await expect(client.request({ method: "eth_chainId" })).resolves.toBe("0x1");
    chain = "0x2";
    now = 300_000;
    await client.probe();
    await expect(client.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).rejects.toBeInstanceOf(ChainMismatchError);
    expect(client.snapshot()[0]?.quarantined).toBe(true);
    client.close();
  });

  test("a forward-only reorg invalidates cached state when the next block has a new parent", async () => {
    const blocks = [
      { number: "0x64", hash: HASH_A, parentHash: PARENT },
      { number: "0x65", hash: HASH_B, parentHash: `0x${"dd".repeat(32)}` },
    ];
    let blockIndex = 0;
    let reads = 0;
    const policy = evmPolicy();
    policy.blockHashProbe = true;
    const client = pool([{
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => {
        if (method === "eth_getBlockByNumber") return blocks[Math.min(blockIndex, blocks.length - 1)];
        if (method === "eth_getBalance") {
          reads += 1;
          return "0x1";
        }
        return "0x1";
      },
    }], {
      now: () => 0,
      cache: { refreshInterval: false, maxAgeMs: 60_000 },
      headLag: { probeInterval: false },
      race: false,
      retryCount: 0,
    }, policy);
    await client.probe();
    await client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] });
    await client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] });
    expect(reads).toBe(1);
    blockIndex = 1;
    await client.probe();
    await client.request({ method: "eth_getBalance", params: ["0xabc", "0x64"] });
    expect(reads).toBe(2);
    client.close();
  });
});

describe("coalesced cancellation", () => {
  test("an abort inside the coalesce listener does not keep the joiner waiting", async () => {
    let release: (value: string) => void = () => undefined;
    const gate = new Promise<string>((resolve) => { release = resolve; });
    const client = pool([{
      id: "a",
      url: "https://a.example",
      call: () => gate,
    }], { coalesce: true });
    const joiner = new AbortController();
    const stop = client.onEvent((event) => {
      if (event.type === "coalesce") joiner.abort();
    });
    const leader = client.request({ method: "eth_chainId", params: [] });
    const joined = client.request({ method: "eth_chainId", params: [], signal: joiner.signal });
    await expect(joined).rejects.toMatchObject({ name: "AbortError" });
    release("0x1");
    await expect(leader).resolves.toBe("0x1");
    stop();
    client.close();
  });
});

describe("power of two choices with a bad random source", () => {
  test("NaN random() still serves a healthy endpoint", async () => {
    const client = pool([
      { id: "a", url: "https://a.example", call: async () => "0x1" },
      { id: "b", url: "https://b.example", call: async () => "0x2" },
    ], { random: () => Number.NaN, routing: "p2c", retryCount: 0 });
    await expect(client.request({ method: "eth_chainId" })).resolves.toMatch(/^0x/);
    client.close();
  });
});

describe("fuzz regression: timer caps, callbacks, null configs, and finite math", () => {
  test("rejects saveInterval > MAX_TIMER_MS and clamps Coalescer timer without spin storms", async () => {
    const sb = new Scoreboard([{ id: "a", url: "https://a", weight: 1, index: 0, supports: () => true }], {
      perMethod: false, headLag: false, maxLag: 2, staleMs: 10_000, now: () => 0,
    });
    expect(() => new WarmStart(sb, {
      persistence: { load: () => undefined, save: () => undefined, saveInterval: 3_000_000_000 },
      endpoints: [{ id: "a", label: "a" }],
      latencyCapMs: 1_000,
      loadTimeoutMs: 1_000,
      now: () => 0,
      emit: () => undefined,
    })).toThrow(/saveInterval/);

    vi.useFakeTimers();
    let nowCalls = 0;
    const coalescer = new Coalescer(3_000_000_000, () => {
      nowCalls += 1;
      return 0;
    });
    let release!: (value: unknown) => void;
    const first = coalescer.request("k", undefined, () => new Promise((resolve) => { release = resolve; }), () => undefined);
    const second = coalescer.request("k", undefined, () => Promise.resolve("second"), () => undefined);
    await vi.advanceTimersByTimeAsync(25);
    release("ok");
    await expect(Promise.all([first, second])).resolves.toEqual(["ok", "ok"]);
    expect(nowCalls).toBeLessThanOrEqual(3);
  });

  test("validates endpoint.budget and handles null options/requests cleanly", async () => {
    expect(() => pool([{
      url: "https://a.example",
      budget: { rps: Number.NaN, burst: -10 },
      call: async () => "0x1",
    }], { headLag: false, verifyIdentity: false })).toThrow(/budget\.rps/);

    expect(resolveBreaker(null as unknown as boolean)).toEqual(resolveBreaker(undefined));
    expect(resolvePin(null as unknown as boolean)).toEqual(resolvePin(undefined));
    expect(resolveRace(null as unknown as boolean)).toBe(resolveRace(undefined));
    expect(() => validateRequestScope(null as unknown as [])).toThrow(/must be a category array or scope object/);

    const client = pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], {
      headLag: null as unknown as boolean,
      onDemand: true,
      cache: null as unknown as boolean,
      verifyIdentity: false,
    });
    try {
      expect(() => client.observeHead(null as unknown as { number: number })).not.toThrow();
      await expect(client.request(null as unknown as { method: string })).rejects.toThrow(/request must be an object/);
    } finally {
      client.close();
    }

    const router = createSmartRpc({
      transports: [{
        chainIds: ["eip155:1"],
        request: async () => "0x1",
        requestBatch: async (reqs) => reqs.map(() => ({ status: "fulfilled" as const, value: "0x1" })),
      }],
    });
    await expect(router.request(null as unknown as { chainId: string; method: string })).rejects.toThrow(/request must be an object/);
    const batch = await router.requestBatch([
      null as unknown as { chainId: string; method: string },
      { chainId: "eip155:1", method: "eth_blockNumber" },
    ]);
    expect(batch[0]?.status).toBe("rejected");
    expect(batch[1]).toEqual({ status: "fulfilled", value: "0x1" });
    const mixedBatch = await router.requestBatch([
      { chainId: "eip155:1", method: "eth_blockNumber" },
      null as unknown as { chainId: string; method: string },
    ]);
    expect(mixedBatch[0]).toEqual({ status: "fulfilled", value: "0x1" });
    expect(mixedBatch[1]?.status).toBe("rejected");
  });

  test("raceCalls settles cleanly when decisive() or failed() throws, and lease.setPriority isolates throwing listeners", async () => {
    const throwingDecisive = raceCalls(
      [
        { promise: Promise.reject(new Error("first")), cancel: () => undefined, cancelled: () => false },
        { promise: new Promise(() => undefined), cancel: () => undefined, cancelled: () => false },
      ],
      () => { throw new Error("decisive boom"); },
      () => undefined,
    );
    await expect(throwingDecisive.promise).rejects.toThrow("decisive boom");

    const throwingFailed = raceCalls(
      [{ promise: Promise.reject(new Error("only")), cancel: () => undefined, cancelled: () => false }],
      () => true,
      () => { throw new Error("failed boom"); },
    );
    await expect(throwingFailed.promise).rejects.toThrow("failed boom");

    const scope = createPoolScope();
    const shared = pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], {
      headLag: false,
      now: () => 0,
      sharing: { scope, key: "priority-isolation" },
    });
    let secondCalled = false;
    shared.onEvent(() => { throw new Error("listener boom"); });
    shared.onEvent(() => { secondCalled = true; });
    expect(() => shared.setPriority("high")).not.toThrow();
    expect(secondCalled).toBe(true);
    shared.close();
    scope.close();
  });

  test("guards score, retry, cadence, and breaker math against NaN and Infinity poisoning", () => {
    const stat = emptyStat();
    observe(stat, Number.NaN, true);
    expect(Number.isFinite(serviceMs(stat))).toBe(true);
    const stat2 = emptyStat();
    observeLiveness(stat2, false, Number.NaN);
    expect(Number.isFinite(stat2.tail)).toBe(true);
    expect(inflation(Number.NaN)).toBe(1);
    expect(Number.isFinite(computeEndpointScore(emptyStat(), undefined, false, 0, Number.NaN, Number.NaN, defaultScoreConfig))).toBe(true);

    expect(backoffMs(1024, 0, Math.random)).toBe(0);
    expect(backoffMs(1024, Number.NaN, Math.random)).toBe(0);
    expect(backoffMs(Number.NaN, 100, () => 1)).toBe(100);
    expect(() => blockCadence(1e-308)).toThrow(/too small/);

    expect(retryAfterMs({ headers: new Headers({ "retry-after": "9".repeat(400) }) })).toBe(Number.MAX_SAFE_INTEGER);
    expect(retryAfterMs({ headers: new Headers({ "retry-after": "Wed, 21 Oct 2030 07:28:00 GMT" }) }, Number.NaN)).toBe(0);

    let clock = 1_000;
    const br = new Breaker(resolveBreaker({}), () => clock);
    expect(br.failure("ep", Number.NaN)).toBeUndefined();
    expect(br.remaining("ep")).toBe(0);
    clock = Number.NaN;
    expect(br.failure("ep", 5_000)).toBeUndefined();

    // 0 * Infinity in computeEndpointScore clamps to Number.MAX_VALUE instead of NaN.
    const zeroStat = emptyStat();
    observe(zeroStat, 0, true);
    const hugeConfig = { ...defaultScoreConfig, queueWeight: 1e308, priorMs: 0 };
    expect(computeEndpointScore(zeroStat, undefined, false, 2, 1, 1, hugeConfig)).toBe(Number.MAX_VALUE);
  });

  test("fuzz regression: hostile errors, budget overflow, scope/provider validation, warmstart close race, and sharing fingerprints", async () => {
    // Non-object & hostile errors (throwing getters, Proxy traps, fake Headers, large AggregateError)
    expect(classifyRpcError(null as unknown as Error)).toBe("failure");
    expect(isRangeLimitError(null as unknown as Error)).toBe(false);
    expect(shouldFailover(null as unknown as Error)).toBe(true);

    const hostile = new Error("e");
    Object.defineProperty(hostile, "shortMessage", { get() { throw new Error("boom"); }, enumerable: true });
    Object.defineProperty(hostile, "cause", { get() { throw new Error("boom"); }, enumerable: true });
    expect(classifyRpcError(hostile)).toBe("failure");
    expect(retryAfterMs(hostile)).toBe(0);
    expect(retryAfterMs({ headers: Object.create(Headers.prototype) })).toBe(0);

    const bigAgg = Object.assign(new Error("agg"), {
      errors: [new Error("plain"), new Error("query returned more than 10000 results")],
    });
    expect(isRangeLimitError(bigAgg)).toBe(true);

    // Budget costByMethod validation and refillMs overflow clamping
    expect(() => resolveDefaultBudget({ rps: 1, costByMethod: null as unknown as Record<string, number> }))
      .toThrow(/costByMethod must be an object/);
    const budgets = new Budgets(() => 10_000);
    budgets.configure("tiny", { rps: 1e-305, burst: 1 });
    budgets.take("tiny", 1);
    budgets.rateLimited("tiny", 0);
    expect(budgets.refillMs(["tiny"], 1)).toBe(Number.MAX_SAFE_INTEGER);

    // Coalescer throwing toJSON degrades to unkeyable (undefined)
    expect(coalesceKey("eth_call", [{ toJSON() { throw new Error("boom"); } }])).toBeUndefined();

    // Providers, scope, and method categorization validation
    expect(() => createProviders(null as unknown as Record<string, never>)).toThrow(/must be an object/);
    expect(() => validateRequestScope({ allow: 123 as unknown as [] })).toThrow(/must be an array/);
    expect(() => validateRequestScope({ allowMethods: "eth_call" as unknown as [] })).toThrow(/array of strings/);
    expect(() => validateRequestScope({ denyMethods: [123 as unknown as string] })).toThrow(/array of strings/);
    expect(categorizeRpcMethod(null as unknown as string, "evm")).toBeUndefined();

    // Router & pool invalid request / batch inputs + lease null requests after setPriority
    const router = createSmartRpc({
      transports: [{ chainIds: ["eip155:1"], request: async () => "0x1" }],
    });
    await expect(router.requestBatch(null as unknown as [])).rejects.toThrow(/requires an array/);

    const scope = createPoolScope();
    const cyclic: Record<string, unknown> = { k: 1 };
    cyclic.self = cyclic;
    const protoOpt = JSON.parse('{"__proto__":{"a":1},"b":2}') as Record<string, unknown>;
    const lease = pool([{ id: "a", url: "https://a.example", call: async () => "0x1" }], {
      headLag: false,
      verifyIdentity: false,
      policy: { ...evmPolicy(), expectedIdentity: 1n, parseIdentity: () => 1n, probeParams: [cyclic, protoOpt] },
      sharing: { scope, key: "cyclic-fp" },
    });
    lease.setPriority("high");
    await expect(lease.request({ method: undefined as unknown as string })).rejects.toThrow(/method must be a string/);
    await expect(lease.request(null as unknown as { method: string })).rejects.toThrow(/request must be an object/);
    await expect(lease.requestBatch(null as unknown as [])).rejects.toThrow(/requires an array/);
    const leaseBatch = await lease.requestBatch([null as unknown as { method: string }, { method: "eth_blockNumber" }]);
    expect(leaseBatch[0]?.status).toBe("rejected");
    expect(leaseBatch[1]).toEqual({ status: "fulfilled", value: "0x1" });
    lease.close();
    scope.close();

    // Closing pool while async warmstart is pending rejects instead of executing on closed pool
    let releaseLoad!: (value: unknown) => void;
    let called = 0;
    const warmPool = pool([{ id: "a", url: "https://a.example", call: async () => { called += 1; return "0x1"; } }], {
      headLag: false,
      verifyIdentity: false,
      persist: {
        load: () => new Promise((resolve) => { releaseLoad = resolve; }),
        save: () => undefined,
      },
    });
    const inflight = warmPool.request({ method: "eth_blockNumber" });
    warmPool.close();
    releaseLoad(undefined);
    await expect(inflight).rejects.toBeInstanceOf(TransportClosedError);
    expect(called).toBe(0);

    // Async warmstart returning object with throwing getter reports load error without unhandled rejection
    const loadEvents: unknown[] = [];
    const sb = new Scoreboard([{ id: "a", url: "https://a", weight: 1, index: 0, supports: () => true }], {
      perMethod: false, headLag: false, maxLag: 2, staleMs: 10_000, now: () => 1_000,
    });
    const throwingSnapshot = Object.defineProperty({}, "version", { get() { throw new Error("getter boom"); }, enumerable: true });
    const warm = new WarmStart(sb, {
      persistence: { load: async () => throwingSnapshot, save: () => undefined },
      endpoints: [{ id: "a", label: "a" }],
      latencyCapMs: 1_000,
      loadTimeoutMs: 1_000,
      now: () => 1_000,
      emit: (event) => loadEvents.push(event),
    });
    await warm.touch();
    await Promise.resolve();
    expect(loadEvents).toEqual([expect.objectContaining({ type: "persist", operation: "load" })]);
    warm.close();
  });
});

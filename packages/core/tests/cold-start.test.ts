import { afterEach, describe, expect, test, vi } from "vitest";
import { createPoolScope } from "../src/share.js";
import { Scoreboard, type ScoreboardOptions } from "../src/scoreboard.js";
import type { PoolOptions } from "../src/types.js";
import { pool } from "./helpers.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const endpoints = ["ranked", "established", "backup"].map((id, index) => ({
  id, url: id, index, weight: index === 0 ? 0.15 : 1, supports: () => true,
}));
const noBar = new Set<string>();
function board(options: Partial<ScoreboardOptions> = {}) {
  return new Scoreboard(endpoints, {
    perMethod: true, headLag: false, maxLag: 2, staleMs: 30_000, now: () => 0,
    coldStart: "ordered", ...options,
  });
}
const pick = (scores: Scoreboard) => scores.pick("eth_call", noBar, "p2c", () => 0.99)?.id;

describe("ordered cold routing", () => {
  test("uses curated order before latency samples, then restores the original weights", () => {
    const scores = board();
    expect(pick(scores)).toBe("ranked");
    expect(scores.snapshot("eth_call").map((row) => row.weight)).toEqual([0.15, 1, 1]);
    scores.success("ranked", "eth_call", 100, true);
    expect(scores.pick("eth_call", noBar, "best", Math.random)?.id).toBe("established");
  });

  test("weighted routing retains the existing cold behavior", () => {
    expect(board({ coldStart: "weighted" }).pick("eth_call", noBar, "best", Math.random)?.id).toBe("established");
  });

  test("probes do not end cold routing, but a failed foreground attempt does", () => {
    const scores = board();
    scores.success("ranked", "eth_blockNumber", 100, false);
    expect(pick(scores)).toBe("ranked");
    scores.failure("ranked", "eth_call", 1000, true, 1000);
    expect(scores.snapshot("eth_call")[0]!.score).toBeGreaterThan(1000);
  });

  test("restored latency books take precedence, while empty books do not", () => {
    const scores = board();
    scores.seed("ranked", "*", { ewma: 0, tail: 0, error: 0, n: 0 }, 0);
    expect(pick(scores)).toBe("ranked");
    scores.seed("ranked", "*", { ewma: 100, tail: 100, error: 0, n: 2 }, 0);
    expect(scores.pick("eth_call", noBar, "best", Math.random)?.id).toBe("established");
  });

  test("ejection, budgets, exclusions, capabilities, and in-flight penalties still apply", () => {
    expect(pick(board({ ejected: (id) => id === "ranked" }))).toBe("established");
    expect(pick(board({ spent: (id) => id === "ranked" }))).toBe("established");
    const scores = board();
    expect(scores.pick("eth_call", new Set(["ranked"]), "best", Math.random)?.id).toBe("established");
    const end = scores.begin("ranked", 1000);
    expect(pick(scores)).toBe("established");
    end();
    expect(pick(scores)).toBe("ranked");
    const restricted = new Scoreboard(endpoints.map((entry) => ({ ...entry, supports: () => entry.id !== "ranked" })), {
      perMethod: true, headLag: false, maxLag: 2, staleMs: 30_000, now: () => 0, coldStart: "ordered",
    });
    expect(pick(restricted)).toBe("established");
  });

  test("a wrong-chain first candidate receives no user reads", async () => {
    const calls: string[] = [];
    const client = pool(endpoints.map((entry) => ({ ...entry, call: async ({ method }: { method: string }) => {
      calls.push(`${entry.id}:${method}`);
      return method === "eth_chainId" ? entry.id === "ranked" ? "0x2" : "0x1" : "0x10";
    } })), { coldStart: "ordered", verifyIdentity: true });
    try {
      await expect(client.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).resolves.toBe("0x10");
      expect(calls.filter((call) => call.startsWith("ranked:"))).toEqual(["ranked:eth_chainId"]);
      expect(client.snapshot().find((row) => row.id === "ranked")?.quarantined).toBe(true);
    } finally { client.close(); }
  });

  test("invalid modes and incompatible shared leases are rejected", () => {
    const nodes = [{ id: "node", url: "https://node.example", call: async () => "0x1" }];
    expect(() => pool(nodes, { coldStart: "invalid" as PoolOptions["coldStart"] })).toThrow(/coldStart/);
    const scope = createPoolScope();
    const first = pool(nodes, { coldStart: "ordered", sharing: { scope, key: "same" } });
    try {
      expect(() => pool(nodes, { coldStart: "weighted", sharing: { scope, key: "same" } })).toThrow(/incompatible|different|conflict/i);
    } finally { first.close(); scope.close(); }
  });
});

describe("parallel cold-start verification", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("escapes a stalled cold primary immediately via parallel backup verification", async () => {
    vi.useFakeTimers();
    const primaryChain = deferred<string>();
    const calls: string[] = [];
    const client = pool(
      [
        {
          id: "stalled",
          url: "https://stalled.example",
          call: async ({ method }) => {
            calls.push(`stalled:${method}`);
            if (method === "eth_chainId") return await primaryChain.promise;
            return "0xstalled";
          },
        },
        {
          id: "fast",
          url: "https://fast.example",
          call: async ({ method }) => {
            calls.push(`fast:${method}`);
            return method === "eth_chainId" ? "0x1" : "0xfast";
          },
        },
      ],
      { coldStart: "ordered", verifyIdentity: true, race: true, timeout: 2_000 },
    );

    const pending = client.request({ method: "eth_getBalance", params: ["0x1", "latest"] });
    await expect(pending).resolves.toBe("0xfast");
    expect(calls).toEqual(["stalled:eth_chainId", "fast:eth_chainId", "fast:eth_getBalance"]);

    // Late resolution of primary after backup already settled is safely ignored.
    primaryChain.resolve("0x1");
    await vi.advanceTimersByTimeAsync(0);
    client.close();
  });

  test("keeps waiting on primary if parallel backup fails, handles primary failure, caller abort, and budget limits", async () => {
    vi.useFakeTimers();
    const primaryGate = deferred<string>();
    const backupGate = deferred<string>();

    // 1) Backup fails while primary stalls, then primary fails too -> fails over cleanly to c.
    const c1 = pool(
      [
        { id: "a", url: "https://a.example", call: ({ method }) => (method === "eth_chainId" ? primaryGate.promise : Promise.resolve("0xa")) },
        { id: "b", url: "https://b.example", call: ({ method }) => (method === "eth_chainId" ? backupGate.promise : Promise.resolve("0xb")) },
        { id: "c", url: "https://c.example", call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xc") },
      ],
      { coldStart: "ordered", verifyIdentity: true, race: true, timeout: 2_000 },
    );
    const p1 = c1.request({ method: "eth_getBalance", params: ["0x1", "latest"] });
    await vi.advanceTimersByTimeAsync(0);
    backupGate.reject(new Error("b identity down"));
    await vi.advanceTimersByTimeAsync(0);
    primaryGate.reject(new Error("a identity down"));
    await expect(p1).resolves.toBe("0xc");
    c1.close();

    // 2) Caller aborts while both cold identity checks are pending.
    const stalled = deferred<string>();
    const backupLate = deferred<string>();
    const c2 = pool(
      [
        { id: "a", url: "https://a.example", call: () => stalled.promise },
        { id: "b", url: "https://b.example", call: () => backupLate.promise },
      ],
      { coldStart: "ordered", verifyIdentity: true, race: true, timeout: 2_000 },
    );
    const ac = new AbortController();
    const p2 = c2.request({ method: "eth_getBalance", params: ["0x1", "latest"], signal: ac.signal });
    await vi.advanceTimersByTimeAsync(0);
    ac.abort();
    await expect(p2).rejects.toMatchObject({ name: "AbortError" });
    backupLate.resolve("0x1");
    await vi.advanceTimersByTimeAsync(0);
    c2.close();

    // 3) Tight operationBudget (maxRequests: 1) skips cold backup.
    const c3 = pool(
      [
        { id: "a", url: "https://a.example", call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xa") },
        { id: "b", url: "https://b.example", call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xb") },
      ],
      { coldStart: "ordered", verifyIdentity: true, race: true, operationBudget: { maxRequests: 1 } },
    );
    await expect(c3.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).rejects.toThrow();
    c3.close();

    // 4) Primary fails while backup succeeds -> resolves on backup cleanly.
    const slowB = deferred<string>();
    const c4 = pool(
      [
        { id: "a", url: "https://a.example", call: async ({ method }) => { if (method === "eth_chainId") throw new Error("a down"); return "0xa"; } },
        { id: "b", url: "https://b.example", call: ({ method }) => (method === "eth_chainId" ? slowB.promise : Promise.resolve("0xb")) },
      ],
      { coldStart: "ordered", verifyIdentity: true, race: true, timeout: 2_000 },
    );
    const p4 = c4.request({ method: "eth_getBalance", params: ["0x1", "latest"] });
    await vi.advanceTimersByTimeAsync(0);
    slowB.resolve("0x1");
    await expect(p4).resolves.toBe("0xb");
    c4.close();

    // 5) Shared provider bucket without spare token skips cold backup.
    const c5 = pool(
      [
        {
          id: "a",
          url: "https://a.example",
          providerGroup: "shared",
          providerBudget: { rps: 0.001, burst: 2 },
          call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xa"),
        },
        {
          id: "b",
          url: "https://b.example",
          providerGroup: "shared",
          providerBudget: { rps: 0.001, burst: 2 },
          call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0xb"),
        },
      ],
      { coldStart: "ordered", verifyIdentity: true, race: true, timeout: 2_000, now: () => Date.now() },
    );
    await expect(c5.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).resolves.toBe("0xa");
    c5.close();
  });
});

describe("safe reads that start before the second identity arrives", () => {
  afterEach(() => vi.useRealTimers());

  const read = { method: "eth_getBalance", params: ["0x1", "latest"] };
  function setup(overrides: Partial<PoolOptions> = {}, burst = 3) {
    vi.useFakeTimers();
    const lead = deferred<string>();
    const identity = deferred<string>();
    const backup = deferred<string>();
    const calls: string[] = [];
    const client = pool([
      { id: "a", url: "a", call: async ({ method }) => {
        calls.push("a:" + method);
        return method === "eth_chainId" ? "0x1" : lead.promise;
      } },
      { id: "b", url: "b", rps: 1, burst, call: async ({ method }) => {
        calls.push("b:" + method);
        return method === "eth_chainId" ? identity.promise : backup.promise;
      } },
    ], { verifyIdentity: true, race: true, operationBudget: { maxRequests: 4 }, ...overrides });
    return { client, lead, identity, backup, calls };
  }

  test("the late rival wins without a second check and the original read still contributes a sample", async () => {
    const races: string[][] = [];
    const { client, lead, identity, backup, calls } = setup({
      onEvent: (event) => { if (event.type === "race") races.push(event.endpoints); },
    });
    const pending = client.request(read);
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toEqual(["a:eth_chainId", "b:eth_chainId", "a:eth_getBalance"]);
    identity.resolve("0x1");
    await vi.advanceTimersByTimeAsync(5);
    expect(calls.slice(3)).toEqual(["b:eth_getBalance"]);
    expect(races).toEqual([["a", "b"]]);
    backup.resolve("0x2");
    await expect(pending).resolves.toBe("0x2");
    expect(client.snapshot().every((row) => row.inflight === 0)).toBe(true);
    lead.resolve("0x3");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.scores().endpoints.a?.eth_getBalance?.n).toBe(1);
    client.close();
  });

  test("a failed late rival leaves the lead running", async () => {
    const { client, lead, identity, backup, calls } = setup();
    const pending = client.request(read);
    await vi.advanceTimersByTimeAsync(1);
    identity.resolve("0x1");
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.at(-1)).toBe("b:eth_getBalance");
    backup.reject(new Error("upstream disconnected"));
    await vi.advanceTimersByTimeAsync(1);
    lead.resolve("0x3");
    await expect(pending).resolves.toBe("0x3");
    client.close();
  });

  test.each([1, 2])("reserves the lead and charges background verification against a %i-call ceiling", async (maxRequests) => {
    vi.useFakeTimers();
    const lead = deferred<string>();
    const calls: string[] = [];
    const client = pool(["a", "b"].map((id) => ({
      id, url: id, weight: id === "b" ? 10 : 1,
      call: async ({ method }: { method: string }) => {
        calls.push(id + ":" + method);
        return method === "eth_chainId" ? "0x1" : lead.promise;
      },
    })), { race: true, verifyIdentity: true, operationBudget: { maxRequests } });
    await client.warmup({ maxEndpoints: 1 });
    calls.length = 0;
    const pending = client.request(read);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(maxRequests === 1 ? ["a:eth_getBalance"] : ["b:eth_chainId", "a:eth_getBalance"]);
    lead.resolve("0x3");
    await expect(pending).resolves.toBe("0x3");
    client.close();
  });

  test.each(["mismatch", "settled", "closed", "aborted", "last token", "write"])(
    "no late send after %s",
    async (scenario) => {
      const { client, lead, identity, calls } = setup({}, scenario === "last token" ? 2 : 3);
      const controller = new AbortController();
      const method = scenario === "write" ? "eth_sendTransaction" : read.method;
      const pending = client.request({ ...read, method, signal: controller.signal });
      await vi.advanceTimersByTimeAsync(1);
      if (scenario === "closed") client.close();
      if (scenario === "aborted") {
        controller.abort();
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      }
      if (scenario === "settled") {
        lead.resolve("0x3");
        await pending;
      }
      identity.resolve(scenario === "mismatch" ? "0x2" : "0x1");
      await vi.advanceTimersByTimeAsync(1);
      expect(calls).toEqual(["a:eth_chainId", "b:eth_chainId", "a:" + method]);
      lead.resolve("0x3");
      if (scenario !== "aborted") await expect(pending).resolves.toBe("0x3");
      client.close();
    },
  );

  test("a ready rival takes the slot even when another check is pending", async () => {
    vi.useFakeTimers();
    const lead = deferred<string>();
    const checking = deferred<string>();
    const calls: string[] = [];
    const client = pool(["a", "b", "c"].map((id) => ({
      id, url: id, weight: id === "c" ? 10 : 1,
      call: async ({ method }: { method: string }) => {
        calls.push(id + ":" + method);
        if (method === "eth_chainId") return id === "c" ? checking.promise : "0x1";
        return lead.promise;
      },
    })), { verifyIdentity: true, race: true });
    await client.warmup({ maxEndpoints: 2 });
    const pending = client.request(read);
    await vi.advanceTimersByTimeAsync(1);
    checking.resolve("0x1");
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.filter((call) => call.endsWith(read.method))).toEqual(["a:eth_getBalance", "b:eth_getBalance"]);
    lead.resolve("0x3");
    await pending;
    client.close();
  });

  test("the first check to finish takes the last slot without changing prior events", async () => {
    vi.useFakeTimers();
    const races: string[][] = [];
    const third = deferred<string>();
    const fourth = deferred<string>();
    const reads: string[] = [];
    const slow = deferred<string>();
    const client = pool(["a", "b", "c", "d"].map((id) => ({
      id, url: id, call: async ({ method }: { method: string }) => {
        if (method === "eth_chainId") return id === "c" ? third.promise : id === "d" ? fourth.promise : "0x1";
        reads.push(id);
        return slow.promise;
      },
    })), {
      verifyIdentity: true, race: { width: 3 },
      onEvent: (event) => { if (event.type === "race") races.push(event.endpoints); },
    });
    await client.warmup({ maxEndpoints: 2 });
    const result = client.request({ method: "eth_gasPrice" });
    await vi.advanceTimersByTimeAsync(1);
    fourth.resolve("0x1");
    await vi.advanceTimersByTimeAsync(1);
    third.resolve("0x1");
    await vi.advanceTimersByTimeAsync(1);
    expect(races).toEqual([["a", "b"], ["a", "b", "d"]]);
    expect(reads).toEqual(["a", "b", "d"]);
    slow.resolve("0x1");
    await expect(result).resolves.toBe("0x1");
    await vi.advanceTimersByTimeAsync(0);
    client.close();
  });
});

describe("warmup readiness", () => {
  afterEach(() => vi.useRealTimers());

  test("waits past a mismatch, then returns on a match without cancelling slower checks", async () => {
    vi.useFakeTimers();
    const match = deferred<string>();
    const slow = deferred<string>();
    const seen: string[] = [];
    const client = pool(["wrong", "match", "slow", "unused"].map((id) => ({
      id, url: id, call: async () => {
        seen.push(id);
        if (id === "match") return match.promise;
        if (id === "slow") return slow.promise;
        return "0x2";
      },
    })), { verifyIdentity: true });
    let ready = false;
    const warm = client.warmup({ waitFor: "first", maxEndpoints: 3 }).then(() => { ready = true; });
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toBe(false);
    expect(client.snapshot()[0]!.quarantined).toBe(true);
    match.resolve("0x1");
    await warm;
    await client.warmup({ waitFor: "first" });
    expect(seen).toEqual(["wrong", "match", "slow"]);
    slow.resolve("0x2");
    await vi.advanceTimersByTimeAsync(1);
    expect(client.snapshot()[2]!.quarantined).toBe(true);
    client.close();
  });

  test("joins a pending check that spent the last token and stays best effort if none succeed", async () => {
    vi.useFakeTimers();
    const check = deferred<string>();
    const call = vi.fn(() => check.promise);
    const client = pool([{ url: "a", call, rps: 1, burst: 1 }], { verifyIdentity: true });
    const all = client.warmup();
    let finished = false;
    const first = client.warmup({ waitFor: "first" }).then(() => { finished = true; });
    await vi.advanceTimersByTimeAsync(1);
    expect(finished).toBe(false);
    check.reject(new Error("offline"));
    await Promise.all([all, first]);
    expect(call).toHaveBeenCalledTimes(1);
    await expect(client.warmup({ waitFor: "first", maxEndpoints: 0 })).resolves.toBeUndefined();
    await expect(client.warmup({ waitFor: "any" as "all" })).rejects.toThrow(/waitFor/);
    client.close();
  });
});

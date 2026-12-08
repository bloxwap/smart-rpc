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

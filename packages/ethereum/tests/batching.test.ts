import { describe, expect, test } from "vitest";
import { createPoolScope, createProviders } from "@smart-rpc/core";
import { connectViem, createWebSocketPool, ethereum } from "../src/index.js";

type Wire = { id: number; method: string };
const responseFor = (body: Wire[], failGas = false): Response => Response.json(body.map((item) => ({
  jsonrpc: "2.0", id: item.id,
  ...(failGas && item.method === "eth_gasPrice" ? { error: { code: -32602, message: "invalid gas fixture" } } : { result: "0x10" }),
})));

describe("viem wire batching with separate caller cancellation", () => {
  test("sends two core requests in one wire batch and retains each partial result", async () => {
    const batches: number[] = [];
    const pool = ethereum({
      endpoints: [{ url: "https://batch-core.example", capabilities: { batch: true, maxBatchSize: 2 } }],
      batch: { batchSize: 2, wait: 1 }, verifyIdentity: false, headLag: false, race: false, cache: false,
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Wire[];
        batches.push(body.length);
        return responseFor(body, true);
      },
    });
    try {
      const results = await Promise.allSettled([pool.request({ method: "eth_blockNumber" }), pool.request({ method: "eth_gasPrice" })]);
      expect(batches).toEqual([2]);
      expect(results[0]).toEqual({ status: "fulfilled", value: "0x10" });
      expect(results[1]?.status).toBe("rejected");
    } finally { pool.close(); }
  });

  test("batches configured safeMethods extensions alongside core read methods", async () => {
    const batches: string[][] = [];
    const pool = ethereum({
      endpoints: [{ url: "https://batch-ext.example", capabilities: { batch: true, maxBatchSize: 2 } }],
      safeMethods: ["eth_bigBlockGasPrice"],
      batch: { batchSize: 2, wait: 1 }, verifyIdentity: false, headLag: false, race: false, cache: false,
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Wire[];
        batches.push(body.map((item) => item.method));
        return responseFor(body);
      },
    });
    try {
      await Promise.all([pool.request({ method: "eth_bigBlockGasPrice" }), pool.request({ method: "eth_gasPrice" })]);
      expect(batches).toEqual([["eth_bigBlockGasPrice", "eth_gasPrice"]]);
    } finally { pool.close(); }
  });

  test("keeps a sibling alive when one participant cancels after HTTP dispatch", async () => {
    let sent!: () => void;
    const started = new Promise<void>((resolve) => { sent = resolve; });
    let finish!: () => void;
    let upstreamAborted = false;
    let batchSize = 0;
    const connection = connectViem("https://independent-batch.example", {
      timeout: 1_000, batch: { batchSize: 2, wait: 1 },
      fetchFn: async (_input, init) => new Promise<Response>((resolve, reject) => {
        const body = JSON.parse(String(init?.body)) as Wire[];
        batchSize = body.length;
        init?.signal?.addEventListener("abort", () => { upstreamAborted = true; reject(init.signal?.reason); }, { once: true });
        finish = () => resolve(responseFor(body));
        sent();
      }),
    });
    const first = new AbortController();
    const second = new AbortController();
    try {
      const cancelled = connection.call({ method: "eth_blockNumber" }, { signal: first.signal });
      const rejected = expect(cancelled).rejects.toThrow();
      const surviving = connection.call({ method: "eth_gasPrice" }, { signal: second.signal });
      await started;
      expect(batchSize).toBe(2);
      first.abort();
      await rejected;
      expect(upstreamAborted).toBe(false);
      finish();
      await expect(surviving).resolves.toBe("0x10");
    } finally { connection.close(); }
  });

  test("aborts shared HTTP work when all participants cancel", async () => {
    let sent!: () => void;
    const started = new Promise<void>((resolve) => { sent = resolve; });
    let upstreamAborted = false;
    const connection = connectViem("https://abort-batch.example", {
      timeout: 1_000, batch: { wait: 1 },
      fetchFn: async (_input, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => { upstreamAborted = true; reject(init.signal?.reason); }, { once: true });
        sent();
      }),
    });
    const first = new AbortController();
    const second = new AbortController();
    try {
      const outcomes = Promise.allSettled([
        connection.call({ method: "eth_blockNumber" }, { signal: first.signal }),
        connection.call({ method: "eth_gasPrice" }, { signal: second.signal }),
      ]);
      await started;
      first.abort();
      expect(upstreamAborted).toBe(false);
      second.abort();
      expect(upstreamAborted).toBe(true);
      expect((await outcomes).every((result) => result.status === "rejected")).toBe(true);
    } finally { connection.close(); }
  });

  test("does not share a same-URL batch across different credential connections", async () => {
    const calls: { token: string | null; size: number }[] = [];
    const fetchFn = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as Wire[];
      calls.push({ token: new Headers(init?.headers).get("authorization"), size: body.length });
      return responseFor(body);
    };
    const first = connectViem("https://credentials.example", { timeout: 1_000, batch: true, headers: { authorization: "first" }, fetchFn });
    const second = connectViem("https://credentials.example", { timeout: 1_000, batch: true, headers: { authorization: "second" }, fetchFn });
    try {
      await Promise.all([first.call({ method: "eth_blockNumber" }), second.call({ method: "eth_gasPrice" })]);
      expect(calls).toEqual([{ token: "first", size: 1 }, { token: "second", size: 1 }]);
    } finally { first.close(); second.close(); }
  });

  test("preserves the provider batch ceiling", async () => {
    const sizes: number[] = [];
    const connection = connectViem("https://ceiling.example", {
      timeout: 1_000, batch: { batchSize: 2, wait: 1 },
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Wire[];
        sizes.push(body.length);
        return responseFor(body);
      },
    });
    try {
      await Promise.all(["eth_blockNumber", "eth_gasPrice", "eth_chainId"].map((method) => connection.call({ method })));
      expect(sizes).toEqual([2, 1]);
    } finally { connection.close(); }
  });

  test.each(["window", "size"] as const)("does not couple cancellation across a batch %s boundary", async (boundary) => {
    let sentA!: () => void;
    const startedA = new Promise<void>((resolve) => { sentA = resolve; });
    let sentB!: () => void;
    const startedB = new Promise<void>((resolve) => { sentB = resolve; });
    const dispatched = new Map<string, { signal: AbortSignal; body: Wire[]; finish: () => void }>();
    const connection = connectViem(`https://boundary-${boundary}.example`, {
      timeout: 1_000, batch: { batchSize: boundary === "size" ? 2 : 10, wait: 1 },
      fetchFn: async (_input, init) => new Promise<Response>((resolve, reject) => {
        const body = JSON.parse(String(init?.body)) as Wire[];
        const key = body.some((item) => item.method === "eth_chainId") ? "B" : "A";
        const signal = init!.signal!;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        dispatched.set(key, { signal, body, finish: () => resolve(responseFor(body)) });
        if (key === "A") sentA(); else sentB();
      }),
    });
    const first = new AbortController();
    const second = new AbortController();
    try {
      const batchA = Promise.allSettled([
        connection.call({ method: "eth_blockNumber" }, { signal: first.signal }),
        connection.call({ method: "eth_gasPrice" }, { signal: second.signal }),
      ]);
      if (boundary === "window") await startedA;
      const batchB = connection.call({ method: "eth_chainId" });
      await Promise.all([startedA, startedB]);
      expect(dispatched.get("A")?.body).toHaveLength(2);
      expect(dispatched.get("B")?.body).toHaveLength(1);
      first.abort();
      expect(dispatched.get("A")?.signal.aborted).toBe(false);
      second.abort();
      expect(dispatched.get("A")?.signal.aborted).toBe(true);
      expect(dispatched.get("B")?.signal.aborted).toBe(false);
      expect((await batchA).every((result) => result.status === "rejected")).toBe(true);
      dispatched.get("B")!.finish();
      await expect(batchB).resolves.toBe("0x10");
    } finally { connection.close(); }
  });

  test("closing a connection aborts every outstanding batch window", async () => {
    const signals: AbortSignal[] = [];
    const starts: (() => void)[] = [];
    const ready = [0, 1].map(() => new Promise<void>((resolve) => starts.push(resolve)));
    const connection = connectViem("https://close-batches.example", {
      timeout: 1_000, batch: { batchSize: 1, wait: 1 },
      fetchFn: async (_input, init) => new Promise<Response>((_resolve, reject) => {
        const signal = init!.signal!;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        starts[signals.length - 1]!();
      }),
    });
    const results = Promise.allSettled([connection.call({ method: "eth_blockNumber" }), connection.call({ method: "eth_gasPrice" })]);
    await Promise.all(ready);
    connection.close();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect((await results).every((result) => result.status === "rejected")).toBe(true);
  });
});

describe('ethereum() batch: "auto" preset, blockHashProbeTop, crossChainBudget, and WS export', () => {
  test.each([
    { name: "uncapped batch: true defaults ceiling to 10", capabilities: { batch: true }, count: 11, expected: [10, 1] },
    { name: "small maxBatchSize clamps below 10", capabilities: { batch: true, maxBatchSize: 2 }, count: 3, expected: [2, 1] },
    { name: "large maxBatchSize clamps at 10", capabilities: { batch: true, maxBatchSize: 25 }, count: 11, expected: [10, 1] },
  ])('batch: "auto" $name', async ({ capabilities, count, expected }) => {
    const batches: number[] = [];
    const pool = ethereum({
      endpoints: [{ url: `https://auto-${count}.example`, capabilities }],
      batch: "auto", verifyIdentity: false, headLag: false, race: false, cache: false, coalesce: false,
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as Wire[];
        expect(Array.isArray(body)).toBe(true);
        batches.push(body.length);
        return responseFor(body);
      },
    });
    try {
      const results = await Promise.all(
        Array.from({ length: count }, (_, i) => pool.request({ method: "eth_getBalance", params: [`0x${i.toString(16)}`, "latest"] })),
      );
      expect(results).toHaveLength(count);
      expect(batches).toEqual(expected);
    } finally { pool.close(); }
  });

  test.each([
    { name: "omitted capabilities", capabilities: undefined },
    { name: "capabilities without batch: true", capabilities: { archive: true } },
    { name: "capabilities with batch: false", capabilities: { batch: false } },
  ])('batch: "auto" disables wire batching for $name', async ({ capabilities }) => {
    const isArrayPayload: boolean[] = [];
    const pool = ethereum({
      endpoints: [{ url: "https://no-auto-batch.example", capabilities }],
      batch: "auto", verifyIdentity: false, headLag: false, race: false, cache: false, coalesce: false,
      fetchFn: async (_input, init) => {
        const parsed = JSON.parse(String(init?.body)) as Wire | Wire[];
        isArrayPayload.push(Array.isArray(parsed));
        if (Array.isArray(parsed)) return responseFor(parsed);
        return Response.json({ jsonrpc: "2.0", id: parsed.id, result: "0x10" });
      },
    });
    try {
      await Promise.all([
        pool.request({ method: "eth_blockNumber" }),
        pool.request({ method: "eth_gasPrice" }),
      ]);
      expect(isArrayPayload).toEqual([false, false]);
    } finally { pool.close(); }
  });

  test("passes blockHashProbeTop through EthereumOptions to policy.blockHashProbeTop", async () => {
    const seen = new Map<string, string[]>();
    const hash = `0x${"aa".repeat(32)}`;
    const parentHash = `0x${"bb".repeat(32)}`;
    const pool = ethereum({
      endpoints: ["https://ep-a.example", "https://ep-b.example", "https://ep-c.example"],
      blockHashProbe: true,
      blockHashProbeTop: 2,
      verifyIdentity: false,
      headLag: { probeInterval: false },
      race: false,
      cache: false,
      fetchFn: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const body = JSON.parse(String(init?.body)) as Wire;
        const list = seen.get(url) ?? [];
        list.push(body.method);
        seen.set(url, list);
        const result = body.method === "eth_getBlockByNumber"
          ? { number: "0x64", hash, parentHash }
          : "0x64";
        return Response.json({ jsonrpc: "2.0", id: body.id, result });
      },
    });
    try {
      await pool.probe();
      expect(seen.get("https://ep-a.example/")).toEqual(["eth_getBlockByNumber"]);
      expect(seen.get("https://ep-b.example/")).toEqual(["eth_getBlockByNumber"]);
      expect(seen.get("https://ep-c.example/")).toEqual(["eth_blockNumber"]);
    } finally { pool.close(); }
  });

  test("propagates crossChainBudget from EthereumEndpointConfig and providers into shared pools", async () => {
    const scope = createPoolScope();
    const now = (): number => 0;
    const okFetch = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as Wire;
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
    };
    const providerBudget = { rps: 1, burst: 2 };
    const ethExplicit = ethereum({
      chainId: 1,
      endpoints: [{
        url: "https://shared-acct-1.example",
        providerGroup: "acct",
        providerBudget,
        crossChainBudget: true,
      }],
      verifyIdentity: false, headLag: false, race: false, cache: false, coalesce: false,
      now, fetchFn: okFetch, sharing: { scope, key: "explicit-xchain" },
    });
    const opExplicit = ethereum({
      chainId: 10,
      endpoints: [{
        url: "https://shared-acct-10.example",
        providerGroup: "acct",
        providerBudget,
        crossChainBudget: true,
      }],
      verifyIdentity: false, headLag: false, race: false, cache: false, coalesce: false,
      now, fetchFn: okFetch, sharing: { scope, key: "explicit-xchain" },
    });

    const providers = createProviders({
      alchemy: { key: "secret-key", providerBudget: { rps: 1, burst: 3 } },
      includePublicDefaults: false,
    });
    const ethKeyed = ethereum({
      chainId: 1, providers,
      verifyIdentity: false, headLag: false, race: false, cache: false, coalesce: false,
      now, fetchFn: okFetch, sharing: { scope, key: "keyed-xchain" },
    });
    const opKeyed = ethereum({
      chainId: 10, providers,
      verifyIdentity: false, headLag: false, race: false, cache: false, coalesce: false,
      now, fetchFn: okFetch, sharing: { scope, key: "keyed-xchain" },
    });

    try {
      await ethExplicit.request({ method: "eth_blockNumber" });
      expect(ethExplicit.snapshot()[0]?.tokens).toBe(1);
      expect(opExplicit.snapshot()[0]?.tokens).toBe(1);

      await ethKeyed.request({ method: "eth_blockNumber" });
      expect(ethKeyed.snapshot()[0]?.tokens).toBe(2);
      expect(opKeyed.snapshot()[0]?.tokens).toBe(2);
    } finally {
      ethExplicit.close();
      opExplicit.close();
      ethKeyed.close();
      opKeyed.close();
      scope.close();
    }
  });

  test("exports createWebSocketPool from @smart-rpc/ethereum", () => {
    expect(createWebSocketPool).toBeTypeOf("function");
    expect(() => createWebSocketPool({ endpoints: [], expectedChainId: 1 })).toThrow(/at least one WebSocket endpoint/);
  });
});

describe("cold HTTP head probes", () => {
  const endpoint = { url: "https://probe.example", capabilities: { batch: true, maxBatchSize: 2 } };

  test.each([false, true])("one POST verifies and observes the public head, blockHashProbe=%s", async (blockHashProbe) => {
    const sent: string[][] = [];
    const pool = ethereum({
      endpoints: [{ ...endpoint, rps: 1, burst: 3 }], batch: "auto", blockHashProbe, now: () => 0,
      fetchFn: async (_url, init) => {
        const entries = JSON.parse(String(init?.body)) as Wire[];
        sent.push(entries.map((item) => item.method));
        return Response.json(entries.reverse().map(({ method, id }) => ({
          id, jsonrpc: "2.0", result: method === "eth_chainId" ? "0x1" : blockHashProbe ? { number: "0x42" } : "0x42",
        })));
      },
    });
    try {
      await pool.probe();
      expect(pool.snapshot()[0]).toMatchObject({ head: 66, tokens: 1, quarantined: false });
      await expect(pool.request({ method: "eth_blockNumber" })).resolves.toBe("0x42");
      expect(sent).toEqual([["eth_chainId", blockHashProbe ? "eth_getBlockByNumber" : "eth_blockNumber"]]);
    } finally { pool.close(); }
  });

  test.each(["wrong chain", "missing identity", "head error", "rate limit"])(
    "never trusts an unverified head or double-counts a failed batch (%s)",
    async (failure) => {
      const events: string[] = [];
      const pool = ethereum({
        endpoints: [endpoint], batch: true, onEvent: (event) => events.push(event.type),
        fetchFn: async (_url, init) => {
          const entries = JSON.parse(String(init?.body)) as Wire[];
          if (failure === "rate limit") return new Response("limited", { status: 429 });
          return Response.json(entries.flatMap(({ id, method }): object[] => {
            if (method === "eth_chainId") return failure === "missing identity" ? [] : [
              { id, jsonrpc: "2.0", result: failure === "wrong chain" ? "0x2" : "0x1" },
            ];
            if (failure === "head error") return [{ id, jsonrpc: "2.0", error: { code: -32000, message: "offline" } }];
            return [{ id, jsonrpc: "2.0", result: "0xdead" }];
          }));
        },
      });
      try {
        await pool.probe();
        expect(pool.snapshot()[0]).toMatchObject({ head: null, quarantined: failure === "wrong chain" });
        expect(events).not.toContain("head");
        expect(events).not.toContain("success");
        expect(events.filter((type) => type === "error" || type === "quarantine")).toHaveLength(1);
        if (failure === "rate limit") expect(events.filter((type) => type === "throttle")).toHaveLength(1);
      } finally { pool.close(); }
    },
  );

  test.each(["burst", "maxBatchSize", "nonIdempotent", "foreground"])(
    "keeps separate requests for %s",
    async (scenario) => {
      const requests: string[][] = [];
      const pool = ethereum({
        endpoints: [{
          ...endpoint, rps: 1, burst: scenario === "burst" ? 1 : 3,
          capabilities: { batch: true, maxBatchSize: scenario === "maxBatchSize" ? 1 : 2 },
        }],
        batch: "auto", now: () => 0,
        nonIdempotentMethods: scenario === "nonIdempotent" ? ["eth_blockNumber"] : [],
        fetchFn: async (_url, init) => {
          const raw = JSON.parse(String(init?.body)) as Wire | Wire[];
          const entries = Array.isArray(raw) ? raw : [raw];
          requests.push(entries.map(({ method }) => method));
          const replies = entries.map(({ id }) => ({ id, jsonrpc: "2.0", result: "0x1" }));
          return Response.json(Array.isArray(raw) ? replies : replies[0]);
        },
      });
      try {
        if (scenario === "foreground") await pool.request({ method: "eth_getBalance", params: ["0x1", "latest"] });
        else await pool.probe();
        expect(requests).toEqual(scenario === "burst" ? [["eth_chainId"]] :
          [["eth_chainId"], [scenario === "foreground" ? "eth_getBalance" : "eth_blockNumber"]]);
      } finally { pool.close(); }
    },
  );
});

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { webSocket } = vi.hoisted(() => ({
  webSocket: vi.fn(),
}));

vi.mock("viem", async () => {
  const actual = await vi.importActual<typeof import("viem")>("viem");
  return {
    ...actual,
    webSocket: (...args: unknown[]) => webSocket(...args),
  };
});

import { AllEndpointsFailedError, type RpcPool, type RpcRequest } from "@smart-rpc/core";

import { supportsEvmRequest } from "../src/capabilities.js";
import { attachRetryAfter, redactError } from "../src/http-client.js";
import { requestLogs } from "../src/logs.js";
import { connectViem, type ViemConnection } from "../src/viem.js";
import { createWebSocketPool } from "../src/ws-pool.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  webSocket.mockReset();
  webSocket.mockImplementation(() => () => ({ request: vi.fn(async () => "0x1") }));
});

describe("native HTTP client edge cases", () => {
  test("rejects pre-aborted single call, standalone single timeout, standalone batch timeout, and missing result", async () => {
    const fetchFn = vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1 }));
    const conn = connectViem("https://edge.example", { timeout: 500, fetchFn });
    const ac = new AbortController();
    ac.abort(new Error("pre-aborted"));
    await expect(conn.call({ method: "eth_blockNumber" }, { signal: ac.signal })).rejects.toThrow("pre-aborted");
    expect(fetchFn).not.toHaveBeenCalled();

    // Missing result on HTTP 200
    await expect(conn.call({ method: "eth_blockNumber" })).rejects.toThrow("missing result");
    conn.close();
    // Idempotent second close and subscribe after close
    conn.close();
    await expect(conn.subscribe({ params: ["newHeads"], onData: () => undefined })).rejects.toThrow("Connection is closed.");

    // Standalone single timeout & batch timeout
    vi.useFakeTimers();
    const hangFetch = (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    const singleTimeout = connectViem("https://single-to.example", { timeout: 25, fetchFn: hangFetch });
    const pSingle = singleTimeout.call({ method: "eth_blockNumber" }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30);
    expect(await pSingle).toMatchObject({ name: "TimeoutError" });
    singleTimeout.close();

    const batchTimeout = connectViem("https://batch-to.example", {
      timeout: 25,
      batch: { batchSize: 1, wait: 1 },
      fetchFn: hangFetch,
    });
    const pBatch = batchTimeout.call({ method: "eth_blockNumber" }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(30);
    expect(await pBatch).toMatchObject({ name: "TimeoutError" });
    batchTimeout.close();
  });

  test("handles batch HTTP failures, single-object batch errors, invalid batch payloads, out-of-order/string IDs, missing items, and pre-flush aborts/close", async () => {
    // 1. Batch non-2xx with JSON-RPC error object AND non-2xx with plain text
    for (const resp of [
      () => new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "limit" } }), { status: 429 }),
      () => new Response("", { status: 503 }),
      () => Response.json({ jsonrpc: "2.0", id: null, error: { message: "batch disabled" } }),
      () => Response.json({ unexpected: true }),
      () => Response.json("not-an-array"),
    ]) {
      const conn = connectViem("https://batch-err.example", {
        timeout: 0,
        batch: { batchSize: 1, wait: 0 },
        fetchFn: async () => resp(),
      });
      await expect(conn.call({ method: "eth_blockNumber" })).rejects.toThrow();
      conn.close();
    }

    // 2. Out-of-order array with string IDs, non-record element, non-numeric id, missing item, missing result, non-object error
    const outOfOrder = connectViem("https://ooo.example", {
      timeout: 500,
      batch: { batchSize: 4, wait: 5 },
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number }[];
        return Response.json([
          "garbage-entry",
          { jsonrpc: "2.0", id: null, result: "ignored" },
          { jsonrpc: "2.0", id: String(body[1]!.id), result: "0xsecond" },
          { jsonrpc: "2.0", id: body[0]!.id, error: "non-object-error" },
          { jsonrpc: "2.0", id: body[2]!.id },
          // body[3] intentionally omitted!
        ]);
      },
    });
    const outcomes = await Promise.allSettled([
      outOfOrder.call({ method: "eth_blockNumber" }),
      outOfOrder.call({ method: "eth_gasPrice" }),
      outOfOrder.call({ method: "eth_chainId" }),
      outOfOrder.call({ method: "eth_syncing" }),
    ]);
    expect(outcomes[0]).toMatchObject({ status: "rejected", reason: { message: "JSON-RPC request failed." } });
    expect(outcomes[1]).toEqual({ status: "fulfilled", value: "0xsecond" });
    expect(outcomes[2]).toMatchObject({ status: "rejected", reason: { message: "Invalid JSON-RPC response: missing result." } });
    expect(outcomes[3]).toMatchObject({ status: "rejected", reason: { message: "Batch JSON-RPC response missing item." } });
    outOfOrder.close();

    // 2b. Equal-length reversed array hits the in-order mismatch break
    const reversed = connectViem("https://rev.example", {
      timeout: 500,
      batch: { batchSize: 2, wait: 5 },
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number }[];
        return Response.json([
          { jsonrpc: "2.0", id: body[1]!.id, result: "0xb" },
          { jsonrpc: "2.0", id: body[0]!.id, result: "0xa" },
        ]);
      },
    });
    expect(await Promise.all([reversed.call({ method: "eth_blockNumber" }), reversed.call({ method: "eth_gasPrice" })]))
      .toEqual(["0xa", "0xb"]);
    reversed.close();

    // 3. Aborting ALL batched callers before wait timer fires cancels timer and sends 0 HTTP requests
    vi.useFakeTimers();
    const fetchNone = vi.fn(async () => Response.json([]));
    const preAbortConn = connectViem("https://preabort.example", {
      timeout: 500,
      batch: { batchSize: 5, wait: 50 },
      fetchFn: fetchNone,
    });
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const r1 = preAbortConn.call({ method: "eth_blockNumber" }, { signal: ac1.signal }).catch((e: unknown) => e);
    const r2 = preAbortConn.call({ method: "eth_gasPrice" }, { signal: ac2.signal }).catch((e: unknown) => e);
    ac1.abort(new Error("abort1"));
    ac2.abort(new Error("abort2"));
    await vi.advanceTimersByTimeAsync(100);
    expect((await r1) as Error).toMatchObject({ message: "abort1" });
    expect((await r2) as Error).toMatchObject({ message: "abort2" });
    expect(fetchNone).not.toHaveBeenCalled();
    preAbortConn.close();

    // 4. Closing connection while batch timer is pending cancels timer and rejects callers with signal attached
    const closePending = connectViem("https://closepend.example", {
      timeout: 500,
      batch: { batchSize: 5, wait: 50 },
      fetchFn: fetchNone,
    });
    const ac3 = new AbortController();
    const r3 = closePending.call({ method: "eth_blockNumber" }, { signal: ac3.signal }).catch((e: unknown) => e);
    closePending.close();
    expect((await r3) as Error).toMatchObject({ message: "Connection is closed." });
    expect(fetchNone).not.toHaveBeenCalled();
  });

  test("supports Basic auth URLs, preserves explicit authorization header, and handles attachRetryAfter/redactError helpers", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as { id: number };
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
    };

    const autoAuth = connectViem("https://alice:s3cr3t@auth.example/rpc", { timeout: 500, fetchFn });
    await autoAuth.call({ method: "eth_blockNumber" });
    autoAuth.close();

    const explicitAuth = connectViem("https://alice:s3cr3t@auth.example/rpc", {
      timeout: 500,
      headers: { Authorization: "Bearer custom" },
      fetchFn,
    });
    await explicitAuth.call({ method: "eth_blockNumber" });
    explicitAuth.close();

    expect(seen[0]).toEqual({ url: "https://auth.example/rpc", auth: `Basic ${btoa("alice:s3cr3t")}` });
    expect(seen[1]).toEqual({ url: "https://auth.example/rpc", auth: "Bearer custom" });

    // Helpers edge cases
    attachRetryAfter(null, 5_000);
    const bare = new Error("bare");
    attachRetryAfter(bare, 5_000);
    expect((bare as Error & { headers?: Headers }).headers?.get("retry-after")).toBe("5");

    const viemLike = Object.assign(new Error("failed https://secret.example/k"), {
      url: "https://secret.example/k",
      metaMessages: ["URL: https://secret.example/k"],
    });
    redactError(viemLike, "https://secret.example/k", "https://secret.example/[redacted]");
    expect(viemLike.url).toBe("https://secret.example/[redacted]");
    expect(viemLike.metaMessages).toEqual(["URL: https://secret.example/[redacted]"]);
  });
});

describe("lazy viem WebSocket edge cases", () => {
  test("covers WS retryAfter, close before/during lazy import, call redaction, and steady rpcClient.socket fast path", async () => {
    let resolveSocket: () => void = () => undefined;
    const sock = new EventTarget();
    const rpcClient = { socket: sock };
    const subscribe = vi.fn(async () => ({
      subscriptionId: "0xsub",
      unsubscribe: vi.fn(async () => ({ result: true })),
    }));
    const request = vi.fn(async (body: { method: string }) => {
      if (body.method === "eth_fail") throw new Error("boom wss://ws.example/secret-token");
      return "0x1";
    });
    webSocket.mockImplementation(() => () => ({
      request,
      value: { subscribe, getRpcClient: async () => rpcClient },
    }));

    const ws = connectViem("wss://ws.example/secret-token", {
      timeout: 500,
      expectedChainId: 1,
      publicUrl: "wss://ws.example/[redacted]",
    });
    expect(ws.retryAfter()).toBe(0);
    await expect(ws.call({ method: "eth_fail" })).rejects.toThrow("boom wss://ws.example/[redacted]");
    // Trigger steady rpcClient.socket === current fast path across two events
    const received: unknown[] = [];
    const sub = await ws.subscribe({ params: ["newHeads"], onData: (d) => received.push(d) });
    await new Promise((r) => setTimeout(r, 0));
    const wrapped = (subscribe.mock.calls as unknown as [[{ onData: (d: unknown) => void }]])[0]![0];
    wrapped.onData({ number: "0x2" });
    wrapped.onData({ number: "0x3" });
    expect(received).toHaveLength(2);
    await sub.unsubscribe();
    ws.close();
    await expect(ws.call({ method: "eth_blockNumber" })).rejects.toThrow("Connection is closed.");

    // Close during lazy getInstance() in both subscribe() and call()
    const wsCloseSub = connectViem("wss://ws-close-sub.example", { timeout: 500, expectedChainId: 1 });
    const pendingSub = wsCloseSub.subscribe({ params: ["newHeads"], onData: () => undefined });
    wsCloseSub.close();
    await expect(pendingSub).rejects.toThrow("Connection is closed.");

    const wsCloseCall = connectViem("wss://ws-close-call.example", { timeout: 500 });
    const pendingCall = wsCloseCall.call({ method: "eth_blockNumber" });
    wsCloseCall.close();
    await expect(pendingCall).rejects.toThrow("Connection is closed.");
    resolveSocket();
  });
});

describe("requestLogs advertised block-limit jump and concurrency cap", () => {
  test("validates concurrency, slices large waves by concurrency, and jumps directly to advertised block limits", async () => {
    const waveSizes: number[] = [];
    const requestBatch = vi.fn(async (requests: readonly RpcRequest[]) => {
      waveSizes.push(requests.length);
      return requests.map((req) => {
        const filter = (req.params as [{ fromBlock: string; toBlock: string }])[0];
        const from = Number.parseInt(filter.fromBlock, 16);
        const to = Number.parseInt(filter.toBlock, 16);
        if (to - from + 1 > 125) {
          return {
            status: "rejected" as const,
            reason: new AllEndpointsFailedError([
              new Error("max block range: 200"),
              new Error("public eth_getLogs is limited to 125 blocks"),
            ]),
          };
        }
        return { status: "fulfilled" as const, value: [{ from, to }] };
      });
    });
    const pool = { request: vi.fn(), requestBatch } as unknown as Pick<RpcPool, "request" | "requestBatch">;

    for (const invalid of [{ concurrency: 0 }, { concurrency: -1 }, { concurrency: 1.5 }]) {
      await expect(requestLogs(pool, { fromBlock: "0x1", toBlock: "0x10" }, invalid))
        .rejects.toThrow("requestLogs limits must be positive safe integers.");
    }

    // 1..300 with maxBlockRange=300: fails with advertised limit 125 -> jumps straight to [1..125], [126..250], [251..300]
    // Dispatched with concurrency=2 -> wave 1: [1], wave 2: [2, 1]!
    const logs = await requestLogs(pool, { fromBlock: "0x1", toBlock: "0x12c" }, {
      maxBlockRange: 300,
      concurrency: 2,
    });
    expect(logs).toEqual([
      { from: 1, to: 125 },
      { from: 126, to: 250 },
      { from: 251, to: 300 },
    ]);
    expect(waveSizes).toEqual([1, 2, 1]);
  });
});

describe("ws-pool lazy heartbeat re-arm and in-flight probe cancellation", () => {
  test("defers heartbeat on mid-interval traffic and cancels an in-flight heartbeat probe when data arrives", async () => {
    vi.useFakeTimers();
    let onDataCb: ((data: { number: string }) => void) | undefined;
    let probeResolve: ((value: unknown) => void) | undefined;
    let probes = 0;
    let probeAborted = false;

    const conn: ViemConnection = {
      url: "wss://hb.example",
      kind: "websocket",
      retryAfter: () => 0,
      close: () => undefined,
      call: (_req, opts) => {
        probes += 1;
        return new Promise((resolve, reject) => {
          probeResolve = resolve;
          opts?.signal?.addEventListener("abort", () => {
            probeAborted = true;
            reject(new Error("aborted"));
          }, { once: true });
        });
      },
      subscribe: async (opts) => {
        onDataCb = opts.onData as unknown as (data: { number: string }) => void;
        return {
          subscriptionId: "0x1",
          unsubscribe: async () => ({ jsonrpc: "2.0" as const, id: 1, result: true }),
        };
      },
    };

    const pool = createWebSocketPool({
      endpoints: ["wss://hb.example"],
      expectedChainId: 1,
      connect: () => conn,
      heartbeatInterval: 100,
      heartbeatTimeout: 50,
    });
    try {
      await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
      // Traffic at T=60ms -> timer fires at T=100ms, sees elapsed 40ms < 100ms, re-arms for 60ms (T=160ms) without probing!
      await vi.advanceTimersByTimeAsync(60);
      onDataCb?.({ number: "0x1" });
      await vi.advanceTimersByTimeAsync(50); // T=110ms
      expect(probes).toBe(0);

      // Advance to T=165ms -> probe fires!
      await vi.advanceTimersByTimeAsync(55);
      expect(probes).toBe(1);
      expect(probeAborted).toBe(false);

      // Data arrives while probe is in flight -> cancels probe without failing over!
      onDataCb?.({ number: "0x2" });
      expect(probeAborted).toBe(true);
      probeResolve?.("0x1");
    } finally {
      pool.close();
    }
  });
});

describe("capabilities undefined and BigInt fallback", () => {
  test("accepts undefined capabilities, handles > MAX_SAFE_INTEGER block ranges, and rejects invalid hex", () => {
    expect(supportsEvmRequest(undefined, { method: "eth_blockNumber" })).toBe(true);
    const caps = { maxLogBlockRange: 10, archive: false } as const;
    expect(supportsEvmRequest(caps, {
      method: "eth_getLogs",
      params: [{ fromBlock: "0x10000000000000000", toBlock: "0x10000000000000005" }],
    })).toBe(true);
    expect(supportsEvmRequest(caps, {
      method: "eth_getLogs",
      params: [{ fromBlock: "0x10000000000000000", toBlock: "0x10000000000000020" }],
    })).toBe(false);
    expect(supportsEvmRequest(caps, {
      method: "eth_getLogs",
      params: [{ fromBlock: "0x10000000000000020", toBlock: "0x10000000000000000" }],
    })).toBe(true);
    expect(supportsEvmRequest(caps, { method: "eth_getBalance", params: ["0x1", "0xzz"] })).toBe(true);
  });
});

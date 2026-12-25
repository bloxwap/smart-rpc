import { describe, expect, test } from "vitest";

import {
  decodeTronMessage,
  resolveHttpApiUrl,
  resolveJsonRpcUrl,
  tronCaller,
  type FetchLike,
} from "../src/client.js";
import { TRON_MAINNET_GENESIS_BLOCK_ID } from "../src/registry.js";

async function catchError<T>(promise: Promise<unknown>): Promise<T> {
  try {
    await promise;
    throw new Error("Expected promise to reject");
  } catch (error) {
    return error as T;
  }
}

describe("tron URL resolution and message decoding", () => {
  test("resolves /jsonrpc and native HTTP API URLs cleanly", () => {
    expect(resolveJsonRpcUrl("https://api.trongrid.io")).toBe("https://api.trongrid.io/jsonrpc");
    expect(resolveJsonRpcUrl("https://api.trongrid.io/")).toBe("https://api.trongrid.io/jsonrpc");
    expect(resolveJsonRpcUrl("https://api.trongrid.io///")).toBe("https://api.trongrid.io/jsonrpc");
    expect(resolveHttpApiUrl("https://api.trongrid.io/JSONRPC//", "wallet/getnowblock")).toBe("https://api.trongrid.io/wallet/getnowblock");
    expect(resolveHttpApiUrl(`https://a.example${"/".repeat(50_000)}`, "wallet/getnowblock")).toBe("https://a.example/wallet/getnowblock");
    expect(resolveJsonRpcUrl("https://api.trongrid.io/jsonrpc")).toBe("https://api.trongrid.io/jsonrpc");
    expect(resolveJsonRpcUrl("https://lb.drpc.org/ogrpc?network=tron&dkey=k")).toBe(
      "https://lb.drpc.org/ogrpc?network=tron&dkey=k",
    );
    expect(resolveJsonRpcUrl("https://tron.drpc.org", "https://tron.drpc.org")).toBe("https://tron.drpc.org");

    expect(resolveHttpApiUrl("https://api.trongrid.io", "wallet/getnowblock")).toBe(
      "https://api.trongrid.io/wallet/getnowblock",
    );
    expect(resolveHttpApiUrl("https://api.trongrid.io/jsonrpc/", "walletsolidity/getnowblock")).toBe(
      "https://api.trongrid.io/walletsolidity/getnowblock",
    );
  });

  test("decodes printable hex Tron messages and preserves non-hex or binary values", () => {
    expect(decodeTronMessage("")).toBe("");
    expect(decodeTronMessage("plain text")).toBe("plain text");
    expect(decodeTronMessage("abc")).toBe("abc");
    // "Dup transaction" in hex
    expect(decodeTronMessage("447570207472616e73616374696f6e")).toBe("Dup transaction");
    // Non-printable control bytes stay raw hex
    expect(decodeTronMessage("000102ff")).toBe("000102ff");
  });
});

describe("tronCaller", () => {
  test("dispatches native HTTP API calls, headers, object/array params, and JSON-RPC 2.0 calls", async () => {
    const calls: { url: string; body: unknown; headers: Headers }[] = [];
    const fetchFn: FetchLike = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url, body, headers: new Headers(init?.headers) });
      if (url.endsWith("/jsonrpc")) {
        return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x2b6653dc" });
      }
      return Response.json({ ok: true, echoed: body });
    };

    const call = tronCaller({
      url: "https://api.trongrid.io",
      headers: { "TRON-PRO-API-KEY": "tg-key" },
      fetchFn,
    });

    await expect(call({ method: "/wallet/getaccount", params: { address: "T123", visible: true } })).resolves.toEqual({
      ok: true,
      echoed: { address: "T123", visible: true },
    });
    await expect(call({ method: "wallet/getaccount", params: [{ address: "T456" }] })).resolves.toEqual({
      ok: true,
      echoed: { address: "T456" },
    });
    await expect(call({ method: "wallet/getnowblock" })).resolves.toEqual({
      ok: true,
      echoed: {},
    });
    await expect(call({ method: "eth_chainId" })).resolves.toBe("0x2b6653dc");

    expect(calls[0]?.url).toBe("https://api.trongrid.io/wallet/getaccount");
    expect(calls[0]?.headers.get("tron-pro-api-key")).toBe("tg-key");
    expect(calls[3]?.url).toBe("https://api.trongrid.io/jsonrpc");
  });

  test("handles HTTP API errors, TronGrid suspension Retry-After, broadcast codes, and non-JSON replies", async () => {
    const responses: Response[] = [
      new Response(
        JSON.stringify({ Error: "request credit rate exceeded, suspended for 5 s." }),
        { status: 429 },
      ),
      new Response(JSON.stringify({ message: "bad plan" }), { status: 400, headers: { "retry-after": "10" } }),
      new Response("gateway down", { status: 502 }),
      new Response("", { status: 503 }),
      Response.json({ Error: "node busy" }),
      Response.json({ result: false, code: "DUP_TRANSACTION_ERROR", message: "447570207478" }),
      Response.json({ result: false, code: "SERVER_BUSY" }),
      new Response("<html>not json</html>", { status: 200 }),
    ];
    let index = 0;
    const call = tronCaller({
      url: "https://node.example",
      fetchFn: async () => responses[index++]!,
    });

    const err429 = await catchError<Error & { headers: Headers; status: number }>(call({ method: "wallet/getnowblock" }));
    expect(err429.status).toBe(429);
    expect(err429.headers.get("retry-after")).toBe("5");

    const err400 = await catchError<Error & { headers: Headers }>(call({ method: "wallet/getnowblock" }));
    expect(err400.message).toBe("bad plan");
    expect(err400.headers.get("retry-after")).toBe("10");

    await expect(call({ method: "wallet/getnowblock" })).rejects.toThrow("gateway down");
    await expect(call({ method: "wallet/getnowblock" })).rejects.toThrow("Tron HTTP API 503");
    await expect(call({ method: "wallet/getnowblock" })).rejects.toThrow("node busy");

    const dup = await catchError<Error & { tronCode?: string }>(call({ method: "wallet/broadcasttransaction", params: {} }));
    expect(dup.tronCode).toBe("DUP_TRANSACTION_ERROR");
    expect(dup.message).toBe("DUP_TRANSACTION_ERROR: Dup tx");

    const busy = await catchError<Error & { tronCode?: string }>(call({ method: "wallet/broadcasttransaction", params: {} }));
    expect(busy.tronCode).toBe("SERVER_BUSY");
    expect(busy.message).toBe("SERVER_BUSY");

    await expect(call({ method: "wallet/getnowblock" })).rejects.toThrow("non-JSON response");
  });

  test("handles JSON-RPC errors, mismatched ids, missing result, and HTTP-only fallbacks", async () => {
    const replies: Response[] = [
      Response.json({ jsonrpc: "2.0", id: 999_999, result: "0x1" }),
      Response.json({ jsonrpc: "2.0", id: 0, error: { code: -32000, message: "boom", data: { x: 1 } } }),
      new Response(JSON.stringify({ Error: "tron error" }), { status: 429 }),
      new Response(JSON.stringify({ message: "forbidden" }), { status: 403 }),
      new Response("", { status: 500 }),
      Response.json({ notAnEnvelope: true }),
    ];
    let idx = 0;
    const call = tronCaller({
      url: "https://rpc.example",
      fetchFn: async (_input, init) => {
        const res = replies[idx++]!;
        if (idx === 2) {
          const body = JSON.parse(String(init?.body)) as { id: number };
          return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "boom", data: { x: 1 } } });
        }
        return res;
      },
    });

    await expect(call({ method: "eth_blockNumber" })).rejects.toThrow("mismatched id");
    const rpcErr = await catchError<Error & { code?: number; data?: unknown }>(call({ method: "eth_blockNumber" }));
    expect(rpcErr.message).toBe("boom");
    expect(rpcErr.code).toBe(-32000);
    expect(rpcErr.data).toEqual({ x: 1 });
    await expect(call({ method: "eth_blockNumber" })).rejects.toThrow("tron error");
    await expect(call({ method: "eth_blockNumber" })).rejects.toThrow("forbidden");
    await expect(call({ method: "eth_blockNumber" })).rejects.toThrow("Tron JSON-RPC HTTP 500");
    await expect(call({ method: "eth_blockNumber" })).rejects.toThrow("missing result");

    // HTTP-only FullNode translates eth_chainId and eth_blockNumber via native endpoints.
    let mode = "ok";
    const httpOnly = tronCaller({
      url: "https://api.nileex.io",
      jsonRpcSupported: false,
      fetchFn: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/wallet/getblockbynum")) {
          return Response.json(mode === "ok" ? { blockID: TRON_MAINNET_GENESIS_BLOCK_ID } : {});
        }
        if (url.endsWith("/wallet/getnowblock")) {
          return Response.json(mode === "ok" ? { block_header: { raw_data: { number: 100 } } } : {});
        }
        const body = JSON.parse(String(init?.body)) as { id: number };
        return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
      },
    });
    await expect(httpOnly({ method: "eth_chainId" })).resolves.toBe("0x2b6653dc");
    await expect(httpOnly({ method: "eth_blockNumber" })).resolves.toBe("0x64");
    await expect(httpOnly({ method: "eth_gasPrice" })).resolves.toBe("0x1");
    mode = "bad";
    await expect(httpOnly({ method: "eth_chainId" })).rejects.toThrow("valid blockID");
    await expect(httpOnly({ method: "eth_blockNumber" })).rejects.toThrow("missing a block number");
  });

  test("redacts secret URLs and JSON-RPC URLs from thrown network and response errors", async () => {
    const secret = "https://tron-mainnet.g.alchemy.com/v2/top-secret-key";
    const pub = "https://tron-mainnet.g.alchemy.com/v2/[redacted]";
    const call = tronCaller({
      url: secret,
      publicUrl: pub,
      fetchFn: async () => {
        const inner = new Error(`connect failed ${secret}/jsonrpc`);
        const outer = new Error(`request failed ${secret}`, { cause: inner });
        Object.defineProperty(outer, "url", { value: `${secret}/jsonrpc`, writable: true });
        Object.defineProperty(outer, "details", { value: `details ${secret}`, writable: true });
        throw outer;
      },
    });
    const err = await catchError<Error & { url?: string; details?: string; cause?: Error }>(
      call({ method: "eth_blockNumber" }),
    );
    expect(err.message).toBe(`request failed ${pub}`);
    expect(err.url).toBe(`${pub}/jsonrpc`);
    expect(err.details).toBe(`details ${pub}`);
    expect(err.cause?.message).toBe(`connect failed ${pub}/jsonrpc`);

    // Separate public jsonRpcUrl equal to resolved publicJsonRpcUrl skips duplicate redaction; plain throws survive.
    const rootCall = tronCaller({
      url: secret,
      jsonRpcUrl: `${pub}/jsonrpc`,
      publicUrl: pub,
      fetchFn: async () => { throw { code: 500 }; },
    });
    await expect(rootCall({ method: "eth_blockNumber" })).rejects.toEqual({ code: 500 });
  });

  test("handles URL fragments, query trailing slashes, and non-URL publicUrl display labels cleanly", async () => {
    expect(resolveJsonRpcUrl("https://api.trongrid.io#frag")).toBe("https://api.trongrid.io/jsonrpc");
    expect(resolveHttpApiUrl("https://api.trongrid.io/api?token=abc/", "wallet/getnowblock")).toBe(
      "https://api.trongrid.io/api/wallet/getnowblock?token=abc/",
    );
    expect(resolveHttpApiUrl("https://api.trongrid.io/v1/jsonrpc", "wallet/getnowblock")).toBe(
      "https://api.trongrid.io/v1/wallet/getnowblock",
    );

    const secret = "https://api.trongrid.io/SECRET";
    const call = tronCaller({
      url: secret,
      publicUrl: "trongrid-pro",
      fetchFn: async () => {
        throw new Error(`failed ${secret}/jsonrpc`);
      },
    });
    await expect(call({ method: "eth_blockNumber" })).rejects.toThrow("failed trongrid-pro");

    // Validates explicit jsonRpcUrl, accepts error: null with result, and preserves id: null JSON-RPC errors.
    expect(() => resolveJsonRpcUrl("https://api.trongrid.io", "javascript:alert(1)")).toThrow(/http: or https:/);
    const rpcCall = tronCaller({
      url: "https://api.trongrid.io",
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number; method: string };
        if (body.method === "eth_chainId") return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x2b6653dc", error: null });
        if (body.method === "eth_err_null") return Response.json({ jsonrpc: "2.0", id: body.id, error: null });
        return Response.json({ jsonrpc: "2.0", id: null, error: { code: 429, message: "Rate limit" } });
      },
    });
    await expect(rpcCall({ method: "eth_chainId" })).resolves.toBe("0x2b6653dc");
    await expect(rpcCall({ method: "eth_err_null" })).rejects.toThrow();
    await expect(rpcCall({ method: "eth_blockNumber" })).rejects.toMatchObject({ code: 429, message: "Rate limit" });
  });
});

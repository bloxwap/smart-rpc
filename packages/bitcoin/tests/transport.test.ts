import { createProviders } from "@smart-rpc/core";
import { describe, expect, test } from "vitest";
import {
  bitcoin,
  bitcoinCaller,
  BITCOIN_BLOCK_TIME_MS,
  BITCOIN_MAINNET_ALIAS_CAIP,
  BITCOIN_MAINNET_CAIP,
  BITCOIN_MAINNET_ENDPOINTS,
  BITCOIN_MAINNET_GENESIS_HASH,
  BITCOIN_MAINNET_REGISTRY,
  BITCOIN_NATIVE_CURRENCY,
  BITCOIN_RPC_URL,
  BITCOIN_TESTNET4_ALIAS_CAIP,
  BITCOIN_TESTNET4_CAIP,
  BITCOIN_TESTNET4_ENDPOINTS,
  BITCOIN_TESTNET4_GENESIS_HASH,
  BITCOIN_TESTNET4_REGISTRY,
  BITCOIN_TESTNET_ALIAS_CAIP,
  BITCOIN_TESTNET_CAIP,
  BITCOIN_TESTNET_ENDPOINTS,
  BITCOIN_TESTNET_GENESIS_HASH,
  BITCOIN_TESTNET_REGISTRY,
} from "../src/index.js";
import {
  bitcoinCachePolicy,
  compileSafeBitcoinMethod,
  isBitcoinAlreadyKnown,
  isBitcoinRateLimit,
  isBitcoinRebroadcast,
  isEsploraMethod,
  isHeadSensitiveBitcoinMethod,
  parseBitcoinHead,
} from "../src/methods.js";

describe("Bitcoin hybrid transport", () => {
  test("configures mainnet, testnet, and testnet4 defaults without network traffic", () => {
    const main = bitcoin();
    const t3 = bitcoin({ network: "testnet", blockTimeMs: 300_000 });
    const t4 = bitcoin({ network: "testnet4", verifyIdentity: false });
    try {
      expect(main.chainIds).toEqual([BITCOIN_MAINNET_CAIP, BITCOIN_MAINNET_ALIAS_CAIP]);
      expect(main.endpoints.map(({ url }) => url)).toEqual(BITCOIN_MAINNET_ENDPOINTS);
      expect(BITCOIN_MAINNET_REGISTRY[0]!.url).toBe(BITCOIN_RPC_URL);
      expect(BITCOIN_NATIVE_CURRENCY).toEqual({ name: "Bitcoin", symbol: "BTC", decimals: 8 });
      expect(BITCOIN_BLOCK_TIME_MS).toBe(600_000);

      expect(t3.chainIds).toEqual([BITCOIN_TESTNET_CAIP, BITCOIN_TESTNET_ALIAS_CAIP]);
      expect(t3.endpoints.map(({ url }) => url)).toEqual(BITCOIN_TESTNET_ENDPOINTS);
      expect(BITCOIN_TESTNET_REGISTRY.length).toBe(2);

      expect(t4.chainIds).toEqual([BITCOIN_TESTNET4_CAIP, BITCOIN_TESTNET4_ALIAS_CAIP]);
      expect(t4.endpoints.map(({ url }) => url)).toEqual(BITCOIN_TESTNET4_ENDPOINTS);
      expect(BITCOIN_TESTNET4_REGISTRY.length).toBe(1);
    } finally {
      main.close();
      t3.close();
      t4.close();
    }
  });

  test("routes JSON-RPC and Esplora REST across capability-typed endpoints and quarantines wrong genesis", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === "string" ? init.body : undefined;
      calls.push({ url, method: init?.method ?? "GET", body });
      if (url.endsWith("/block-height/0")) return new Response(BITCOIN_MAINNET_GENESIS_HASH);
      if (url.endsWith("/blocks/tip/height")) return new Response("980569");
      if (url.endsWith("/fee-estimates")) return Response.json({ "1": 12.5 });
      if (url.endsWith("/tx") && init?.method === "POST") return new Response("deadbeef01");
      const req = JSON.parse(body!) as { id: number; method: string; params: unknown[] };
      if (req.method === "getblockhash" && req.params[0] === 0) {
        return Response.json({
          jsonrpc: "2.0",
          id: req.id,
          result: url.includes("wrong") ? BITCOIN_TESTNET_GENESIS_HASH : BITCOIN_MAINNET_GENESIS_HASH,
        });
      }
      if (req.method === "getblockcount") return Response.json({ jsonrpc: "2.0", id: req.id, result: 980569 });
      return Response.json({ jsonrpc: "2.0", id: req.id, result: { chain: "main", blocks: 980569 } });
    };

    const client = bitcoin({
      endpoints: [
        "https://wrong.btc.example",
        { url: "https://rpc.btc.example", capabilities: { jsonRpc: true, esplora: false }, unsupportedMethods: ["uptime"], scope: ["blocks"] },
        { url: "https://esplora.btc.example/api/", capabilities: { jsonRpc: false, esplora: true } },
      ],
      fetchFn,
      headLag: { probeInterval: false },
      routing: "best",
      race: false,
      scope: ["blocks", "gas", "writes"],
    });
    try {
      await expect(client.request({ method: "getblockchaininfo" })).resolves.toEqual({ chain: "main", blocks: 980569 });
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      await expect(client.request({ method: "/fee-estimates" })).resolves.toEqual({ "1": 12.5 });
      await expect(client.request({ method: "/tx", params: ["01000000"] })).resolves.toBe("deadbeef01");
      await expect(client.request({ method: "uptime" })).rejects.toThrow();
    } finally {
      client.close();
    }
  });

  test("handles Esplora head probe, bad identities, error handling, secret URL redaction, and provider merging", async () => {
    const esploraOnly = bitcoinCaller({
      url: "https://secret.btc.example/secret-key/",
      publicUrl: "https://secret.btc.example/[redacted]",
      headers: { "x-api-key": "test" },
      jsonRpcSupported: false,
      fetchFn: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/blocks/tip/height")) return new Response("980570");
        if (url.endsWith("/tx") && init?.method === "POST") {
          if (init.body === "rawhex") return new Response("txid1");
          return new Response("", { status: 429 });
        }
        if (url.endsWith("/fee-estimates")) return new Response("bad request", { status: 400 });
        if (url.endsWith("/mempool")) throw new Error("failed https://secret.btc.example/secret-key/ oops");
        if (url.endsWith("/mempool/recent")) {
          const e = new Error("rate https://secret.btc.example/secret-key/");
          Object.defineProperty(e, "status", { value: 429 });
          throw e;
        }
        if (url.endsWith("/blocks/tip/hash")) throw "plain-error";
        return new Response("not-json", { status: 200 });
      },
    });
    await expect(esploraOnly({ method: "getblockcount" })).resolves.toBe(980570);
    await expect(esploraOnly({ method: "/tx", params: "rawhex" })).resolves.toBe("txid1");
    await expect(esploraOnly({ method: "/tx", params: {} })).rejects.toThrow("Bitcoin Esplora HTTP 429");
    await expect(esploraOnly({ method: "/fee-estimates" })).rejects.toThrow("bad request");
    await expect(esploraOnly({ method: "/mempool" })).rejects.toThrow("failed https://secret.btc.example/[redacted] oops");
    await expect(esploraOnly({ method: "/mempool/recent" })).rejects.toMatchObject({ status: 429 });
    await expect(esploraOnly({ method: "/blocks/tip/hash" })).rejects.toThrow("plain-error");
    await expect(esploraOnly({ method: "getrawmempool" })).rejects.toThrow("invalid response");

    const rpcCaller = bitcoinCaller({
      url: "https://rpc.btc.example",
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { method: string };
        if (body.method === "rpc_err") return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -5, message: "No such tx" } });
        if (body.method === "http_err") return new Response("", { status: 503 });
        if (body.method === "http_text") return new Response("bad gateway", { status: 502 });
        if (body.method === "array_resp") return Response.json([1, 2, 3]);
        return new Response("{invalid", { status: 200 });
      },
    });
    await expect(rpcCaller({ method: "rpc_err" })).rejects.toMatchObject({ message: "No such tx", code: -5 });
    await expect(rpcCaller({ method: "http_err" })).rejects.toThrow("Bitcoin JSON-RPC HTTP 503");
    await expect(rpcCaller({ method: "http_text" })).rejects.toThrow("bad gateway");
    await expect(rpcCaller({ method: "array_resp" })).rejects.toThrow("invalid response");
    await expect(rpcCaller({ method: "bad_json" })).rejects.toThrow("invalid response");

    // Bad genesis hash from node is rejected by parseIdentity
    const badIdPool = bitcoin({
      endpoints: ["https://bad-id.btc.example"],
      fetchFn: async () => Response.json({ jsonrpc: "2.0", id: 1, result: "not-a-hash" }),
      headLag: { probeInterval: false },
      race: false,
      retryCount: 0,
      random: () => 0,
    });
    try {
      await expect(badIdPool.request({ method: "getblockcount" })).rejects.toThrow();
    } finally {
      badIdPool.close();
    }

    // Provider merging: empty, deduplicated, and includePublicDefaults: false
    const emptyP = bitcoin({ providers: createProviders({ custom: { "eip155:1": [{ url: "https://eth.example" }] } }) });
    const dedupP = bitcoin({
      providers: createProviders({
        custom: {
          [BITCOIN_MAINNET_CAIP]: [{ url: "https://keyed.btc.example" }],
          [BITCOIN_MAINNET_ALIAS_CAIP]: [{ url: "https://keyed.btc.example" }],
        },
      }),
    });
    const keyedOnly = bitcoin({
      network: "testnet4",
      genesisHash: BITCOIN_TESTNET4_GENESIS_HASH,
      providers: createProviders({
        includePublicDefaults: false,
        custom: { [BITCOIN_TESTNET4_ALIAS_CAIP]: [{ url: "https://keyed.t4.example" }] },
      }),
    });
    try {
      expect(emptyP.endpoints.map(({ url }) => url)).toEqual(BITCOIN_MAINNET_ENDPOINTS);
      expect(dedupP.endpoints.map(({ url }) => url)).toEqual(["https://keyed.btc.example", ...BITCOIN_MAINNET_ENDPOINTS]);
      expect(keyedOnly.endpoints.map(({ url }) => url)).toEqual(["https://keyed.t4.example"]);
    } finally {
      emptyP.close();
      dedupP.close();
      keyedOnly.close();
    }
  });

  test("classifies Bitcoin methods, errors, heads, and cache policies accurately", () => {
    expect(isEsploraMethod("/blocks/tip/height")).toBe(true);
    expect(isEsploraMethod("getblockcount")).toBe(false);

    const safe = compileSafeBitcoinMethod(["getblockcount"], ["custom_read", "sendevil", "/tx"]);
    expect(safe("getblockcount")).toBe(false);
    expect(safe("getblockchaininfo")).toBe(true);
    expect(safe("custom_read")).toBe(true);
    expect(safe("sendevil")).toBe(false);
    expect(safe("/tx")).toBe(false);
    expect(safe("/blocks/tip/height")).toBe(true);
    expect(compileSafeBitcoinMethod()("getblockcount")).toBe(true);

    expect(isBitcoinRebroadcast("sendrawtransaction")).toBe(true);
    expect(isBitcoinRebroadcast("/tx")).toBe(true);
    expect(isBitcoinRebroadcast("getblockcount")).toBe(false);

    expect(isBitcoinAlreadyKnown(new Error("txn-already-in-mempool"))).toBe(true);
    expect(isBitcoinAlreadyKnown("already in block chain")).toBe(true);
    expect(isBitcoinAlreadyKnown(new Error("other"))).toBe(false);

    const rateErr = new Error("oops");
    Object.defineProperty(rateErr, "status", { value: 429 });
    expect(isBitcoinRateLimit(rateErr)).toBe(true);
    expect(isBitcoinRateLimit("Too Many Requests")).toBe(true);
    expect(isBitcoinRateLimit(new Error("other"))).toBe(false);

    expect(isHeadSensitiveBitcoinMethod("getblockcount")).toBe(true);
    expect(isHeadSensitiveBitcoinMethod("getblock")).toBe(false);
    expect(isHeadSensitiveBitcoinMethod("/blocks/tip/height")).toBe(true);
    expect(isHeadSensitiveBitcoinMethod("/block/abc")).toBe(false);

    expect(parseBitcoinHead(980569)).toBe(980569);
    expect(parseBitcoinHead("980569")).toBe(980569);
    expect(parseBitcoinHead("bad")).toBeNull();
    expect(parseBitcoinHead(null)).toBeNull();

    const cache = bitcoinCachePolicy();
    expect(cache.classify("/tx", ["hex"])).toBe(false);
    expect(cache.classify("/block-height/0", undefined)).toBe("immutable");
    expect(cache.classify("/tx/abc/status", undefined)).toBe("fresh");
    expect(cache.classify("/tx/abc", undefined)).toBe("immutable");
    expect(cache.classify("getblockhash", [0])).toBe("immutable");
    expect(cache.classify("getblockcount", undefined)).toBe("fresh");
    expect(cache.classify("sendrawtransaction", ["hex"])).toBe(false);
  });

  test("rejects empty or non-integer Esplora /blocks/tip/height replies and preserves trailing query slash", async () => {
    for (const body of ["", "   ", "[]", "null"]) {
      const caller = bitcoinCaller({
        url: "https://esplora.example/api",
        jsonRpcSupported: false,
        fetchFn: async () => new Response(body, { status: 200 }),
      });
      await expect(caller({ method: "getblockcount", params: [] })).rejects.toThrow(/invalid block height/);
    }

    let seenUrl = "";
    const queryCaller = bitcoinCaller({
      url: "https://esplora.example/api?token=abc/",
      jsonRpcSupported: false,
      fetchFn: async (input) => {
        seenUrl = String(input);
        return new Response("880000", { status: 200 });
      },
    });
    await expect(queryCaller({ method: "getblockcount", params: [] })).resolves.toBe(880000);
    expect(seenUrl).toBe("https://esplora.example/api/blocks/tip/height?token=abc/");
  });

  test("rejects invalid URLs, HTML or malformed Esplora JSON, preserves Retry-After headers, and blocks Esplora getblockhash(N>0)", async () => {
    expect(() => bitcoinCaller({ url: "file:///etc/passwd" })).toThrow(/http: or https:/);
    const caller = bitcoinCaller({
      url: "https://esplora.example/api",
      jsonRpcSupported: false,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.endsWith("/fee-estimates")) return new Response("<html>502</html>", { status: 200 });
        if (url.endsWith("/mempool")) return new Response("{broken", { status: 200 });
        return new Response("too many", { status: 429, headers: { "retry-after": "7" } });
      },
    });
    await expect(caller({ method: "/fee-estimates" })).rejects.toThrow(/HTML error page/);
    await expect(caller({ method: "/mempool" })).rejects.toThrow(/malformed JSON/);
    const err = await caller({ method: "/blocks/tip/height" }).catch((e: unknown) => e) as Error & { headers?: Headers };
    expect(err.headers?.get("retry-after")).toBe("7");

    const esploraPool = bitcoin({
      endpoints: [{ url: "https://esplora.example/api", capabilities: { jsonRpc: false, esplora: true } }],
      verifyIdentity: false,
      headLag: { probeInterval: false },
      fetchFn: async () => new Response(BITCOIN_MAINNET_GENESIS_HASH),
    });
    try {
      await expect(esploraPool.request({ method: "getblockhash", params: [0] })).resolves.toBe(BITCOIN_MAINNET_GENESIS_HASH);
      await expect(esploraPool.request({ method: "getblockhash", params: [100] })).rejects.toThrow(/No RPC endpoint supports/);
    } finally {
      esploraPool.close();
    }
  });
});

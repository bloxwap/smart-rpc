import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, type RpcEvent } from "@smart-rpc/core";

import { bitcoin, bitcoinCaller, BITCOIN_MAINNET_GENESIS_HASH } from "../src/index.js";
import { bitcoinCachePolicy, isEsploraMethod } from "../src/methods.js";

describe("Bitcoin security regression tests", () => {
  test("blocks Esplora path traversal, allowlist bypass, and immutable cache poisoning", async () => {
    const traversalPayloads = [
      "/block/../../internal/secret",
      "/blocks/../address/bc1qtest/utxo",
      "/block/%2e%2e/secret",
      "/block/abc?foo=bar",
      "/block/abc#frag",
      "/block/abc\\def",
      "/block//abc",
      "/TX",
      "/tx/",
      "/unknown/path",
    ];
    const cache = bitcoinCachePolicy();
    for (const payload of traversalPayloads) {
      expect(isEsploraMethod(payload)).toBe(false);
      expect(cache.classify(payload, undefined)).toBe(false);
    }

    const fetched: string[] = [];
    const fetchFn = async (input: string | URL | Request): Promise<Response> => {
      fetched.push(String(input));
      return new Response("secret-admin-data", { status: 200 });
    };

    const caller = bitcoinCaller({ url: "https://esplora.btc.example/api", jsonRpcSupported: false, fetchFn });
    for (const payload of traversalPayloads) {
      await expect(caller({ method: payload })).rejects.toThrow("Invalid Bitcoin Esplora path.");
    }

    const pool = bitcoin({
      endpoints: [{ url: "https://esplora.btc.example/api", capabilities: { jsonRpc: false, esplora: true } }],
      scope: ["blocks"],
      verifyIdentity: false,
      onDemand: true,
      fetchFn,
    });
    try {
      for (const payload of traversalPayloads) {
        await expect(pool.request({ method: payload })).rejects.toThrow(/capability|support/i);
      }
      expect(fetched).toEqual([]);
    } finally {
      pool.close();
    }
  });

  test("rejects HTTP redirects, enforces maxResponseBytes, and redacts deep causes and credentialed URLs", async () => {
    let cancelled = false;
    const events: RpcEvent[] = [];
    const pool = bitcoin({
      endpoints: [
        { url: "https://user:BTC_PASS@redirect.btc.example?api_key=BTC_QUERY", capabilities: { jsonRpc: true, esplora: true } },
        { url: "https://huge.btc.example/api", capabilities: { jsonRpc: false, esplora: true } },
        { url: "https://good.btc.example/api", capabilities: { jsonRpc: false, esplora: true } },
      ],
      maxResponseBytes: 64,
      verifyIdentity: false,
      onDemand: true,
      routing: "best",
      retryCount: 3,
      onEvent: (event) => events.push(event),
      fetchFn: async (input, init) => {
        expect(init?.redirect).toBe("error");
        const url = String(input);
        if (url.includes("redirect.btc.example")) {
          return new Response("moved", { status: 302, headers: { location: "http://169.254.169.254/" } });
        }
        if (url.includes("huge.btc.example")) {
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) { controller.enqueue(new Uint8Array(100).fill(65)); },
            cancel() { cancelled = true; },
          });
          return new Response(stream, { status: 200 });
        }
        return Response.json({ "1": 10 });
      },
    });
    try {
      expect(pool.endpoints[0]?.url).toBe("https://redirect.btc.example");
      await expect(pool.request({ method: "/fee-estimates" })).resolves.toEqual({ "1": 10 });
      expect(cancelled).toBe(true);
      const serialized = JSON.stringify({ events, snapshot: pool.snapshot(), endpoints: pool.endpoints });
      expect(serialized).not.toContain("BTC_PASS");
      expect(serialized).not.toContain("BTC_QUERY");
    } finally {
      pool.close();
    }

    // Deep cause redaction including normalized URL and baseUrl without trailing slash
    const secret = "https://lb.drpc.org/ogrpc?network=bitcoin&dkey=DUMMY_BTC_KEY";
    const pub = "https://lb.drpc.org/ogrpc?network=bitcoin";
    const caller = bitcoinCaller({
      url: secret,
      publicUrl: pub,
      fetchFn: async () => {
        throw new TypeError("fetch failed", { cause: new Error(`dial ${secret}`) });
      },
    });
    const err = await caller({ method: "getblockcount" }).catch((e: unknown) => e) as Error & { cause?: Error };
    expect(err.cause?.message).toBe(`dial ${pub}`);
    expect(err.stack).not.toContain("DUMMY_BTC_KEY");
  });

  test("isolates PoolShareScope across distinct credentials, headers, scopes, and capabilities", () => {
    const shareScope = createPoolScope();
    const first = bitcoin({
      providers: createProviders({ drpc: "KEY_A", includePublicDefaults: false }),
      onDemand: true,
      sharing: { scope: shareScope, key: "btc-shared" },
    });
    try {
      expect(() => bitcoin({
        providers: createProviders({ drpc: "KEY_B", includePublicDefaults: false }),
        onDemand: true,
        sharing: { scope: shareScope, key: "btc-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);

      expect(() => bitcoin({
        providers: createProviders({ drpc: "KEY_A", includePublicDefaults: false }),
        scope: ["blocks"],
        onDemand: true,
        sharing: { scope: shareScope, key: "btc-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      first.close();
      shareScope.close();
    }

    const headerScope = createPoolScope();
    const h1 = bitcoin({
      endpoints: [{ url: "https://rpc.btc.example", headers: { "X-API-Key": "secret-1" } }],
      genesisHash: BITCOIN_MAINNET_GENESIS_HASH,
      onDemand: true,
      sharing: { scope: headerScope, key: "btc-hdr" },
    });
    try {
      expect(() => bitcoin({
        endpoints: [{ url: "https://rpc.btc.example", headers: { "X-API-Key": "secret-2" } }],
        genesisHash: BITCOIN_MAINNET_GENESIS_HASH,
        onDemand: true,
        sharing: { scope: headerScope, key: "btc-hdr" },
      })).toThrow(/different endpoints, credentials, or policy/);

      expect(() => bitcoin({
        endpoints: [{ url: "https://rpc.btc.example", headers: { "X-API-Key": "secret-1" }, capabilities: { esplora: true } }],
        genesisHash: BITCOIN_MAINNET_GENESIS_HASH,
        onDemand: true,
        sharing: { scope: headerScope, key: "btc-hdr" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      h1.close();
      headerScope.close();
    }
  });
});

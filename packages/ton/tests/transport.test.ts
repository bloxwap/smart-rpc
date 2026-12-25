import { createProviders } from "@smart-rpc/core";
import { describe, expect, test } from "vitest";
import {
  ton,
  tonCaller,
  TON_BLOCK_TIME_MS,
  TON_MAINNET_CAIP,
  TON_MAINNET_ENDPOINTS,
  TON_MAINNET_INIT_HASH,
  TON_MAINNET_REGISTRY,
  TON_MAINNET_WORKCHAIN_CAIP,
  TON_NATIVE_CURRENCY,
  TON_RPC_URL,
  TON_TESTNET_CAIP,
  TON_TESTNET_ENDPOINTS,
  TON_TESTNET_INIT_HASH,
  TON_TESTNET_REGISTRY,
  TON_TESTNET_WORKCHAIN_CAIP,
} from "../src/index.js";
import {
  compileSafeTonMethod,
  isHeadSensitiveTonMethod,
  isTonAlreadyKnown,
  isTonRateLimit,
  isTonRebroadcast,
  parseTonInitHash,
  parseTonSeqno,
  tonCachePolicy,
} from "../src/methods.js";

describe("TON HTTP API v2 transport", () => {
  test("configures mainnet and testnet defaults without opening connections", () => {
    const main = ton();
    const testPool = ton({ network: "testnet", blockTimeMs: 4_000, verifyIdentity: false });
    try {
      expect(main.chainIds).toEqual([TON_MAINNET_CAIP, TON_MAINNET_WORKCHAIN_CAIP]);
      expect(main.endpoints.map(({ url }) => url)).toEqual(TON_MAINNET_ENDPOINTS);
      expect(TON_MAINNET_REGISTRY[0]!.url).toBe(TON_RPC_URL);
      expect(TON_NATIVE_CURRENCY).toEqual({ name: "Toncoin", symbol: "TON", decimals: 9 });
      expect(TON_BLOCK_TIME_MS).toBe(5_000);

      expect(testPool.chainIds).toEqual([TON_TESTNET_CAIP, TON_TESTNET_WORKCHAIN_CAIP]);
      expect(testPool.endpoints.map(({ url }) => url)).toEqual(TON_TESTNET_ENDPOINTS);
      expect(TON_TESTNET_REGISTRY.length).toBe(1);
    } finally {
      main.close();
      testPool.close();
    }
  });

  test("quarantines wrong TON network zero-state hash before routing reads", async () => {
    const calls: { url: string; method: string; params: Record<string, unknown> }[] = [];
    const client = ton({
      endpoints: [
        "https://wrong.ton.example",
        { url: "https://good.ton.example", unsupportedMethods: ["getTokenData"], scope: ["state", "blocks"] },
      ],
      fetchFn: async (input, init) => {
        const url = String(input);
        const req = JSON.parse(String(init?.body)) as { id: string; method: string; params: Record<string, unknown> };
        calls.push({ url, method: req.method, params: req.params });
        if (req.method === "getMasterchainInfo") {
          return Response.json({
            ok: true,
            id: req.id,
            result: {
              last: { seqno: 112448184 },
              init: { root_hash: url.includes("wrong") ? TON_TESTNET_INIT_HASH : TON_MAINNET_INIT_HASH },
            },
          });
        }
        return Response.json({ ok: true, id: req.id, result: "222859503088287" });
      },
      headLag: { probeInterval: false },
      routing: "best",
      race: false,
      scope: ["state", "blocks"],
    });
    try {
      await expect(client.request({ method: "getAddressBalance", params: [{ address: "Ef8AAA" }] })).resolves.toBe("222859503088287");
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      expect(calls.filter(({ method }) => method === "getAddressBalance").map(({ url }) => url)).toEqual(["https://good.ton.example"]);
      await expect(client.request({ method: "getTokenData" })).rejects.toThrow();
    } finally {
      client.close();
    }
  });

  test("handles Toncenter error envelopes, redaction, param normalization, and provider merging", async () => {
    const caller = tonCaller({
      url: "https://secret.ton.example/my-secret",
      publicUrl: "https://secret.ton.example/[redacted]",
      headers: { "x-api-key": "k" },
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { method: string; params: Record<string, unknown> };
        if (body.method === "ok_obj") return Response.json({ ok: true, error: null, result: body.params });
        if (body.method === "rate_limit") return Response.json({ ok: false, result: "Ratelimit exceed", code: 429 }, { status: 429 });
        if (body.method === "err_str") return Response.json({ ok: false, error: "LiteServer error" });
        if (body.method === "err_obj") return Response.json({ ok: false, error: { message: "Bad params", code: -32602 } });
        if (body.method === "http_empty") return new Response("", { status: 503 });
        if (body.method === "http_text") return new Response("gateway down", { status: 502 });
        if (body.method === "bad_json") return new Response("{not-json", { status: 200 });
        if (body.method === "array_json") return Response.json([1, 2]);
        if (body.method === "throw_secret_nostatus") throw new Error("fetch https://secret.ton.example/my-secret timeout");
        if (body.method === "throw_secret") {
          const err = new Error("fetch https://secret.ton.example/my-secret failed");
          Object.defineProperty(err, "status", { value: 500 });
          throw err;
        }
        if (body.method === "throw_plain") throw "plain-fail";
        throw new Error("boom");
      },
    });
    await expect(caller({ method: "ok_obj", params: { address: "EQ1" } })).resolves.toEqual({ address: "EQ1" });
    await expect(caller({ method: "ok_obj", params: [{ address: "EQ2" }] })).resolves.toEqual({ address: "EQ2" });
    await expect(caller({ method: "ok_obj", params: ["ignored"] })).resolves.toEqual({});
    await expect(caller({ method: "rate_limit" })).rejects.toMatchObject({ message: "Ratelimit exceed", status: 429, code: 429 });
    await expect(caller({ method: "err_str" })).rejects.toThrow("LiteServer error");
    await expect(caller({ method: "err_obj" })).rejects.toMatchObject({ message: "Bad params", code: -32602 });
    await expect(caller({ method: "http_empty" })).rejects.toThrow("TON JSON-RPC HTTP 503");
    await expect(caller({ method: "http_text" })).rejects.toThrow("gateway down");
    await expect(caller({ method: "bad_json" })).rejects.toThrow("invalid response");
    await expect(caller({ method: "array_json" })).rejects.toThrow("invalid response");
    await expect(caller({ method: "throw_secret_nostatus" })).rejects.toThrow("fetch https://secret.ton.example/[redacted] timeout");
    await expect(caller({ method: "throw_secret" })).rejects.toMatchObject({
      message: "fetch https://secret.ton.example/[redacted] failed",
      status: 500,
    });
    await expect(caller({ method: "throw_plain" })).rejects.toThrow("plain-fail");
    await expect(caller({ method: "throw_other" })).rejects.toThrow("boom");

    const plainCaller = tonCaller({ url: "https://plain.ton.example", fetchFn: async () => Response.json({ ok: true, result: "ok" }) });
    await expect(plainCaller({ method: "getMasterchainInfo" })).resolves.toBe("ok");

    // Provider merging
    const emptyP = ton({ providers: createProviders({ custom: { "eip155:1": [{ url: "https://eth.example" }] } }) });
    const dedupP = ton({
      providers: createProviders({
        custom: {
          [TON_MAINNET_CAIP]: [{ url: "https://keyed.ton.example" }],
          [TON_MAINNET_WORKCHAIN_CAIP]: [{ url: "https://keyed.ton.example" }],
        },
      }),
    });
    const keyedOnly = ton({
      network: "testnet",
      initHash: TON_TESTNET_INIT_HASH,
      providers: createProviders({
        includePublicDefaults: false,
        custom: { [TON_TESTNET_CAIP]: [{ url: "https://keyed-test.ton.example" }] },
      }),
    });
    try {
      expect(emptyP.endpoints.map(({ url }) => url)).toEqual(TON_MAINNET_ENDPOINTS);
      expect(dedupP.endpoints.map(({ url }) => url)).toEqual(["https://keyed.ton.example", ...TON_MAINNET_ENDPOINTS]);
      expect(keyedOnly.endpoints.map(({ url }) => url)).toEqual(["https://keyed-test.ton.example"]);
    } finally {
      emptyP.close();
      dedupP.close();
      keyedOnly.close();
    }
  });

  test("classifies TON methods, seqno, init hash, errors, and cache policy", () => {
    const safe = compileSafeTonMethod(["getAddressBalance"], ["customRead", "sendUnsafe"]);
    expect(safe("getAddressBalance")).toBe(false);
    expect(safe("getMasterchainInfo")).toBe(true);
    expect(safe("customRead")).toBe(true);
    expect(safe("sendUnsafe")).toBe(false);
    expect(compileSafeTonMethod()("getAddressBalance")).toBe(true);

    expect(isTonRebroadcast("sendBoc")).toBe(true);
    expect(isTonRebroadcast("sendBocReturnHash")).toBe(true);
    expect(isTonRebroadcast("getMasterchainInfo")).toBe(false);

    expect(isTonAlreadyKnown(new Error("duplicate message"))).toBe(true);
    expect(isTonAlreadyKnown("already in mempool")).toBe(true);
    expect(isTonAlreadyKnown(new Error("other"))).toBe(false);

    const rateErr = new Error("x");
    Object.defineProperty(rateErr, "status", { value: 429 });
    expect(isTonRateLimit(rateErr)).toBe(true);
    expect(isTonRateLimit("Ratelimit exceed")).toBe(true);
    expect(isTonRateLimit(new Error("other"))).toBe(false);

    expect(isHeadSensitiveTonMethod("getMasterchainInfo")).toBe(true);
    expect(isHeadSensitiveTonMethod("detectAddress")).toBe(false);

    expect(parseTonSeqno({ last: { seqno: 123 } })).toBe(123);
    expect(parseTonSeqno({ last: {} })).toBeNull();
    expect(parseTonSeqno(null)).toBeNull();

    expect(parseTonInitHash({ init: { root_hash: TON_MAINNET_INIT_HASH } })).toBe(TON_MAINNET_INIT_HASH);
    expect(parseTonInitHash({ init: { root_hash: "" } })).toBeNull();
    expect(parseTonInitHash(null)).toBeNull();

    const cache = tonCachePolicy();
    expect(cache.classify("getBlockHeader", undefined)).toBe("immutable");
    expect(cache.classify("getAddressBalance", undefined)).toBe("fresh");
    expect(cache.classify("sendBoc", undefined)).toBe(false);

    expect(() => tonCaller({ url: "javascript:alert(1)" })).toThrow(/http: or https:/);
  });

  test("preserves Retry-After headers on rate-limited TON errors", async () => {
    const caller = tonCaller({
      url: "https://ton.example",
      fetchFn: async () => new Response("rate limit", { status: 429, headers: { "retry-after": "9" } }),
    });
    const err = await caller({ method: "getMasterchainInfo" }).catch((e: unknown) => e) as Error & { headers?: Headers };
    expect(err.headers?.get("retry-after")).toBe("9");
  });
});

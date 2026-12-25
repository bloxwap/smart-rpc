import { createProviders } from "@smart-rpc/core";
import { describe, expect, test } from "vitest";
import {
  xrpl,
  xrplCaller,
  XRPL_LEDGER_TIME_MS,
  XRPL_MAINNET_ALIAS_CAIP,
  XRPL_MAINNET_CAIP,
  XRPL_MAINNET_ENDPOINTS,
  XRPL_MAINNET_NETWORK_ID,
  XRPL_MAINNET_REGISTRY,
  XRPL_NATIVE_CURRENCY,
  XRPL_RPC_URL,
  XRPL_TESTNET_ALIAS_CAIP,
  XRPL_TESTNET_CAIP,
  XRPL_TESTNET_ENDPOINTS,
  XRPL_TESTNET_NETWORK_ID,
  XRPL_TESTNET_REGISTRY,
} from "../src/index.js";
import {
  compileSafeXrplMethod,
  isHeadSensitiveXrplMethod,
  isXrplAlreadyKnown,
  isXrplRateLimit,
  isXrplRebroadcast,
  parseXrplLedgerIndex,
  parseXrplNetworkId,
  xrplCachePolicy,
} from "../src/methods.js";

describe("XRPL JSON-RPC transport", () => {
  test("configures mainnet and testnet defaults without opening connections", () => {
    const main = xrpl();
    const testPool = xrpl({ network: "testnet", blockTimeMs: 3_500, verifyIdentity: false });
    try {
      expect(main.chainIds).toEqual([XRPL_MAINNET_CAIP, XRPL_MAINNET_ALIAS_CAIP]);
      expect(main.endpoints.map(({ url }) => url)).toEqual(XRPL_MAINNET_ENDPOINTS);
      expect(XRPL_MAINNET_REGISTRY[0]!.url).toBe(XRPL_RPC_URL);
      expect(XRPL_NATIVE_CURRENCY).toEqual({ name: "XRP", symbol: "XRP", decimals: 6 });
      expect(XRPL_LEDGER_TIME_MS).toBe(4_000);
      expect(XRPL_MAINNET_NETWORK_ID).toBe(0);
      expect(XRPL_TESTNET_NETWORK_ID).toBe(1);

      expect(testPool.chainIds).toEqual([XRPL_TESTNET_CAIP, XRPL_TESTNET_ALIAS_CAIP]);
      expect(testPool.endpoints.map(({ url }) => url)).toEqual(XRPL_TESTNET_ENDPOINTS);
      expect(XRPL_TESTNET_REGISTRY.length).toBe(2);
    } finally {
      main.close();
      testPool.close();
    }
  });

  test("quarantines wrong XRPL network_id before routing reads", async () => {
    const calls: { url: string; method: string }[] = [];
    const client = xrpl({
      endpoints: [
        "https://wrong.xrpl.example",
        { url: "https://good.xrpl.example", unsupportedMethods: ["amm_info"], scope: ["blocks", "state"] },
      ],
      fetchFn: async (input, init) => {
        const url = String(input);
        const req = JSON.parse(String(init?.body)) as { method: string };
        calls.push({ url, method: req.method });
        if (req.method === "server_info") {
          return Response.json({
            result: {
              status: "success",
              info: {
                ...(url.includes("wrong") ? { network_id: 1 } : {}),
                validated_ledger: { seq: 109053886 },
              },
            },
          });
        }
        return Response.json({ result: { status: "success", ledger_index: 109053886 } });
      },
      headLag: { probeInterval: false },
      routing: "best",
      race: false,
      scope: ["blocks", "state"],
    });
    try {
      await expect(client.request({ method: "ledger_closed" })).resolves.toMatchObject({ ledger_index: 109053886 });
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      expect(calls.filter(({ method }) => method === "ledger_closed").map(({ url }) => url)).toEqual(["https://good.xrpl.example"]);
      await expect(client.request({ method: "amm_info" })).rejects.toThrow();
    } finally {
      client.close();
    }
  });

  test("handles rippled error envelopes, redaction, param normalization, and provider merging", async () => {
    const caller = xrplCaller({
      url: "https://secret.xrpl.example/key123",
      publicUrl: "https://secret.xrpl.example/[redacted]",
      headers: { "x-token": "abc" },
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { method: string; params: unknown[] };
        if (body.method === "ok_echo") return Response.json({ error: null, result: { status: "success", params: body.params } });
        if (body.method === "err_msg") return Response.json({ result: { status: "error", error: "actNotFound", error_code: 19, error_message: "Account not found." } });
        if (body.method === "err_code_only") return Response.json({ result: { status: "error", error: "slowDown" } });
        if (body.method === "rpc_err_str") return Response.json({ error: "method unavailable" }, { status: 400 });
        if (body.method === "rpc_err_obj") return Response.json({ error: { message: "invalid", code: -32601 } }, { status: 400 });
        if (body.method === "http_empty") return new Response("", { status: 503 });
        if (body.method === "http_text") return new Response("service unavailable", { status: 503 });
        if (body.method === "bad_json") return new Response("{broken", { status: 200 });
        if (body.method === "array_json") return Response.json([1, 2]);
        if (body.method === "throw_secret_nostatus") throw new Error("failed https://secret.xrpl.example/key123 timeout");
        if (body.method === "throw_secret") {
          const e = new Error("failed https://secret.xrpl.example/key123 down");
          Object.defineProperty(e, "status", { value: 502 });
          throw e;
        }
        if (body.method === "throw_plain") throw "plain-xrpl";
        throw new Error("generic");
      },
    });
    await expect(caller({ method: "ok_echo", params: [{ account: "r1" }] })).resolves.toMatchObject({ params: [{ account: "r1" }] });
    await expect(caller({ method: "ok_echo", params: { account: "r2" } })).resolves.toMatchObject({ params: [{ account: "r2" }] });
    await expect(caller({ method: "ok_echo", params: undefined })).resolves.toMatchObject({ params: [{}] });
    await expect(caller({ method: "err_msg" })).rejects.toMatchObject({ message: "Account not found.", code: 19 });
    await expect(caller({ method: "err_code_only" })).rejects.toThrow("slowDown");
    await expect(caller({ method: "rpc_err_str" })).rejects.toThrow("method unavailable");
    await expect(caller({ method: "rpc_err_obj" })).rejects.toMatchObject({ message: "invalid", code: -32601 });
    await expect(caller({ method: "http_empty" })).rejects.toThrow("XRPL JSON-RPC HTTP 503");
    await expect(caller({ method: "http_text" })).rejects.toThrow("service unavailable");
    await expect(caller({ method: "bad_json" })).rejects.toThrow("invalid response");
    await expect(caller({ method: "array_json" })).rejects.toThrow("invalid response");
    await expect(caller({ method: "throw_secret_nostatus" })).rejects.toThrow("failed https://secret.xrpl.example/[redacted] timeout");
    await expect(caller({ method: "throw_secret" })).rejects.toMatchObject({
      message: "failed https://secret.xrpl.example/[redacted] down",
      status: 502,
    });
    await expect(caller({ method: "throw_plain" })).rejects.toThrow("plain-xrpl");
    await expect(caller({ method: "throw_other" })).rejects.toThrow("generic");

    const plainCaller = xrplCaller({
      url: "https://plain.xrpl.example",
      fetchFn: async () => Response.json({ result: { status: "success", ledger_index: 100 } }),
    });
    await expect(plainCaller({ method: "ledger_closed" })).resolves.toMatchObject({ ledger_index: 100 });

    // Provider merging
    const emptyP = xrpl({ providers: createProviders({ custom: { "eip155:1": [{ url: "https://eth.example" }] } }) });
    const dedupP = xrpl({
      providers: createProviders({
        custom: {
          [XRPL_MAINNET_CAIP]: [{ url: "https://keyed.xrpl.example" }],
          [XRPL_MAINNET_ALIAS_CAIP]: [{ url: "https://keyed.xrpl.example" }],
        },
      }),
    });
    const keyedOnly = xrpl({
      network: "testnet",
      networkId: XRPL_TESTNET_NETWORK_ID,
      providers: createProviders({
        includePublicDefaults: false,
        custom: { [XRPL_TESTNET_CAIP]: [{ url: "https://keyed-test.xrpl.example" }] },
      }),
    });
    try {
      expect(emptyP.endpoints.map(({ url }) => url)).toEqual(XRPL_MAINNET_ENDPOINTS);
      expect(dedupP.endpoints.map(({ url }) => url)).toEqual(["https://keyed.xrpl.example", ...XRPL_MAINNET_ENDPOINTS]);
      expect(keyedOnly.endpoints.map(({ url }) => url)).toEqual(["https://keyed-test.xrpl.example"]);
    } finally {
      emptyP.close();
      dedupP.close();
      keyedOnly.close();
    }
  });

  test("classifies XRPL methods, ledger index, network_id, errors, and cache policy", () => {
    const safe = compileSafeXrplMethod(["account_info"], ["custom_read", "submit_bad"]);
    expect(safe("account_info")).toBe(false);
    expect(safe("ledger_closed")).toBe(true);
    expect(safe("custom_read")).toBe(true);
    expect(safe("submit_bad")).toBe(false);
    expect(compileSafeXrplMethod()("account_info")).toBe(true);

    expect(isXrplRebroadcast("submit")).toBe(true);
    expect(isXrplRebroadcast("submit_multisigned")).toBe(true);
    expect(isXrplRebroadcast("fee")).toBe(false);

    expect(isXrplAlreadyKnown(new Error("tefALREADY"))).toBe(true);
    expect(isXrplAlreadyKnown("terQUEUED")).toBe(true);
    expect(isXrplAlreadyKnown(new Error("other"))).toBe(false);

    const rateErr = new Error("x");
    Object.defineProperty(rateErr, "status", { value: 429 });
    expect(isXrplRateLimit(rateErr)).toBe(true);
    expect(isXrplRateLimit("slowDown")).toBe(true);
    expect(isXrplRateLimit(new Error("other"))).toBe(false);

    expect(isHeadSensitiveXrplMethod("ledger_closed")).toBe(true);
    expect(isHeadSensitiveXrplMethod("tx")).toBe(false);

    expect(parseXrplLedgerIndex({ ledger_index: 100 })).toBe(100);
    expect(parseXrplLedgerIndex({ info: { validated_ledger: { seq: 200 } } })).toBe(200);
    expect(parseXrplLedgerIndex({})).toBeNull();
    expect(parseXrplLedgerIndex(null)).toBeNull();

    expect(parseXrplNetworkId({ info: { validated_ledger: { seq: 1 } } })).toBe(0);
    expect(parseXrplNetworkId({ info: { network_id: 1, validated_ledger: { seq: 1 } } })).toBe(1);
    expect(parseXrplNetworkId({ info: { network_id: -1, validated_ledger: { seq: 1 } } })).toBeNull();
    expect(parseXrplNetworkId({ info: { validated_ledger: { seq: Number.NaN } } })).toBeNull();
    expect(parseXrplNetworkId({ info: {} })).toBeNull();
    expect(parseXrplNetworkId(null)).toBeNull();

    const cache = xrplCachePolicy();
    expect(cache.classify("tx", undefined)).toBe("immutable");
    expect(cache.classify("account_info", undefined)).toBe("fresh");
    expect(cache.classify("submit", undefined)).toBe(false);

    expect(() => xrplCaller({ url: "ftp://xrpl.example" })).toThrow(/http: or https:/);
  });

  test("preserves Retry-After headers on rate-limited XRPL errors", async () => {
    const caller = xrplCaller({
      url: "https://xrpl.example",
      fetchFn: async () => new Response("slowDown", { status: 429, headers: { "retry-after": "11" } }),
    });
    const err = await caller({ method: "server_info" }).catch((e: unknown) => e) as Error & { headers?: Headers };
    expect(err.headers?.get("retry-after")).toBe("11");
  });
});

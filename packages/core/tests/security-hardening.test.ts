import { describe, expect, test } from "vitest";

import {
  categorizeRpcMethod,
  compileRequestScope,
  createPool,
  credentialKey,
  DEFAULT_MAX_RESPONSE_BYTES,
  defaultPublicUrl,
  joinSafeSubpath,
  objectIdentity,
  readResponseText,
  redactError,
  redactToError,
  resolveMaxResponseBytes,
  resolvePublicUrl,
  urlRedactionPairs,
  type PoolEndpointConfig,
} from "../src/index.js";
import { assertHttpUrl } from "../src/http-util.js";
import { evmPolicy, pool } from "./helpers.js";

describe("http-util security helpers", () => {
  test("resolveMaxResponseBytes validates limits", () => {
    expect(resolveMaxResponseBytes(undefined)).toBe(DEFAULT_MAX_RESPONSE_BYTES);
    expect(resolveMaxResponseBytes(1024)).toBe(1024);
    for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => resolveMaxResponseBytes(bad, "test limit")).toThrow("test limit must be a positive safe integer");
    }
  });

  test("readResponseText blocks 3xx redirects, oversized content-length, oversized streams, and oversized non-stream bodies", async () => {
    // 3xx redirect response (defense in depth when fetchFn ignores redirect: "error")
    let redirectCancelled = false;
    const redirectStream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("redirect body")); },
      cancel() { redirectCancelled = true; },
    });
    const redirectResp = new Response(redirectStream, { status: 302, headers: { location: "http://169.254.169.254/" } });
    await expect(readResponseText(redirectResp, 1024)).rejects.toMatchObject({
      message: expect.stringContaining("HTTP redirects are not allowed"),
      status: 302,
    });
    expect(redirectCancelled).toBe(true);

    // Opaque redirect type
    const opaqueRedirect = {
      status: 0,
      type: "opaqueredirect",
      body: null,
      headers: new Headers(),
      text: async () => "",
    } as unknown as Response;
    await expect(readResponseText(opaqueRedirect, 1024)).rejects.toThrow("HTTP redirects are not allowed");

    // Declared content-length over limit cancels body without reading
    let clCancelled = false;
    const clStream = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode("abcdef")); },
      cancel() { clCancelled = true; },
    });
    const clResp = new Response(clStream, { status: 200, headers: { "content-length": "9999" } });
    await expect(readResponseText(clResp, 100)).rejects.toThrow("exceeded maximum size of 100 bytes");
    expect(clCancelled).toBe(true);

    // Non-numeric / blank content-length falls through to actual stream check
    const blankCl = new Response("ok", { status: 200, headers: { "content-length": "   " } });
    await expect(readResponseText(blankCl, 100)).resolves.toBe("ok");

    // Oversized stream cancels early via reader.cancel()
    let streamCancelled = false;
    let pulled = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(64).fill(65));
      },
      cancel() {
        streamCancelled = true;
      },
    });
    await expect(readResponseText(new Response(hugeStream, { status: 200 }), 100)).rejects.toThrow(
      "exceeded maximum size of 100 bytes",
    );
    expect(streamCancelled).toBe(true);
    expect(pulled).toBe(2);

    // Non-stream response (body === null) checks UTF-8 byte length
    const emptyBodyResp = new Response(null, { status: 200 });
    await expect(readResponseText(emptyBodyResp, 10)).resolves.toBe("");
    const mockOversizedNoBody = {
      status: 200,
      type: "basic",
      headers: new Headers(),
      body: null,
      text: async () => "x".repeat(50),
    } as unknown as Response;
    await expect(readResponseText(mockOversizedNoBody, 10)).rejects.toThrow("exceeded maximum size of 10 bytes");

    // Multi-chunk UTF-8 stream within limit decodes properly
    const enc = new TextEncoder().encode("héllo world");
    const multiChunk = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.subarray(0, 2));
        controller.enqueue(enc.subarray(2));
        controller.close();
      },
    });
    await expect(readResponseText(new Response(multiChunk), 100)).resolves.toBe("héllo world");
  });

  test("defaultPublicUrl, resolvePublicUrl, urlRedactionPairs, credentialKey, objectIdentity, and joinSafeSubpath", () => {
    expect(defaultPublicUrl("https://user:pass@rpc.example/v2/KEY")).toBe("https://rpc.example");
    expect(defaultPublicUrl("https://rpc.example?api_key=SECRET")).toBe("https://rpc.example");
    expect(defaultPublicUrl("https://rpc.example/v2/public")).toBeUndefined();
    expect(defaultPublicUrl("not a url")).toBeUndefined();
    expect(resolvePublicUrl("https://rpc.example?api_key=SECRET")).toBe("https://rpc.example");
    expect(resolvePublicUrl("https://rpc.example?api_key=SECRET", "https://custom.pub")).toBe("https://custom.pub");
    expect(resolvePublicUrl("https://rpc.example/rpc")).toBe("https://rpc.example/rpc");

    // Pairs include raw, href, userinfo-stripped href, trailing-slash-trimmed, extra, and non-URL secrets
    const pairs = urlRedactionPairs(
      "https://user:pass@rpc.example/v2/KEY/",
      "https://rpc.example",
      [["https://rpc.example/v2/KEY/jsonrpc", "https://rpc.example/jsonrpc"], ["", "x"], ["same", "same"]],
    );
    expect(pairs.some(([s]) => s === "https://user:pass@rpc.example/v2/KEY/")).toBe(true);
    expect(pairs.some(([s]) => s === "https://rpc.example/v2/KEY")).toBe(true);
    expect(pairs.some(([s]) => s === "https://rpc.example/v2/KEY/jsonrpc")).toBe(true);
    expect(pairs[0]![0].length).toBeGreaterThanOrEqual(pairs.at(-1)![0].length);
    expect(urlRedactionPairs("plain-secret-token", "[redacted]")).toEqual([["plain-secret-token", "[redacted]"]]);
    expect(urlRedactionPairs("https://same.example", "https://same.example")).toEqual([]);
    expect(urlRedactionPairs("https://same.example", undefined)).toEqual([]);

    // credentialKey and objectIdentity
    expect(credentialKey(undefined)).toBeUndefined();
    expect(credentialKey({})).toBeUndefined();
    expect(credentialKey({ "X-B": "2", "x-a": "1" })).toBe(credentialKey({ "X-A": "1", "x-b": "2" }));
    expect(credentialKey(undefined, "https://secret")).not.toBe(credentialKey(undefined, "https://other"));
    const fnA = () => undefined;
    const fnB = () => undefined;
    expect(objectIdentity(undefined)).toBe("");
    expect(objectIdentity(fnA)).toBe(objectIdentity(fnA));
    expect(objectIdentity(fnA)).not.toBe(objectIdentity(fnB));

    // joinSafeSubpath
    expect(joinSafeSubpath("https://api.example/v2/", "/wallet/getnowblock")).toBe("https://api.example/v2/wallet/getnowblock");
    expect(joinSafeSubpath("https://api.example", "wallet/getnowblock")).toBe("https://api.example/wallet/getnowblock");
    expect(joinSafeSubpath("https://api.example/v2?key=1", "wallet/getnowblock")).toBe("https://api.example/v2/wallet/getnowblock?key=1");
    for (const bad of [
      "",
      "/",
      "wallet/../admin",
      "/block/../../secret",
      "wallet/getnowblock?x=1",
      "wallet/getnowblock#frag",
      "wallet\\..\\admin",
      "//evil.example/steal",
      "wallet//getnowblock",
    ]) {
      expect(() => joinSafeSubpath("https://api.example/v2", bad)).toThrow("Invalid RPC subpath.");
    }
    expect(() => joinSafeSubpath("https://api.example/v2#hash", "wallet/getnowblock")).toThrow("Invalid RPC subpath.");
  });

  test("redactError recursively scrubs string fields, metaMessages, nested data, circular refs, and read-only properties", () => {
    const secret = "https://u:p@rpc.example/v2/SECRET_TOKEN";
    const pub = "https://rpc.example";
    const pairs = urlRedactionPairs(secret, pub);

    // Empty pairs & primitives
    expect(redactError("unchanged", [])).toBe("unchanged");
    expect(redactError(`leak ${secret}`, pairs)).toBe(`leak ${pub}`);
    expect(redactError(42, pairs)).toBe(42);
    expect(redactError(null, pairs)).toBeNull();

    // Writable error with metaMessages (including non-string entry), nested/cyclic/deep data, stack, and cyclic cause
    const cyclicData: Record<string, unknown> = { nested: [`hit ${secret}`, 123] };
    cyclicData.self = cyclicData;
    const deepData = { a: { b: { c: { d: { e: { f: { g: `deep ${secret}` } } } } } } };
    const cleanData = { untouched: "ok", arr: [1, 2] };
    const inner = new Error(`inner https://rpc.example/v2/SECRET_TOKEN`);
    const outer = Object.assign(new Error(`outer ${secret}`, { cause: inner }), {
      url: secret,
      shortMessage: `short ${secret}`,
      details: `details ${secret}`,
      metaMessages: [`URL: ${secret}`, 99],
      data: { cyclicData, deepData, cleanData },
    });
    // Create circular cause chain
    Object.defineProperty(inner, "cause", { value: outer, configurable: true, writable: true });

    const scrubbed = redactError(outer, pairs) as typeof outer;
    expect(scrubbed).toBe(outer);
    expect(scrubbed.message).toBe(`outer ${pub}`);
    expect(scrubbed.url).toBe(pub);
    expect(scrubbed.shortMessage).toBe(`short ${pub}`);
    expect(scrubbed.details).toBe(`details ${pub}`);
    expect(scrubbed.stack).not.toContain("SECRET_TOKEN");
    expect(scrubbed.metaMessages).toEqual([`URL: ${pub}`, 99]);
    expect(((scrubbed.data as unknown as { cyclicData: { nested: unknown[] } }).cyclicData.nested)[0]).toBe(`hit ${pub}`);
    expect(inner.message).toBe(`inner ${pub}`);

    // Read-only error with metadata (frozen object / DOMException / non-writable metaMessages & data)
    const frozen = Object.freeze({
      name: "ViemLikeError",
      message: `msg ${secret}`,
      shortMessage: `short ${secret}`,
      details: `details ${secret}`,
      url: secret,
      status: 502,
      code: -32000,
      headers: new Headers({ "retry-after": "3" }),
      metaMessages: [`URL: ${secret}`, 7],
      data: { info: `data ${secret}` },
      stack: `Error: ${secret}\n  at fn`,
    });
    const replaced = redactToError(frozen, pairs) as Error & {
      status?: number;
      code?: number;
      headers?: Headers;
      shortMessage?: string;
      details?: string;
      url?: string;
      metaMessages?: unknown[];
      data?: unknown;
    };
    expect(replaced).toBeInstanceOf(Error);
    expect(replaced.name).toBe("ViemLikeError");
    expect(replaced.status).toBe(502);
    expect(replaced.code).toBe(-32000);
    expect(replaced.headers?.get("retry-after")).toBe("3");
    expect(replaced.message).toBe(`msg ${pub}`);
    expect(replaced.shortMessage).toBe(`short ${pub}`);
    expect(replaced.details).toBe(`details ${pub}`);
    expect(replaced.url).toBe(pub);
    expect(replaced.metaMessages).toEqual([`URL: ${pub}`, 7]);
    expect(replaced.data).toEqual({ info: `data ${pub}` });
    expect(replaced.stack).not.toContain("SECRET_TOKEN");
    expect(JSON.stringify(replaced)).not.toContain("SECRET_TOKEN");

    // Non-throwing getter-only metaMessages and data still trigger replacement
    const getterTricky: Record<string, unknown> = {};
    Object.defineProperty(getterTricky, "metaMessages", { get: () => [`URL: ${secret}`], set: () => undefined });
    Object.defineProperty(getterTricky, "data", { get: () => `secret ${secret}`, set: () => undefined });
    const trickyReplaced = redactError(getterTricky, pairs) as Error;
    expect(trickyReplaced).toBeInstanceOf(Error);
    expect(trickyReplaced.message).toBe("RPC request failed.");
    expect(JSON.stringify(trickyReplaced)).not.toContain("SECRET_TOKEN");

    // Error with clean metaMessages and clean data leaves the error untouched
    const cleanErr = Object.assign(new Error("plain error"), {
      metaMessages: ["no secrets here"],
      data: { ok: true, list: ["safe"] },
    });
    expect(redactError(cleanErr, pairs)).toBe(cleanErr);
  });
});

describe("core pool state bounds and opaque stateful handles", () => {
  test("bounds endpoint.methods and learnedUnsupported under thousands of unique caller methods and expires learnedUnsupported TTL", async () => {
    let clock = 1_000;
    let failUnsupported = true;
    const seen: string[] = [];
    const ep: PoolEndpointConfig = {
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => {
        seen.push(method);
        if (method.startsWith("unsupported_")) {
          if (failUnsupported) throw Object.assign(new Error("method not found"), { code: -32601 });
          return "healed";
        }
        return "ok";
      },
    };
    const client = pool([ep], { now: () => clock, cache: false, headLag: false, retryCount: 0 });
    try {
      // 400 unique successful methods -> scoreboard methods map stays capped at 256 (+ "*" global = 257)
      for (let i = 0; i < 400; i += 1) {
        await client.request({ method: `custom_ok_${i}` });
      }
      const methodKeys = Object.keys(client.snapshot()[0]!.methods);
      expect(methodKeys.length).toBeLessThanOrEqual(257);

      // 300 unique -32601 unsupported methods -> learnedUnsupported stays capped at 256 (oldest evicted!)
      for (let i = 0; i < 300; i += 1) {
        await expect(client.request({ method: `unsupported_${i}` })).rejects.toThrow();
      }
      // Recent unsupported_299 is still learned unsupported -> rejected locally without calling upstream
      const callsBefore = seen.length;
      await expect(client.request({ method: "unsupported_299" })).rejects.toThrow(/capability|support/i);
      expect(seen.length).toBe(callsBefore);

      // Oldest unsupported_0 was evicted by LRU cap -> allowed to probe upstream again
      failUnsupported = false;
      await expect(client.request({ method: "unsupported_0" })).resolves.toBe("healed");

      // Advance clock past 10-minute TTL -> unsupported_299 expires and heals!
      clock += 10 * 60_000 + 1;
      await expect(client.request({ method: "unsupported_299" })).resolves.toBe("healed");
    } finally {
      client.close();
    }
  });

  test("stateful filter handles are unpredictable 128-bit random hex, capped by LRU, and expire on idle TTL", async () => {
    let clock = 1_000;
    const policy = {
      ...evmPolicy(),
      statefulMethods: {
        create: ["eth_newFilter"],
        use: ["eth_getFilterChanges"],
        release: ["eth_uninstallFilter"],
      },
    };
    const ep: PoolEndpointConfig = {
      id: "a",
      url: "https://a.example",
      call: async ({ method, params }) => (method === "eth_newFilter" ? "0xupstream" : params),
    };
    const client = pool([ep], { now: () => clock, cache: false, headLag: false }, policy);
    try {
      const h1 = await client.request({ method: "eth_newFilter", params: [{}] }) as string;
      const h2 = await client.request({ method: "eth_newFilter", params: [{}] }) as string;
      expect(h1).toMatch(/^0x[0-9a-f]{32}$/);
      expect(h2).toMatch(/^0x[0-9a-f]{32}$/);
      expect(h1).not.toBe(h2);
      // Guessing sequential "0x1" / "0x2" fails
      await expect(client.request({ method: "eth_getFilterChanges", params: ["0x1"] })).rejects.toThrow("Unknown or expired");

      // Active use refreshes idle TTL; idle handle expires after 10 minutes
      clock += 5 * 60_000;
      await expect(client.request({ method: "eth_getFilterChanges", params: [h1] })).resolves.toEqual(["0xupstream"]);
      clock += 6 * 60_000; // 11m since h2 created, 6m since h1 used
      await expect(client.request({ method: "eth_getFilterChanges", params: [h1] })).resolves.toEqual(["0xupstream"]);
      await expect(client.request({ method: "eth_getFilterChanges", params: [h2] })).rejects.toThrow("Unknown or expired");

      // Creating > 512 handles evicts the least-recently-used handle (h1)
      for (let i = 0; i < 515; i += 1) {
        await client.request({ method: "eth_newFilter", params: [{}] });
      }
      await expect(client.request({ method: "eth_getFilterChanges", params: [h1] })).rejects.toThrow("Unknown or expired");
    } finally {
      client.close();
    }
  });
});

describe("observeHead Byzantine outlier rejection", () => {
  test("drops forged external head above HTTP peer consensus and above prior externalHead without poisoning cache or pin", async () => {
    let clock = 0;
    let reads = 0;
    const ep: PoolEndpointConfig = {
      id: "a",
      url: "https://a.example",
      call: async ({ method }) => {
        if (method === "eth_chainId") return "0x1";
        if (method === "eth_blockNumber") return "0x64"; // 100
        reads += 1;
        return `0x${reads.toString(16)}`;
      },
    };
    const client = createPool({
      endpoints: [ep],
      policy: evmPolicy(1, true),
      now: () => clock,
      headLag: { probeInterval: false, maxAhead: 100 },
      cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 1 },
      race: false,
    });
    try {
      await client.probe();
      await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "latest"] })).resolves.toBe("0x1");

      // Rogue WS emits 0x1fffffffffffff: dropped against HTTP consensus (100 + 100)
      client.observeHead({ number: 0x1fffffffffffff });
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x64");
      // Cache hit is NOT broken by the forged head
      await expect(client.request({ method: "eth_getBalance", params: ["0xabc", "latest"] })).resolves.toBe("0x1");
      expect(reads).toBe(1);

      // Legitimate +2 advance IS accepted
      client.observeHead({ number: 102 });
      expect(client.cacheStats().hits).toBe(1);
    } finally {
      client.close();
    }

    // Pre-probe forged head does NOT permanently latch ReadCache.#servedHead or LatestPin.#served
    clock = 0;
    const preProbe = createPool({
      endpoints: [ep],
      policy: evmPolicy(1, true),
      now: () => clock,
      headLag: { probeInterval: false, maxAhead: 100 },
      cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 1 },
      race: false,
    });
    try {
      // Before any HTTP probe, observe legitimate 100 then forged 0x1fffffffffffff -> second is dropped!
      preProbe.observeHead({ number: 100 });
      preProbe.observeHead({ number: 0x1fffffffffffff });
      await expect(preProbe.request({ method: "eth_blockNumber" })).resolves.toBe("0x64");
    } finally {
      preProbe.close();
    }

    // Even if forged head is the VERY FIRST observation before any HTTP probe, once HTTP peers probe at 100,
    // noteHead clears the poisoned externalHead and neither ReadCache nor LatestPin latched 0x1fffffffffffff!
    clock = 0;
    const firstForged = createPool({
      endpoints: [ep],
      policy: evmPolicy(1, true),
      now: () => clock,
      headLag: { probeInterval: false, maxAhead: 100 },
      cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 1 },
      race: false,
    });
    try {
      firstForged.observeHead({ number: 0x1fffffffffffff });
      // Read before probe answers externally without latching #servedHead
      await expect(firstForged.request({ method: "eth_blockNumber" })).resolves.toBe("0x1fffffffffffff");
      // Once HTTP peers corroborate block 100, eth_blockNumber immediately recovers to 0x64!
      await firstForged.probe();
      await expect(firstForged.request({ method: "eth_blockNumber" })).resolves.toBe("0x64");
    } finally {
      firstForged.close();
    }

    // When HTTP peers already answered a non-eth_blockNumber method, newestHead also ignores an outlier externalHead
    clock = 0;
    const twoEp = createPool({
      endpoints: [
        { id: "a", url: "https://a.example", call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0x64") },
        { id: "b", url: "https://b.example", call: async ({ method }) => (method === "eth_chainId" ? "0x1" : "0x64") },
      ],
      policy: evmPolicy(1, false),
      now: () => clock,
      headLag: { probeInterval: false, maxAhead: 50 },
      cache: { refreshInterval: false, maxAgeMs: 60_000, maxStaleBlocks: 1 },
      race: false,
    });
    try {
      await twoEp.probe();
      // Plausible external head (105 <= 100 + 50) beats HTTP best (100) in newestHead
      twoEp.observeHead({ number: 105 });
      await expect(twoEp.request({ method: "eth_blockNumber" })).resolves.toBe("0x69");
    } finally {
      twoEp.close();
    }
  });
});

describe("Tron and Bitcoin scope path canonicalization & traversal rejection", () => {
  test("blocks Tron traversal, query/fragment, slash/case aliases against deny and denyMethods", () => {
    const denyWrites = compileRequestScope({ deny: ["writes"] }, "tron")!;
    const denyExact = compileRequestScope({ denyMethods: ["wallet/broadcasttransaction"] }, "tron")!;
    const allowCustom = compileRequestScope({ allowMethods: ["/wallet/customRead"] }, "tron")!;

    for (const bad of [
      "wallet/../wallet/broadcasttransaction",
      "wallet/../../admin/action",
      "wallet/./broadcasttransaction",
      "wallet/broadcasttransaction?",
      "wallet/broadcasttransaction#frag",
      "wallet/%2e%2e/wallet/broadcasttransaction",
      "wallet\\..\\admin",
      "//wallet/getnowblock",
      "/wallet/a/b",
      "wallet/",
      "/unknown",
    ]) {
      expect(categorizeRpcMethod(bad, "tron")).toBeUndefined();
      expect(denyWrites(bad)).toBe(false);
      expect(denyExact(bad)).toBe(false);
      expect(allowCustom(bad)).toBe(false);
    }
    for (const alias of [
      "wallet/broadcasttransaction",
      "/wallet/broadcasttransaction",
      "WALLET/broadcasttransaction",
      "/WALLET/BroadcastTransaction",
    ]) {
      expect(denyWrites(alias)).toBe(false);
      expect(denyExact(alias)).toBe(false);
    }
    expect(allowCustom("wallet/customread")).toBe(true);
    expect(allowCustom("/WALLET/customRead")).toBe(true);
  });

  test("blocks Bitcoin Esplora traversal, encoding, query/fragment, and case aliases under allowlist and denylist scopes", () => {
    const blocksOnly = compileRequestScope(["blocks"], "bitcoin", "getblockhash")!;
    const denyWrites = compileRequestScope({ deny: ["writes"] }, "bitcoin")!;
    const denyExact = compileRequestScope({ denyMethods: ["sendrawtransaction"] }, "bitcoin")!;

    for (const bad of [
      "/block/../../internal/secret",
      "/blocks/../address/bc1qtest/utxo",
      "/block/%2e%2e/secret",
      "/block/abc?foo=bar",
      "/block/abc#frag",
      "/block/abc\\def",
      "/block//abc",
      "/block/abc\r\n",
      "/TX",
      "/tx/",
      "/tx?",
      "/unknown/path",
    ]) {
      expect(categorizeRpcMethod(bad, "bitcoin")).toBeUndefined();
      expect(blocksOnly(bad)).toBe(false);
      expect(denyWrites(bad)).toBe(false);
    }
    expect(denyExact("SENDRAWTRANSACTION")).toBe(false);
    expect(blocksOnly("/block/000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f")).toBe(true);
    expect(blocksOnly("/blocks/tip/height")).toBe(true);
    expect(blocksOnly("/block-height/0")).toBe(true);
    expect(categorizeRpcMethod("/v1/fees/recommended", "bitcoin")).toBe("gas");
    expect(categorizeRpcMethod("/mempool/txids", "bitcoin")).toBe("state");
    expect(categorizeRpcMethod("/tx/abc123/outspend/0", "bitcoin")).toBe("transactions");
    expect(categorizeRpcMethod("/scripthash/abc123/txs/chain/def456", "bitcoin")).toBe("state");
  });

  test("preserves trailing slash in query strings, validates readResponseText maxBytes, and survives throwing getters in redactError", async () => {
    expect(joinSafeSubpath("https://esplora.example/api?token=abc/", "/blocks/tip/height")).toBe(
      "https://esplora.example/api/blocks/tip/height?token=abc/",
    );
    await expect(readResponseText(new Response("hello world"), Number.NaN)).rejects.toThrow(/positive safe integer/);

    const secret = "https://u:p@rpc.example/SECRET";
    const pub = "https://rpc.example";
    const pairs = urlRedactionPairs(secret, pub);

    const errUndefinedData = Object.assign(new Error("plain"), { data: undefined });
    expect(redactError(errUndefinedData, pairs)).toBe(errUndefinedData);

    const errThrowingData = new Error(`outer ${secret}`);
    Object.defineProperty(errThrowingData, "data", { get() { throw new Error("data boom"); }, enumerable: true });
    const redactedData = redactError(errThrowingData, pairs) as Error;
    expect(redactedData).toBeInstanceOf(Error);
    expect(redactedData.message).toBe(`outer ${pub}`);

    const errThrowingNestedData = Object.assign(new Error("outer"), {
      data: Object.defineProperty({ ok: `x ${secret}` }, "bad", {
        get() { throw new Error("nested boom"); },
        enumerable: true,
      }),
    });
    const redactedNested = redactError(errThrowingNestedData, pairs) as Error & { data?: Record<string, unknown> };
    expect(redactedNested.data?.ok).toBe(`x ${pub}`);

    const errThrowingFields: Record<string, unknown> = {};
    Object.defineProperty(errThrowingFields, "message", { get() { throw new Error("msg boom"); }, enumerable: true });
    Object.defineProperty(errThrowingFields, "metaMessages", { get() { throw new Error("meta boom"); }, enumerable: true });
    Object.defineProperty(errThrowingFields, "cause", { get() { throw new Error("cause boom"); }, enumerable: true });
    const redactedFields = redactError(errThrowingFields, pairs) as Error;
    expect(redactedFields).toBeInstanceOf(Error);
    expect(redactedFields.message).toBe("RPC request failed.");
  });

  test("assertHttpUrl validates http(s) URLs and redactError redacts shared DAGs, __proto__ keys, and hostile Proxies", () => {
    expect(assertHttpUrl("https://rpc.example/path").protocol).toBe("https:");
    expect(assertHttpUrl("http://127.0.0.1:8545", "local rpc").protocol).toBe("http:");
    expect(() => assertHttpUrl("not a url")).toThrow(/valid http\(s\) URL/);
    expect(() => assertHttpUrl("javascript:alert(1)", "custom url")).toThrow(/custom url must use http: or https:/);
    expect(() => assertHttpUrl("file:///etc/passwd")).toThrow(/http: or https:/);

    const secret = "https://u:p@rpc.example/SECRET";
    const pub = "https://rpc.example";
    const pairs = urlRedactionPairs(secret, pub);

    // Shared DAG reference: both branches must be redacted.
    const shared = { info: `leak ${secret}` };
    const sharedErr = Object.assign(new Error("dag"), { data: { a: shared, b: shared } });
    const redactedShared = redactError(sharedErr, pairs) as Error & { data: { a: { info: string }; b: { info: string } } };
    expect(redactedShared.data.a.info).toBe(`leak ${pub}`);
    expect(redactedShared.data.b.info).toBe(`leak ${pub}`);

    // Unchanged shared array & object preserve identity cleanly.
    const cleanArr = [1, 2];
    const cleanObj = { arr: cleanArr, dup: cleanArr };
    const cleanErr = Object.assign(new Error("clean"), { data: cleanObj });
    redactError(cleanErr, pairs);
    expect(cleanErr.data).toBe(cleanObj);

    // Cyclic object containing secret redacts without leaking or overflowing.
    const cyclic: Record<string, unknown> = { info: `cyc ${secret}` };
    cyclic.self = cyclic;
    const cycErr = Object.assign(new Error("cyc"), { data: cyclic });
    const redactedCyc = redactError(cycErr, pairs) as Error & { data: Record<string, unknown> };
    expect(redactedCyc.data.info).toBe(`cyc ${pub}`);
    expect(redactedCyc.data.self).toBe(redactedCyc.data);

    // Own "__proto__" key stays an own property instead of mutating prototype.
    const protoData = JSON.parse(`{"__proto__":{"x":"${secret}"},"m":"${secret}"}`) as Record<string, unknown>;
    const protoErr = Object.assign(new Error("proto"), { data: protoData });
    const redactedProto = redactError(protoErr, pairs) as Error & { data: Record<string, unknown> };
    expect(Object.getPrototypeOf(redactedProto.data)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(redactedProto.data, "__proto__")?.value).toEqual({ x: pub });
    expect(redactedProto.data.m).toBe(pub);

    // Hostile Proxy traps on `has` and `ownKeys` never crash redactError.
    const throwingHas = new Proxy(new Error(`proxy ${secret}`), {
      has() { throw new Error("has trap boom"); },
    });
    const redactedHas = redactError(throwingHas, pairs) as Error;
    expect(redactedHas.message).toBe(`proxy ${pub}`);

    const throwingOwnKeys = new Proxy({ a: secret }, {
      ownKeys() { throw new Error("ownKeys trap boom"); },
    });
    const ownKeysErr = Object.assign(new Error("ownKeys"), { data: throwingOwnKeys });
    const redactedOwnKeys = redactError(ownKeysErr, pairs) as Error & { data: Record<string, unknown> };
    expect(redactedOwnKeys.data).toEqual({});
  });
});

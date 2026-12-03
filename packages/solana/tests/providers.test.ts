import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, type RpcEvent } from "@smart-rpc/core";
import { MAINNET_GENESIS_HASH, MAINNET_REGISTRY, TESTNET_REGISTRY, jsonRpcCaller, solana } from "../src/index.js";

function mockFetch(handler: (url: string, method: string, headers: Headers) => unknown) {
  const calls: { url: string; method: string; headers: Headers }[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as { id: number; method: string };
    calls.push({ url, method: body.method, headers });
    return Response.json({ jsonrpc: "2.0", id: body.id, result: handler(url, body.method, headers) });
  };
  return { calls, fetchFn };
}

describe("solana() keyed providers integration", () => {
  test("prepends keyed providers ahead of cluster defaults, forwards headers, and redacts keys", async () => {
    const events: RpcEvent[] = [];
    const mock = mockFetch((_url, method) => method === "getGenesisHash" ? MAINNET_GENESIS_HASH : 42);
    const providers = createProviders({
      alchemy: { key: "sol-secret-key", weight: 3, headers: { "X-Beta": "2", "X-Alpha": "1" } },
    });
    const pool = solana({
      providers,
      fetchFn: mock.fetchFn,
      headLag: false,
      race: false,
      cache: false,
      routing: "best",
      onEvent: (event) => events.push(event),
    });
    try {
      expect(pool.endpoints).toHaveLength(1 + MAINNET_REGISTRY.length);
      expect(pool.endpoints[0]).toEqual({
        id: "alchemy:solana:mainnet",
        url: "https://solana-mainnet.g.alchemy.com/v2/[redacted]",
        weight: 3,
      });
      await expect(pool.request({ method: "getSlot" })).resolves.toBe(42);
      expect(mock.calls[0]?.url).toBe("https://solana-mainnet.g.alchemy.com/v2/sol-secret-key");
      expect(mock.calls[0]?.headers.get("x-alpha")).toBe("1");
      expect(mock.calls[0]?.headers.get("x-beta")).toBe("2");
      expect(JSON.stringify(events)).not.toContain("sol-secret-key");
      expect(JSON.stringify(pool.snapshot())).not.toContain("sol-secret-key");
    } finally { pool.close(); }
  });

  test("supports includePublicDefaults: false, unsupported cluster fallback, and credential isolation", () => {
    const providers = createProviders({
      alchemy: "sol-key-a",
      includePublicDefaults: false,
    });
    const mainnetOnly = solana({ providers, headLag: false });
    const testnetFallback = solana({ cluster: "testnet", providers, headLag: false });
    try {
      expect(mainnetOnly.endpoints).toHaveLength(1);
      expect(testnetFallback.endpoints).toHaveLength(TESTNET_REGISTRY.length);
    } finally {
      mainnetOnly.close();
      testnetFallback.close();
    }

    const scope = createPoolScope();
    const first = solana({
      providers: createProviders({ alchemy: "sol-key-1", includePublicDefaults: false }),
      headLag: false,
      sharing: { scope, key: "sol" },
    });
    try {
      expect(() => solana({
        providers: createProviders({ alchemy: "sol-key-2", includePublicDefaults: false }),
        headLag: false,
        sharing: { scope, key: "sol" },
      })).toThrow(/incompatible|different|conflict/i);
    } finally { first.close(); scope.close(); }

    // Header-only credentials without publicUrl are also isolated in PoolShareScope.
    const hdrScope = createPoolScope();
    const withHdr = solana({
      endpoints: [{ url: "https://custom.sol.example", headers: { authorization: "Bearer a" } }],
      headLag: false,
      sharing: { scope: hdrScope, key: "sol-hdr" },
    });
    try {
      expect(() => solana({
        endpoints: [{ url: "https://custom.sol.example", headers: { authorization: "Bearer b" } }],
        headLag: false,
        sharing: { scope: hdrScope, key: "sol-hdr" },
      })).toThrow(/incompatible|different|conflict/i);
    } finally { withHdr.close(); hdrScope.close(); }
  });

  test("enforces pool-level and per-provider scopes with onDemand mode on Solana", async () => {
    const mock = mockFetch((_url, method) => (method === "getGenesisHash" ? MAINNET_GENESIS_HASH : 99));
    const providers = createProviders({
      alchemy: { key: "sol-scoped", weight: 3, scope: ["state", "writes"] },
    });
    const pool = solana({
      providers,
      onDemand: true,
      scope: ["state", "blocks", "writes"],
      fetchFn: mock.fetchFn,
      routing: "best",
    });
    try {
      await expect(pool.request({ method: "getBalance", params: ["11111111111111111111111111111111"] })).resolves.toBe(99);
      await expect(pool.request({ method: "getSlot" })).resolves.toBe(99);
      expect(mock.calls.find((c) => c.method === "getBalance")?.url).toContain("sol-scoped");
      expect(mock.calls.find((c) => c.method === "getSlot")?.url).not.toContain("sol-scoped");
      const before = mock.calls.length;
      await expect(pool.request({ method: "getTransaction", params: ["sig"] })).rejects.toThrow(/capability|support/i);
      expect(mock.calls.length).toBe(before);
    } finally { pool.close(); }

    const noVerify = solana({
      endpoints: ["https://sol.example"],
      verifyIdentity: false,
      scope: ["state"],
      onDemand: true,
      fetchFn: mock.fetchFn,
    });
    try {
      await expect(noVerify.request({ method: "getGenesisHash" })).rejects.toThrow(/capability|support/i);
    } finally { noVerify.close(); }

    // Dynamic priority switches Solana pool between free defaults and keyed endpoints.
    let clock = 1_000;
    const timed = mockFetch((_url, method) => {
      clock += 100;
      return method === "getGenesisHash" ? MAINNET_GENESIS_HASH : 99;
    });
    const dyn = solana({
      providers: createProviders({ alchemy: { key: "sol-prio", weight: 2 } }),
      onDemand: true,
      verifyIdentity: false,
      cache: false,
      now: () => clock,
      fetchFn: timed.fetchFn,
      random: () => 0,
    });
    try {
      expect(dyn.snapshot()[0]).toMatchObject({ id: "alchemy:solana:mainnet", tier: "keyed", transport: "http" });
      dyn.setPriority("low");
      await dyn.request({ method: "getSlot" });
      expect(timed.calls.filter((c) => c.method === "getSlot").at(-1)?.url).not.toContain("sol-prio");
      dyn.setPriority("high");
      await dyn.request({ method: "getSlot" });
      expect(timed.calls.filter((c) => c.method === "getSlot").at(-1)?.url).toContain("sol-prio");
    } finally { dyn.close(); }
  });

  test("redacts secret URLs from fetch network errors, response details, nested causes, and plain thrown objects", async () => {
    const secret = "sol-secret-err";
    const secretUrl = `https://solana-mainnet.g.alchemy.com/v2/${secret}`;
    const publicUrl = "https://solana-mainnet.g.alchemy.com/v2/[redacted]";

    // End-to-end through solana() keyed provider: network error with secret URL in message, url, and nested cause.
    const events: RpcEvent[] = [];
    const pool = solana({
      providers: createProviders({ alchemy: secret, includePublicDefaults: false }),
      verifyIdentity: false,
      headLag: false,
      race: false,
      retryCount: 0,
      onEvent: (event) => events.push(event),
      fetchFn: async () => {
        const inner = Object.assign(new Error(`dial tcp ${secretUrl}: ECONNREFUSED`), { url: secretUrl });
        const outer = Object.assign(new Error(`fetch failed for ${secretUrl}`), { url: secretUrl, cause: inner });
        throw outer;
      },
    });
    try {
      const err = await pool.request({ method: "getSlot" }).catch((caught: unknown) => caught);
      expect(err).toBeInstanceOf(Error);
      const errorEvent = events.find((e) => e.type === "error");
      expect(errorEvent).toBeDefined();
      const recorded = errorEvent?.type === "error" ? errorEvent.error as Error & { url?: string; cause?: Error & { url?: string } } : undefined;
      expect(recorded?.message).toBe(`fetch failed for ${publicUrl}`);
      expect(recorded?.url).toBe(publicUrl);
      expect(recorded?.cause?.message).toBe(`dial tcp ${publicUrl}: ECONNREFUSED`);
      expect(recorded?.cause?.url).toBe(publicUrl);
      expect(JSON.stringify(events)).not.toContain(secret);
      expect(JSON.stringify(pool.snapshot())).not.toContain(secret);
    } finally { pool.close(); }

    // Response error details embedding the secret URL are also redacted.
    const httpCall = jsonRpcCaller(
      secretUrl,
      async () => new Response(`denied for ${secretUrl}`, { status: 403 }),
      undefined,
      publicUrl,
    );
    const httpErr = await httpCall({ method: "getSlot" }).catch((caught: unknown) => caught) as Error & { details?: string };
    expect(httpErr.details).toBe(`denied for ${publicUrl}`);

    // Plain non-Error thrown objects (without url/message) redact nested causes cleanly without throwing.
    const plainCall = jsonRpcCaller(
      secretUrl,
      async () => {
        throw { cause: new Error(`failed ${secretUrl}`, { cause: null }) };
      },
      undefined,
      publicUrl,
    );
    const plainErr = await plainCall({ method: "getSlot" }).catch((caught: unknown) => caught) as { cause?: Error };
    expect(plainErr).not.toBeInstanceOf(Error);
    expect(plainErr.cause?.message).toBe(`failed ${publicUrl}`);

    // Circular cause chains terminate at depth 4 without hanging.
    const cyclicCall = jsonRpcCaller(
      secretUrl,
      async () => {
        const cyclic: Record<string, unknown> = { message: `loop ${secretUrl}` };
        cyclic.cause = cyclic;
        throw cyclic;
      },
      undefined,
      publicUrl,
    );
    const cyclicErr = await cyclicCall({ method: "getSlot" }).catch((caught: unknown) => caught) as { message?: string };
    expect(cyclicErr.message).toBe(`loop ${publicUrl}`);

    // When publicUrl matches url, errors pass through without modification.
    const sameUrlCall = jsonRpcCaller(
      publicUrl,
      async () => {
        throw new Error(`timeout ${publicUrl}`);
      },
      undefined,
      publicUrl,
    );
    await expect(sameUrlCall({ method: "getSlot" })).rejects.toThrow(`timeout ${publicUrl}`);
  });

  test("redacts read-only DOMException messages by replacing the error, and passes plain aborts through", async () => {
    const secret = "sol-secret-abort";
    const secretUrl = `https://solana-mainnet.g.alchemy.com/v2/${secret}`;
    const publicUrl = "https://solana-mainnet.g.alchemy.com/v2/[redacted]";
    const callWith = (thrown: unknown) => jsonRpcCaller(secretUrl, async () => {
      throw thrown;
    }, undefined, publicUrl);

    // DOMException.message is getter-only: a new Error keeps the name and redacted message, without the cause.
    for (const name of ["AbortError", "TimeoutError"]) {
      const original = new DOMException(`request to ${secretUrl} aborted`, name);
      const err = await callWith(original)({ method: "getSlot" }).catch((caught: unknown) => caught) as Error;
      expect(err).not.toBe(original);
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe(name);
      expect(err.message).toBe(`request to ${publicUrl} aborted`);
      expect(err.cause).toBeUndefined();
      expect(String(err)).not.toContain(secret);
    }

    // A plain abort without the secret is rethrown untouched.
    const abort = new DOMException("This operation was aborted", "AbortError");
    const abortErr = await callWith(abort)({ method: "getSlot" }).catch((caught: unknown) => caught);
    expect(abortErr).toBe(abort);

    // A real AbortSignal abort surfaces as the original AbortError.
    const controller = new AbortController();
    const signalCall = jsonRpcCaller(secretUrl, (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason as Error));
    }), undefined, publicUrl);
    const pending = signalCall({ method: "getSlot" }, { signal: controller.signal }).catch((caught: unknown) => caught);
    controller.abort();
    const signalErr = await pending as Error;
    expect(signalErr).toBe(controller.signal.reason);
    expect(signalErr.name).toBe("AbortError");

    // A read-only field deeper in the chain under a nameless, messageless object still yields a redacted Error.
    const frozenCause = Object.freeze({ message: `inner ${secretUrl}` });
    const nested = await callWith({ cause: frozenCause })({ method: "getSlot" }).catch((caught: unknown) => caught) as Error;
    expect(nested).toBeInstanceOf(Error);
    expect(nested.name).toBe("Error");
    expect(nested.message).toBe(`Solana RPC request to ${publicUrl} failed.`);
    expect(nested.cause).toBeUndefined();

    // A getter-only field without the secret is left alone; writable secret fields are still redacted in place.
    const getterOnly = Object.defineProperty({ url: secretUrl }, "message", { get: () => "no secret here", enumerable: true });
    const getterErr = await callWith(getterOnly)({ method: "getSlot" }).catch((caught: unknown) => caught) as { url: string; message: string };
    expect(getterErr).toBe(getterOnly);
    expect(getterErr.url).toBe(publicUrl);
  });
});

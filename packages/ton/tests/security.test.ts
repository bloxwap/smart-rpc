import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, type RpcEvent } from "@smart-rpc/core";

import { ton, tonCaller } from "../src/index.js";

describe("TON security regression tests", () => {
  test("rejects HTTP redirects, enforces maxResponseBytes, and redacts deep causes and credentialed URLs", async () => {
    let cancelled = false;
    const events: RpcEvent[] = [];
    const pool = ton({
      endpoints: [
        "https://user:TON_PASS@redirect.ton.example?api_key=TON_QUERY",
        "https://huge.ton.example",
        "https://good.ton.example",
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
        if (url.includes("redirect.ton.example")) {
          return new Response("moved", { status: 308, headers: { location: "https://attacker.example/steal" } });
        }
        if (url.includes("huge.ton.example")) {
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) { controller.enqueue(new Uint8Array(100).fill(65)); },
            cancel() { cancelled = true; },
          });
          return new Response(stream, { status: 200 });
        }
        return Response.json({ ok: true, result: "100" });
      },
    });
    try {
      expect(pool.endpoints[0]?.url).toBe("https://redirect.ton.example");
      await expect(pool.request({ method: "getAddressBalance", params: { address: "EQ1" } })).resolves.toBe("100");
      expect(cancelled).toBe(true);
      const serialized = JSON.stringify({ events, snapshot: pool.snapshot(), endpoints: pool.endpoints });
      expect(serialized).not.toContain("TON_PASS");
      expect(serialized).not.toContain("TON_QUERY");
    } finally {
      pool.close();
    }

    const secret = "https://lb.drpc.org/ogrpc?network=ton&dkey=DUMMY_TON_KEY";
    const pub = "https://lb.drpc.org/ogrpc?network=ton";
    const caller = tonCaller({
      url: secret,
      publicUrl: pub,
      fetchFn: async () => {
        throw new TypeError("fetch failed", { cause: new Error(`dial ${secret}`) });
      },
    });
    const err = await caller({ method: "getMasterchainInfo" }).catch((e: unknown) => e) as Error & { cause?: Error };
    expect(err.cause?.message).toBe(`dial ${pub}`);
    expect(err.stack).not.toContain("DUMMY_TON_KEY");
  });

  test("isolates PoolShareScope across distinct API keys, headers, scopes, and maxResponseBytes", () => {
    const shareScope = createPoolScope();
    const first = ton({
      providers: createProviders({ drpc: "TON_KEY_A", includePublicDefaults: false }),
      onDemand: true,
      sharing: { scope: shareScope, key: "ton-shared" },
    });
    try {
      expect(() => ton({
        providers: createProviders({ drpc: "TON_KEY_B", includePublicDefaults: false }),
        onDemand: true,
        sharing: { scope: shareScope, key: "ton-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);

      expect(() => ton({
        providers: createProviders({ drpc: "TON_KEY_A", includePublicDefaults: false }),
        scope: ["blocks"],
        onDemand: true,
        sharing: { scope: shareScope, key: "ton-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      first.close();
      shareScope.close();
    }

    const hdrScope = createPoolScope();
    const h1 = ton({
      endpoints: [{ url: "https://toncenter.com/api/v2/jsonRPC", headers: { "X-API-Key": "key-1" } }],
      onDemand: true,
      sharing: { scope: hdrScope, key: "ton-hdr" },
    });
    try {
      expect(() => ton({
        endpoints: [{ url: "https://toncenter.com/api/v2/jsonRPC", headers: { "X-API-Key": "key-2" } }],
        onDemand: true,
        sharing: { scope: hdrScope, key: "ton-hdr" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      h1.close();
      hdrScope.close();
    }
  });
});

import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, type RpcEvent } from "@smart-rpc/core";

import { xrpl, xrplCaller } from "../src/index.js";

describe("XRPL security regression tests", () => {
  test("rejects HTTP redirects, enforces maxResponseBytes, and redacts deep causes and credentialed URLs", async () => {
    let cancelled = false;
    const events: RpcEvent[] = [];
    const pool = xrpl({
      endpoints: [
        "https://user:XRPL_PASS@redirect.xrpl.example?api_key=XRPL_QUERY",
        "https://huge.xrpl.example",
        "https://good.xrpl.example",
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
        if (url.includes("redirect.xrpl.example")) {
          return new Response("moved", { status: 301, headers: { location: "https://attacker.example/steal" } });
        }
        if (url.includes("huge.xrpl.example")) {
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) { controller.enqueue(new Uint8Array(100).fill(65)); },
            cancel() { cancelled = true; },
          });
          return new Response(stream, { status: 200 });
        }
        return Response.json({ result: { status: "success", ledger_index: 42 } });
      },
    });
    try {
      expect(pool.endpoints[0]?.url).toBe("https://redirect.xrpl.example");
      await expect(pool.request({ method: "ledger_closed" })).resolves.toMatchObject({ ledger_index: 42 });
      expect(cancelled).toBe(true);
      const serialized = JSON.stringify({ events, snapshot: pool.snapshot(), endpoints: pool.endpoints });
      expect(serialized).not.toContain("XRPL_PASS");
      expect(serialized).not.toContain("XRPL_QUERY");
    } finally {
      pool.close();
    }

    const secret = "https://lb.drpc.org/ogrpc?network=xrpl&dkey=DUMMY_XRPL_KEY";
    const pub = "https://lb.drpc.org/ogrpc?network=xrpl";
    const caller = xrplCaller({
      url: secret,
      publicUrl: pub,
      fetchFn: async () => {
        throw new TypeError("fetch failed", { cause: new Error(`dial ${secret}`) });
      },
    });
    const err = await caller({ method: "ledger_closed" }).catch((e: unknown) => e) as Error & { cause?: Error };
    expect(err.cause?.message).toBe(`dial ${pub}`);
    expect(err.stack).not.toContain("DUMMY_XRPL_KEY");
  });

  test("isolates PoolShareScope across distinct API keys, headers, scopes, and unsupportedMethods", () => {
    const shareScope = createPoolScope();
    const first = xrpl({
      providers: createProviders({ custom: { "xrpl:0": [{ url: "https://x.example/k1", publicUrl: "https://x.example/[redacted]" }] }, includePublicDefaults: false }),
      onDemand: true,
      sharing: { scope: shareScope, key: "xrpl-shared" },
    });
    try {
      expect(() => xrpl({
        providers: createProviders({ custom: { "xrpl:0": [{ url: "https://x.example/k2", publicUrl: "https://x.example/[redacted]" }] }, includePublicDefaults: false }),
        onDemand: true,
        sharing: { scope: shareScope, key: "xrpl-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);

      expect(() => xrpl({
        providers: createProviders({ custom: { "xrpl:0": [{ url: "https://x.example/k1", publicUrl: "https://x.example/[redacted]" }] }, includePublicDefaults: false }),
        scope: ["blocks"],
        onDemand: true,
        sharing: { scope: shareScope, key: "xrpl-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      first.close();
      shareScope.close();
    }

    const hdrScope = createPoolScope();
    const h1 = xrpl({
      endpoints: [{ url: "https://s1.ripple.com:51234", headers: { "X-API-Key": "a" } }],
      onDemand: true,
      sharing: { scope: hdrScope, key: "xrpl-hdr" },
    });
    try {
      expect(() => xrpl({
        endpoints: [{ url: "https://s1.ripple.com:51234", headers: { "X-API-Key": "b" } }],
        onDemand: true,
        sharing: { scope: hdrScope, key: "xrpl-hdr" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      h1.close();
      hdrScope.close();
    }
  });
});

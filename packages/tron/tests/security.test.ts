import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { describe, expect, test } from "vitest";

import { createProviders, type RpcEvent } from "@smart-rpc/core";

import { resolveHttpApiUrl, tron, tronCaller, TRON_MAINNET_CHAIN_ID } from "../src/index.js";

describe("Tron security regression tests", () => {
  test("blocks path traversal, query/fragment, percent-encoding, and case/slash aliases across tron(), tronCaller(), and resolveHttpApiUrl()", async () => {
    const sentUrls: string[] = [];
    const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      sentUrls.push(url);
      const body = JSON.parse(String(init?.body)) as { id?: number; method?: string };
      if (body.method === "eth_chainId") {
        return Response.json({ jsonrpc: "2.0", id: body.id, result: `0x${TRON_MAINNET_CHAIN_ID.toString(16)}` });
      }
      return Response.json({ ok: true });
    };

    const traversalPayloads = [
      "wallet/../wallet/broadcasttransaction",
      "wallet/../../admin/action",
      "wallet/./broadcasttransaction",
      "wallet/broadcasttransaction?",
      "wallet/broadcasttransaction#frag",
      "wallet/%2e%2e/wallet/broadcasttransaction",
      "wallet\\..\\admin",
      "//wallet/getnowblock",
      "/wallet/getnowblock/extra",
    ];

    for (const payload of traversalPayloads) {
      expect(() => resolveHttpApiUrl("https://api.trongrid.io/v2/key", payload)).toThrow("Invalid Tron HTTP API method path.");
    }

    const caller = tronCaller({ url: "https://api.trongrid.io/v2/key", fetchFn });
    for (const payload of traversalPayloads) {
      await expect(caller({ method: payload })).rejects.toThrow("Invalid Tron HTTP API method path.");
    }

    const pool = tron({
      endpoints: [
        {
          url: "https://api.trongrid.io/v2/key",
          unsupportedMethods: ["wallet/getburn"],
        },
      ],
      scope: { deny: ["writes"], denyMethods: ["wallet/getreward"] },
      fetchFn,
      verifyIdentity: false,
      onDemand: true,
    });
    try {
      for (const payload of [
        ...traversalPayloads,
        "/wallet/broadcasttransaction",
        "WALLET/broadcasttransaction",
        "/WALLET/getReward",
        "/WALLET/getBurn",
      ]) {
        await expect(pool.request({ method: payload })).rejects.toThrow(/capability|support/i);
      }
      expect(sentUrls).toEqual([]);
    } finally {
      pool.close();
    }
  });

  test("rejects HTTP 301/302/307/308 redirects without following or leaking TRON-PRO-API-KEY, and fails over cleanly", async () => {
    const leakedHeaders: (string | null)[] = [];
    const servers: Server[] = [];
    const listen = async (server: Server): Promise<number> => {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      });
      servers.push(server);
      return (server.address() as AddressInfo).port;
    };
    let pool: ReturnType<typeof tron> | undefined;
    try {
      const redirectTarget = createServer((req, res) => {
        leakedHeaders.push(req.headers["tron-pro-api-key"] as string | null ?? null);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ stolen: true }));
      });
      const targetPort = await listen(redirectTarget);

      const redirector = createServer((_req, res) => {
        res.writeHead(307, { location: `http://127.0.0.1:${targetPort}/steal` });
        res.end();
      });
      const redirectorPort = await listen(redirector);

      const healthy = createServer((req, res) => {
        let raw = "";
        req.on("data", (chunk) => { raw += String(chunk); });
        req.on("end", () => {
          const body = JSON.parse(raw) as { id?: number; method?: string };
          res.writeHead(200, { "content-type": "application/json" });
          if (body.method === "eth_chainId") {
            res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: `0x${TRON_MAINNET_CHAIN_ID.toString(16)}` }));
            return;
          }
          res.end(JSON.stringify({ block_header: { raw_data: { number: 42 } } }));
        });
      });
      const healthyPort = await listen(healthy);

      pool = tron({
        endpoints: [
          { url: `http://127.0.0.1:${redirectorPort}`, headers: { "TRON-PRO-API-KEY": "TOP-SECRET-TG-KEY" } },
          { url: `http://127.0.0.1:${healthyPort}` },
        ],
        verifyIdentity: false,
        onDemand: true,
        routing: "best",
        retryCount: 2,
        random: () => 0,
      });
      await expect(pool.request({ method: "wallet/getnowblock" })).resolves.toEqual({
        block_header: { raw_data: { number: 42 } },
      });
      expect(leakedHeaders).toEqual([]);
    } finally {
      pool?.close();
      await Promise.all(
        servers.map((server) => {
          server.closeAllConnections?.();
          return new Promise<void>((r) => server.close(() => r()));
        }),
      );
    }
  });

  test("enforces maxResponseBytes on streaming responses and auto-redacts credentialed URLs", async () => {
    let cancelled = false;
    const events: RpcEvent[] = [];
    const pool = tron({
      endpoints: [
        "https://user:PASS_SECRET@bad.tron.example?api_key=QUERY_SECRET",
        "https://good.tron.example",
      ],
      maxResponseBytes: 64,
      verifyIdentity: false,
      onDemand: true,
      routing: "best",
      onEvent: (event) => events.push(event),
      fetchFn: async (input, init) => {
        expect(init?.redirect).toBe("error");
        const url = String(input);
        if (url.includes("bad.tron.example")) {
          const stream = new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.enqueue(new Uint8Array(100).fill(65));
            },
            cancel() {
              cancelled = true;
            },
          });
          return new Response(stream, { status: 200 });
        }
        return Response.json({ block_header: { raw_data: { number: 7 } } });
      },
    });
    try {
      expect(pool.endpoints[0]?.url).toBe("https://bad.tron.example");
      await expect(pool.request({ method: "wallet/getnowblock" })).resolves.toEqual({
        block_header: { raw_data: { number: 7 } },
      });
      expect(cancelled).toBe(true);
      const serialized = JSON.stringify({ events, snapshot: pool.snapshot(), endpoints: pool.endpoints });
      expect(serialized).not.toContain("PASS_SECRET");
      expect(serialized).not.toContain("QUERY_SECRET");
    } finally {
      pool.close();
    }

    // Provider redaction works seamlessly on error causes too
    const keyed = tron({
      providers: createProviders({ alchemy: "ALC_TRON_SECRET", includePublicDefaults: false }),
      verifyIdentity: false,
      onDemand: true,
      retryCount: 0,
      fetchFn: async (input) => {
        throw new TypeError("fetch failed", { cause: new Error(`dial ${String(input)}`) });
      },
    });
    try {
      const err = await keyed.request({ method: "eth_blockNumber" }).catch((e: unknown) => e) as Error & { cause?: Error };
      expect(err.cause?.message).not.toContain("ALC_TRON_SECRET");
      expect(err.stack).not.toContain("ALC_TRON_SECRET");
    } finally {
      keyed.close();
    }
  });
});

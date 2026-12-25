import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { SocketClosedError, WebSocketRequestError } from "viem";
import { describe, expect, test, vi } from "vitest";

import type { RpcEvent } from "@smart-rpc/core";

import { ethereum } from "../src/transport.js";
import { connectViem, type ViemConnection } from "../src/viem.js";
import { createWebSocketPool, type WebSocketPoolEvent, type WebSocketPoolHead } from "../src/ws-pool.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe("Ethereum security regression tests", () => {
  test("redacts viem WebSocketRequestError and SocketClosedError across url, metaMessages, details, shortMessage, and stack in WebSocketPool", async () => {
    const secret = "wss://eth-mainnet.g.alchemy.com/v2/DUMMY_WS_SECRET_KEY";
    const backupSecret = "wss://backup.example/v2/DUMMY_WS_BACKUP_SECRET";
    const events: WebSocketPoolEvent[] = [];
    const subErrors: Error[] = [];

    let attempt = 0;
    let activeOnError: ((err: Error) => void) | undefined;
    const pool = createWebSocketPool({
      endpoints: [secret, backupSecret],
      expectedChainId: 1,
      onEvent: (event) => events.push(event),
      connect: (url): ViemConnection => {
        attempt += 1;
        if (attempt === 1) {
          return {
            url,
            kind: "websocket",
            call: async () => "0x1",
            retryAfter: () => 0,
            close: () => undefined,
            subscribe: async () => {
              throw new WebSocketRequestError({
                url: secret,
                body: { method: "eth_subscribe" },
                cause: new Error(`socket closed ${secret}`),
              });
            },
          };
        }
        return {
          url,
          kind: "websocket",
          call: async () => "0x1",
          retryAfter: () => 0,
          close: () => undefined,
          subscribe: async (args) => {
            if (!activeOnError) activeOnError = args.onError as ((err: Error) => void) | undefined;
            return {
              subscriptionId: "0x1",
              unsubscribe: async () => ({ result: true }) as never,
            };
          },
        };
      },
    });

    const subErrorReceived = deferred<void>();
    try {
      await pool.subscribe({
        params: ["newHeads"],
        onData: () => undefined,
        onError: (err) => {
          subErrors.push(err);
          subErrorReceived.resolve();
        },
      });
      // Deliver a SocketClosedError with backupSecret URL once the backup connection is active.
      activeOnError?.(new SocketClosedError({ url: backupSecret }));
      await subErrorReceived.promise;

      const errEvent = events.find((e) => e.type === "error");
      expect(errEvent?.type).toBe("error");
      if (errEvent?.type === "error") {
        const err = errEvent.error as Error & {
          url?: string;
          metaMessages?: string[];
          details?: string;
          shortMessage?: string;
        };
        expect(err.url).toBe("wss://eth-mainnet.g.alchemy.com");
        expect(err.metaMessages?.join("\n")).not.toContain("DUMMY_WS_SECRET_KEY");
        expect(err.details).not.toContain("DUMMY_WS_SECRET_KEY");
        expect(err.shortMessage).not.toContain("DUMMY_WS_SECRET_KEY");
        expect(err.stack).not.toContain("DUMMY_WS_SECRET_KEY");
      }
      expect(subErrors).toHaveLength(1);
      expect((subErrors[0] as Error & { url?: string }).url).toBe("wss://backup.example");
      expect(JSON.stringify(events)).not.toContain("DUMMY_WS_SECRET_KEY");
      expect(JSON.stringify(events)).not.toContain("DUMMY_WS_BACKUP_SECRET");
      expect(JSON.stringify(subErrors)).not.toContain("DUMMY_WS_SECRET_KEY");
      expect(JSON.stringify(subErrors)).not.toContain("DUMMY_WS_BACKUP_SECRET");
    } finally {
      pool.close();
    }
  });

  test("redacts credentialed HTTP URLs in endpoints, events, snapshots, ChainMismatchError, normalized fetchUrl, data, stack, and DOMException", async () => {
    const events: RpcEvent[] = [];
    const pool = ethereum({
      endpoints: ["https://user:EVM_PASS@rpc.example?api_key=EVM_QUERY_KEY"],
      onEvent: (event) => events.push(event),
      headLag: false,
      race: false,
      cache: false,
      retryCount: 0,
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as { id: number };
        return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x2" }); // wrong chainId triggers ChainMismatchError
      },
    });
    try {
      expect(pool.endpoints[0]?.url).toBe("https://rpc.example");
      const err = await pool.request({ method: "eth_blockNumber" }).catch((e: unknown) => e) as Error;
      expect(err.message).not.toContain("EVM_PASS");
      expect(err.message).not.toContain("EVM_QUERY_KEY");
      const serialized = JSON.stringify({ events, snapshot: pool.snapshot(), endpoints: pool.endpoints });
      expect(serialized).not.toContain("EVM_PASS");
      expect(serialized).not.toContain("EVM_QUERY_KEY");
    } finally {
      pool.close();
    }

    // Normalized fetchUrl (adds `/` before `?`) and userinfo-stripped fetchUrl are both redacted!
    const queryConn = connectViem("https://rpc.example?api_key=NORM_SECRET", {
      timeout: 500,
      publicUrl: "https://rpc.example",
      fetchFn: async (input) => {
        throw new Error(`fetch failed: ${String(input)}`);
      },
    });
    const queryErr = await queryConn.call({ method: "eth_blockNumber" }).catch((e: unknown) => e) as Error;
    expect(queryErr.message).not.toContain("NORM_SECRET");
    expect(queryErr.stack).not.toContain("NORM_SECRET");
    queryConn.close();

    // Userinfo-stripped fetchUrl + error.data + DOMException read-only message
    const userinfoConn = connectViem("https://u:p@rpc.example/v2/PATH_SECRET", {
      timeout: 500,
      publicUrl: "https://rpc.example",
      fetchFn: async (input) =>
        new Response(JSON.stringify({ message: `denied ${String(input)}`, echo: String(input) }), { status: 403 }),
    });
    const dataErr = await userinfoConn.call({ method: "eth_blockNumber" }).catch((e: unknown) => e) as Error & { data?: unknown };
    expect(dataErr.message).not.toContain("PATH_SECRET");
    expect(JSON.stringify(dataErr.data)).not.toContain("PATH_SECRET");
    userinfoConn.close();

    const domConn = connectViem("https://rpc.example/v2/DOM_SECRET", {
      timeout: 500,
      publicUrl: "https://rpc.example",
      fetchFn: async (input) => {
        throw new DOMException(`aborted ${String(input)}`, "TimeoutError");
      },
    });
    const domErr = await domConn.call({ method: "eth_blockNumber" }).catch((e: unknown) => e) as Error;
    expect(domErr.name).toBe("TimeoutError");
    expect(domErr.message).not.toContain("DOM_SECRET");
    domConn.close();
  });

  test("blocks real HTTP redirects without leaking custom auth headers and enforces maxResponseBytes on single & batched calls", async () => {
    const leakedKeys: (string | null)[] = [];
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
    let pool: ReturnType<typeof ethereum> | undefined;
    try {
      const target = createServer((req, res) => {
        leakedKeys.push(req.headers["x-api-key"] as string | null ?? null);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0xbad" }));
      });
      const targetPort = await listen(target);

      const redirector = createServer((_req, res) => {
        res.writeHead(307, { location: `http://127.0.0.1:${targetPort}/steal` });
        res.end();
      });
      const redirectorPort = await listen(redirector);

      const healthy = createServer((req, res) => {
        let raw = "";
        req.on("data", (chunk) => { raw += String(chunk); });
        req.on("end", () => {
          const body = JSON.parse(raw) as { id: number } | { id: number }[];
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(
            Array.isArray(body)
              ? body.map((item) => ({ jsonrpc: "2.0", id: item.id, result: "0x10" }))
              : { jsonrpc: "2.0", id: body.id, result: "0x10" },
          ));
        });
      });
      const healthyPort = await listen(healthy);

      pool = ethereum({
        endpoints: [
          { url: `http://127.0.0.1:${redirectorPort}`, headers: { "X-API-Key": "TOP-SECRET-EVM-KEY" } },
          { url: `http://127.0.0.1:${healthyPort}` },
        ],
        verifyIdentity: false,
        headLag: false,
        race: false,
        cache: false,
        routing: "best",
        retryCount: 2,
        random: () => 0,
      });
      await expect(pool.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(leakedKeys).toEqual([]);
    } finally {
      pool?.close();
      await Promise.all(
        servers.map((server) => {
          server.closeAllConnections?.();
          return new Promise<void>((r) => server.close(() => r()));
        }),
      );
    }

    // maxResponseBytes cancels oversized stream on both single and batched HTTP calls
    let cancels = 0;
    const oversizeFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      expect(init?.redirect).toBe("error");
      if (String(input).includes("huge.example")) {
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) { controller.enqueue(new Uint8Array(256).fill(65)); },
          cancel() { cancels += 1; },
        });
        return new Response(stream, { status: 200 });
      }
      const body = JSON.parse(String(init?.body)) as { id: number } | { id: number }[];
      return Response.json(
        Array.isArray(body)
          ? body.map((item) => ({ jsonrpc: "2.0", id: item.id, result: "0x2a" }))
          : { jsonrpc: "2.0", id: body.id, result: "0x2a" },
      );
    };

    const singlePool = ethereum({
      endpoints: ["https://huge.example", "https://good.example"],
      maxResponseBytes: 128,
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: false,
      routing: "best",
      fetchFn: oversizeFetch,
    });
    try {
      await expect(singlePool.request({ method: "eth_blockNumber" })).resolves.toBe("0x2a");
    } finally {
      singlePool.close();
    }

    const batchPool = ethereum({
      endpoints: ["https://huge.example", "https://good.example"],
      batch: { batchSize: 2, wait: 1 },
      maxResponseBytes: 128,
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: false,
      routing: "best",
      fetchFn: oversizeFetch,
    });
    try {
      await expect(
        Promise.all([batchPool.request({ method: "eth_blockNumber" }), batchPool.request({ method: "eth_gasPrice" })]),
      ).resolves.toEqual(["0x2a", "0x2a"]);
      expect(cancels).toBeGreaterThanOrEqual(2);
    } finally {
      batchPool.close();
    }
  });

  test("guards WebSocketPool against forged newHeads jumps and resets highestHead after fault failover", async () => {
    const heads: WebSocketPoolHead[] = [];
    const handlers: { onData: (d: unknown) => void; onError?: (e: Error) => void }[] = [];
    const connect = vi.fn((url: string): ViemConnection => ({
      url,
      kind: "websocket",
      call: async () => "0x1",
      retryAfter: () => 0,
      close: () => undefined,
      subscribe: async (args) => {
        handlers.push({ onData: args.onData as (d: unknown) => void, onError: args.onError as ((e: Error) => void) | undefined });
        return { subscriptionId: "0x1", unsubscribe: async () => ({ result: true }) as never };
      },
    }));

    const wsPool = createWebSocketPool({
      endpoints: ["wss://rogue.example", "wss://honest.example"],
      expectedChainId: 1,
      connect,
      onHead: (h) => heads.push(h),
    });
    try {
      await wsPool.subscribe({ params: ["newHeads"], onData: () => undefined });
      // Normal head 100, then forged 0x1fffffffffffff -> forged is dropped, normal 101 still forwarded!
      handlers[0]!.onData({ number: "0x64" });
      handlers[0]!.onData({ number: "0x1fffffffffffff" });
      handlers[0]!.onData({ number: "0x65" });
      expect(heads.map((h) => h.number)).toEqual([100, 101]);

      // Now simulate rogue emitting forged head as VERY FIRST head on a fresh pool, then faulting
      heads.length = 0;
      handlers.length = 0;
    } finally {
      wsPool.close();
    }

    const failedOver = deferred<void>();
    const faultPool = createWebSocketPool({
      endpoints: ["wss://rogue.example", "wss://honest.example"],
      expectedChainId: 1,
      connect,
      onHead: (h) => heads.push(h),
      onEvent: (event) => {
        if (event.type === "failover") failedOver.resolve();
      },
    });
    try {
      await faultPool.subscribe({ params: ["newHeads"], onData: () => undefined });
      handlers[0]!.onData({ number: "0x1fffffffffffff" });
      expect(heads.map((h) => h.number)).toEqual([0x1fffffffffffff]);
      // Endpoint faults -> failover resets highestHead so honest peer's block 100 is NOT silenced!
      handlers[0]!.onError?.(new Error("socket died"));
      await failedOver.promise;
      handlers[1]!.onData({ number: "0x64" });
      expect(heads.map((h) => h.number)).toEqual([0x1fffffffffffff, 100]);
    } finally {
      faultPool.close();
    }
  });
});

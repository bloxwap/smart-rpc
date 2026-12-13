import { beforeEach, describe, expect, test, vi } from "vitest";

const { http, webSocket } = vi.hoisted(() => ({
  http: vi.fn(),
  webSocket: vi.fn(),
}));

vi.mock("viem", async () => {
  const actual = await vi.importActual<typeof import("viem")>("viem");
  return {
    ...actual,
    http: (...args: unknown[]) => http(...args),
    webSocket: (...args: unknown[]) => webSocket(...args),
  };
});

import { keccak256 as viemKeccak256 } from "viem";

import { isStrictHex, keccak256Hex } from "../src/keccak.js";
import { ethereum } from "../src/transport.js";
import { connectViem } from "../src/viem.js";

function child(): () => { request: () => Promise<string> } {
  return () => ({
    request: () => Promise.resolve("0x1"),
  });
}

describe("ethereum child transports", () => {
  beforeEach(() => {
    http.mockReset();
    webSocket.mockReset();
    http.mockImplementation(() => child());
    webSocket.mockImplementation(() => child());
  });

  test("uses native HTTP for http urls without calling viem http(), and lazily loads viem webSocket() for ws urls", async () => {
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number };
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
    });
    const client = ethereum({
      endpoints: ["https://eth.example/rpc", "wss://eth.example/ws"],
      fetchFn,
      verifyIdentity: false,
      headLag: { probeInterval: false },
      race: false,
      cache: false,
      routing: "best",
    });
    try {
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x1");
      expect(http).not.toHaveBeenCalled();
      expect(fetchFn).toHaveBeenCalledTimes(1);
      // WebSocket endpoint was not contacted yet, so viem webSocket() is not even instantiated.
      expect(webSocket).not.toHaveBeenCalled();

      const wsConn = connectViem("wss://eth.example/ws", { timeout: 500 });
      await expect(wsConn.call({ method: "eth_blockNumber" })).resolves.toBe("0x1");
      expect(webSocket).toHaveBeenCalledWith("wss://eth.example/ws", expect.objectContaining({ retryCount: 0 }));
      wsConn.close();
    } finally {
      client.close();
    }
  });

  test("caps batches and forwards headers without enabling a disabled provider", async () => {
    const seen = new Map<string, { sizes: number[]; auth: string | null }>();
    const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const host = new URL(String(input)).host;
      const body = JSON.parse(String(init?.body)) as { id: number } | { id: number }[];
      const auth = new Headers(init?.headers).get("authorization");
      const entry = seen.get(host) ?? { sizes: [], auth };
      entry.sizes.push(Array.isArray(body) ? body.length : 0);
      seen.set(host, entry);
      return Response.json(
        Array.isArray(body)
          ? body.map((item) => ({ jsonrpc: "2.0", id: item.id, result: "0x1" }))
          : { jsonrpc: "2.0", id: body.id, result: "0x1" },
      );
    };
    const batched = connectViem("https://batched.example", {
      timeout: 500,
      batch: { batchSize: 2, wait: 5 },
      headers: { authorization: "Bearer test" },
      fetchFn,
    });
    const unbatched = connectViem("https://unbatched.example", {
      timeout: 500,
      batch: false,
      fetchFn,
    });
    try {
      await Promise.all([
        batched.call({ method: "eth_blockNumber" }),
        batched.call({ method: "eth_gasPrice" }),
        batched.call({ method: "eth_chainId" }),
        unbatched.call({ method: "eth_blockNumber" }),
        unbatched.call({ method: "eth_gasPrice" }),
      ]);
      expect(seen.get("batched.example")).toEqual({ sizes: [2, 1], auth: "Bearer test" });
      expect(seen.get("unbatched.example")).toEqual({ sizes: [0, 0], auth: null });
    } finally {
      batched.close();
      unbatched.close();
    }
  });

  test("dedicated subscriptions stay on the verified viem connection and release on close", async () => {
    let id = "0x1";
    const unsubscribe = vi.fn().mockResolvedValue({ result: true });
    const subscribe = vi.fn().mockResolvedValue({ get subscriptionId() { return id; }, unsubscribe });
    const request = vi.fn().mockResolvedValue("0x1");
    webSocket.mockImplementation(() => () => ({ request, value: { subscribe } }));
    const connection = connectViem("wss://subscriptions.example", { timeout: 500, expectedChainId: 1, reconnect: { attempts: 3, delay: 100 } });
    const onData = vi.fn();
    const subscription = await connection.subscribe({ params: ["newHeads"], onData });
    expect(request).toHaveBeenCalledWith({ method: "eth_chainId" });
    expect(subscribe).toHaveBeenCalledWith(expect.objectContaining({ params: ["newHeads"] }));
    expect(subscribe.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ onData: expect.any(Function) }));
    expect(webSocket).toHaveBeenCalledWith("wss://subscriptions.example", expect.objectContaining({ reconnect: { attempts: 3, delay: 100 }, retryCount: 0 }));
    expect(subscription.subscriptionId).toBe("0x1");
    id = "0x2"; // viem replaces the ID after it reconnects and resubscribes.
    expect(subscription.subscriptionId).toBe("0x2");
    connection.close();
    connection.close();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    await expect(connection.subscribe({ params: ["newHeads"], onData })).rejects.toThrow("closed");
  });

  test("does not subscribe on another chain or silently discard WS headers", async () => {
    const subscribe = vi.fn();
    webSocket.mockImplementation(() => () => ({ request: vi.fn().mockResolvedValue("0x2"), value: { subscribe } }));
    const connection = connectViem("wss://wrong.example", { timeout: 500, expectedChainId: 1 });
    await expect(connection.subscribe({ params: ["newHeads"], onData: () => undefined })).rejects.toThrow("different chain");
    expect(subscribe).not.toHaveBeenCalled();
    connection.close();
    expect(() => connectViem("wss://header.example", { timeout: 500, headers: { authorization: "test" } })).toThrow("WebSocket headers");
  });

  test("a socket close makes the next subscription event recheck eth_chainId", async () => {
    const identities = ["0x1", "0x2"];
    const request = vi.fn(async () => identities.shift() ?? "0x2");
    const socket = new EventTarget();
    const subscribe = vi.fn(async () => ({
      get subscriptionId() { return "0x1"; },
      unsubscribe: vi.fn(async () => ({ result: true })),
    }));
    webSocket.mockImplementation(() => () => ({
      request,
      value: { subscribe, getSocket: () => socket },
    }));
    const connection = connectViem("wss://recheck.example", { timeout: 500, expectedChainId: 1 });
    const onData = vi.fn();
    await connection.subscribe({ params: ["newHeads"], onData });
    expect(request).toHaveBeenCalledTimes(1);
    socket.dispatchEvent(new Event("close"));
    const wrapped = (subscribe.mock.calls as unknown as [[{ onData: (data: unknown) => void }]])[0]?.[0];
    wrapped?.onData({ number: "0x2" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(request).toHaveBeenCalledTimes(2);
    expect(onData).not.toHaveBeenCalled();
    connection.close();
  });

  test("pure-TS keccak256Hex and isStrictHex match viem across block boundaries", () => {
    const vectors: `0x${string}`[] = [
      "0x",
      "0x0",
      "0x1",
      "0x01",
      "0xABCDEF",
      "0x02f86c0180843b9aca00",
      `0x${"ab".repeat(135)}`,
      `0x${"cd".repeat(136)}`,
      `0x${"ef".repeat(137)}`,
      `0x${"12".repeat(300)}`,
    ];
    for (const hex of vectors) {
      expect(isStrictHex(hex)).toBe(true);
      expect(keccak256Hex(hex)).toBe(viemKeccak256(hex));
    }
    for (const bad of ["", "0", "1x00", "0xzz", "0x12 34", "abcd"]) {
      expect(isStrictHex(bad)).toBe(false);
    }
  });
});

import { describe, expect, test } from "vitest";
import {
  scroll,
  SCROLL_CHAIN_ID,
  SCROLL_MAINNET_CAIP,
  SCROLL_MAINNET_ENDPOINTS,
  SCROLL_MAINNET_REGISTRY,
  SCROLL_NATIVE_CURRENCY,
  SCROLL_RPC_URL,
} from "../src/index.js";

interface Call {
  url: string;
  method: string;
  params: unknown[];
  headers: Headers;
}

function mockRpc(answer: (call: Call) => unknown = () => "0x10") {
  const calls: Call[] = [];
  return {
    calls,
    fetchFn: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = (typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url).replace(/\/$/, "");
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      const call: Call = { url, method: body.method, params: body.params ?? [], headers: new Headers(init?.headers) };
      calls.push(call);
      const result = await answer(call);
      return result instanceof Response ? result : Response.json({ jsonrpc: "2.0", id: body.id, result });
    },
  };
}

const identity = `0x${SCROLL_CHAIN_ID.toString(16)}`;
const noProbes = { probeInterval: false } as const;
const customUrl = "https://scroll.example/rpc";

describe("Scroll mainnet", () => {
  test("uses verified HTTP defaults without opening a connection during construction", () => {
    const bare = scroll();
    try {
      expect(bare.chainIds).toEqual([SCROLL_MAINNET_CAIP]);
      expect(bare.endpoints.map(({ url }) => url)).toEqual(SCROLL_MAINNET_ENDPOINTS);
    } finally {
      bare.close();
    }
    const mock = mockRpc();
    const client = scroll({ fetchFn: mock.fetchFn, headLag: noProbes, blockTimeMs: 1_000 });
    try {
      expect(SCROLL_CHAIN_ID).toBe(534352);
      expect(SCROLL_NATIVE_CURRENCY).toEqual({ name: "Ether", symbol: "ETH", decimals: 18 });
      expect(SCROLL_MAINNET_REGISTRY.length).toBe(5);
      expect(SCROLL_MAINNET_ENDPOINTS).toContain(SCROLL_RPC_URL);
      expect(mock.calls).toEqual([]);
      for (const endpoint of SCROLL_MAINNET_REGISTRY) {
        expect(endpoint.sourceUrls.length).toBeGreaterThan(0);
        expect(endpoint.reviewedAt).toBe("2026-12-17");
        expect(endpoint.capabilities?.archive).toBe(true);
      }
      expect(SCROLL_MAINNET_REGISTRY.find(({ provider }) => provider === "Pocket Network")?.rps).toBe(33);
    } finally {
      client.close();
    }
  });

  test("quarantines wrong chain and rejects unverified finalized tag by default", async () => {
    const mock = mockRpc(({ url, method }) => (method === "eth_chainId" ? (url.includes("wrong") ? "0x1" : identity) : "0x10"));
    const client = scroll({
      endpoints: ["https://wrong.example", SCROLL_MAINNET_REGISTRY[0]!],
      fetchFn: mock.fetchFn,
      headLag: noProbes,
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      await expect(
        client.request({ method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000001", "finalized"] }),
      ).rejects.toThrow();
    } finally {
      client.close();
    }
  });

  test("replaces defaults, passes headers, and honors cancellation", async () => {
    const mock = mockRpc(({ method }) => (method === "eth_chainId" ? identity : "0x10"));
    const client = scroll({
      endpoints: [{ url: customUrl, headers: { "x-rpc-test": "fixture" } }],
      fetchFn: mock.fetchFn,
      headLag: noProbes,
      race: false,
    });
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(client.request({ method: "eth_blockNumber", signal: controller.signal })).rejects.toThrow();
      expect(mock.calls).toEqual([]);
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(mock.calls.every(({ headers }) => headers.get("x-rpc-test") === "fixture")).toBe(true);
    } finally {
      client.close();
    }
  });
});

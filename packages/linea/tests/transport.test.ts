import { describe, expect, test } from "vitest";
import {
  linea,
  LINEA_CHAIN_ID,
  LINEA_MAINNET_CAIP,
  LINEA_MAINNET_ENDPOINTS,
  LINEA_MAINNET_REGISTRY,
  LINEA_NATIVE_CURRENCY,
  LINEA_RPC_URL,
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

const identity = `0x${LINEA_CHAIN_ID.toString(16)}`;
const noProbes = { probeInterval: false } as const;
const customUrl = "https://linea.example/rpc";

describe("Linea mainnet", () => {
  test("uses verified HTTP defaults without opening a connection during construction", () => {
    const bare = linea();
    try {
      expect(bare.chainIds).toEqual([LINEA_MAINNET_CAIP]);
      expect(bare.endpoints.map(({ url }) => url)).toEqual(LINEA_MAINNET_ENDPOINTS);
    } finally {
      bare.close();
    }
    const mock = mockRpc();
    const client = linea({ fetchFn: mock.fetchFn, headLag: noProbes, blockTimeMs: 1_000 });
    try {
      expect(LINEA_CHAIN_ID).toBe(59144);
      expect(LINEA_NATIVE_CURRENCY).toEqual({ name: "Ether", symbol: "ETH", decimals: 18 });
      expect(LINEA_MAINNET_REGISTRY.length).toBe(5);
      expect(LINEA_MAINNET_ENDPOINTS).toContain(LINEA_RPC_URL);
      expect(mock.calls).toEqual([]);
      for (const endpoint of LINEA_MAINNET_REGISTRY) {
        expect(endpoint.sourceUrls.length).toBeGreaterThan(0);
        expect(endpoint.reviewedAt).toBe("2026-12-17");
      }
    } finally {
      client.close();
    }
  });

  test("quarantines wrong chain and routes archive reads away from non-archive PublicNode", async () => {
    const publicNode = LINEA_MAINNET_REGISTRY.find(({ provider }) => provider === "PublicNode")!;
    const official = LINEA_MAINNET_REGISTRY.find(({ url }) => url === LINEA_RPC_URL)!;
    const mock = mockRpc(({ url, method }) => (method === "eth_chainId" ? (url.includes("wrong") ? "0x1" : identity) : "0x10"));
    const client = linea({
      endpoints: ["https://wrong.example", publicNode, official],
      fetchFn: mock.fetchFn,
      headLag: noProbes,
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000001", "0x1"] })).resolves.toBe("0x10");
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      expect(mock.calls.filter(({ method }) => method === "eth_getBalance").map(({ url }) => url)).toEqual([official.url]);
    } finally {
      client.close();
    }
  });

  test("replaces defaults, passes headers, and honors cancellation", async () => {
    const mock = mockRpc(({ method }) => (method === "eth_chainId" ? identity : "0x10"));
    const client = linea({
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

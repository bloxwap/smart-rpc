import { describe, expect, test } from "vitest";
import {
  worldchain,
  WORLDCHAIN_CHAIN_ID,
  WORLDCHAIN_MAINNET_CAIP,
  WORLDCHAIN_MAINNET_ENDPOINTS,
  WORLDCHAIN_MAINNET_REGISTRY,
  WORLDCHAIN_NATIVE_CURRENCY,
  WORLDCHAIN_RPC_URL,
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

const identity = `0x${WORLDCHAIN_CHAIN_ID.toString(16)}`;
const noProbes = { probeInterval: false } as const;
const customUrl = "https://worldchain.example/rpc";

describe("World Chain mainnet", () => {
  test("uses verified HTTP defaults without opening a connection during construction", () => {
    const bare = worldchain();
    try {
      expect(bare.chainIds).toEqual([WORLDCHAIN_MAINNET_CAIP]);
      expect(bare.endpoints.map(({ url }) => url)).toEqual(WORLDCHAIN_MAINNET_ENDPOINTS);
    } finally {
      bare.close();
    }
    const mock = mockRpc();
    const client = worldchain({ fetchFn: mock.fetchFn, headLag: noProbes, blockTimeMs: 1_000 });
    try {
      expect(WORLDCHAIN_CHAIN_ID).toBe(480);
      expect(WORLDCHAIN_NATIVE_CURRENCY).toEqual({ name: "Ether", symbol: "ETH", decimals: 18 });
      expect(WORLDCHAIN_MAINNET_REGISTRY.length).toBe(2);
      expect(WORLDCHAIN_MAINNET_ENDPOINTS[0]).toBe(WORLDCHAIN_RPC_URL);
      expect(mock.calls).toEqual([]);
      for (const endpoint of WORLDCHAIN_MAINNET_REGISTRY) {
        expect(endpoint.sourceUrls.length).toBeGreaterThan(0);
        expect(endpoint.reviewedAt).toBe("2026-12-17");
      }
    } finally {
      client.close();
    }
  });

  test("quarantines wrong chain and preserves finality tags", async () => {
    const mock = mockRpc(({ url, method, params }) => {
      if (method === "eth_chainId") return url.includes("wrong") ? "0x1" : identity;
      return params[1] ?? "0x10";
    });
    const client = worldchain({
      endpoints: ["https://wrong.example", WORLDCHAIN_MAINNET_REGISTRY[0]!],
      fetchFn: mock.fetchFn,
      headLag: noProbes,
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000001", "finalized"] })).resolves.toBe("finalized");
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
    } finally {
      client.close();
    }
  });

  test("replaces defaults, passes headers, and honors cancellation", async () => {
    const mock = mockRpc(({ method }) => (method === "eth_chainId" ? identity : "0x10"));
    const client = worldchain({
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

import { describe, expect, test } from "vitest";
import {
  katana,
  KATANA_CHAIN_ID,
  KATANA_MAINNET_CAIP,
  KATANA_MAINNET_ENDPOINTS,
  KATANA_MAINNET_REGISTRY,
  KATANA_NATIVE_CURRENCY,
  KATANA_RPC_URL,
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

const identity = `0x${KATANA_CHAIN_ID.toString(16)}`;
const noProbes = { probeInterval: false } as const;
const customUrl = "https://katana.example/rpc";

describe("Katana mainnet", () => {
  test("uses verified HTTP defaults without opening a connection during construction", () => {
    const bare = katana();
    try {
      expect(bare.chainIds).toEqual([KATANA_MAINNET_CAIP]);
      expect(bare.endpoints.map(({ url }) => url)).toEqual(KATANA_MAINNET_ENDPOINTS);
    } finally {
      bare.close();
    }
    const mock = mockRpc();
    const client = katana({ fetchFn: mock.fetchFn, headLag: noProbes, blockTimeMs: 500 });
    try {
      expect(KATANA_CHAIN_ID).toBe(747474);
      expect(KATANA_NATIVE_CURRENCY).toEqual({"name":"Ether","symbol":"ETH","decimals":18});
      expect(KATANA_MAINNET_REGISTRY.length).toBe(4);
      expect(KATANA_MAINNET_ENDPOINTS).toEqual(KATANA_MAINNET_REGISTRY.map(({ url }) => url));
      expect(KATANA_MAINNET_ENDPOINTS).toContain(KATANA_RPC_URL);
      expect(mock.calls).toEqual([]);
      for (const endpoint of KATANA_MAINNET_REGISTRY) {
        expect(endpoint.sourceUrls.length).toBeGreaterThan(0);
        expect(endpoint.reviewedAt).toBe("2026-12-17");
      }
    } finally {
      client.close();
    }
  });

  test("quarantines wrong chain before user reads", async () => {
    const first = KATANA_MAINNET_REGISTRY[0]!;
    const mock = mockRpc(({ url, method }) => {
      if (method === "eth_chainId") return url.includes("wrong") ? "0x1" : identity;
      return "0x10";
    });
    const client = katana({
      endpoints: ["https://wrong.example", first],
      fetchFn: mock.fetchFn,
      headLag: noProbes,
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      expect(mock.calls.filter(({ method }) => method === "eth_blockNumber").map(({ url }) => url)).toEqual([first.url]);
    } finally {
      client.close();
    }
  });

  test("replaces defaults, passes headers, preserves writes, and honors cancellation", async () => {
    const mock = mockRpc(({ method }) => (method === "eth_chainId" ? identity : "0xhash"));
    const client = katana({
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

      await Promise.all([
        client.request({ method: "eth_sendRawTransaction", params: ["0xdeadbeef"] }),
        client.request({ method: "eth_sendRawTransaction", params: ["0xdeadbeef"] }),
      ]);
      expect(mock.calls.filter(({ method }) => method === "eth_sendRawTransaction")).toHaveLength(2);
      expect(mock.calls.every(({ headers }) => headers.get("x-rpc-test") === "fixture")).toBe(true);
    } finally {
      client.close();
    }
  });
});

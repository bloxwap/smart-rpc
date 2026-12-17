import { createProviders } from "@smart-rpc/core";
import { describe, expect, test } from "vitest";
import {
  eclipse,
  ECLIPSE_MAINNET_CAIP,
  ECLIPSE_MAINNET_ENDPOINTS,
  ECLIPSE_MAINNET_GENESIS_CAIP,
  ECLIPSE_MAINNET_GENESIS_HASH,
  ECLIPSE_MAINNET_REGISTRY,
  ECLIPSE_NATIVE_CURRENCY,
  ECLIPSE_RPC_URL,
  ECLIPSE_SLOT_TIME_MS,
  ECLIPSE_TESTNET_CAIP,
  ECLIPSE_TESTNET_ENDPOINTS,
  ECLIPSE_TESTNET_GENESIS_CAIP,
  ECLIPSE_TESTNET_GENESIS_HASH,
  ECLIPSE_TESTNET_REGISTRY,
  ECLIPSE_TESTNET_RPC_URL,
} from "../src/index.js";

function mockSvm(answer: (url: string, method: string) => unknown) {
  const calls: { url: string; method: string }[] = [];
  return {
    calls,
    fetchFn: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      calls.push({ url, method: body.method });
      return Response.json({ jsonrpc: "2.0", id: body.id, result: answer(url, body.method) });
    },
  };
}

describe("Eclipse SVM transport", () => {
  test("configures mainnet and testnet defaults without opening connections", () => {
    const main = eclipse();
    const testPool = eclipse({ network: "testnet", slotTimeMs: 400 });
    try {
      expect(main.chainIds).toEqual([ECLIPSE_MAINNET_CAIP, ECLIPSE_MAINNET_GENESIS_CAIP]);
      expect(main.endpoints.map(({ url }) => url)).toEqual(ECLIPSE_MAINNET_ENDPOINTS.map(({ url }) => url));
      expect(ECLIPSE_MAINNET_REGISTRY[0]!.url).toBe(ECLIPSE_RPC_URL);
      expect(ECLIPSE_TESTNET_REGISTRY[0]!.url).toBe(ECLIPSE_TESTNET_RPC_URL);
      expect(ECLIPSE_NATIVE_CURRENCY).toEqual({ name: "Ether", symbol: "ETH", decimals: 9 });
      expect(ECLIPSE_SLOT_TIME_MS).toBe(350);

      expect(testPool.chainIds).toEqual([ECLIPSE_TESTNET_CAIP, ECLIPSE_TESTNET_GENESIS_CAIP]);
      expect(testPool.endpoints.map(({ url }) => url)).toEqual(ECLIPSE_TESTNET_ENDPOINTS.map(({ url }) => url));
    } finally {
      main.close();
      testPool.close();
    }
  });

  test("quarantines wrong SVM genesis hash before routing user reads", async () => {
    const mock = mockSvm((url, method) => {
      if (method === "getGenesisHash") {
        return url.includes("wrong") ? "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" : ECLIPSE_MAINNET_GENESIS_HASH;
      }
      return 210481332;
    });
    const client = eclipse({
      endpoints: ["https://wrong.example", "https://eclipse.example"],
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ method: "getSlot" })).resolves.toBe(210481332);
      expect(client.snapshot().find(({ url }) => url.includes("wrong"))?.quarantined).toBe(true);
      expect(mock.calls.filter(({ method }) => method === "getSlot").map(({ url }) => url)).toEqual(["https://eclipse.example"]);
    } finally {
      client.close();
    }
  });

  test("merges custom keyed providers with deduplication and includePublicDefaults handling", () => {
    const emptyProviders = createProviders({ custom: { "eip155:1": [{ url: "https://eth.example" }] } });
    const withEmpty = eclipse({ providers: emptyProviders });
    const duplicateProviders = createProviders({
      custom: {
        [ECLIPSE_MAINNET_CAIP]: [{ url: "https://triton.eclipse.example" }],
        [ECLIPSE_MAINNET_GENESIS_CAIP]: [{ url: "https://triton.eclipse.example" }],
      },
    });
    const merged = eclipse({ providers: duplicateProviders });
    const replaced = eclipse({
      providers: createProviders({
        includePublicDefaults: false,
        custom: { [ECLIPSE_TESTNET_CAIP]: [{ url: "https://testnet.triton.example" }] },
      }),
      network: "testnet",
      genesisHash: ECLIPSE_TESTNET_GENESIS_HASH,
    });
    try {
      expect(withEmpty.endpoints.map(({ url }) => url)).toEqual([ECLIPSE_RPC_URL]);
      expect(merged.endpoints.map(({ url }) => url)).toEqual(["https://triton.eclipse.example", ECLIPSE_RPC_URL]);
      expect(replaced.endpoints.map(({ url }) => url)).toEqual(["https://testnet.triton.example"]);
    } finally {
      withEmpty.close();
      merged.close();
      replaced.close();
    }
  });
});

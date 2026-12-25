import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, UnknownChainError, type RpcEvent } from "@smart-rpc/core";

import {
  createWebSocketPool,
  HYPEREVM_MAINNET_CAIP,
  HYPEREVM_MAINNET_ENDPOINTS,
  HYPEREVM_MAINNET_REGISTRY,
  HYPEREVM_RPC_URL,
  HYPEREVM_TESTNET_CAIP,
  HYPEREVM_TESTNET_ENDPOINTS,
  HYPEREVM_TESTNET_REGISTRY,
  HYPEREVM_TESTNET_RPC_URL,
  hyperevm,
} from "../src/index.js";

interface Call {
  url: string;
  method: string;
  params: unknown[];
}

// Ask the pool for its current startup preference instead of assuming a weight or registry order.
function coldPrimary(chainId: 999 | 998): string {
  const pool = hyperevm({ chainId, headLag: false });
  try { return pool.snapshot().slice().sort((a, b) => a.score - b.score)[0]!.url; }
  finally { pool.close(); }
}

function mockRpc(answer: (call: Call) => unknown | Response): {
  calls: Call[];
  fetchFn: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
} {
  const calls: Call[] = [];
  return {
    calls,
    async fetchFn(input, init): Promise<Response> {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown[] };
      const call = { url, method: body.method, params: body.params };
      calls.push(call);
      const result = answer(call);
      return result instanceof Response
        ? result
        : new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
            headers: { "content-type": "application/json" },
          });
    },
  };
}

describe("hyperevm public defaults", () => {
  test("a fresh default pool starts with the first eligible registry entry and verifies it", async () => {
    const mock = mockRpc(({ method }) => method === "eth_chainId" ? "0x3e7" : "0x10");
    const client = hyperevm({ chainId: 999, fetchFn: mock.fetchFn, headLag: false, race: false, cache: false });
    try {
      expect(mock.calls).toEqual([]);
      await client.request({ method: "eth_getBalance", params: ["0x1", "latest"] });
      const first = HYPEREVM_MAINNET_REGISTRY.find((entry) => entry.eligible && entry.weight > 0)!;
      expect(mock.calls.map(({ url, method }) => [url, method])).toEqual([
        [new URL(first.url).href, "eth_chainId"], [new URL(first.url).href, "eth_getBalance"],
      ]);
      expect(client.endpoints.map(({ weight }) => weight)).toEqual(
        HYPEREVM_MAINNET_REGISTRY.filter((entry) => entry.eligible && entry.weight > 0).map(({ weight }) => weight),
      );
    } finally { client.close(); }
  });

  test.each([
    { coldStart: undefined, expected: "https://heavy.example/" },
    { coldStart: "ordered" as const, expected: "https://first.example/" },
  ])("explicit endpoint weights remain authoritative unless coldStart is $coldStart", async ({ coldStart, expected }) => {
    const mock = mockRpc(({ method }) => method === "eth_chainId" ? "0x3e7" : "0x10");
    const client = hyperevm({
      chainId: 999, coldStart, fetchFn: mock.fetchFn, headLag: false, race: false, cache: false, routing: "best",
      endpoints: [{ url: "https://first.example", weight: 0.1 }, { url: "https://heavy.example", weight: 1 }],
    });
    try {
      await client.request({ method: "eth_getBalance", params: ["0x1", "latest"] });
      expect(mock.calls[0]?.url).toBe(expected);
    } finally { client.close(); }
  });

  test.each([
    { weighting: undefined, expected: "https://fast.example/" },
    { weighting: "fixed" as const, expected: "https://slow.example/" },
  ])("weights are priors that yield to measured latency unless weighting is $weighting", async ({ weighting, expected }) => {
    // The clock advances only inside a request, so each endpoint's measured latency is exact.
    let clock = 0;
    const mock = mockRpc(({ url, method }) => {
      if (method !== "eth_chainId") clock += url.includes("fast") ? 100 : 400;
      return method === "eth_chainId" ? "0x3e7" : "0x10";
    });
    const client = hyperevm({
      chainId: 999, weighting, coldStart: "ordered", now: () => clock,
      fetchFn: mock.fetchFn, headLag: false, race: false, cache: false, routing: "best",
      endpoints: [{ url: "https://fast.example", weight: 0.1 }, { url: "https://slow.example", weight: 1 }],
    });
    try {
      for (let index = 1; index <= 8; index += 1) {
        await client.request({ method: "eth_getBalance", params: [`0x${index.toString(16)}`, "latest"] });
      }
      expect(mock.calls.at(-1)?.url).toBe(expected);
    } finally { client.close(); }
  });

  test("loads separate source-backed mainnet and testnet pools without making requests", () => {
    const mock = mockRpc(() => "0x1");
    const client = hyperevm({ fetchFn: mock.fetchFn, headLag: { probeInterval: false } });
    try {
      expect(client.chainIds).toEqual([HYPEREVM_MAINNET_CAIP, HYPEREVM_TESTNET_CAIP]);
      expect(HYPEREVM_MAINNET_ENDPOINTS.length).toBeGreaterThan(1);
      const rankedMainnet = HYPEREVM_MAINNET_REGISTRY.filter((endpoint) => endpoint.eligible);
      expect(rankedMainnet.map((endpoint) => endpoint.rank)).toEqual(rankedMainnet.map((_, index) => index + 1));
      expect(HYPEREVM_MAINNET_ENDPOINTS).toEqual(rankedMainnet.map((endpoint) => endpoint.url));
      expect(HYPEREVM_TESTNET_ENDPOINTS.length).toBeGreaterThan(1);
      expect(HYPEREVM_TESTNET_ENDPOINTS).toContain(HYPEREVM_TESTNET_RPC_URL);
      const rows = client.snapshot?.() ?? [];
      expect(rows.map((row) => row.url)).toEqual([
        ...HYPEREVM_MAINNET_ENDPOINTS,
        ...HYPEREVM_TESTNET_ENDPOINTS,
      ]);
      for (const endpoint of [...HYPEREVM_MAINNET_REGISTRY, ...HYPEREVM_TESTNET_REGISTRY]) {
        expect(endpoint.sourceUrls.length).toBeGreaterThan(0);
        const row = rows.find((item) => item.url === endpoint.url);
        if (!endpoint.eligible) {
          expect(row).toBeUndefined();
          continue;
        }
        expect(row?.tokens).toBe(endpoint.burst);
        expect(row?.weight).toBe(endpoint.weight);
      }
      expect(mock.calls).toEqual([]);
    } finally {
      client.close?.();
    }
  });

  test.each([
    { chainId: 999 as const, primary: coldPrimary(999), identity: "0x3e7" },
    { chainId: 998 as const, primary: coldPrimary(998), identity: "0x3e6" },
  ])("fails over a default RPC's rate limit on chain $chainId and verifies its replacement", async ({ chainId, primary, identity }) => {
    const events: RpcEvent[] = [];
    const mock = mockRpc(({ url, method }) => {
      if (method === "eth_chainId") return identity;
      if (new URL(url).href === new URL(primary).href) return new Response("rate limited", {
        status: 429,
        headers: { "retry-after": "5" },
      });
      return "0x10";
    });
    const client = hyperevm({
      chainId,
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      cache: { refreshInterval: false },
      now: () => 10_000,
      routing: "best",
      race: false,
      onEvent: (event) => events.push(event),
    });
    try {
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      const reads = mock.calls.filter((call) => call.method === "eth_blockNumber");
      expect(reads).toHaveLength(2);
      expect(reads[0]?.url).toBe(new URL(primary).href);
      expect(reads[1]?.url).not.toBe(new URL(primary).href);
      expect(mock.calls.some((call) => call.url === reads[1]?.url && call.method === "eth_chainId")).toBe(true);
      // Rate limited is not unhealthy: the endpoint cools down for its Retry-After instead of being ejected.
      const limited = client.snapshot?.().find((row) => new URL(row.url).href === new URL(primary).href);
      expect(limited?.ejected).toBe(false);
      expect(limited?.throttledMs).toBe(5_000);
      expect(events).toContainEqual(expect.objectContaining({ type: "throttle", endpoint: primary, cooldownMs: 5_000 }));
      expect(events).toContainEqual(expect.objectContaining({ type: "failover", from: primary }));
    } finally {
      client.close?.();
    }
  });

  test("quarantines a wrong-network default before sending it a user read", async () => {
    const primary = coldPrimary(999);
    const mock = mockRpc(({ url, method }) => {
      if (method === "eth_chainId") return new URL(url).href === new URL(primary).href ? "0x3e6" : "0x3e7";
      return "0x10";
    });
    const client = hyperevm({
      chainId: 999,
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(mock.calls.filter((call) => new URL(call.url).href === new URL(primary).href).map((call) => call.method)).toEqual([
        "eth_chainId",
      ]);
      expect(client.snapshot?.().find((row) => new URL(row.url).href === new URL(primary).href)?.quarantined).toBe(true);
    } finally {
      client.close?.();
    }
  });

  test("never routes disabled filter methods to the default dRPC endpoint", async () => {
    let now = 0;
    const mock = mockRpc(({ url, method }) => {
      if (method === "eth_blockNumber") return "0x10";
      if (url.endsWith(".drpc.org")) throw new Error("A disabled filter method reached dRPC.");
      if (method === "eth_newFilter") return "0x1";
      return [];
    });
    const client = hyperevm({
      chainId: 998,
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      routing: "best",
      verifyIdentity: false,
      race: false,
      cache: false,
      budget: false,
      now: () => now,
    });
    try {
      // First make the official RPC slower, so dRPC would otherwise win the next selection.
      const unsubscribe = client.onEvent?.((event) => {
        if (event.type === "request" && event.endpoint === HYPEREVM_TESTNET_RPC_URL) now += 1_000;
      });
      await client.request({ method: "eth_blockNumber" });
      unsubscribe?.();
      const handle = await client.request({ method: "eth_newFilter", params: [{}] });
      mock.calls.length = 0;
      await expect(client.request({ method: "eth_getFilterLogs", params: [handle] })).resolves.toEqual([]);
      expect(mock.calls.map((call) => call.url)).toEqual([HYPEREVM_TESTNET_RPC_URL]);
    } finally {
      client.close?.();
    }
  });

  test("keeps default requests inside their own network pool", async () => {
    const mainnet = new Set(HYPEREVM_MAINNET_ENDPOINTS.map((url) => new URL(url).href));
    const testnet = new Set(HYPEREVM_TESTNET_ENDPOINTS.map((url) => new URL(url).href));
    const mock = mockRpc(({ url, method }) => method === "eth_chainId"
      ? mainnet.has(url) ? "0x3e7" : "0x3e6"
      : "0x10");
    const client = hyperevm({
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      routing: "best",
      race: false,
    });
    try {
      await expect(client.request({ chainId: HYPEREVM_TESTNET_CAIP, method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(mock.calls.every((call) => testnet.has(call.url))).toBe(true);
      mock.calls.length = 0;
      await expect(client.request({ chainId: HYPEREVM_MAINNET_CAIP, method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(mock.calls.every((call) => mainnet.has(call.url))).toBe(true);
    } finally {
      client.close?.();
    }
  });
});

describe("hyperevm configuration", () => {
  test("explicit endpoints replace the registries for both networks", async () => {
    const mainnetUrl = "https://mainnet.example/rpc";
    const testnetUrl = "https://testnet.example/rpc";
    const mock = mockRpc(({ url, method }) => method === "eth_chainId"
      ? url === mainnetUrl ? "0x3e7" : "0x3e6"
      : "0x10");
    const client = hyperevm({
      endpoints: [{ url: mainnetUrl, weight: 0.4 }],
      testnetEndpoints: [{ url: testnetUrl, weight: 0.6 }],
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
    });
    try {
      expect(client.snapshot?.().map((row) => row.url)).toEqual([mainnetUrl, testnetUrl]);
      expect(client.snapshot?.().map((row) => row.weight)).toEqual([0.4, 0.6]);
      await client.request({ chainId: HYPEREVM_MAINNET_CAIP, method: "eth_blockNumber" });
      await client.request({ chainId: HYPEREVM_TESTNET_CAIP, method: "eth_blockNumber" });
      expect(new Set(mock.calls.map((call) => call.url))).toEqual(new Set([mainnetUrl, testnetUrl]));
    } finally {
      client.close?.();
    }

    const selected = hyperevm({
      chainId: 998,
      endpoints: [testnetUrl],
      testnetEndpoints: ["https://unused.example/rpc"],
      headLag: { probeInterval: false },
    });
    try {
      expect(selected.chainIds).toEqual([HYPEREVM_TESTNET_CAIP]);
      expect(selected.snapshot?.().map((row) => row.url)).toEqual([testnetUrl]);
    } finally {
      selected.close?.();
    }
  });

  test("preserves the official mainnet budget, caller overrides, and budget opt-out", async () => {
    let now = 0;
    const mock = mockRpc(() => "0x3e7");
    const client = hyperevm({
      chainId: 999,
      endpoints: [HYPEREVM_RPC_URL],
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      now: () => now,
      verifyIdentity: false,
      race: false,
      cache: false,
    });
    try {
      expect(client.snapshot?.()[0]?.tokens).toBe(3);
      await client.request({ method: "eth_chainId" });
      await client.request({ method: "eth_chainId" });
      expect(client.snapshot?.()[0]?.tokens).toBe(1);
      now = 1_000;
      expect(client.snapshot?.()[0]?.tokens).toBe(2);
    } finally {
      client.close?.();
    }

    const overridden = hyperevm({
      chainId: 999,
      endpoints: [{ url: HYPEREVM_RPC_URL, rps: 8, burst: 9 }],
      headLag: { probeInterval: false },
    });
    const disabled = hyperevm({ chainId: 999, budget: false, headLag: { probeInterval: false } });
    try {
      expect(overridden.snapshot?.()[0]?.tokens).toBe(9);
      expect(disabled.snapshot?.().every((row) => row.tokens === null)).toBe(true);
    } finally {
      overridden.close?.();
      disabled.close?.();
    }
  });

  test("keeps HyperCore precompile calls unpinned while pinning ordinary reads", async () => {
    const mock = mockRpc(({ method }) => {
      if (method === "eth_chainId") return "0x3e7";
      if (method === "eth_blockNumber" || method === "eth_getBlockByNumber") {
        return method === "eth_blockNumber" ? "0x10" : { number: "0x10", hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}` };
      }
      return "0x";
    });
    const client = hyperevm({
      chainId: 999,
      endpoints: ["https://custom.example/rpc"],
      fetchFn: mock.fetchFn,
      headLag: { probeInterval: false },
      now: () => 0,
    });
    try {
      await client.probe?.();
      const precompile = { to: "0x0000000000000000000000000000000000000800", data: "0x" };
      const ordinary = { to: "0x0000000000000000000000000000000000001000", data: "0x" };
      await client.request({ method: "eth_call", params: [precompile, "latest"] });
      await client.request({ method: "eth_call", params: [ordinary, "latest"] });
      expect(mock.calls.filter((call) => call.method === "eth_call").map((call) => call.params)).toEqual([
        [precompile, "latest"],
        [ordinary, "0x10"],
      ]);
    } finally {
      client.close?.();
    }
  });

  test("keeps precompile calls timed and caches a finalized tag without keeping numbered state forever", async () => {
    let now = 0;
    let head = 100;
    const hash = `0x${"ab".repeat(32)}`;
    const precompile = { to: "0x0000000000000000000000000000000000000809", data: "0x" };
    const mock = mockRpc(({ method }) => {
      if (method === "eth_chainId") return "0x3e7";
      if (method === "eth_blockNumber") return `0x${head.toString(16)}`;
      if (method === "eth_getBlockByNumber") {
        return { number: `0x${head.toString(16)}`, hash, parentHash: `0x${"cd".repeat(32)}` };
      }
      if (method === "eth_getTransactionByHash") return { hash, blockNumber: null };
      return "0x1";
    });
    const client = hyperevm({
      chainId: 999,
      endpoints: ["https://custom.example/rpc"],
      fetchFn: mock.fetchFn,
      verifyIdentity: false,
      race: false,
      cache: { refreshInterval: false },
      headLag: { probeInterval: false },
      now: () => now,
    });
    try {
      await client.probe();
      await client.request({ method: "eth_call", params: [precompile, "latest"] });
      await client.request({ method: "eth_call", params: [precompile, "0x1"] });
      expect(mock.calls.filter((call) => call.method === "eth_call")).toHaveLength(1);

      await client.request({ method: "eth_getBalance", params: [hash, "0x10"] });
      await client.request({ method: "eth_getBalance", params: [hash, "0x10"] });
      now = 100_000;
      head = 200;
      await client.probe();
      await client.request({ method: "eth_getBalance", params: [hash, "0x10"] });
      expect(mock.calls.filter((call) => call.method === "eth_getBalance" && JSON.stringify(call.params).includes("0x10"))).toHaveLength(2);
      await client.request({ method: "eth_getBalance", params: [hash, "finalized"] });
      now = 200_000;
      await client.request({ method: "eth_getBalance", params: [hash, "finalized"] });
      expect(mock.calls.filter((call) => call.method === "eth_getBalance" && JSON.stringify(call.params).includes("finalized"))).toHaveLength(1);

      await client.request({ method: "eth_getTransactionByHash", params: [hash] });
      await client.request({ method: "eth_getTransactionByHash", params: [hash] });
      expect(mock.calls.filter((call) => call.method === "eth_getTransactionByHash")).toHaveLength(2);
    } finally {
      client.close();
    }
  });

  test("keeps latest-only public log providers on unchanged latest queries", async () => {
    const mock = mockRpc(({ method, params }) => {
      if (method === "eth_blockNumber") return "0x64";
      if (method === "eth_getLogs") {
        const filter = params[0] as { toBlock?: string };
        if (filter.toBlock !== "latest") throw new Error("latest-only provider received a generated numeric range");
        return [{ blockNumber: "0x64", logIndex: "0x0" }];
      }
      return "0x3e7";
    });
    const client = hyperevm({
      chainId: 999,
      endpoints: [HYPEREVM_RPC_URL],
      fetchFn: mock.fetchFn,
      verifyIdentity: false,
      race: false,
      retryCount: 0,
      budget: false,
      cache: { refreshInterval: false },
      headLag: { probeInterval: false },
      isActive: () => false,
      now: () => 0,
    });
    try {
      await client.probe();
      const params = [{ address: `0x${"ab".repeat(20)}`, fromBlock: "0x5a", toBlock: "latest" }];
      await client.request({ method: "eth_getLogs", params });
      await client.request({ method: "eth_getLogs", params });
      expect(mock.calls.filter((call) => call.method === "eth_getLogs")).toHaveLength(2);
      expect(client.cacheStats().entries).toBe(0);
    } finally {
      client.close();
    }
  });
});


describe("official HyperEVM url", () => {
  test("a trailing slash and different host case keep the official budget and log caps", async () => {
    const client = hyperevm({
      chainId: 999,
      endpoints: ["https://RPC.hyperliquid.xyz/evm/"],
      headLag: false,
      verifyIdentity: false,
      fetchFn: async () => { throw new Error("the capped query must not be sent"); },
    });
    try {
      expect(client.snapshot?.()[0]?.tokens).toBe(3);
      await expect(client.request({
        method: "eth_getLogs",
        params: [{ topics: ["0x1", "0x2", "0x3", "0x4", "0x5"] }],
      })).rejects.toThrow(/capability|support/i);
    } finally {
      client.close?.();
    }
  });
});

describe("hyperevm scoped sharing", () => {
  test("one key remains isolated between mainnet and testnet", async () => {
    const mainnetUrl = "https://shared-mainnet.example/rpc";
    const testnetUrl = "https://shared-testnet.example/rpc";
    const mock = mockRpc(({ url, method }) => method === "eth_chainId"
      ? url === mainnetUrl ? "0x3e7" : "0x3e6"
      : "0x10");
    const scope = createPoolScope();
    const client = hyperevm({
      endpoints: [mainnetUrl],
      testnetEndpoints: [testnetUrl],
      fetchFn: mock.fetchFn,
      headLag: false,
      race: false,
      sharing: { scope, key: "dual-network" },
    });
    try {
      expect(client.chainIds).toEqual([HYPEREVM_MAINNET_CAIP, HYPEREVM_TESTNET_CAIP]);
      await expect(client.request({ chainId: HYPEREVM_MAINNET_CAIP, method: "eth_blockNumber" })).resolves.toBe("0x10");
      await expect(client.request({ chainId: HYPEREVM_TESTNET_CAIP, method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(new Set(mock.calls.map((call) => call.url))).toEqual(new Set([mainnetUrl, testnetUrl]));
    } finally {
      client.close?.();
      scope.close();
    }
  });
});

describe("hyperevm keyed providers", () => {
  test("scales across mainnet and testnet, preserves fixed keyed weight over public priors, and redacts keys", async () => {
    let clock = 0;
    const events: RpcEvent[] = [];
    const mock = mockRpc(({ url, method }) => {
      if (method === "eth_chainId") return url.includes("testnet") ? "0x3e6" : "0x3e7";
      // Dwellir is slightly slower than public endpoints, yet its fixed 2x weight keeps it preferred.
      clock += url.includes("dwellir") ? 150 : 120;
      return "0x10";
    });
    const providers = createProviders({
      dwellir: { key: "dw-hl-secret", weight: 2 },
    });
    const pool = hyperevm({
      chainId: 999,
      providers,
      now: () => clock,
      fetchFn: mock.fetchFn,
      headLag: false,
      race: false,
      cache: false,
      routing: "best",
      onEvent: (event) => events.push(event),
    });
    try {
      expect(pool.endpoints[0]).toEqual({
        id: "dwellir:eip155:999",
        url: "https://api-hyperliquid-mainnet-evm.n.dwellir.com/[redacted]",
        weight: 2,
      });
      for (let i = 1; i <= 7; i += 1) {
        await pool.request({ method: "eth_getBalance", params: [`0x${i.toString(16)}`, "latest"] });
      }
      // Every read went to Dwellir because its keyed weight stayed fixed at 2 (150 / 2 = 75 < prior 250).
      const balanceCalls = mock.calls.filter((call) => call.method === "eth_getBalance");
      expect(balanceCalls.every((call) => call.url.includes("dw-hl-secret"))).toBe(true);
      expect(JSON.stringify(events)).not.toContain("dw-hl-secret");
      expect(JSON.stringify(pool.snapshot())).not.toContain("dw-hl-secret");
    } finally {
      pool.close();
    }

    // Dual-network hyperevm() automatically applies keyed providers to both 999 and 998 and propagates priority.
    const dual = hyperevm({ providers, headLag: false });
    try {
      const ids = dual.snapshot?.().map((row) => row.id) ?? [];
      expect(ids).toContain("dwellir:eip155:999");
      expect(ids).toContain("dwellir:eip155:998");
      expect(dual.priority()).toBe("normal");
      dual.setPriority("high");
      expect(dual.priority()).toBe("high");
      const highScore = dual.snapshot?.("eth_call").find((row) => row.id === "dwellir:eip155:999")?.score ?? 0;
      const lowScore = dual.snapshot?.("eth_call", "low").find((row) => row.id === "dwellir:eip155:999")?.score ?? 0;
      expect(highScore).toBeLessThan(lowScore);
    } finally {
      dual.close?.();
    }

    // WebSocket companion setup: onDemand + scope blocks logs/blocks locally while routing state/gas cleanly.
    const wsCalls: string[] = [];
    const wsMock = mockRpc(({ method }) => {
      wsCalls.push(method);
      return method === "eth_chainId" ? "0x3e7" : "0x10";
    });
    const companion = hyperevm({
      chainId: 999,
      providers,
      onDemand: true,
      scope: ["state", "gas", "writes"],
      fetchFn: wsMock.fetchFn,
    });
    try {
      await expect(companion.request({ method: "eth_call", params: [{ to: "0x0000000000000000000000000000000000000809", data: "0x" }, "latest"] })).resolves.toBe("0x10");
      await expect(companion.request({ method: "eth_bigBlockGasPrice" })).resolves.toBe("0x10");
      const countBeforeBlocked = wsCalls.length;
      await expect(companion.request({ method: "eth_getLogs", params: [{}] })).rejects.toThrow(/capability|support/i);
      await expect(companion.request({ method: "eth_getBlockByNumber", params: ["latest", false] })).rejects.toThrow(/capability|support/i);
      expect(wsCalls.length).toBe(countBeforeBlocked);
    } finally {
      companion.close();
    }
  });
});

describe("hyperevm audit wins: WebSocket pool export, blockHashProbeTop, timedMaxAgeMs, warmup, observeHead", () => {
  test("re-exports createWebSocketPool from @smart-rpc/hyperevm", () => {
    expect(createWebSocketPool).toBeTypeOf("function");
    expect(() => createWebSocketPool({ endpoints: [], expectedChainId: 999 })).toThrow(/at least one WebSocket endpoint/);
  });

  test("supports configurable blockHashProbeTop on hyperevm()", async () => {
    const seen = new Map<string, string[]>();
    const hash = `0x${"ab".repeat(32)}`;
    const parentHash = `0x${"cd".repeat(32)}`;
    const mock = mockRpc(({ url, method }) => {
      const list = seen.get(url) ?? [];
      list.push(method);
      seen.set(url, list);
      if (method === "eth_chainId") return "0x3e7";
      if (method === "eth_getBlockByNumber") return { number: "0x64", hash, parentHash };
      return "0x64";
    });
    const client = hyperevm({
      chainId: 999,
      endpoints: ["https://hl-a.example/rpc", "https://hl-b.example/rpc", "https://hl-c.example/rpc"],
      blockHashProbeTop: 2,
      verifyIdentity: false,
      headLag: { probeInterval: false },
      race: false,
      cache: false,
      fetchFn: mock.fetchFn,
    });
    try {
      await client.probe();
      expect(seen.get("https://hl-a.example/rpc")).toEqual(["eth_getBlockByNumber"]);
      expect(seen.get("https://hl-b.example/rpc")).toEqual(["eth_getBlockByNumber"]);
      expect(seen.get("https://hl-c.example/rpc")).toEqual(["eth_blockNumber"]);
    } finally {
      client.close();
    }
  });

  test("defaults timedMaxAgeMs to 500ms for HyperCore precompiles while honoring caller overrides", async () => {
    let now = 0;
    const precompile = { to: "0x0000000000000000000000000000000000000809", data: "0x" };
    const ordinary = { to: "0x0000000000000000000000000000000000001000", data: "0x" };
    const mock = mockRpc(({ method }) => {
      if (method === "eth_getBlockByNumber") {
        return { number: "0x64", hash: `0x${"ab".repeat(32)}`, parentHash: `0x${"cd".repeat(32)}` };
      }
      return "0x1";
    });
    const defaultClient = hyperevm({
      chainId: 999,
      endpoints: ["https://timed-default.example/rpc"],
      verifyIdentity: false,
      headLag: { probeInterval: false },
      race: false,
      cache: { refreshInterval: false },
      now: () => now,
      fetchFn: mock.fetchFn,
    });
    try {
      await defaultClient.probe();
      await defaultClient.request({ method: "eth_call", params: [precompile, "latest"] });
      await defaultClient.request({ method: "eth_call", params: [ordinary, "latest"] });
      now = 500;
      await defaultClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(mock.calls.filter((call) => call.method === "eth_call")).toHaveLength(2);
      now = 501;
      await defaultClient.request({ method: "eth_call", params: [precompile, "latest"] });
      await defaultClient.request({ method: "eth_call", params: [ordinary, "latest"] });
      // Precompile missed at 501ms (+1 call), ordinary latest read still hit maxAgeMs (2000ms).
      expect(mock.calls.filter((call) => call.method === "eth_call")).toHaveLength(3);
    } finally {
      defaultClient.close();
    }

    // Explicit caller override wins over the 500ms default, and cache: undefined also applies 500ms.
    now = 0;
    const overrideMock = mockRpc(() => "0x1");
    const overrideClient = hyperevm({
      chainId: 999,
      endpoints: ["https://timed-override.example/rpc"],
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: { refreshInterval: false, timedMaxAgeMs: 1_500 },
      now: () => now,
      fetchFn: overrideMock.fetchFn,
    });
    try {
      await overrideClient.request({ method: "eth_call", params: [precompile, "latest"] });
      now = 1_000;
      await overrideClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(overrideMock.calls.filter((call) => call.method === "eth_call")).toHaveLength(1);
    } finally {
      overrideClient.close();
    }

    // `timedMaxAgeMs: undefined` keeps the 500ms default instead of falling back to maxAgeMs.
    now = 0;
    const undefinedMock = mockRpc(() => "0x1");
    const undefinedClient = hyperevm({
      chainId: 999,
      endpoints: ["https://timed-undefined.example/rpc"],
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: { refreshInterval: false, timedMaxAgeMs: undefined },
      now: () => now,
      fetchFn: undefinedMock.fetchFn,
    });
    try {
      await undefinedClient.request({ method: "eth_call", params: [precompile, "latest"] });
      now = 500;
      await undefinedClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(undefinedMock.calls.filter((call) => call.method === "eth_call")).toHaveLength(1);
      now = 501;
      await undefinedClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(undefinedMock.calls.filter((call) => call.method === "eth_call")).toHaveLength(2);
    } finally {
      undefinedClient.close();
    }

    // A caller maxAgeMs below 500ms also bounds timed precompile caching.
    now = 0;
    const shortMock = mockRpc(() => "0x1");
    const shortClient = hyperevm({
      chainId: 999,
      endpoints: ["https://timed-short.example/rpc"],
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: { refreshInterval: false, maxAgeMs: 100 },
      now: () => now,
      fetchFn: shortMock.fetchFn,
    });
    try {
      await shortClient.request({ method: "eth_call", params: [precompile, "latest"] });
      now = 100;
      await shortClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(shortMock.calls.filter((call) => call.method === "eth_call")).toHaveLength(1);
      now = 101;
      await shortClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(shortMock.calls.filter((call) => call.method === "eth_call")).toHaveLength(2);
    } finally {
      shortClient.close();
    }

    now = 0;
    const implicitCacheMock = mockRpc(() => "0x1");
    const implicitCacheClient = hyperevm({
      chainId: 999,
      endpoints: ["https://timed-implicit.example/rpc"],
      verifyIdentity: false,
      onDemand: true,
      now: () => now,
      fetchFn: implicitCacheMock.fetchFn,
    });
    try {
      await implicitCacheClient.request({ method: "eth_call", params: [precompile, "latest"] });
      now = 501;
      await implicitCacheClient.request({ method: "eth_call", params: [precompile, "latest"] });
      expect(implicitCacheMock.calls.filter((call) => call.method === "eth_call")).toHaveLength(2);
    } finally {
      implicitCacheClient.close();
    }
  });

  test("dual-network HyperEvmTransport forwards warmup() across both pools and routes observeHead() by chainId", async () => {
    const mainnetA = "https://dual-m1.example/rpc";
    const mainnetB = "https://dual-m2.example/rpc";
    const testnetA = "https://dual-t1.example/rpc";
    const testnetB = "https://dual-t2.example/rpc";
    const mock = mockRpc(({ url, method }) => {
      if (method === "eth_chainId") return url.includes("dual-m") ? "0x3e7" : "0x3e6";
      return "0x1";
    });
    const client = hyperevm({
      endpoints: [mainnetA, mainnetB],
      testnetEndpoints: [testnetA, testnetB],
      headLag: { probeInterval: false },
      race: false,
      cache: { refreshInterval: false },
      now: () => 0,
      fetchFn: mock.fetchFn,
    });
    try {
      // warmup({ maxEndpoints: 1 }) verifies 1 endpoint on each network.
      await client.warmup({ maxEndpoints: 1 });
      expect(mock.calls.filter((call) => call.method === "eth_chainId").map((call) => call.url).sort()).toEqual([
        mainnetA,
        testnetA,
      ]);
      // warmup() verifies the remaining unverified endpoints on both networks.
      await client.warmup();
      expect(mock.calls.filter((call) => call.method === "eth_chainId").map((call) => call.url).sort()).toEqual([
        mainnetA,
        mainnetB,
        testnetA,
        testnetB,
      ]);

      mock.calls.length = 0;
      // observeHead without chainId throws instead of poisoning the other network's head.
      expect(() => client.observeHead({ number: 500, hash: `0x${"aa".repeat(32)}` })).toThrow(
        /observeHead\(\) requires chainId \(eip155:999 or eip155:998\)/,
      );
      expect(() => client.observeHead({ chainId: undefined, number: 500 })).toThrow(/requires chainId/);
      expect(() => client.observeHead({ chainId: "", number: 500 })).toThrow(/requires chainId/);

      // Each network's head lands only in its own pool.
      client.observeHead({ chainId: HYPEREVM_TESTNET_CAIP, number: 500, hash: `0x${"aa".repeat(32)}` });
      client.observeHead({ chainId: HYPEREVM_MAINNET_CAIP, number: 600, hash: `0x${"bb".repeat(32)}` });
      await expect(client.request({ chainId: HYPEREVM_MAINNET_CAIP, method: "eth_blockNumber" })).resolves.toBe("0x258");
      await expect(client.request({ chainId: HYPEREVM_TESTNET_CAIP, method: "eth_blockNumber" })).resolves.toBe("0x1f4");
      expect(mock.calls).toEqual([]);

      // Unknown chainId throws UnknownChainError.
      expect(() => client.observeHead({ chainId: "eip155:1", number: 700 })).toThrow(UnknownChainError);
      // Null head throws descriptive chainId error instead of TypeError.
      expect(() => client.observeHead(null as unknown as { number: number })).toThrow(/requires chainId/);
    } finally {
      client.close?.();
    }

    // Null cache option defaults cleanly instead of throwing TypeError.
    const nullCache = hyperevm({
      cache: null as unknown as boolean,
      endpoints: ["https://a.example"],
      headLag: false,
    });
    await expect(nullCache.request(null as unknown as { method: string })).rejects.toThrow(/request must be an object/);
    await expect(nullCache.requestBatch(null as unknown as [])).rejects.toThrow(/requires an array/);
    const badBatch = await nullCache.requestBatch([null as unknown as { method: string }]);
    expect(badBatch[0]?.status).toBe("rejected");
    nullCache.close?.();

    // Unsupported chainId is rejected explicitly instead of routing to testnet.
    expect(() => hyperevm({ chainId: 1 as unknown as 999 })).toThrow(/chainId must be 999 or 998/);
  });
});

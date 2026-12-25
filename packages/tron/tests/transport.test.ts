import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, type RpcEvent } from "@smart-rpc/core";
import {
  TRON_MAINNET_CAIP,
  TRON_MAINNET_CHAIN_ID,
  TRON_MAINNET_ENDPOINTS,
  TRON_MAINNET_GENESIS_BLOCK_ID,
  TRON_MAINNET_REGISTRY,
  TRON_NILE_CAIP,
  TRON_NILE_CHAIN_ID,
  TRON_NILE_ENDPOINTS,
  TRON_NILE_GENESIS_BLOCK_ID,
  TRON_NILE_REGISTRY,
  TRON_SHASTA_CAIP,
  TRON_SHASTA_CHAIN_ID,
  TRON_SHASTA_ENDPOINTS,
  TRON_SHASTA_GENESIS_BLOCK_ID,
  TRON_SHASTA_REGISTRY,
  defaultChainId,
  defaultChainIds,
  defaultEndpoints,
  defaultGenesisBlockId,
  tron,
} from "../src/index.js";

function mockTronFetch(
  handler: (url: string, body: Record<string, unknown>, headers: Headers) => Response | unknown,
) {
  const calls: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url, body, headers });
    const result = handler(url, body, headers);
    if (result instanceof Response) return result;
    if (body.jsonrpc === "2.0") return Response.json({ jsonrpc: "2.0", id: body.id, result });
    return Response.json(result);
  };
  return { calls, fetchFn };
}

describe("tron() registries and networks", () => {
  test("exports verified defaults for mainnet, shasta, and nile", () => {
    expect(TRON_MAINNET_ENDPOINTS).toHaveLength(TRON_MAINNET_REGISTRY.length);
    expect(TRON_SHASTA_ENDPOINTS).toHaveLength(TRON_SHASTA_REGISTRY.length);
    expect(TRON_NILE_ENDPOINTS).toHaveLength(TRON_NILE_REGISTRY.length);

    expect(defaultChainId("mainnet")).toBe(TRON_MAINNET_CHAIN_ID);
    expect(defaultChainId("shasta")).toBe(TRON_SHASTA_CHAIN_ID);
    expect(defaultChainId("nile")).toBe(TRON_NILE_CHAIN_ID);

    expect(defaultGenesisBlockId("mainnet")).toBe(TRON_MAINNET_GENESIS_BLOCK_ID);
    expect(defaultGenesisBlockId("shasta")).toBe(TRON_SHASTA_GENESIS_BLOCK_ID);
    expect(defaultGenesisBlockId("nile")).toBe(TRON_NILE_GENESIS_BLOCK_ID);

    expect(defaultEndpoints("mainnet")).toBe(TRON_MAINNET_REGISTRY);
    expect(defaultEndpoints("shasta")).toBe(TRON_SHASTA_REGISTRY);
    expect(defaultEndpoints("nile")).toBe(TRON_NILE_REGISTRY);

    expect(defaultChainIds("mainnet")).toContain(TRON_MAINNET_CAIP);
    expect(defaultChainIds("shasta")).toContain(TRON_SHASTA_CAIP);
    expect(defaultChainIds("nile")).toContain(TRON_NILE_CAIP);
  });

  test("wires default runtime endpoints for mainnet, shasta, and nile", async () => {
    const mock = mockTronFetch((url, body) => {
      if (body.method === "eth_chainId") return `0x${TRON_NILE_CHAIN_ID.toString(16)}`;
      if (body.method === "eth_blockNumber") return "0x100";
      if (url.endsWith("/wallet/getblockbynum")) return { blockID: TRON_NILE_GENESIS_BLOCK_ID };
      if (url.endsWith("/wallet/getnowblock")) return { block_header: { raw_data: { number: 256 } } };
      return {};
    });

    for (const [network, expected] of [
      ["mainnet", TRON_MAINNET_ENDPOINTS],
      ["shasta", TRON_SHASTA_ENDPOINTS],
      ["nile", TRON_NILE_ENDPOINTS],
    ] as const) {
      const pool = tron({ network, onDemand: true, fetchFn: mock.fetchFn, random: () => 0 });
      try {
        expect(pool.endpoints.map((endpoint) => endpoint.url)).toEqual(expected);
        if (network === "nile") {
          await expect(pool.request({ method: "eth_blockNumber" })).resolves.toBe("0x100");
        }
      } finally {
        pool.close();
      }
    }
    expect(mock.calls.some((call) => TRON_NILE_ENDPOINTS.some((url) => call.url.startsWith(url)))).toBe(true);
  });

  test("validates chainId, chainIds, and blank endpoint URLs", () => {
    expect(() => tron({ chainId: 0 })).toThrow(/positive integer/);
    expect(() => tron({ chainIds: [] })).toThrow(/at least one CAIP-2 chainId/);
    expect(() => tron({ chainIds: ["eip155:728126428"] })).toThrow(/tron: namespace/);
    expect(() => tron({ chainIds: ["tron:"] })).toThrow(/tron: namespace/);
    expect(() => tron({ network: "mainnet", chainIds: ["tron:shasta"] })).toThrow(/does not match network mainnet/);
    expect(() => tron({ endpoints: [""] })).toThrow(/url must not be empty/);
  });
});

describe("tron() hybrid HTTP + JSON-RPC routing, rebroadcasts, providers, and scoping", () => {
  test("routes native /wallet/* to httpApi nodes, eth_* to jsonRpc nodes, and verifies HTTP-only FullNodes", async () => {
    const mock = mockTronFetch((url, body) => {
      if (body.method === "eth_chainId") return `0x${TRON_NILE_CHAIN_ID.toString(16)}`;
      if (body.method === "eth_blockNumber") return "0x100";
      if (url.endsWith("/wallet/getblockbynum")) return { blockID: TRON_NILE_GENESIS_BLOCK_ID };
      if (url.endsWith("/wallet/getnowblock")) return { block_header: { raw_data: { number: 256 } } };
      if (url.endsWith("/wallet/getaccount")) return { address: "4100", balance: 1_000_000 };
      if (body.method === "eth_getBalance") return "0xf4240";
      return {};
    });

    // Nile has TronGrid (dual), Nileex (httpApi only, jsonRpc: false), and dRPC (jsonRpc only, httpApi: false).
    const pool = tron({
      network: "nile",
      endpoints: [
        { url: "https://tron-nile.drpc.org", jsonRpcUrl: "https://tron-nile.drpc.org", capabilities: { httpApi: false, jsonRpc: true } },
        { url: "https://api.nileex.io", capabilities: { httpApi: true, jsonRpc: false } },
      ],
      fetchFn: mock.fetchFn,
      onDemand: true,
      routing: "best",
    });
    try {
      // eth_getBalance goes to dRPC (jsonRpc: true); Nileex (jsonRpc: false) is skipped.
      await expect(pool.request({ method: "eth_getBalance", params: ["0x00", "latest"] })).resolves.toBe("0xf4240");
      expect(mock.calls.filter((c) => c.body.method === "eth_getBalance").every((c) => c.url.includes("drpc"))).toBe(true);

      // wallet/getaccount goes to Nileex (httpApi: true); Nileex verifies chainId via genesis blockID!
      await expect(pool.request({ method: "wallet/getaccount", params: { address: "4100" } })).resolves.toEqual({
        address: "4100",
        balance: 1_000_000,
      });
      expect(mock.calls.some((c) => c.url === "https://api.nileex.io/wallet/getblockbynum")).toBe(true);
      expect(mock.calls.some((c) => c.url === "https://api.nileex.io/wallet/getaccount")).toBe(true);
    } finally {
      pool.close();
    }

    // HTTP-only pool answers eth_blockNumber via /wallet/getnowblock while rejecting other JSON-RPC methods.
    const httpOnlyPool = tron({
      network: "nile",
      endpoints: [{ url: "https://api.nileex.io", capabilities: { httpApi: true, jsonRpc: false } }],
      fetchFn: mock.fetchFn,
      onDemand: true,
    });
    try {
      await expect(httpOnlyPool.request({ method: "eth_blockNumber" })).resolves.toBe("0x100");
      await expect(httpOnlyPool.request({ method: "eth_gasPrice" })).rejects.toThrow(/capability|support/i);
    } finally {
      httpOnlyPool.close();
    }
  });

  test("fails over broadcasts on SERVER_BUSY, treats DUP_TRANSACTION_ERROR as success on retry, and stops on SIGERROR", async () => {
    let attempt = 0;
    const mock = mockTronFetch((url, body) => {
      if (body.method === "eth_chainId") return `0x${TRON_MAINNET_CHAIN_ID.toString(16)}`;
      if (url.endsWith("/wallet/broadcasttransaction")) {
        attempt += 1;
        if (attempt === 1) return { result: false, code: "SERVER_BUSY", message: "busy" };
        if (attempt === 2) return { result: false, code: "DUP_TRANSACTION_ERROR", message: "dup" };
        return { result: false, code: "SIGERROR", message: "bad signature" };
      }
      return {};
    });

    const pool = tron({
      endpoints: ["https://node1.example", "https://node2.example"],
      fetchFn: mock.fetchFn,
      onDemand: true,
      routing: "best",
    });
    try {
      await expect(
        pool.request({ method: "wallet/broadcasttransaction", params: { txID: "tx-dup-1" } }),
      ).resolves.toEqual({ result: true, txid: "tx-dup-1" });

      await expect(
        pool.request({ method: "wallet/broadcasttransaction", params: { txID: "tx-sig-err" } }),
      ).rejects.toThrow("SIGERROR: bad signature");
      // Terminal SIGERROR did not retry a second endpoint.
      expect(attempt).toBe(3);
    } finally {
      pool.close();
    }
  });

  test("merges keyed providers (TronGrid, Alchemy, Dwellir, dRPC), redacts keys, enforces scope, priority, and credential isolation", async () => {
    let clock = 1_000;
    const events: RpcEvent[] = [];
    const mock = mockTronFetch((_url, body) => {
      clock += 100;
      if (body.method === "eth_chainId") return `0x${TRON_MAINNET_CHAIN_ID.toString(16)}`;
      if (body.method === "eth_blockNumber") return "0x100";
      return { block_header: { raw_data: { number: 256 } } };
    });

    const providers = createProviders({
      trongrid: { key: "tg-secret-key", weight: 4 },
      alchemy: { key: "alc-tron-secret", weight: 3 },
      dwellir: { key: "dw-tron-secret", weight: 2 },
      drpc: { key: "drpc-tron-secret", weight: 2 },
      custom: {
        "tron:0x2b6653dc": [{ url: "https://custom-tron.example/secret-path", label: "custom-tron", weight: 1 }],
      },
    });

    const pool = tron({
      providers,
      onDemand: true,
      cache: false,
      now: () => clock,
      fetchFn: mock.fetchFn,
      onEvent: (event) => events.push(event),
      random: () => 0,
    });
    try {
      expect(pool.endpoints[0]).toEqual({
        id: "trongrid:tron:mainnet",
        url: "https://api.trongrid.io",
        weight: 4,
      });
      // Custom endpoint keyed by hex CAIP-2 was merged alongside alias-keyed built-ins without duplicates.
      expect(pool.endpoints.some((e) => e.id === "custom-tron")).toBe(true);
      expect(pool.endpoints.filter((e) => e.id.startsWith("alchemy:")).length).toBe(1);

      pool.setPriority("high");
      await pool.request({ method: "wallet/getnowblock" });
      const call = mock.calls.find((c) => c.url.endsWith("/wallet/getnowblock"));
      expect(call?.headers.get("tron-pro-api-key")).toBe("tg-secret-key");
      expect(JSON.stringify(events)).not.toContain("tg-secret-key");
      expect(JSON.stringify(pool.snapshot())).not.toContain("alc-tron-secret");

      // Low priority favors free defaults.
      pool.setPriority("low");
      await pool.request({ method: "eth_blockNumber" });
      expect(mock.calls.filter((c) => c.body.method === "eth_blockNumber").at(-1)?.url).not.toContain("tg-secret-key");
    } finally {
      pool.close();
    }

    // includePublicDefaults: false and unsupported network fallback.
    const keyedOnly = tron({
      providers: createProviders({ trongrid: "tg-only", includePublicDefaults: false }),
      onDemand: true,
      fetchFn: mock.fetchFn,
    });
    try {
      expect(keyedOnly.endpoints).toHaveLength(1);
    } finally {
      keyedOnly.close();
    }

    const noShastaCoverage = tron({
      network: "shasta",
      providers: createProviders({ alchemy: "alc-mainnet-only" }),
      onDemand: true,
      fetchFn: mock.fetchFn,
    });
    try {
      expect(noShastaCoverage.endpoints).toHaveLength(TRON_SHASTA_REGISTRY.length);
    } finally {
      noShastaCoverage.close();
    }

    // Request scope (both pool-level and per-endpoint) restricts Tron native + JSON-RPC categories cleanly.
    const scoped = tron({
      endpoints: [{ url: "https://node.example", unsupportedMethods: ["wallet/getburn"], scope: ["state"] }],
      scope: ["state", "writes"],
      onDemand: true,
      verifyIdentity: false,
      fetchFn: mock.fetchFn,
    });
    try {
      await expect(scoped.request({ method: "wallet/getaccount", params: {} })).resolves.toBeDefined();
      await expect(scoped.request({ method: "wallet/broadcasttransaction", params: {} })).rejects.toThrow(/capability|support/i);
      await expect(scoped.request({ method: "wallet/getnowblock" })).rejects.toThrow(/capability|support/i);
      await expect(scoped.request({ method: "wallet/getburn" })).rejects.toThrow(/capability|support/i);
    } finally {
      scoped.close();
    }

    // PoolShareScope isolates different TRON-PRO-API-KEY credentials on the same sharing key.
    const shareScope = createPoolScope();
    const first = tron({
      providers: createProviders({ trongrid: "key-a", includePublicDefaults: false }),
      onDemand: true,
      sharing: { scope: shareScope, key: "tron-shared" },
    });
    try {
      expect(() => tron({
        providers: createProviders({ trongrid: "key-b", includePublicDefaults: false }),
        onDemand: true,
        sharing: { scope: shareScope, key: "tron-shared" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      first.close();
      shareScope.close();
    }

    // Secret-URL credential isolation without headers.
    const urlScope = createPoolScope();
    const u1 = tron({
      endpoints: [{ url: "https://rpc.example/secret-1", publicUrl: "https://rpc.example/[redacted]" }],
      onDemand: true,
      sharing: { scope: urlScope, key: "tron-url" },
    });
    try {
      expect(() => tron({
        endpoints: [{ url: "https://rpc.example/secret-2", publicUrl: "https://rpc.example/[redacted]" }],
        onDemand: true,
        sharing: { scope: urlScope, key: "tron-url" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      u1.close();
      urlScope.close();
    }

    // Header-only credentials (without publicUrl) sort deterministically and isolate across sharing keys.
    const hdrScope = createPoolScope();
    const h1 = tron({
      endpoints: [{ url: "https://api.trongrid.io", headers: { "X-B": "2", "X-A": "1" } }],
      onDemand: true,
      sharing: { scope: hdrScope, key: "tron-hdr" },
    });
    const h2 = tron({
      endpoints: [{ url: "https://api.trongrid.io", headers: { "x-a": "1", "x-b": "2" } }],
      onDemand: true,
      sharing: { scope: hdrScope, key: "tron-hdr" },
    });
    h1.close();
    h2.close();
    hdrScope.close();

    // Custom chainId + chainIds allowed together.
    const customChain = tron({
      chainId: 12345,
      chainIds: ["tron:0x3039"],
      endpoints: ["https://custom.tron.example"],
      onDemand: true,
    });
    customChain.close();
  });
});

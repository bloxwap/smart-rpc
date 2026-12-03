import { describe, expect, test } from "vitest";

import { createPoolScope, createProviders, type RpcEvent } from "@smart-rpc/core";
import { ethereum, ETHEREUM_MAINNET_REGISTRY } from "../src/index.js";

type Wire = { id: number; method: string };

function mockFetch(handler: (url: string, method: string, headers: Headers) => Response | unknown) {
  const calls: { url: string; method: string; headers: Headers }[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as Wire;
    calls.push({ url, method: body.method, headers });
    const answer = handler(url, body.method, headers);
    return answer instanceof Response
      ? answer
      : Response.json({ jsonrpc: "2.0", id: body.id, result: answer });
  };
  return { calls, fetchFn };
}

describe("ethereum() keyed providers integration", () => {
  test("prepends keyed providers ahead of defaults, redacts keys from events/snapshots, and falls back on 429", async () => {
    const events: RpcEvent[] = [];
    const mock = mockFetch((url, method) => {
      if (method === "eth_chainId") return "0x1";
      if (url.includes("super-secret-alc")) return new Response("rate limited", { status: 429, headers: { "retry-after": "10" } });
      return "0x2a";
    });
    const providers = createProviders({
      alchemy: { key: "super-secret-alc", weight: 3, headers: { "x-client": "test" } },
    });
    const pool = ethereum({
      providers,
      fetchFn: mock.fetchFn,
      headLag: false,
      race: false,
      cache: false,
      routing: "best",
      onEvent: (event) => events.push(event),
    });
    try {
      expect(pool.endpoints).toHaveLength(1 + ETHEREUM_MAINNET_REGISTRY.length);
      expect(pool.endpoints[0]).toEqual({
        id: "alchemy:eip155:1",
        url: "https://eth-mainnet.g.alchemy.com/v2/[redacted]",
        weight: 3,
      });
      await expect(pool.request({ method: "eth_blockNumber" })).resolves.toBe("0x2a");
      expect(mock.calls[0]?.url).toBe("https://eth-mainnet.g.alchemy.com/v2/super-secret-alc");
      expect(mock.calls[0]?.headers.get("x-client")).toBe("test");
      expect(JSON.stringify(events)).not.toContain("super-secret-alc");
      expect(JSON.stringify(pool.snapshot())).not.toContain("super-secret-alc");
    } finally { pool.close(); }
  });

  test("supports includePublicDefaults: false, non-chain-1 keyed-only pools, unsupported fallback, and credential isolation", async () => {
    const mock = mockFetch((_url, method) => method === "eth_chainId" ? "0x3e7" : "0x10");
    const keyedOnly = createProviders({
      dwellir: "dw-secret-a",
      includePublicDefaults: false,
    });
    const hlPool = ethereum({
      chainId: 999,
      providers: keyedOnly,
      fetchFn: mock.fetchFn,
      headLag: false,
      race: false,
      cache: false,
    });
    try {
      expect(hlPool.endpoints).toHaveLength(1);
      expect(hlPool.endpoints[0]?.id).toBe("dwellir:eip155:999");
      await expect(hlPool.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      expect(mock.calls[0]?.url).toBe("https://api-hyperliquid-mainnet-evm.n.dwellir.com/dw-secret-a");
    } finally { hlPool.close(); }

    // Provider with no coverage for chain 1 gracefully keeps public defaults.
    const noEth = createProviders({ dwellir: { key: "dw-secret-a", chains: ["eip155:999"] } });
    const ethFallback = ethereum({ providers: noEth, headLag: false });
    try {
      expect(ethFallback.endpoints).toHaveLength(ETHEREUM_MAINNET_REGISTRY.length);
    } finally { ethFallback.close(); }

    // Two pools with different API keys in the same PoolShareScope reject key mismatch via credentials.
    const scope = createPoolScope();
    const first = ethereum({
      chainId: 999,
      providers: createProviders({ dwellir: "dw-key-1", includePublicDefaults: false }),
      headLag: false,
      sharing: { scope, key: "hl" },
    });
    try {
      expect(() => ethereum({
        chainId: 999,
        providers: createProviders({ dwellir: "dw-key-2", includePublicDefaults: false }),
        headLag: false,
        sharing: { scope, key: "hl" },
      })).toThrow(/incompatible|different|conflict/i);
    } finally { first.close(); scope.close(); }

    // Plain errors without url/message/metaMessages still redact cleanly without throwing.
    const rawFail = ethereum({
      chainId: 999,
      providers: createProviders({ dwellir: "dw-secret-plain", includePublicDefaults: false }),
      verifyIdentity: false,
      headLag: false,
      race: false,
      retryCount: 0,
      fetchFn: async () => { throw { cause: new Error("failed https://api-hyperliquid-mainnet-evm.n.dwellir.com/dw-secret-plain") }; },
    });
    try {
      await expect(rawFail.request({ method: "eth_blockNumber" })).rejects.toThrow();
    } finally { rawFail.close(); }
  });

  test("enforces pool-level and per-provider request scopes and onDemand mode", async () => {
    const mock = mockFetch((_url, method) => (method === "eth_chainId" ? "0x1" : method === "eth_getLogs" ? [] : "0x10"));
    // Dwellir scoped to state+writes; public defaults still serve eth_getLogs.
    const providers = createProviders({
      dwellir: { key: "dw-scoped", weight: 3, scope: ["state", "writes"] },
    });
    const split = ethereum({ providers, onDemand: true, fetchFn: mock.fetchFn, routing: "best" });
    try {
      await expect(split.request({ method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000001", "latest"] })).resolves.toBe("0x10");
      await expect(split.request({ method: "eth_getLogs", params: [{ fromBlock: "0x1", toBlock: "0x1" }] })).resolves.toEqual([]);
      expect(mock.calls.find((c) => c.method === "eth_getBalance")?.url).toContain("dw-scoped");
      expect(mock.calls.find((c) => c.method === "eth_getLogs")?.url).not.toContain("dw-scoped");
    } finally { split.close(); }

    // Pool-level scope blocks disallowed categories locally without sending upstream requests.
    const blocked = ethereum({
      endpoints: ["https://scoped.example"],
      scope: ["state", "writes"],
      onDemand: true,
      fetchFn: mock.fetchFn,
    });
    try {
      const before = mock.calls.length;
      await expect(blocked.request({ method: "eth_getLogs", params: [{}] })).rejects.toThrow(/capability|support/i);
      expect(mock.calls.length).toBe(before);
    } finally { blocked.close(); }

    // Explicitly denying eth_chainId fails at construction when verifyIdentity is enabled.
    expect(() => ethereum({
      endpoints: ["https://scoped.example"],
      scope: { denyMethods: ["eth_chainId"] },
    })).toThrow("eth_chainId verification");
  });

  test("dynamically switches priority between free defaults and keyed endpoints", async () => {
    let clock = 1_000;
    const mock = mockFetch((_url, method) => {
      clock += 100;
      return method === "eth_chainId" ? "0x1" : "0x10";
    });
    const providers = createProviders({
      dwellir: { key: "dw-prio", weight: 2 },
    });
    const pool = ethereum({
      providers,
      onDemand: true,
      verifyIdentity: false,
      cache: false,
      now: () => clock,
      fetchFn: mock.fetchFn,
      random: () => 0,
    });
    try {
      expect(pool.snapshot()[0]).toMatchObject({ id: "dwellir:eip155:1", tier: "keyed", transport: "http" });
      expect(pool.snapshot()[1]).toMatchObject({ tier: "free", transport: "http" });

      pool.setPriority("low");
      await pool.request({ method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000001", "latest"] });
      const lowHit = mock.calls.filter((c) => c.method === "eth_getBalance").at(-1)?.url;
      expect(lowHit).not.toContain("dw-prio");

      pool.setPriority("high");
      await pool.request({ method: "eth_getBalance", params: ["0x0000000000000000000000000000000000000002", "latest"] });
      const highHit = mock.calls.filter((c) => c.method === "eth_getBalance").at(-1)?.url;
      expect(highHit).toContain("dw-prio");
    } finally { pool.close(); }
  });
});

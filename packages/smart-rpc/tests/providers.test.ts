import { describe, expect, test } from "vitest";

import {
  BudgetExhaustedError,
  DEFAULT_CACHE_HOT_MIN_READS,
  DEFAULT_CACHE_MAX_REFRESHES_PER_TICK,
  DEFAULT_IDENTITY_REFRESH_MS,
  EndpointCapabilityError,
  OperationBudgetExceededError,
  createPoolScope,
  createProviders,
  createSmartRpc,
  type BudgetConfig,
  type BudgetOptions,
  type CacheOptions,
  type CacheStats,
  type ObservedHead,
  type PoolMode,
  type WarmupOptions,
} from "../src/index.js";
import { base } from "../src/base.js";
import {
  createWebSocketPool as ethCreateWebSocketPool,
  ethereum,
  requestLogs as ethRequestLogs,
  type WebSocketPool,
  type WebSocketPoolEndpoint,
  type WebSocketPoolEvent,
  type WebSocketPoolHead,
  type WebSocketPoolOptions,
} from "../src/ethereum.js";
import {
  createWebSocketPool as hlCreateWebSocketPool,
  hyperevm,
  requestLogs as hlRequestLogs,
} from "../src/hyperevm.js";
import { DEVNET_GENESIS_HASH, MAINNET_GENESIS_HASH, solana } from "../src/solana.js";
import { TRON_MAINNET_CHAIN_ID, tron } from "../src/tron.js";

describe("multi-chain createProviders() through @bloxwap/smart-rpc", () => {
  test("one provider bundle scales reads across Ethereum, Base, HyperEVM, and Solana without leaking keys", async () => {
    const seenUrls: string[] = [];
    const fetchFn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seenUrls.push(url);
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      if (body.method === "eth_chainId") {
        if (url.includes("eth-mainnet") || url.includes("ethereum-mainnet")) {
          return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
        }
        if (url.includes("base-mainnet")) return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x2105" });
        if (url.includes("hyperliquid-mainnet")) return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x3e7" });
        if (url.includes("tron-mainnet")) return Response.json({ jsonrpc: "2.0", id: body.id, result: `0x${TRON_MAINNET_CHAIN_ID.toString(16)}` });
      }
      if (url.endsWith("/wallet/getnowblock")) {
        return Response.json({ block_header: { raw_data: { number: 88_545_775 } } });
      }
      if (body.method === "getGenesisHash") {
        return Response.json({ jsonrpc: "2.0", id: body.id, result: MAINNET_GENESIS_HASH });
      }
      return Response.json({ jsonrpc: "2.0", id: body.id, result: body.method === "getSlot" ? 12345 : "0x123" });
    };

    const providers = createProviders({
      alchemy: "multi-secret-alc",
      dwellir: { key: "multi-secret-dw", weight: 3 },
      thirdweb: "multi-public-tw",
    });

    const opts = { providers, fetchFn, headLag: false, race: false, cache: false, routing: "best" as const };
    const ethTransport = ethereum(opts);
    const baseTransport = base(opts);
    const hlTransport = hyperevm({ ...opts, chainId: 999 });
    const solTransport = solana(opts);
    const tronTransport = tron(opts);
    const rpc = createSmartRpc({
      transports: [ethTransport, baseTransport, hlTransport, solTransport, tronTransport],
    });

    try {
      await expect(rpc.request({ chainId: "eip155:1", method: "eth_blockNumber" })).resolves.toBe("0x123");
      await expect(rpc.request({ chainId: "eip155:8453", method: "eth_blockNumber" })).resolves.toBe("0x123");
      await expect(rpc.request({ chainId: "eip155:999", method: "eth_blockNumber" })).resolves.toBe("0x123");
      await expect(rpc.request({ chainId: "solana:mainnet", method: "getSlot" })).resolves.toBe(12345);
      await expect(rpc.request({ chainId: "tron:mainnet", method: "wallet/getnowblock" })).resolves.toEqual({
        block_header: { raw_data: { number: 88_545_775 } },
      });

      // Dwellir had weight 3 (higher than Alchemy/thirdweb at 2), so it served all five chains first.
      expect(seenUrls).toEqual([
        "https://api-ethereum-mainnet.n.dwellir.com/multi-secret-dw",
        "https://api-ethereum-mainnet.n.dwellir.com/multi-secret-dw",
        "https://api-base-mainnet.n.dwellir.com/multi-secret-dw",
        "https://api-base-mainnet.n.dwellir.com/multi-secret-dw",
        "https://api-hyperliquid-mainnet-evm.n.dwellir.com/multi-secret-dw",
        "https://api-hyperliquid-mainnet-evm.n.dwellir.com/multi-secret-dw",
        "https://api-solana-mainnet.n.dwellir.com/multi-secret-dw",
        "https://api-solana-mainnet.n.dwellir.com/multi-secret-dw",
        "https://api-tron-mainnet.n.dwellir.com/multi-secret-dw/jsonrpc",
        "https://api-tron-mainnet.n.dwellir.com/multi-secret-dw/wallet/getnowblock",
      ]);

      for (const transport of [ethTransport, baseTransport, hlTransport, solTransport, tronTransport]) {
        const serialized = JSON.stringify(transport.snapshot());
        expect(serialized).not.toContain("multi-secret-alc");
        expect(serialized).not.toContain("multi-secret-dw");
        expect(serialized).not.toContain("multi-public-tw");
      }

      // Dynamic connector priority switches every registered chain at once.
      expect(rpc.priority()).toBe("normal");
      rpc.setPriority("high");
      expect(rpc.priority()).toBe("high");
      expect(ethTransport.priority()).toBe("high");
      expect(baseTransport.priority()).toBe("high");
      expect(hlTransport.priority()).toBe("high");
      expect(solTransport.priority()).toBe("high");
      expect(tronTransport.priority()).toBe("high");
    } finally {
      rpc.close();
    }
  });

  test("re-exports newly added core constants, errors, types, and subpath helpers", () => {
    expect(DEFAULT_CACHE_HOT_MIN_READS).toBe(2);
    expect(DEFAULT_CACHE_MAX_REFRESHES_PER_TICK).toBe(64);
    expect(DEFAULT_IDENTITY_REFRESH_MS).toBe(300_000);
    expect(new EndpointCapabilityError("eth_getLogs")).toBeInstanceOf(Error);
    expect(new OperationBudgetExceededError(10)).toBeInstanceOf(Error);
    expect(ethRequestLogs).toBe(hlRequestLogs);
    expect(ethCreateWebSocketPool).toBe(hlCreateWebSocketPool);
    expect(typeof ethCreateWebSocketPool).toBe("function");

    const wsEndpoint: WebSocketPoolEndpoint = { url: "wss://rpc.example", label: "ws-1" };
    const wsHead: WebSocketPoolHead = { number: 123, hash: "0xabc", parentHash: "0xdef" };
    const wsEvent: WebSocketPoolEvent = { type: "close" };
    const wsOptions: WebSocketPoolOptions = { endpoints: [wsEndpoint], expectedChainId: 1 };
    const wsPool: WebSocketPool = ethCreateWebSocketPool(wsOptions);
    wsPool.close();

    const head: ObservedHead = { number: 123, hash: "0xabc", parentHash: "0xdef" };
    const mode: PoolMode = "metered";
    const warmup: WarmupOptions = { maxEndpoints: 2 };
    const budgetOpts: BudgetOptions = { rps: 10, costByMethod: { eth_call: 2 }, defaultCost: 1 };
    const budgetCfg: BudgetConfig = { rps: 10, burst: 20, costByMethod: { eth_call: 2 }, defaultCost: 1 };
    const cacheOpts: CacheOptions = { hotMinReads: 2, maxRefreshesPerTick: 4, timedMaxAgeMs: 500 };
    const stats: CacheStats = { hits: 0, misses: 0, refreshes: 0, entries: 0, bytes: 0, hotKeys: 0 };
    expect({ head, mode, warmup, budgetOpts, budgetCfg, cacheOpts, stats, wsHead, wsEvent }).toBeDefined();
  });

  test("forwards crossChainBudget across ethereum() and solana() sharing a PoolShareScope", async () => {
    let clock = 10_000;
    const now = (): number => clock;
    const fetchFn = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string };
      const result = body.method === "getGenesisHash"
        ? MAINNET_GENESIS_HASH
        : body.method === "eth_blockNumber"
          ? "0x10"
          : 42;
      return Response.json({ jsonrpc: "2.0", id: body.id, result });
    };
    const scope = createPoolScope();
    const providers = createProviders({
      alchemy: {
        key: "sol-xchain-key",
        providerBudget: { rps: 0.01, burst: 1 },
      },
      includePublicDefaults: false,
    });
    const eth = ethereum({
      providers,
      fetchFn,
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: false,
      retryCount: 0,
      now,
      sharing: { scope, key: "xchain-eth", budgetKey: "xchain-acct" },
    });
    const mainnet = solana({
      cluster: "mainnet",
      providers,
      fetchFn,
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: false,
      retryCount: 0,
      now,
      sharing: { scope, key: "xchain-main", budgetKey: "xchain-acct" },
    });
    const devnet = solana({
      cluster: "devnet",
      endpoints: [
        {
          url: "https://solana-devnet.g.alchemy.com/v2/sol-xchain-key",
          publicUrl: "https://solana-devnet.g.alchemy.com/v2/[redacted]",
          label: "alchemy:solana:devnet",
          providerGroup: "provider:alchemy",
          providerBudget: { rps: 0.01, burst: 1 },
          crossChainBudget: true,
        },
      ],
      genesisHash: DEVNET_GENESIS_HASH,
      fetchFn,
      verifyIdentity: false,
      headLag: false,
      race: false,
      cache: false,
      retryCount: 0,
      now,
      sharing: { scope, key: "xchain-dev", budgetKey: "xchain-acct" },
    });

    try {
      await expect(eth.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      // Shared account-wide burst of 1 is exhausted across chains at the same timestamp.
      await expect(mainnet.request({ method: "getSlot" })).rejects.toBeInstanceOf(BudgetExhaustedError);
      await expect(devnet.request({ method: "getSlot" })).rejects.toBeInstanceOf(BudgetExhaustedError);
      clock += 100_000;
      await expect(mainnet.request({ method: "getSlot" })).resolves.toBe(42);
      await expect(devnet.request({ method: "getSlot" })).rejects.toBeInstanceOf(BudgetExhaustedError);
      clock += 100_000;
      await expect(devnet.request({ method: "getSlot" })).resolves.toBe(42);
    } finally {
      eth.close();
      mainnet.close();
      devnet.close();
      scope.close();
    }
  });
});

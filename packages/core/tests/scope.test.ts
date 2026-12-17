import { afterEach, describe, expect, test, vi } from "vitest";

import {
  BITCOIN_CATEGORY_METHODS,
  categorizeRpcMethod,
  compileRequestScope,
  createPool,
  createPoolScope,
  EVM_CATEGORY_METHODS,
  SOLANA_CATEGORY_METHODS,
  TON_CATEGORY_METHODS,
  TRON_CATEGORY_METHODS,
  XRPL_CATEGORY_METHODS,
  validateRequestScope,
  type RequestCategory,
} from "../src/index.js";
import { evmPolicy, pool } from "./helpers.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("request scoping", () => {
  test("categorizes EVM and Solana methods including debug/trace prefixes", () => {
    expect(Object.keys(EVM_CATEGORY_METHODS)).toContain("state");
    expect(Object.keys(SOLANA_CATEGORY_METHODS)).toContain("state");
    expect(categorizeRpcMethod("eth_call", "evm")).toBe("state");
    expect(categorizeRpcMethod("eth_bigBlockGasPrice", "evm")).toBe("gas");
    expect(categorizeRpcMethod("eth_sendRawTransaction", "evm")).toBe("writes");
    expect(categorizeRpcMethod("eth_getSystemTxsByBlockNumber", "evm")).toBe("blocks");
    expect(categorizeRpcMethod("eth_getTransactionReceipt", "evm")).toBe("transactions");
    expect(categorizeRpcMethod("eth_getLogs", "evm")).toBe("logs");
    expect(categorizeRpcMethod("eth_newFilter", "evm")).toBe("filters");
    expect(categorizeRpcMethod("eth_chainId", "evm")).toBe("meta");
    expect(categorizeRpcMethod("debug_traceCall", "evm")).toBe("debug");
    expect(categorizeRpcMethod("trace_block", "evm")).toBe("trace");
    expect(categorizeRpcMethod("custom_method", "evm")).toBeUndefined();

    expect(categorizeRpcMethod("getBalance", "solana")).toBe("state");
    expect(categorizeRpcMethod("getLatestBlockhash", "solana")).toBe("blocks");
    expect(categorizeRpcMethod("getTransaction", "solana")).toBe("transactions");
    expect(categorizeRpcMethod("sendTransaction", "solana")).toBe("writes");
    expect(categorizeRpcMethod("getGenesisHash", "solana")).toBe("meta");
    expect(categorizeRpcMethod("unknownSolanaMethod", "solana")).toBeUndefined();

    expect(Object.keys(TRON_CATEGORY_METHODS)).toContain("writes");
    expect(categorizeRpcMethod("wallet/getaccount", "tron")).toBe("state");
    expect(categorizeRpcMethod("/wallet/getNowBlock", "tron")).toBe("blocks");
    expect(categorizeRpcMethod("wallet/broadcasttransaction", "tron")).toBe("writes");
    expect(categorizeRpcMethod("wallet/estimateenergy", "tron")).toBe("gas");
    expect(categorizeRpcMethod("walletsolidity/gettransactioninfobyid", "tron")).toBe("transactions");
    expect(categorizeRpcMethod("eth_getBalance", "tron")).toBe("state");
    expect(categorizeRpcMethod("eth_getLogs", "tron")).toBe("logs");
    expect(categorizeRpcMethod("wallet/unknown", "tron")).toBeUndefined();

    expect(Object.keys(BITCOIN_CATEGORY_METHODS)).toContain("writes");
    expect(categorizeRpcMethod("getblockcount", "bitcoin")).toBe("blocks");
    expect(categorizeRpcMethod("sendrawtransaction", "bitcoin")).toBe("writes");
    expect(categorizeRpcMethod("estimatesmartfee", "bitcoin")).toBe("gas");
    expect(categorizeRpcMethod("/tx", "bitcoin")).toBe("writes");
    expect(categorizeRpcMethod("/tx/abc", "bitcoin")).toBe("transactions");
    expect(categorizeRpcMethod("/address/bc1qtest", "bitcoin")).toBe("state");
    expect(categorizeRpcMethod("/blocks/tip/height", "bitcoin")).toBe("blocks");
    expect(categorizeRpcMethod("/fee-estimates", "bitcoin")).toBe("gas");
    expect(categorizeRpcMethod("/mempool", "bitcoin")).toBe("state");
    expect(categorizeRpcMethod("/unknown/path", "bitcoin")).toBeUndefined();
    expect(categorizeRpcMethod("unknown_btc", "bitcoin")).toBeUndefined();

    expect(Object.keys(TON_CATEGORY_METHODS)).toContain("writes");
    expect(categorizeRpcMethod("getAddressBalance", "ton")).toBe("state");
    expect(categorizeRpcMethod("getMasterchainInfo", "ton")).toBe("blocks");
    expect(categorizeRpcMethod("sendBoc", "ton")).toBe("writes");
    expect(categorizeRpcMethod("unknownTon", "ton")).toBeUndefined();

    expect(Object.keys(XRPL_CATEGORY_METHODS)).toContain("writes");
    expect(categorizeRpcMethod("account_info", "xrpl")).toBe("state");
    expect(categorizeRpcMethod("ledger_closed", "xrpl")).toBe("blocks");
    expect(categorizeRpcMethod("submit", "xrpl")).toBe("writes");
    expect(categorizeRpcMethod("unknownXrpl", "xrpl")).toBeUndefined();
  });

  test("compiles allowlists, denylists, exact method overrides, and identity exemptions", () => {
    expect(compileRequestScope(undefined, "evm")).toBeUndefined();

    const wsCompanion = compileRequestScope(["state", "gas", "writes"], "evm", "eth_chainId")!;
    expect(wsCompanion("eth_call")).toBe(true);
    expect(wsCompanion("eth_bigBlockGasPrice")).toBe(true);
    expect(wsCompanion("eth_sendRawTransaction")).toBe(true);
    expect(wsCompanion("eth_chainId")).toBe(true); // preserved for identity verification
    expect(wsCompanion("eth_getLogs")).toBe(false);
    expect(wsCompanion("eth_getBlockByNumber")).toBe(false);
    expect(wsCompanion("custom_unknown")).toBe(false);

    const fineGrained = compileRequestScope(
      {
        allow: ["state", "blocks"],
        deny: ["blocks"],
        allowMethods: ["custom_read"],
        denyMethods: ["eth_getProof", "eth_chainId"],
      },
      "evm",
      "eth_chainId",
    )!;
    expect(fineGrained("eth_call")).toBe(true);
    expect(fineGrained("custom_read")).toBe(true);
    expect(fineGrained("eth_getBlockByNumber")).toBe(false); // deny overrides allow
    expect(fineGrained("eth_getProof")).toBe(false); // denyMethods overrides allow
    expect(fineGrained("eth_chainId")).toBe(false); // explicit denyMethods overrides identityMethod

    const denyOnly = compileRequestScope({ deny: ["logs", "filters"], denyMethods: ["eth_syncing"] }, "evm")!;
    expect(denyOnly("eth_call")).toBe(true);
    expect(denyOnly("custom_read")).toBe(true);
    expect(denyOnly("eth_getLogs")).toBe(false);
    expect(denyOnly("eth_newFilter")).toBe(false);
    expect(denyOnly("eth_syncing")).toBe(false);

    // Exact allowMethods only without category allowlist.
    const exactOnly = compileRequestScope({ allowMethods: ["getBalance"] }, "solana", "getGenesisHash")!;
    expect(exactOnly("getBalance")).toBe(true);
    expect(exactOnly("getGenesisHash")).toBe(true);
    expect(exactOnly("getSlot")).toBe(false);

    // Tron scope compiled via generic compileRequestScope entry.
    const tronScope = compileRequestScope(["state"], "tron", "eth_chainId")!;
    expect(tronScope("/wallet/getaccount")).toBe(true);
    expect(tronScope("eth_chainId")).toBe(true);
    expect(tronScope("/wallet/broadcasttransaction")).toBe(false);

    // Bitcoin, TON, and XRPL scopes compiled via generic compileRequestScope entry.
    const btcScope = compileRequestScope(["blocks"], "bitcoin", "getblockhash")!;
    expect(btcScope("getblockcount")).toBe(true);
    expect(btcScope("getblockhash")).toBe(true);
    expect(btcScope("sendrawtransaction")).toBe(false);

    const tonScope = compileRequestScope(["state"], "ton", "getMasterchainInfo")!;
    expect(tonScope("getAddressBalance")).toBe(true);
    expect(tonScope("getMasterchainInfo")).toBe(true);
    expect(tonScope("sendBoc")).toBe(false);

    const xrplScope = compileRequestScope(["state"], "xrpl", "server_info")!;
    expect(xrplScope("account_info")).toBe(true);
    expect(xrplScope("server_info")).toBe(true);
    expect(xrplScope("submit")).toBe(false);
  });

  test("rejects unknown categories in allow or deny", () => {
    expect(() => validateRequestScope(["bogus" as RequestCategory])).toThrow(/unknown request category "bogus"/);
    expect(() => validateRequestScope({ deny: ["nope" as RequestCategory] })).toThrow(/unknown request category "nope"/);
  });
});

describe("onDemand zero-background-chatter mode", () => {
  test("suppresses periodic probes, background cache refreshes, and racing while preserving foreground cache", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    let head = 100;
    const calls: { id: string; method: string }[] = [];
    const makeNode = (id: string) => ({
      id,
      url: id,
      call: async ({ method }: { method: string }) => {
        calls.push({ id, method });
        if (method === "eth_chainId") return "0x1";
        if (method === "eth_blockNumber") return `0x${head.toString(16)}`;
        return "0x2a";
      },
    });
    const client = createPool({
      endpoints: [makeNode("a"), makeNode("b")],
      policy: evmPolicy(1, true),
      onDemand: true,
      routing: "best",
      now: () => Date.now(),
    });
    try {
      // Single foreground call: no race rival, only one endpoint queried.
      await expect(client.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).resolves.toBe("0x2a");
      expect(calls).toEqual([{ id: "a", method: "eth_chainId" }, { id: "a", method: "eth_getBalance" }]);
      expect(client.cacheStats()).toMatchObject({ hotKeys: 0, refreshes: 0, entries: 1 });

      // Foreground cache hit still serves locally.
      await expect(client.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).resolves.toBe("0x2a");
      expect(calls).toHaveLength(2);

      // Advancing time triggers neither headLag probeInterval nor cache refreshInterval.
      await vi.advanceTimersByTimeAsync(15_000);
      expect(calls).toHaveLength(2);

      // Even after an explicit head move, hotKeys=0 ensures zero background refreshes fire.
      head = 101;
      await client.request({ method: "eth_blockNumber" });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(calls.filter((c) => c.method === "eth_getBalance")).toHaveLength(1);
    } finally {
      client.close();
    }
  });

  test("merges partial headLag/cache objects, respects boolean overrides, handles cacheless policies, and isolates sharing", async () => {
    const calls: string[] = [];
    const node = {
      id: "a",
      url: "a",
      call: async ({ method }: { method: string }) => {
        calls.push(method);
        return method === "eth_chainId" ? "0x1" : "0x10";
      },
    };
    const merged = pool(
      [node],
      { onDemand: true, headLag: { maxLag: 5 }, cache: { maxAgeMs: 5_000 }, race: false },
      evmPolicy(1, true),
    );
    const booleans = pool(
      [node],
      { onDemand: true, headLag: false, cache: false, race: true },
      evmPolicy(1, true),
    );
    const noCachePolicy = { ...evmPolicy(1, false), cachePolicy: undefined };
    const cacheless = pool([node], { onDemand: true }, noCachePolicy);
    try {
      await expect(merged.request({ method: "eth_getBalance", params: ["0x1", "latest"] })).resolves.toBe("0x10");
      expect(merged.cacheStats().hotKeys).toBe(0);
      await expect(booleans.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
      await expect(cacheless.request({ method: "eth_blockNumber" })).resolves.toBe("0x10");
    } finally {
      merged.close();
      booleans.close();
      cacheless.close();
    }

    const scope = createPoolScope();
    const first = pool([node], { onDemand: true, sharing: { scope, key: "od" } }, evmPolicy(1, false));
    try {
      expect(() => pool([node], { onDemand: false, sharing: { scope, key: "od" } }, evmPolicy(1, false)))
        .toThrow(/incompatible|different|conflict/i);
    } finally {
      first.close();
      scope.close();
    }
  });
});

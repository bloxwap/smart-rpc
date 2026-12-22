import type { CacheKind, CachePolicy } from "@smart-rpc/core/cache";
import { nonNegativeHead } from "@smart-rpc/core/quantity";
import { isValidEsploraPath, normalizeBitcoinScopeMethod } from "@smart-rpc/core/scope-bitcoin";

export { isValidEsploraPath, normalizeBitcoinScopeMethod };

/** True when `method` is a strictly valid Esplora REST path (rejecting traversal, queries, fragments, and encoding). */
export function isEsploraMethod(method: string): boolean {
  return isValidEsploraPath(method);
}

const SAFE_BITCOIN_RPC_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getblockchaininfo",
  "getblockcount",
  "getbestblockhash",
  "getblockhash",
  "getblock",
  "getblockheader",
  "getblockstats",
  "getchaintips",
  "getdifficulty",
  "getmempoolinfo",
  "getrawmempool",
  "getmempoolentry",
  "getrawtransaction",
  "decoderawtransaction",
  "decodescript",
  "gettxout",
  "gettxoutproof",
  "verifytxoutproof",
  "estimatesmartfee",
  "getnetworkinfo",
  "validateaddress",
  "getindexinfo",
  "uptime",
]);

const UNSAFE_BITCOIN_PATTERN = /send|submit|sign|create|import|dump|wallet|backup|load|unload|mine|generate/i;

const HEAD_SENSITIVE_RPC: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getblockcount",
  "getbestblockhash",
  "getblockchaininfo",
  "getmempoolinfo",
  "getrawmempool",
  "estimatesmartfee",
  "gettxout",
]);

const IMMUTABLE_RPC: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getblockhash",
  "getblock",
  "getblockheader",
  "getrawtransaction",
  "decoderawtransaction",
  "decodescript",
]);

const LATEST_RPC: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getblockcount",
  "getbestblockhash",
  "getblockchaininfo",
  "getmempoolinfo",
  "estimatesmartfee",
  "getnetworkinfo",
]);

export function compileSafeBitcoinMethod(
  extraNonSafe: readonly string[] = [],
  extraSafe: readonly string[] = [],
): (method: string) => boolean {
  const denied = new Set(extraNonSafe);
  const promoted = new Set(extraSafe.filter((m) => !UNSAFE_BITCOIN_PATTERN.test(m) && m !== "/tx"));
  return (method: string): boolean => {
    if (denied.has(method)) return false;
    if (isEsploraMethod(method)) {
      if (method === "/tx") return false;
      return true;
    }
    return SAFE_BITCOIN_RPC_METHODS.has(method) || promoted.has(method);
  };
}

export function isBitcoinRebroadcast(method: string): boolean {
  return method === "sendrawtransaction" || method === "/tx";
}

export function isBitcoinAlreadyKnown(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /already in block chain|txn-already-known|txn-already-in-mempool|already exists/i.test(message);
}

export function isBitcoinRateLimit(error: unknown): boolean {
  if (typeof error === "object" && error !== null && (error as { status?: unknown }).status === 429) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /rate.?limit|too many requests|429/i.test(message);
}

export function isHeadSensitiveBitcoinMethod(method: string): boolean {
  if (isEsploraMethod(method)) {
    return method.startsWith("/blocks/tip") || method.startsWith("/address/") || method.startsWith("/scripthash/") ||
      method === "/mempool" || method.startsWith("/mempool/") || method === "/fee-estimates" || method.startsWith("/v1/fees");
  }
  return HEAD_SENSITIVE_RPC.has(method);
}

export function parseBitcoinHead(result: unknown): number | null {
  if (typeof result === "number") return nonNegativeHead(result);
  if (typeof result === "string" && /^\d+$/.test(result.trim())) return nonNegativeHead(Number(result.trim()));
  return null;
}

export function bitcoinCachePolicy(): CachePolicy {
  return {
    classify(method: string): CacheKind | false {
      if (isEsploraMethod(method)) {
        if (method === "/tx") return false;
        if (method.startsWith("/block-height/") || method.startsWith("/block/") || (method.startsWith("/tx/") && !method.endsWith("/status"))) {
          return "immutable";
        }
        return "fresh";
      }
      if (IMMUTABLE_RPC.has(method)) return "immutable";
      if (LATEST_RPC.has(method)) return "fresh";
      return false;
    },
  };
}

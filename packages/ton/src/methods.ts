import type { CacheKind, CachePolicy } from "@smart-rpc/core/cache";
import { nonNegativeHead } from "@smart-rpc/core/quantity";

const SAFE_TON_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getMasterchainInfo",
  "getMasterchainBlockSignatures",
  "getShardBlockProof",
  "shards",
  "getBlockHeader",
  "lookupBlock",
  "getConsensusBlock",
  "getAddressInformation",
  "getExtendedAddressInformation",
  "getWalletInformation",
  "getAddressBalance",
  "getAddressState",
  "getTokenData",
  "runGetMethod",
  "estimateFee",
  "getTransactions",
  "getBlockTransactions",
  "tryLocateTx",
  "tryLocateResultTx",
  "tryLocateSourceTx",
  "getConfigParam",
  "detectAddress",
  "packAddress",
  "unpackAddress",
]);

const UNSAFE_TON_PATTERN = /send|boc|query|sign|submit|broadcast/i;

const HEAD_SENSITIVE_TON: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getMasterchainInfo",
  "getConsensusBlock",
  "getAddressInformation",
  "getExtendedAddressInformation",
  "getWalletInformation",
  "getAddressBalance",
  "getAddressState",
  "runGetMethod",
  "estimateFee",
  "getTransactions",
]);

const IMMUTABLE_TON: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getMasterchainBlockSignatures",
  "getShardBlockProof",
  "getBlockHeader",
  "lookupBlock",
  "getBlockTransactions",
  "detectAddress",
  "packAddress",
  "unpackAddress",
]);

const FRESH_TON: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "getMasterchainInfo",
  "getAddressInformation",
  "getExtendedAddressInformation",
  "getWalletInformation",
  "getAddressBalance",
  "getAddressState",
  "runGetMethod",
  "estimateFee",
  "getConfigParam",
]);

export function compileSafeTonMethod(
  extraNonSafe: readonly string[] = [],
  extraSafe: readonly string[] = [],
): (method: string) => boolean {
  const denied = new Set(extraNonSafe);
  const promoted = new Set(extraSafe.filter((m) => !UNSAFE_TON_PATTERN.test(m)));
  return (method: string): boolean => !denied.has(method) && (SAFE_TON_METHODS.has(method) || promoted.has(method));
}

export function isTonRebroadcast(method: string): boolean {
  return method === "sendBoc" || method === "sendBocReturnHash";
}

export function isTonAlreadyKnown(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate message|already in/i.test(message);
}

export function isTonRateLimit(error: unknown): boolean {
  if (typeof error === "object" && error !== null && (error as { status?: unknown }).status === 429) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /ratelimit|rate.?limit|too many requests|429/i.test(message);
}

export function isHeadSensitiveTonMethod(method: string): boolean {
  return HEAD_SENSITIVE_TON.has(method);
}

export function parseTonSeqno(result: unknown): number | null {
  if (!result || typeof result !== "object") return null;
  const last = (result as { last?: { seqno?: unknown } }).last;
  return typeof last?.seqno === "number" ? nonNegativeHead(last.seqno) : null;
}

export function parseTonInitHash(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const rootHash = (result as { init?: { root_hash?: unknown } }).init?.root_hash;
  return typeof rootHash === "string" && rootHash.length > 0 ? rootHash : null;
}

export function tonCachePolicy(): CachePolicy {
  return {
    classify(method: string): CacheKind | false {
      if (IMMUTABLE_TON.has(method)) return "immutable";
      if (FRESH_TON.has(method)) return "fresh";
      return false;
    },
  };
}

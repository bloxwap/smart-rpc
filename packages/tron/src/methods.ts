import type { CacheKind, CachePolicy } from "@smart-rpc/core/cache";
import {
  isAlreadyKnownError,
  isIdempotentMethod,
  isProviderRestriction,
  isRateLimitError,
  shouldFailover,
} from "@smart-rpc/core/evm-methods";
import { isHeadSensitiveRead } from "@smart-rpc/core/pin";
import { blockNumberFromResult, nonNegativeHead, parseQuantity } from "@smart-rpc/core/quantity";
import {
  isMalformedTronHttpMethod,
  isValidTronHttpPath,
  normalizeTronScopeMethod,
} from "@smart-rpc/core/scope-tron";

export { isMalformedTronHttpMethod };

function stripLeadingSlashLower(method: string): string {
  return (method.startsWith("/") ? method.slice(1) : method).toLowerCase();
}

/** Strip any leading `/` and lowercase valid native Tron HTTP paths; leave JSON-RPC method names untouched. */
export function normalizeTronMethod(method: string): string {
  return normalizeTronScopeMethod(method);
}

/** True when `method` is a strictly valid Tron native FullNode or SolidityNode HTTP path (`/wallet/<name>`, `/walletsolidity/<name>`). */
export function isTronHttpMethod(method: string): boolean {
  return isValidTronHttpPath(method);
}

/** Safe read-only native Tron FullNode and SolidityNode HTTP endpoints. */
const SAFE_TRON_HTTP_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "wallet/getnowblock",
  "wallet/getblockbynum",
  "wallet/getblockbyid",
  "wallet/getblockbylatestnum",
  "wallet/getblockbylimitnext",
  "wallet/getaccount",
  "wallet/getaccountresource",
  "wallet/getaccountnet",
  "wallet/getaccountbalance",
  "wallet/gettransactionbyid",
  "wallet/gettransactioninfobyid",
  "wallet/gettransactioninfobyblocknum",
  "wallet/getcontract",
  "wallet/getcontractinfo",
  "wallet/triggerconstantcontract",
  "wallet/estimateenergy",
  "wallet/getchainparameters",
  "wallet/getnodeinfo",
  "wallet/listwitnesses",
  "wallet/getassetissuebyid",
  "wallet/getassetissuebyname",
  "wallet/getassetissuelist",
  "wallet/getenergyprices",
  "wallet/getbandwidthprices",
  "wallet/getburn",
  "wallet/getreward",
  "wallet/getbrokerage",
  "wallet/validateaddress",
  "walletsolidity/getnowblock",
  "walletsolidity/getblockbynum",
  "walletsolidity/getblockbyid",
  "walletsolidity/getaccount",
  "walletsolidity/gettransactionbyid",
  "walletsolidity/gettransactioninfobyid",
  "walletsolidity/gettransactioninfobyblocknum",
  "walletsolidity/triggerconstantcontract",
  "walletsolidity/estimateenergy",
  "walletsolidity/getreward",
  "walletsolidity/getbrokerage",
  "walletsolidity/getburn",
]);

/** Broadcast endpoints that may fail over on transient transport/node errors. */
const REBROADCAST_TRON_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "wallet/broadcasttransaction",
  "wallet/broadcasthex",
]);

/** Patterns that must never be promoted to safe reads via caller `safeMethods`. */
const UNSAFE_TRON_PATTERN = /broadcast|create|deploy|freeze|unfreeze|delegate|undelegate|withdraw|vote|transfer|sign|send|submit|triggersmartcontract/i;

/** Deterministic Tron broadcast error codes that must not fail over. */
const TERMINAL_TRON_CODES: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "SIGERROR",
  "CONTRACT_VALIDATE_ERROR",
  "CONTRACT_EXE_ERROR",
  "BANDWIDTH_ERROR",
  "DUP_TRANSACTION_ERROR",
  "TAPOS_ERROR",
  "TOO_BIG_TRANSACTION_ERROR",
  "TRANSACTION_EXPIRATION_ERROR",
  "ACCOUNT_RESOURCE_INSUFFICIENT",
  "VALIDATE_SIGNATURE_ERROR",
]);

/** Native Tron HTTP methods that answer from the moving head. */
const HEAD_SENSITIVE_TRON_HTTP: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "wallet/getnowblock",
  "wallet/getblockbylatestnum",
  "wallet/getaccount",
  "wallet/getaccountresource",
  "wallet/getaccountnet",
  "wallet/triggerconstantcontract",
  "wallet/estimateenergy",
  "wallet/getenergyprices",
  "wallet/getbandwidthprices",
  "wallet/getburn",
  "wallet/getreward",
  "walletsolidity/getnowblock",
  "walletsolidity/getaccount",
  "walletsolidity/triggerconstantcontract",
  "walletsolidity/estimateenergy",
]);

/** Finalized SolidityNode HTTP queries that stay immutable once non-empty. */
const IMMUTABLE_TRON_HTTP: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "walletsolidity/getblockbynum",
  "walletsolidity/getblockbyid",
  "walletsolidity/gettransactionbyid",
  "walletsolidity/gettransactioninfobyid",
  "walletsolidity/gettransactioninfobyblocknum",
]);

/** Latest-bounded native Tron HTTP queries suitable for short head-bound caching. */
const LATEST_TRON_HTTP: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "wallet/getnowblock",
  "wallet/getaccount",
  "wallet/getaccountresource",
  "wallet/getaccountnet",
  "wallet/getcontract",
  "wallet/getcontractinfo",
  "wallet/triggerconstantcontract",
  "wallet/getchainparameters",
  "wallet/getenergyprices",
  "wallet/getbandwidthprices",
  "wallet/getburn",
  "walletsolidity/getnowblock",
  "walletsolidity/getaccount",
  "walletsolidity/triggerconstantcontract",
]);

/** Safe JSON-RPC reads allowed on Tron's `/jsonrpc` endpoint. */
const IMMUTABLE_JSONRPC_METHODS: ReadonlySet<string> = /* @__PURE__ */ new Set([
  "eth_chainId",
  "net_version",
  "web3_clientVersion",
  "eth_getBlockByHash",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
]);

/** True when `method` is a side-effect-free Tron read safe to race, coalesce, cache, or retry. */
export function isSafeTronMethod(
  method: string,
  extraNonSafe: readonly string[] = [],
  extraSafe: readonly string[] = [],
): boolean {
  const isHttp = isTronHttpMethod(method);
  const normalized = isHttp ? stripLeadingSlashLower(method) : method;
  if (extraNonSafe.length > 0 && extraNonSafe.some((entry) => normalizeTronMethod(entry) === normalized)) {
    return false;
  }
  if (isHttp) {
    if (SAFE_TRON_HTTP_METHODS.has(normalized)) return true;
    return !UNSAFE_TRON_PATTERN.test(normalized) &&
      extraSafe.length > 0 &&
      extraSafe.some((entry) => normalizeTronMethod(entry) === normalized);
  }
  if (method === "eth_sendRawTransaction" || method === "eth_sendRawTransactionSync") return false;
  if (isIdempotentMethod(method)) return true;
  return !UNSAFE_TRON_PATTERN.test(method) && extraSafe.length > 0 && extraSafe.includes(method);
}

/** Precompile a Set-backed `isSafeMethod` predicate for `tron()`. */
export function compileSafeTronMethod(
  extraNonSafe?: readonly string[],
  extraSafe?: readonly string[],
): (method: string) => boolean {
  const nonSafeSet = extraNonSafe && extraNonSafe.length > 0
    ? new Set(extraNonSafe.map(normalizeTronMethod))
    : undefined;
  let safeHttpSet: Set<string> | undefined;
  let safeRpcSet: Set<string> | undefined;
  if (extraSafe && extraSafe.length > 0) {
    for (let i = 0; i < extraSafe.length; i += 1) {
      const entry = extraSafe[i]!;
      if (isTronHttpMethod(entry)) {
        const normalized = stripLeadingSlashLower(entry);
        if (!UNSAFE_TRON_PATTERN.test(normalized)) (safeHttpSet ??= new Set()).add(normalized);
      } else if (!UNSAFE_TRON_PATTERN.test(entry)) {
        (safeRpcSet ??= new Set()).add(entry);
      }
    }
  }
  return (method: string): boolean => {
    const isHttp = isTronHttpMethod(method);
    const normalized = isHttp ? stripLeadingSlashLower(method) : method;
    if (nonSafeSet?.has(normalized)) return false;
    if (isHttp) {
      return SAFE_TRON_HTTP_METHODS.has(normalized) || safeHttpSet?.has(normalized) === true;
    }
    if (method === "eth_sendRawTransaction" || method === "eth_sendRawTransactionSync") return false;
    return isIdempotentMethod(method) || safeRpcSet?.has(method) === true;
  };
}

/** True when a Tron broadcast method may fail over on endpoint failure. */
export function isTronRebroadcast(method: string): boolean {
  return REBROADCAST_TRON_METHODS.has(normalizeTronMethod(method));
}

/** True when a Tron broadcast error reports the transaction was already accepted by the network. */
export function isTronAlreadyKnown(error: Error): boolean {
  if (tronErrorCode(error) === "DUP_TRANSACTION_ERROR") return true;
  return isAlreadyKnownError(error) || /dup_transaction/i.test(error.message);
}

/** Synthesize a broadcast success reply when a retried broadcast returns `DUP_TRANSACTION_ERROR`. */
export function tronRebroadcastResult(method: string, params: unknown): unknown {
  if (normalizeTronMethod(method) !== "wallet/broadcasttransaction") return undefined;
  const payload = unwrapObjectParam(params);
  const txid = typeof payload?.txID === "string" && payload.txID.length > 0 ? payload.txID : undefined;
  return txid ? { result: true, txid } : undefined;
}

/** True when the Tron endpoint is rate-limiting requests (HTTP 429 or TronGrid credit suspension). */
export function isTronRateLimit(error: Error): boolean {
  if (isRateLimitError(error)) return true;
  return /request credit rate exceeded|suspended for\s+\d+\s*s|rate limit exceeded/i.test(error.message);
}

/** True when the endpoint's own plan or gateway policy refused this request shape. */
export function isTronRestriction(error: Error): boolean {
  if (isProviderRestriction(error)) return true;
  // Core already covers free-plan and upgrade wording. Substring checks instead of `/api key.*not allowed/`,
  // which backtracks on repeated "api key".
  const message = error.message.toLowerCase();
  const key = message.indexOf("api key");
  return key !== -1 && message.includes("not allowed", key + "api key".length);
}

/** Failover predicate combining Tron broadcast error codes with shared transport/RPC rules. */
export function shouldTronFailover(error: Error): boolean {
  const code = tronErrorCode(error);
  if (code !== undefined) return !TERMINAL_TRON_CODES.has(code);
  return shouldFailover(error);
}

/** Parse a block height from either an `eth_blockNumber` hex quantity or a native Tron block payload. */
export function parseTronHead(result: unknown): number | null {
  const hex = parseQuantity(result);
  if (hex !== null) return nonNegativeHead(hex);
  if (isRecord(result) && isRecord(result.block_header) && isRecord(result.block_header.raw_data)) {
    const num = result.block_header.raw_data.number;
    if (typeof num === "number") return nonNegativeHead(num);
  }
  return null;
}

/** Extract a head block number from ordinary Tron native or JSON-RPC call responses. */
export function tronHeadFromResult(method: string, result: unknown, params?: unknown): number | null {
  const normalized = normalizeTronMethod(method);
  if (normalized === "wallet/getnowblock" || normalized === "walletsolidity/getnowblock") {
    return parseTronHead(result);
  }
  return blockNumberFromResult(method, result, params);
}

/** True when a Tron read depends on the moving head and should avoid lagging endpoints. */
export function isHeadSensitiveTronMethod(method: string, params: unknown): boolean {
  if (isTronHttpMethod(method)) {
    return HEAD_SENSITIVE_TRON_HTTP.has(stripLeadingSlashLower(method));
  }
  return isHeadSensitiveRead(method, params);
}

/** Reorg-safe cache policy covering both Tron native HTTP reads and EVM JSON-RPC reads. */
export function tronCachePolicy(): CachePolicy {
  return {
    classify(method: string, params: unknown): CacheKind | false {
      if (isTronHttpMethod(method)) {
        const normalized = stripLeadingSlashLower(method);
        if (IMMUTABLE_TRON_HTTP.has(normalized)) return "immutable";
        return LATEST_TRON_HTTP.has(normalized) ? "fresh" : false;
      }
      if (IMMUTABLE_JSONRPC_METHODS.has(method)) return "immutable";
      if (
        method === "eth_blockNumber" ||
        method === "eth_gasPrice" ||
        method === "eth_getBalance" ||
        method === "eth_getCode" ||
        method === "eth_getStorageAt" ||
        method === "eth_call" ||
        method === "eth_getBlockByNumber"
      ) {
        return isHeadSensitiveRead(method, params) ? "fresh" : "immutable";
      }
      return false;
    },
  };
}

function tronErrorCode(error: Error): string | undefined {
  const record = error as unknown as Record<string, unknown>;
  return typeof record.tronCode === "string" ? record.tronCode : undefined;
}

function unwrapObjectParam(params: unknown): Record<string, unknown> | undefined {
  if (isRecord(params)) return params;
  if (Array.isArray(params) && params.length === 1 && isRecord(params[0])) return params[0];
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

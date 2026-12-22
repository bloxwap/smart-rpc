import {
  compileWithCategorizer,
  type RequestCategory,
  type RequestScope,
  type TronRequestCategory,
} from "./scope-common.js";
import { categorizeEvmMethod } from "./scope-evm.js";

/** Tron native HTTP API method memberships (normalized without leading `/`) for each {@link TronRequestCategory}. */
export const TRON_CATEGORY_METHODS: Readonly<Record<TronRequestCategory, readonly string[]>> = {
  state: [
    "wallet/getaccount",
    "wallet/getaccountresource",
    "wallet/getaccountnet",
    "wallet/getaccountbalance",
    "wallet/getcontract",
    "wallet/getcontractinfo",
    "wallet/triggerconstantcontract",
    "wallet/getassetissuebyid",
    "wallet/getassetissuebyname",
    "wallet/getassetissuelist",
    "wallet/getreward",
    "wallet/getbrokerage",
    "walletsolidity/getaccount",
    "walletsolidity/triggerconstantcontract",
    "walletsolidity/getreward",
    "walletsolidity/getbrokerage",
  ],
  gas: [
    "wallet/estimateenergy",
    "wallet/getenergyprices",
    "wallet/getbandwidthprices",
    "wallet/getburn",
    "walletsolidity/estimateenergy",
    "walletsolidity/getburn",
  ],
  writes: [
    "wallet/broadcasttransaction",
    "wallet/broadcasthex",
    "wallet/createtransaction",
    "wallet/triggersmartcontract",
    "wallet/deploycontract",
    "wallet/freezebalancev2",
    "wallet/unfreezebalancev2",
    "wallet/delegateresource",
    "wallet/undelegateresource",
    "wallet/withdrawbalance",
    "wallet/votewitnessaccount",
    "wallet/createaccount",
    "wallet/transferasset",
  ],
  blocks: [
    "wallet/getnowblock",
    "wallet/getblockbynum",
    "wallet/getblockbyid",
    "wallet/getblockbylatestnum",
    "wallet/getblockbylimitnext",
    "walletsolidity/getnowblock",
    "walletsolidity/getblockbynum",
    "walletsolidity/getblockbyid",
  ],
  transactions: [
    "wallet/gettransactionbyid",
    "wallet/gettransactioninfobyid",
    "wallet/gettransactioninfobyblocknum",
    "walletsolidity/gettransactionbyid",
    "walletsolidity/gettransactioninfobyid",
    "walletsolidity/gettransactioninfobyblocknum",
  ],
  logs: ["eth_getLogs"],
  meta: [
    "wallet/getchainparameters",
    "wallet/getnodeinfo",
    "wallet/listwitnesses",
    "wallet/validateaddress",
  ],
};

let tronMethodMap: ReadonlyMap<string, TronRequestCategory> | undefined;

function getTronMethodMap(): ReadonlyMap<string, TronRequestCategory> {
  return (tronMethodMap ??= new Map(
    Object.entries(TRON_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as TronRequestCategory] as const),
    ),
  ));
}

/** Strict single-segment native Tron FullNode / SolidityNode HTTP path pattern. */
const VALID_TRON_HTTP_PATH = /^\/?(?:wallet|walletsolidity)\/[a-z0-9_]+$/i;

/** Pattern identifying any native-HTTP-like Tron method attempt (including malformed/traversal inputs). */
const TRON_HTTP_LIKE = /^(?:\/|(?:wallet|walletsolidity)(?:[/?#\\]|$))/i;

/** True when `method` is a strictly valid canonicalizable Tron native HTTP API path. */
export function isValidTronHttpPath(method: string): boolean {
  return VALID_TRON_HTTP_PATH.test(method);
}

/** True when `method` looks like a native HTTP path attempt that violates the canonical Tron path syntax. */
export function isMalformedTronHttpMethod(method: string): boolean {
  return TRON_HTTP_LIKE.test(method) && !VALID_TRON_HTTP_PATH.test(method);
}

/** Canonicalize valid native Tron HTTP methods (`wallet/<name>` / `walletsolidity/<name>`); leave JSON-RPC untouched. */
export function normalizeTronScopeMethod(method: string): string {
  if (!VALID_TRON_HTTP_PATH.test(method)) return method;
  return (method.startsWith("/") ? method.slice(1) : method).toLowerCase();
}

export function categorizeTronMethod(method: string): RequestCategory | undefined {
  if (VALID_TRON_HTTP_PATH.test(method)) {
    return getTronMethodMap().get(normalizeTronScopeMethod(method));
  }
  if (isMalformedTronHttpMethod(method)) return undefined;
  return categorizeEvmMethod(method);
}

/** Tree-shakeable Tron-only scope compiler. */
export function compileTronRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  const compiled = compileWithCategorizer(scope, categorizeTronMethod, identityMethod, normalizeTronScopeMethod);
  if (!compiled) return undefined;
  return (method: string): boolean => !isMalformedTronHttpMethod(method) && compiled(method);
}

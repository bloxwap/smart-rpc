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

export function categorizeTronMethod(method: string): RequestCategory | undefined {
  const normalized = method.startsWith("/") ? method.slice(1).toLowerCase() : method.toLowerCase();
  return getTronMethodMap().get(normalized) ?? categorizeEvmMethod(method);
}

/** Tree-shakeable Tron-only scope compiler. */
export function compileTronRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeTronMethod, identityMethod);
}

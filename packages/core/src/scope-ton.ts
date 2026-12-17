import {
  compileWithCategorizer,
  type RequestCategory,
  type RequestScope,
  type TonRequestCategory,
} from "./scope-common.js";

/** TON HTTP API v2 JSON-RPC method memberships for each {@link TonRequestCategory}. */
export const TON_CATEGORY_METHODS: Readonly<Record<TonRequestCategory, readonly string[]>> = {
  state: [
    "getAddressInformation",
    "getExtendedAddressInformation",
    "getWalletInformation",
    "getAddressBalance",
    "getAddressState",
    "getTokenData",
    "runGetMethod",
  ],
  gas: [
    "estimateFee",
  ],
  writes: [
    "sendBoc",
    "sendBocReturnHash",
    "sendQuery",
  ],
  blocks: [
    "getMasterchainInfo",
    "getMasterchainBlockSignatures",
    "getShardBlockProof",
    "shards",
    "getBlockHeader",
    "lookupBlock",
    "getConsensusBlock",
  ],
  transactions: [
    "getTransactions",
    "getBlockTransactions",
    "tryLocateTx",
    "tryLocateResultTx",
    "tryLocateSourceTx",
  ],
  meta: [
    "getConfigParam",
    "detectAddress",
    "packAddress",
    "unpackAddress",
  ],
};

let tonMethodMap: ReadonlyMap<string, TonRequestCategory> | undefined;

function getTonMethodMap(): ReadonlyMap<string, TonRequestCategory> {
  return (tonMethodMap ??= new Map(
    Object.entries(TON_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as TonRequestCategory] as const),
    ),
  ));
}

export function categorizeTonMethod(method: string): RequestCategory | undefined {
  return getTonMethodMap().get(method);
}

/** Tree-shakeable TON-only scope compiler. */
export function compileTonRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeTonMethod, identityMethod);
}

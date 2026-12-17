import {
  compileWithCategorizer,
  type BitcoinRequestCategory,
  type RequestCategory,
  type RequestScope,
} from "./scope-common.js";

/** Bitcoin Core JSON-RPC and Esplora REST method memberships for each {@link BitcoinRequestCategory}. */
export const BITCOIN_CATEGORY_METHODS: Readonly<Record<BitcoinRequestCategory, readonly string[]>> = {
  state: [
    "gettxout",
    "gettxoutsetinfo",
    "scantxoutset",
    "getmempoolinfo",
    "getrawmempool",
    "getmempoolentry",
  ],
  gas: [
    "estimatesmartfee",
  ],
  writes: [
    "sendrawtransaction",
    "testmempoolaccept",
    "submitpackage",
  ],
  blocks: [
    "getblockcount",
    "getbestblockhash",
    "getblockhash",
    "getblock",
    "getblockheader",
    "getblockstats",
    "getblockchaininfo",
    "getchaintips",
    "getdifficulty",
  ],
  transactions: [
    "getrawtransaction",
    "decoderawtransaction",
    "decodescript",
    "gettxoutproof",
    "verifytxoutproof",
  ],
  meta: [
    "getnetworkinfo",
    "getmempoolinfo",
    "uptime",
    "validateaddress",
    "getindexinfo",
  ],
};

let bitcoinMethodMap: ReadonlyMap<string, BitcoinRequestCategory> | undefined;

function getBitcoinMethodMap(): ReadonlyMap<string, BitcoinRequestCategory> {
  return (bitcoinMethodMap ??= new Map(
    Object.entries(BITCOIN_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as BitcoinRequestCategory] as const),
    ),
  ));
}

export function categorizeBitcoinMethod(method: string): RequestCategory | undefined {
  if (method.startsWith("/")) {
    const path = method.slice(1).toLowerCase();
    if (path === "tx") return "writes";
    if (path.startsWith("tx/")) return "transactions";
    if (path.startsWith("address/") || path.startsWith("scripthash/")) return "state";
    if (path.startsWith("block") || path.startsWith("blocks")) return "blocks";
    if (path === "fee-estimates" || path.startsWith("v1/fees")) return "gas";
    if (path === "mempool" || path.startsWith("mempool/")) return "state";
    return undefined;
  }
  return getBitcoinMethodMap().get(method.toLowerCase());
}

/** Tree-shakeable Bitcoin-only scope compiler. */
export function compileBitcoinRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeBitcoinMethod, identityMethod);
}

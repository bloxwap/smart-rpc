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

/** Strict allowlist of Bitcoin Esplora / Mempool.space REST path templates (safe `[A-Za-z0-9_-]` segments only). */
const ESPLORA_PATTERNS: readonly RegExp[] = [
  /^\/tx$/,
  /^\/tx\/[A-Za-z0-9_-]+(?:\/(?:status|hex|raw|merkleblock-proof|merkle-proof|outspends|rbf))?$/,
  /^\/tx\/[A-Za-z0-9_-]+\/outspend\/\d+$/,
  /^\/(?:address|scripthash)\/[A-Za-z0-9_-]+(?:\/(?:utxo|txs(?:\/(?:mempool|chain(?:\/[A-Za-z0-9_-]+)?))?))?$/,
  /^\/block\/[A-Za-z0-9_-]+(?:\/(?:header|status|txids|raw|txs(?:\/\d+)?|txid\/\d+))?$/,
  /^\/block-height\/\d+$/,
  /^\/blocks(?:\/(?:\d+|tip\/(?:height|hash)))?$/,
  /^\/mempool(?:\/(?:txids|recent))?$/,
  /^\/fee-estimates$/,
  /^\/v1\/fees\/(?:recommended|mempool-blocks|precise)$/,
];

/** True when `method` is a strictly valid Esplora REST route path (rejecting traversal, queries, fragments, and encoding). */
export function isValidEsploraPath(method: string): boolean {
  return ESPLORA_PATTERNS.some((pattern) => pattern.test(method));
}

/** Canonicalize Bitcoin JSON-RPC method names to lowercase while keeping Esplora paths exact. */
export function normalizeBitcoinScopeMethod(method: string): string {
  return method.startsWith("/") ? method : method.toLowerCase();
}

export function categorizeBitcoinMethod(method: string): RequestCategory | undefined {
  if (method.startsWith("/")) {
    if (!isValidEsploraPath(method)) return undefined;
    const path = method.slice(1);
    if (path === "tx") return "writes";
    if (path.startsWith("tx/")) return "transactions";
    if (path.startsWith("address/") || path.startsWith("scripthash/")) return "state";
    if (path.startsWith("block") || path.startsWith("blocks")) return "blocks";
    if (path === "fee-estimates" || path.startsWith("v1/fees/")) return "gas";
    return "state";
  }
  return getBitcoinMethodMap().get(method.toLowerCase());
}

/** Tree-shakeable Bitcoin-only scope compiler. */
export function compileBitcoinRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  const compiled = compileWithCategorizer(scope, categorizeBitcoinMethod, identityMethod, normalizeBitcoinScopeMethod);
  if (!compiled) return undefined;
  return (method: string): boolean => !(method.startsWith("/") && !isValidEsploraPath(method)) && compiled(method);
}

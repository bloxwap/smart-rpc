import type { BudgetConfig, EndpointTier, EndpointTransport, RequestScope } from "@smart-rpc/core";

/** Canonical Bitcoin genesis block hashes (block height 0). */
export const BITCOIN_MAINNET_GENESIS_HASH = "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f";
export const BITCOIN_TESTNET_GENESIS_HASH = "000000000933ea01ad0ee984209779baaec3ced90fa3f408719526f8d77f4943";
export const BITCOIN_TESTNET4_GENESIS_HASH = "00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043";

/** Canonical BIP-122 CAIP-2 IDs (first 32 hex chars of genesis hash) and human-readable aliases. */
export const BITCOIN_MAINNET_CAIP = "bip122:000000000019d6689c085ae165831e93";
export const BITCOIN_MAINNET_ALIAS_CAIP = "bitcoin:mainnet";
export const BITCOIN_TESTNET_CAIP = "bip122:000000000933ea01ad0ee984209779ba";
export const BITCOIN_TESTNET_ALIAS_CAIP = "bitcoin:testnet";
export const BITCOIN_TESTNET4_CAIP = "bip122:00000000da84f2bafbbc53dee25a72ae";
export const BITCOIN_TESTNET4_ALIAS_CAIP = "bitcoin:testnet4";

export const BITCOIN_RPC_URL = "https://bitcoin-rpc.publicnode.com";
export const BITCOIN_NATIVE_CURRENCY = { name: "Bitcoin", symbol: "BTC", decimals: 8 } as const;

export type BitcoinNetwork = "mainnet" | "testnet" | "testnet4";

/** Declared interface support for one Bitcoin endpoint. */
export interface BitcoinEndpointCapabilities {
  /** Bitcoin Core JSON-RPC (`getblockchaininfo`, `getblockcount`, `getblock`, `sendrawtransaction`). Default: `true`. */
  readonly jsonRpc?: boolean | undefined;
  /** Esplora REST HTTP API (`/blocks/tip/height`, `/address/<addr>/utxo`, `/tx/<txid>`, `POST /tx`). Default: `false`. */
  readonly esplora?: boolean | undefined;
  /** JSON-RPC batch support. */
  readonly batch?: boolean | undefined;
  readonly maxBatchSize?: number | undefined;
}

export interface BitcoinEndpointConfig {
  readonly url: string;
  readonly publicUrl?: string | undefined;
  readonly label?: string | undefined;
  readonly weight?: number | undefined;
  readonly weighting?: "fixed" | "prior" | undefined;
  readonly tier?: EndpointTier | undefined;
  readonly transport?: EndpointTransport | undefined;
  readonly rps?: number | undefined;
  readonly burst?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly providerGroup?: string | undefined;
  readonly providerBudget?: BudgetConfig | undefined;
  readonly crossChainBudget?: boolean | undefined;
  readonly unsupportedMethods?: readonly string[] | undefined;
  readonly capabilities?: BitcoinEndpointCapabilities | undefined;
  readonly scope?: RequestScope | undefined;
}

export interface BitcoinPublicRpcEndpoint extends BitcoinEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const reviewedAt = "2026-12-17";

const BITCOIN_MAINNET_RUNTIME_ENDPOINTS: readonly BitcoinEndpointConfig[] = [
  {
    url: BITCOIN_RPC_URL,
    rps: 4,
    burst: 8,
    capabilities: { jsonRpc: true, esplora: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://blockstream.info/api",
    rps: 4,
    burst: 8,
    capabilities: { jsonRpc: false, esplora: true },
  },
  {
    url: "https://mempool.space/api",
    rps: 3,
    burst: 6,
    capabilities: { jsonRpc: false, esplora: true },
  },
];

const BITCOIN_TESTNET_RUNTIME_ENDPOINTS: readonly BitcoinEndpointConfig[] = [
  {
    url: "https://bitcoin-testnet-rpc.publicnode.com",
    rps: 4,
    burst: 8,
    capabilities: { jsonRpc: true, esplora: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://blockstream.info/testnet/api",
    rps: 4,
    burst: 8,
    capabilities: { jsonRpc: false, esplora: true },
  },
];

const BITCOIN_TESTNET4_RUNTIME_ENDPOINTS: readonly BitcoinEndpointConfig[] = [
  {
    url: "https://mempool.space/testnet4/api",
    rps: 3,
    burst: 6,
    capabilities: { jsonRpc: false, esplora: true },
  },
];

interface BitcoinRegistryMeta {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const buildBitcoinRegistry = (
  endpoints: readonly BitcoinEndpointConfig[],
  metadata: readonly BitcoinRegistryMeta[],
): readonly BitcoinPublicRpcEndpoint[] =>
  endpoints.map((endpoint, index) => ({ ...metadata[index]!, ...endpoint }));

/**
 * Verified public Bitcoin mainnet endpoints (live-probed 2026-12-17):
 * - PublicNode serves full Bitcoin Core JSON-RPC (`getblockchaininfo`, `getblockhash`, `estimatesmartfee`, batches).
 * - Blockstream and Mempool.space serve Esplora REST (`/blocks/tip/height`, `/address/*`, `/tx/*`, `/fee-estimates`).
 */
export const BITCOIN_MAINNET_REGISTRY: readonly BitcoinPublicRpcEndpoint[] = /* @__PURE__ */ buildBitcoinRegistry(
  BITCOIN_MAINNET_RUNTIME_ENDPOINTS,
  [
    { id: "bitcoin-publicnode", provider: "PublicNode", sourceUrls: ["https://bitcoin.publicnode.com/"], reviewedAt },
    { id: "bitcoin-blockstream", provider: "Blockstream", sourceUrls: ["https://github.com/Blockstream/esplora/blob/master/API.md"], reviewedAt },
    { id: "bitcoin-mempool", provider: "Mempool.space", sourceUrls: ["https://mempool.space/docs/api/rest"], reviewedAt },
  ],
);

/** Verified public Bitcoin testnet3 endpoints (live-probed 2026-12-17). */
export const BITCOIN_TESTNET_REGISTRY: readonly BitcoinPublicRpcEndpoint[] = /* @__PURE__ */ buildBitcoinRegistry(
  BITCOIN_TESTNET_RUNTIME_ENDPOINTS,
  [
    { id: "bitcoin-testnet-publicnode", provider: "PublicNode", sourceUrls: ["https://bitcoin-testnet.publicnode.com/"], reviewedAt },
    { id: "bitcoin-testnet-blockstream", provider: "Blockstream", sourceUrls: ["https://github.com/Blockstream/esplora/blob/master/API.md"], reviewedAt },
  ],
);

/** Verified public Bitcoin testnet4 endpoint (live-probed 2026-12-17). */
export const BITCOIN_TESTNET4_REGISTRY: readonly BitcoinPublicRpcEndpoint[] = /* @__PURE__ */ buildBitcoinRegistry(
  BITCOIN_TESTNET4_RUNTIME_ENDPOINTS,
  [
    { id: "bitcoin-testnet4-mempool", provider: "Mempool.space", sourceUrls: ["https://mempool.space/docs/api/rest"], reviewedAt },
  ],
);

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const BITCOIN_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BITCOIN_MAINNET_RUNTIME_ENDPOINTS);
export const BITCOIN_TESTNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BITCOIN_TESTNET_RUNTIME_ENDPOINTS);
export const BITCOIN_TESTNET4_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(BITCOIN_TESTNET4_RUNTIME_ENDPOINTS);

export function defaultBitcoinGenesisHash(network: BitcoinNetwork): string {
  if (network === "testnet") return BITCOIN_TESTNET_GENESIS_HASH;
  if (network === "testnet4") return BITCOIN_TESTNET4_GENESIS_HASH;
  return BITCOIN_MAINNET_GENESIS_HASH;
}

export function defaultBitcoinChainIds(network: BitcoinNetwork): readonly string[] {
  if (network === "testnet") return [BITCOIN_TESTNET_CAIP, BITCOIN_TESTNET_ALIAS_CAIP];
  if (network === "testnet4") return [BITCOIN_TESTNET4_CAIP, BITCOIN_TESTNET4_ALIAS_CAIP];
  return [BITCOIN_MAINNET_CAIP, BITCOIN_MAINNET_ALIAS_CAIP];
}

export function defaultBitcoinEndpoints(network: BitcoinNetwork): readonly BitcoinEndpointConfig[] {
  if (network === "testnet") return BITCOIN_TESTNET_RUNTIME_ENDPOINTS;
  if (network === "testnet4") return BITCOIN_TESTNET4_RUNTIME_ENDPOINTS;
  return BITCOIN_MAINNET_RUNTIME_ENDPOINTS;
}

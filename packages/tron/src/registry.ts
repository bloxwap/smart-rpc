import type {
  BudgetConfig,
  EndpointTier,
  EndpointTransport,
  RequestScope,
} from "@smart-rpc/core";

/** Tron mainnet chain id (last 4 bytes of genesis block id: `0x2b6653dc`). */
export const TRON_MAINNET_CHAIN_ID = 0x2b6653dc;

/** Tron Shasta testnet chain id (last 4 bytes of genesis block id: `0x94a9059e`). */
export const TRON_SHASTA_CHAIN_ID = 0x94a9059e;

/** Tron Nile testnet chain id (last 4 bytes of genesis block id: `0xcd8690dc`). */
export const TRON_NILE_CHAIN_ID = 0xcd8690dc;

/** Tron mainnet block 0 hash (verified live 2026-12-03). */
export const TRON_MAINNET_GENESIS_BLOCK_ID =
  "00000000000000001ebf88508a03865c71d452e25f4d51194196a1d22b6653dc";

/** Tron Shasta testnet block 0 hash (verified live 2026-12-03). */
export const TRON_SHASTA_GENESIS_BLOCK_ID =
  "0000000000000000de1aa88295e1fcf982742f773e0419c5a9c134c994a9059e";

/** Tron Nile testnet block 0 hash (verified live 2026-12-03). */
export const TRON_NILE_GENESIS_BLOCK_ID =
  "0000000000000000d698d4192c56cb6be724a558448e2684802de4d6cd8690dc";

/** Canonical CAIP-2 id for Tron mainnet (CASA `tron:0x2b6653dc`). */
export const TRON_MAINNET_CAIP = "tron:0x2b6653dc";
/** Human-readable CAIP-2 alias for Tron mainnet. */
export const TRON_MAINNET_ALIAS_CAIP = "tron:mainnet";
/** Decimal CAIP-2 alias for Tron mainnet. */
export const TRON_MAINNET_DECIMAL_CAIP = "tron:728126428";

/** Canonical CAIP-2 id for Tron Shasta testnet. */
export const TRON_SHASTA_CAIP = "tron:0x94a9059e";
/** Human-readable CAIP-2 alias for Tron Shasta testnet. */
export const TRON_SHASTA_ALIAS_CAIP = "tron:shasta";
/** Decimal CAIP-2 alias for Tron Shasta testnet. */
export const TRON_SHASTA_DECIMAL_CAIP = "tron:2494104990";

/** Canonical CAIP-2 id for Tron Nile testnet. */
export const TRON_NILE_CAIP = "tron:0xcd8690dc";
/** Human-readable CAIP-2 alias for Tron Nile testnet. */
export const TRON_NILE_ALIAS_CAIP = "tron:nile";
/** Decimal CAIP-2 alias for Tron Nile testnet. */
export const TRON_NILE_DECIMAL_CAIP = "tron:3448148188";

/** Native Tron currency (1 TRX = 1,000,000 SUN). */
export const TRON_NATIVE_CURRENCY = { name: "TRX", symbol: "TRX", decimals: 6 } as const;

export type TronNetwork = "mainnet" | "shasta" | "nile";

/** Declared interface support for a Tron endpoint. */
export interface TronEndpointCapabilities {
  /** Native FullNode / SolidityNode HTTP API (`/wallet/*`, `/walletsolidity/*`). Default: `true`. */
  readonly httpApi?: boolean | undefined;
  /** EVM-compatible JSON-RPC (`/jsonrpc` or `jsonRpcUrl`). Default: `true`. */
  readonly jsonRpc?: boolean | undefined;
  /** JSON-RPC batch support on the endpoint's `/jsonrpc` route. */
  readonly batch?: boolean | undefined;
  readonly maxBatchSize?: number | undefined;
}

/** Configuration for one Tron endpoint (supports native HTTP API, `/jsonrpc`, or both). */
export interface TronEndpointConfig {
  /** Base URL for native `/wallet/*` and `/walletsolidity/*` HTTP calls (and `/jsonrpc` by default). */
  readonly url: string;
  /** Explicit JSON-RPC URL when it differs from `<url>/jsonrpc` (for example `https://tron.drpc.org`). */
  readonly jsonRpcUrl?: string | undefined;
  /** Redacted display URL for events, snapshots, and errors. Default: `url`. */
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
  readonly capabilities?: TronEndpointCapabilities | undefined;
  readonly scope?: RequestScope | undefined;
}

/** Source-backed public Tron endpoint entry. */
export interface TronPublicRpcEndpoint extends TronEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const TRON_MAINNET_RUNTIME_ENDPOINTS: readonly TronEndpointConfig[] = [
  {
    url: "https://tron.drpc.org",
    jsonRpcUrl: "https://tron.drpc.org",
    rps: 4,
    burst: 8,
    capabilities: { httpApi: false, jsonRpc: true, batch: true, maxBatchSize: 3 },
  },
  {
    url: "https://tron.rpc.sentio.xyz",
    jsonRpcUrl: "https://tron.rpc.sentio.xyz",
    rps: 4,
    burst: 8,
    capabilities: { httpApi: false, jsonRpc: true, batch: true, maxBatchSize: 5 },
  },
  {
    url: "https://tron-rpc.publicnode.com",
    jsonRpcUrl: "https://tron-rpc.publicnode.com/jsonrpc",
    rps: 4,
    burst: 8,
    capabilities: { httpApi: true, jsonRpc: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://api.trongrid.io",
    jsonRpcUrl: "https://api.trongrid.io/jsonrpc",
    // Keyless TronGrid enforces a 300 credits/s burst cap with 5s suspension; keep conservative local allowance.
    rps: 1,
    burst: 2,
    capabilities: { httpApi: true, jsonRpc: true, batch: false },
  },
  {
    url: "https://tron.api.pocket.network",
    jsonRpcUrl: "https://tron.api.pocket.network/jsonrpc",
    // Published public portal limit: 2,000 requests per IP per minute (~33 rps).
    rps: 33,
    capabilities: { httpApi: true, jsonRpc: true, batch: true, maxBatchSize: 10 },
  },
];

const TRON_SHASTA_RUNTIME_ENDPOINTS: readonly TronEndpointConfig[] = [
  {
    url: "https://api.shasta.trongrid.io",
    jsonRpcUrl: "https://api.shasta.trongrid.io/jsonrpc",
    rps: 1,
    burst: 2,
    capabilities: { httpApi: true, jsonRpc: true, batch: false },
  },
  {
    url: "https://tron-shasta.drpc.org",
    jsonRpcUrl: "https://tron-shasta.drpc.org",
    rps: 4,
    burst: 8,
    capabilities: { httpApi: false, jsonRpc: true, batch: true, maxBatchSize: 3 },
  },
];

const TRON_NILE_RUNTIME_ENDPOINTS: readonly TronEndpointConfig[] = [
  {
    url: "https://nile.trongrid.io",
    jsonRpcUrl: "https://nile.trongrid.io/jsonrpc",
    rps: 1,
    burst: 2,
    capabilities: { httpApi: true, jsonRpc: true, batch: false },
  },
  {
    url: "https://api.nileex.io",
    rps: 2,
    burst: 4,
    capabilities: { httpApi: true, jsonRpc: false, batch: false },
  },
  {
    url: "https://tron-nile.drpc.org",
    jsonRpcUrl: "https://tron-nile.drpc.org",
    rps: 4,
    burst: 8,
    capabilities: { httpApi: false, jsonRpc: true, batch: true, maxBatchSize: 3 },
  },
];

interface TronRegistryMeta {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const buildTronRegistry = (
  endpoints: readonly TronEndpointConfig[],
  metadata: readonly TronRegistryMeta[],
): readonly TronPublicRpcEndpoint[] =>
  endpoints.map((endpoint, index) => ({ ...metadata[index]!, ...endpoint }));

/**
 * Verified public Tron mainnet endpoints (live-probed 2026-12-03).
 *
 * - PublicNode, TronGrid, and Pocket serve both native `/wallet/*` + `/walletsolidity/*` and `/jsonrpc`.
 * - dRPC serves `/jsonrpc` at root (`httpApi: false` on the keyless tier, which rejects `/wallet/*` with HTTP 400).
 * - Keyless TronGrid enforces tight credit bursts (observed HTTP 429 on 5-request bursts) and uses `rps: 1, burst: 2`.
 */
export const TRON_MAINNET_REGISTRY: readonly TronPublicRpcEndpoint[] = /* @__PURE__ */ buildTronRegistry(
  TRON_MAINNET_RUNTIME_ENDPOINTS,
  [
    { id: "tron-drpc", provider: "dRPC", sourceUrls: ["https://drpc.org/chainlist/tron-mainnet-rpc"], reviewedAt: "2026-12-08" },
    { id: "tron-sentio", provider: "Sentio", sourceUrls: ["https://docs.sentio.xyz/docs/supported-network"], reviewedAt: "2026-12-08" },
    { id: "tron-publicnode", provider: "PublicNode", sourceUrls: ["https://tron.publicnode.com/"], reviewedAt: "2026-12-08" },
    { id: "tron-trongrid", provider: "TronGrid", sourceUrls: ["https://developers.tron.network/docs/networks", "https://www.trongrid.io/"], reviewedAt: "2026-12-08" },
    { id: "tron-pocket", provider: "Pocket Network", sourceUrls: ["https://docs.pocket.network/developers/supported-chains/"], reviewedAt: "2026-12-08" },
  ],
);

/** Verified public Tron Shasta testnet endpoints (live-probed 2026-12-03). */
export const TRON_SHASTA_REGISTRY: readonly TronPublicRpcEndpoint[] = /* @__PURE__ */ buildTronRegistry(
  TRON_SHASTA_RUNTIME_ENDPOINTS,
  [
    { id: "tron-shasta-trongrid", provider: "TronGrid", sourceUrls: ["https://developers.tron.network/docs/networks"], reviewedAt: "2026-12-03" },
    { id: "tron-shasta-drpc", provider: "dRPC", sourceUrls: ["https://drpc.org/chainlist/tron-shasta-rpc"], reviewedAt: "2026-12-03" },
  ],
);

/** Verified public Tron Nile testnet endpoints (live-probed 2026-12-03). */
export const TRON_NILE_REGISTRY: readonly TronPublicRpcEndpoint[] = /* @__PURE__ */ buildTronRegistry(
  TRON_NILE_RUNTIME_ENDPOINTS,
  [
    { id: "tron-nile-trongrid", provider: "TronGrid", sourceUrls: ["https://developers.tron.network/docs/networks"], reviewedAt: "2026-12-03" },
    { id: "tron-nile-official", provider: "Nile Testnet", sourceUrls: ["https://nileex.io/"], reviewedAt: "2026-12-03" },
    { id: "tron-nile-drpc", provider: "dRPC", sourceUrls: ["https://drpc.org/chainlist/tron-nile-rpc"], reviewedAt: "2026-12-03" },
  ],
);

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const TRON_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TRON_MAINNET_RUNTIME_ENDPOINTS);
export const TRON_SHASTA_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TRON_SHASTA_RUNTIME_ENDPOINTS);
export const TRON_NILE_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TRON_NILE_RUNTIME_ENDPOINTS);

/** @internal Runtime-only Tron defaults without documentation provenance metadata. */
export function defaultRuntimeEndpoints(network: TronNetwork): readonly TronEndpointConfig[] {
  if (network === "shasta") return TRON_SHASTA_RUNTIME_ENDPOINTS;
  if (network === "nile") return TRON_NILE_RUNTIME_ENDPOINTS;
  return TRON_MAINNET_RUNTIME_ENDPOINTS;
}

export function defaultEndpoints(network: TronNetwork): readonly TronPublicRpcEndpoint[] {
  if (network === "shasta") return TRON_SHASTA_REGISTRY;
  if (network === "nile") return TRON_NILE_REGISTRY;
  return TRON_MAINNET_REGISTRY;
}

export function defaultChainId(network: TronNetwork): number {
  if (network === "shasta") return TRON_SHASTA_CHAIN_ID;
  if (network === "nile") return TRON_NILE_CHAIN_ID;
  return TRON_MAINNET_CHAIN_ID;
}

export function defaultGenesisBlockId(network: TronNetwork): string {
  if (network === "shasta") return TRON_SHASTA_GENESIS_BLOCK_ID;
  if (network === "nile") return TRON_NILE_GENESIS_BLOCK_ID;
  return TRON_MAINNET_GENESIS_BLOCK_ID;
}

export function defaultChainIds(network: TronNetwork): readonly string[] {
  if (network === "shasta") return [TRON_SHASTA_CAIP, TRON_SHASTA_ALIAS_CAIP, TRON_SHASTA_DECIMAL_CAIP];
  if (network === "nile") return [TRON_NILE_CAIP, TRON_NILE_ALIAS_CAIP, TRON_NILE_DECIMAL_CAIP];
  return [TRON_MAINNET_CAIP, TRON_MAINNET_ALIAS_CAIP, TRON_MAINNET_DECIMAL_CAIP];
}

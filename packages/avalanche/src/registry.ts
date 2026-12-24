import { NON_IDEMPOTENT_METHODS, SAFE_EVM_METHODS } from "@smart-rpc/core/evm-methods";
import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const AVALANCHE_RPC_URL = "https://api.avax.network/ext/bc/C/rpc";
export const AVALANCHE_WS_URL = "wss://api.avax.network/ext/bc/C/ws";

/** Read-only C-Chain extensions; provider availability is independent of method safety. */
export const AVALANCHE_READ_METHODS = ["eth_baseFee", "eth_suggestPriceOptions", "eth_getChainConfig"] as const;

function buildAvalancheMethods(): readonly string[] {
  return [...new Set([
    ...SAFE_EVM_METHODS, ...NON_IDEMPOTENT_METHODS.filter((method) => method.startsWith("eth_")), ...AVALANCHE_READ_METHODS,
    "eth_pendingTransactions", "eth_getHeaderByHash", "eth_getHeaderByNumber",
  ])];
}

/** Standard execution methods plus the explicitly documented Avalanche extensions. */
export const AVALANCHE_RPC_METHODS: readonly string[] = /* @__PURE__ */ buildAvalancheMethods();

const DRPC_UNSUPPORTED_METHODS: readonly string[] = [
  "eth_newFilter", "eth_newBlockFilter", "eth_newPendingTransactionFilter",
  "eth_getFilterChanges", "eth_getFilterLogs", "eth_uninstallFilter",
];

const filterMethods = (methods: readonly string[], excluded: readonly string[]): readonly string[] =>
  methods.filter((method) => !excluded.includes(method));

const DRPC_SUPPORTED_METHODS: readonly string[] =
  /* @__PURE__ */ filterMethods(AVALANCHE_RPC_METHODS, DRPC_UNSUPPORTED_METHODS);

export interface AvalanchePublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Exact documented WebSocket URL, never inferred by swapping a scheme. */
  readonly websocketUrl?: string | undefined;
}

/** @internal Runtime-only Avalanche C-Chain defaults without documentation provenance metadata. */
export const AVALANCHE_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://avalanche.drpc.org",
    supportedMethods: DRPC_SUPPORTED_METHODS,
    unsupportedMethods: DRPC_UNSUPPORTED_METHODS,
    capabilities: {
      archive: true, blockTags: ["latest", "pending"], pinning: false,
      batch: false, maxLogBlockRange: 100, debug: false, trace: false, subscriptions: false,
    },
  },
  {
    url: "https://avalanche.rpc.sentio.xyz",
    supportedMethods: AVALANCHE_RPC_METHODS,
    capabilities: {
      archive: true, blockTags: ["latest", "pending"], pinning: false,
      batch: false, maxLogBlockRange: 1_000, debug: false, trace: false, subscriptions: false,
    },
  },
  {
    url: AVALANCHE_RPC_URL,
    supportedMethods: AVALANCHE_RPC_METHODS,
    unsupportedMethods: ["eth_getChainConfig", "eth_resend", "eth_sendTransaction", "eth_sign", "eth_signTransaction", "eth_accounts", "eth_coinbase", "eth_etherbase"],
    capabilities: {
      archive: false, blockTags: ["latest", "pending"], pinning: false,
      batch: false, debug: false, trace: false, subscriptions: false,
    },
  },
  {
    url: "https://avalanche.gateway.tenderly.co",
    supportedMethods: AVALANCHE_RPC_METHODS,
    capabilities: {
      archive: true, blockTags: ["latest", "pending"], pinning: false,
      batch: false, debug: false, trace: false, subscriptions: false,
    },
  },
  {
    url: "https://avalanche-c-chain-rpc.publicnode.com",
    supportedMethods: AVALANCHE_RPC_METHODS,
    capabilities: {
      archive: false, blockTags: ["latest", "pending"], pinning: false,
      batch: false, debug: false, trace: false, subscriptions: false,
    },
  },
];

const AVALANCHE_MAINNET_METADATA = [
  {
    id: "avalanche-drpc",
    websocketUrl: "wss://avalanche.drpc.org",
    provider: "dRPC",
    sourceUrls: ["https://drpc.org/chainlist/avalanche-mainnet-rpc", "https://chainlist.org/chain/43114"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "avalanche-sentio",
    provider: "Sentio",
    sourceUrls: ["https://chainlist.org/chain/43114", "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "avalanche-public-c-chain",
    websocketUrl: AVALANCHE_WS_URL,
    provider: "Avalanche",
    sourceUrls: ["https://build.avax.network/docs/rpcs/c-chain", "https://chainlist.org/chain/43114"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "avalanche-tenderly",
    websocketUrl: "wss://avalanche.gateway.tenderly.co",
    provider: "Tenderly",
    sourceUrls: ["https://docs.tenderly.co/node-rpc/rpc-reference", "https://chainlist.org/chain/43114"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "avalanche-publicnode",
    websocketUrl: "wss://avalanche-c-chain-rpc.publicnode.com",
    provider: "Allnodes / PublicNode",
    sourceUrls: ["https://avalanche.publicnode.com/", "https://chainlist.org/chain/43114"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly AvalanchePublicRpcEndpoint[] =>
  AVALANCHE_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...AVALANCHE_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Unknown numeric quotas are omitted; advanced capabilities require explicit verification.
 * `archive` is enabled only where repeated live probes (2026-11-08: block 1 plus five
 * spread historical blocks, on separate runs) returned historical state. The official
 * endpoint keeps only 8,192 ancestors; dRPC (free-plan timeouts) and PublicNode
 * (timeouts) did not reliably serve historical state.
 */
export const AVALANCHE_MAINNET_REGISTRY: readonly AvalanchePublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const AVALANCHE_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(AVALANCHE_MAINNET_RUNTIME_ENDPOINTS);

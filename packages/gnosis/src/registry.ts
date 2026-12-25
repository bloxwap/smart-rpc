import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const GNOSIS_RPC_URL = "https://rpc.gnosischain.com";
export const GNOSIS_WEBSOCKET_URL = "wss://rpc.gnosischain.com/wss";
export const GNOSIS_GATEWAY_RPC_URL = "https://rpc.gnosis.gateway.fm";

export interface GnosisPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documented URL, not a claim that every subscription is available. */
  readonly websocketUrl?: string;
}

/** @internal Runtime-only Gnosis defaults without documentation provenance metadata. */
export const GNOSIS_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://gnosis.oat.farm",
    capabilities: { archive: false, debug: false, trace: false, subscriptions: false, batch: false, pinning: false, blockTags: ["latest", "pending"] },
  },
  {
    url: "https://gnosis.gateway.tenderly.co",
    capabilities: { archive: true, debug: false, trace: false, subscriptions: false, batch: false, pinning: false, blockTags: ["latest", "pending"] },
  },
  {
    url: "https://gnosis-rpc.publicnode.com",
    capabilities: { archive: true, debug: false, trace: false, subscriptions: false, batch: false, pinning: false, blockTags: ["latest", "pending"] },
  },
  {
    url: "https://gnosis.drpc.org",
    unsupportedMethods: ["eth_newFilter", "eth_newBlockFilter", "eth_newPendingTransactionFilter", "eth_getFilterChanges", "eth_getFilterLogs", "eth_uninstallFilter"],
    capabilities: { archive: true, debug: false, trace: false, subscriptions: false, batch: false, pinning: false, blockTags: ["latest", "pending"] },
  },
  {
    url: GNOSIS_RPC_URL,
    capabilities: { archive: true, debug: false, trace: false, subscriptions: false, batch: false, pinning: false, blockTags: ["latest", "pending"] },
  },
];

const GNOSIS_MAINNET_METADATA = [
  {
    id: "gnosis-oat", provider: "OAT",
    sourceUrls: ["https://chainlist.org/chain/100"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "gnosis-tenderly", provider: "Tenderly",
    websocketUrl: "wss://gnosis.gateway.tenderly.co",
    sourceUrls: ["https://docs.tenderly.co/node-rpc/rpc-reference", "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits", "https://chainlist.org/chain/100"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "gnosis-publicnode", provider: "PublicNode",
    sourceUrls: ["https://gnosis.publicnode.com/", "https://chainlist.org/chain/100"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "gnosis-drpc", provider: "dRPC",
    sourceUrls: ["https://drpc.org/chainlist/gnosis-mainnet-rpc", "https://drpc.org/docs/howitworks/ratelimiting", "https://docs.gnosischain.com/tools/RPC%20Providers/", "https://chainlist.org/chain/100"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "gnosis-starter", provider: "Gnosis",
    websocketUrl: GNOSIS_WEBSOCKET_URL,
    sourceUrls: ["https://docs.gnosischain.com/about/networks/mainnet", "https://docs.gnosischain.com/tools/RPC%20Providers/", "https://chainlist.org/chain/100"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly GnosisPublicRpcEndpoint[] =>
  GNOSIS_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...GNOSIS_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Public execution RPCs. Undocumented numeric quotas are intentionally omitted.
 * `archive` is enabled only where repeated live probes (2026-11-08: block 1 plus
 * five spread historical blocks, on separate runs) returned historical state.
 * PublicNode prunes history; Pocket answered some historical blocks and not others.
 */
export const GNOSIS_MAINNET_REGISTRY: readonly GnosisPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const GNOSIS_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(GNOSIS_MAINNET_RUNTIME_ENDPOINTS);

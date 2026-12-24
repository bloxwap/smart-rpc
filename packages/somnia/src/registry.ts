import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const SOMNIA_RPC_URL = "https://api.infra.mainnet.somnia.network";

export interface SomniaPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documented WebSocket URL only; never synthesized from HTTP or added to HTTP pools. */
  readonly webSocketUrl?: string;
}

const officialSource = "https://docs.somnia.network/";
const chainlistSource = "https://chainlist.org/chain/5031";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS defaults verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call, 10-item batching, 1,000-block log spans). PublicNode prunes historical state and rejects earliest; Somnia official and Ankr serve archive reads.
 */
const blockTags = ["latest","pending","safe","finalized"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const SOMNIA_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://somnia-rpc.publicnode.com",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    url: SOMNIA_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://rpc.ankr.com/somnia_mainnet",
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const SOMNIA_MAINNET_METADATA = [
  {
    id: "somnia-publicnode",
    provider: "PublicNode",
    webSocketUrl: "wss://somnia-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://somnia.publicnode.com/"],
    reviewedAt,
  },
  {
    id: "somnia-official",
    provider: "Somnia",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
  {
    id: "somnia-ankr",
    provider: "Ankr",
    sourceUrls: [chainlistSource, "https://www.ankr.com/rpc/"],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly SomniaPublicRpcEndpoint[] =>
  SOMNIA_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...SOMNIA_MAINNET_METADATA[index]!, ...endpoint }));

export const SOMNIA_MAINNET_REGISTRY: readonly SomniaPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SOMNIA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SOMNIA_MAINNET_RUNTIME_ENDPOINTS);

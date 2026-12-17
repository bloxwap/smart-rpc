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

export const SOMNIA_MAINNET_REGISTRY: readonly SomniaPublicRpcEndpoint[] = [
  {
    id: "somnia-publicnode",
    provider: "PublicNode",
    url: "https://somnia-rpc.publicnode.com",
    webSocketUrl: "wss://somnia-rpc.publicnode.com",
    sourceUrls: [chainlistSource, "https://somnia.publicnode.com/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: false, batch: true, maxBatchSize: 10 },
  },
  {
    id: "somnia-official",
    provider: "Somnia",
    url: SOMNIA_RPC_URL,
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    id: "somnia-ankr",
    provider: "Ankr",
    url: "https://rpc.ankr.com/somnia_mainnet",
    sourceUrls: [chainlistSource, "https://www.ankr.com/rpc/"],
    reviewedAt,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const SOMNIA_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(SOMNIA_MAINNET_REGISTRY);

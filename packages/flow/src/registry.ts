import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const FLOW_RPC_URL = "https://mainnet.evm.nodes.onflow.org";

export interface FlowPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documented WebSocket URL only; never synthesized from HTTP or added to HTTP pools. */
  readonly webSocketUrl?: string;
}

const officialSource = "https://developers.flow.com/evm/about";
const chainlistSource = "https://chainlist.org/chain/747";
const reviewedAt = "2026-12-17";

/**
 * Keyless HTTPS default verified live on 2026-12-17 (8/8 concurrent burst, identity, balance, eth_call to non-zero targets, 10-item batching, 1,000-block log spans, safe/finalized/earliest tags, and block-1 archive state). Supply keyed providers such as Alchemy via createProviders() for multi-operator redundancy.
 */
const blockTags = ["latest","pending","safe","finalized","earliest"] as const;

/** @internal Runtime-only defaults without documentation provenance metadata. */
export const FLOW_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: FLOW_RPC_URL,
    capabilities: { blockTags, debug: false, trace: false, subscriptions: false, pinning: false, archive: true, batch: true, maxBatchSize: 10 },
  },
];

const FLOW_MAINNET_METADATA = [
  {
    id: "flow-official",
    provider: "Flow",
    sourceUrls: [chainlistSource, officialSource],
    reviewedAt,
  },
] as const;

const buildRegistry = (): readonly FlowPublicRpcEndpoint[] =>
  FLOW_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...FLOW_MAINNET_METADATA[index]!, ...endpoint }));

export const FLOW_MAINNET_REGISTRY: readonly FlowPublicRpcEndpoint[] = /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const FLOW_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(FLOW_MAINNET_RUNTIME_ENDPOINTS);

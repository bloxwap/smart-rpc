import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

const chainList = "https://chainlist.org/chain/204";
const networkDocs = "https://docs.bnbchain.org/bnb-opbnb/get-started/network-info/";

export interface OpBnbPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Provider-published URL, never derived from an arbitrary HTTP URL. */
  readonly websocketUrl?: string | undefined;
}

/** Unverified optional services require dedicated endpoint configuration. */
const conservativeCapabilities = {
  archive: false,
  batch: false,
  debug: false,
  trace: false,
  subscriptions: false,
  pinning: false,
  blockTags: ["latest", "pending"] as const,
};

/** @internal Runtime-only opBNB defaults without documentation provenance metadata. */
export const OPBNB_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  { url: "https://opbnb-mainnet-rpc.bnbchain.org", capabilities: conservativeCapabilities },
  { url: "https://opbnb.rpc.sentio.xyz", capabilities: conservativeCapabilities },
  { url: "https://opbnb-rpc.publicnode.com", capabilities: conservativeCapabilities },
  { url: "https://opbnb.api.pocket.network", capabilities: conservativeCapabilities },
];

const OPBNB_MAINNET_METADATA = [
  {
    id: "opbnb-bnbchain",
    provider: "BNB Chain",
    sourceUrls: [networkDocs, chainList],
    reviewedAt: "2026-12-08",
  },
  {
    id: "opbnb-sentio",
    provider: "Sentio",
    sourceUrls: [chainList, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "opbnb-publicnode",
    provider: "PublicNode",
    sourceUrls: [networkDocs, chainList, "https://opbnb.publicnode.com/"],
    reviewedAt: "2026-12-08",
    websocketUrl: "wss://opbnb-rpc.publicnode.com",
  },
  {
    id: "opbnb-pocket",
    provider: "Pocket Network",
    sourceUrls: [networkDocs, chainList, "https://api.pocket.network/"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly OpBnbPublicRpcEndpoint[] =>
  OPBNB_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...OPBNB_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/** Public HTTP defaults. No undocumented rate or batch limits are asserted. */
export const OPBNB_MAINNET_REGISTRY: readonly OpBnbPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);
const websocketUrls = (entries: readonly OpBnbPublicRpcEndpoint[]): readonly string[] =>
  entries.flatMap(({ websocketUrl }) => (websocketUrl ? [websocketUrl] : []));

export const OPBNB_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(OPBNB_MAINNET_RUNTIME_ENDPOINTS);
export const OPBNB_MAINNET_WEBSOCKET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ websocketUrls(OPBNB_MAINNET_REGISTRY);

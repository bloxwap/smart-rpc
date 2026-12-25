import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const MANTLE_RPC_URL = "https://rpc.mantle.xyz";
/** Exact documented address; not a scheme rewrite of the HTTP endpoint. */
export const MANTLE_MAINNET_WS_URL = "wss://wss.mantle.xyz";

export interface MantlePublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

/** @internal Runtime-only Mantle defaults without documentation provenance metadata. */
export const MANTLE_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://mantle.rpc.sentio.xyz",
    capabilities: {
      archive: true,
      blockTags: ["latest", "pending"],
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: false,
      maxLogBlockRange: 1_000,
    },
  },
  {
    url: "https://mantle.gateway.tenderly.co",
    capabilities: {
      archive: false,
      blockTags: ["latest", "pending"],
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: false,
    },
  },
  {
    url: "https://mantle-rpc.publicnode.com",
    capabilities: {
      archive: false,
      blockTags: ["latest", "pending"],
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: false,
    },
  },
  {
    url: MANTLE_RPC_URL,
    unsupportedMethods: ["eth_getBlockRange", "eth_sendTransaction"],
    capabilities: {
      archive: true,
      blockTags: ["latest", "pending"],
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: false,
    },
  },
];

const MANTLE_MAINNET_METADATA = [
  {
    id: "mantle-sentio",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/5000",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "mantle-tenderly",
    provider: "Tenderly",
    sourceUrls: [
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
      "https://chainlist.org/chain/5000",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "mantle-publicnode",
    provider: "PublicNode",
    sourceUrls: [
      "https://chainlist.org/chain/5000",
      "https://mantle.publicnode.com/",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "mantle-mainnet",
    provider: "Mantle",
    sourceUrls: [
      "https://docs.mantle.xyz/network/for-developers/quick-access",
      "https://docs.mantle.xyz/network/for-developers/resources-and-tooling/mantle-api",
    ],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly MantlePublicRpcEndpoint[] =>
  MANTLE_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...MANTLE_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Unknown numeric limits are omitted. Advanced capabilities require explicit opt-in.
 * Archive flags and log ranges come from live probes on 2026-11-08: historical state at
 * block 1 and head-100k, and each provider's own range-limit error. Latest-state pinning
 * stays off. PublicNode and Pocket answered "historical state is not available" at
 * head-100k, and PublicNode rejects unfiltered eth_getLogs without an address.
 */
export const MANTLE_MAINNET_REGISTRY: readonly MantlePublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const MANTLE_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(MANTLE_MAINNET_RUNTIME_ENDPOINTS);

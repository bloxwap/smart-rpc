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

/**
 * Unknown numeric limits are omitted. Advanced capabilities require explicit opt-in.
 * Archive flags and log ranges come from live probes on 2026-11-08: historical state at
 * block 1 and head-100k, and each provider's own range-limit error. Latest-state pinning
 * stays off. PublicNode and Pocket answered "historical state is not available" at
 * head-100k, and PublicNode rejects unfiltered eth_getLogs without an address.
 */
export const MANTLE_MAINNET_REGISTRY: readonly MantlePublicRpcEndpoint[] = [
  {
    id: "mantle-sentio",
    url: "https://mantle.rpc.sentio.xyz",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/5000",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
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
    id: "mantle-tenderly",
    url: "https://mantle.gateway.tenderly.co",
    provider: "Tenderly",
    sourceUrls: [
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
      "https://chainlist.org/chain/5000",
    ],
    reviewedAt: "2026-12-08",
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
    id: "mantle-publicnode",
    url: "https://mantle-rpc.publicnode.com",
    provider: "PublicNode",
    sourceUrls: [
      "https://chainlist.org/chain/5000",
      "https://mantle.publicnode.com/",
    ],
    reviewedAt: "2026-12-08",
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
    id: "mantle-mainnet",
    url: MANTLE_RPC_URL,
    provider: "Mantle",
    sourceUrls: [
      "https://docs.mantle.xyz/network/for-developers/quick-access",
      "https://docs.mantle.xyz/network/for-developers/resources-and-tooling/mantle-api",
    ],
    reviewedAt: "2026-12-08",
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

export const MANTLE_MAINNET_ENDPOINTS: readonly string[] = MANTLE_MAINNET_REGISTRY.map(({ url }) => url);

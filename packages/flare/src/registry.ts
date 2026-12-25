import { SAFE_EVM_METHODS } from "@smart-rpc/core/evm-methods";
import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

/** Exact URLs from Flare's network overview. Paths are provider-specific. */
export const FLARE_RPC_URL = "https://flare-api.flare.network/ext/C/rpc";
export const FLARE_WS_URL = "wss://flare-api.flare.network/ext/C/ws";
export const FLARE_QUICKNODE_RPC_URL = "https://stylish-light-theorem.flare-mainnet.quiknode.pro/ext/bc/C/rpc";
export const FLARE_QUICKNODE_WS_URL = "wss://stylish-light-theorem.flare-mainnet.quiknode.pro/ext/bc/C/ws";

export interface FlarePublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documentation only; choose this URL explicitly for a dedicated WS session. */
  readonly websocketUrl: string;
}

const drpcUnsupportedMethods: readonly string[] = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
];

/**
 * Snowman++ gives Flare fast finality, and every default endpoint answered `safe`,
 * `finalized`, `pending` and `earliest` for blocks and state (live probes 2026-11-08).
 */
const verifiedBlockTags = ["latest", "pending", "safe", "finalized", "earliest"] as const;

function buildRuntimeEndpoints(): readonly EthereumEndpointConfig[] {
  const supportedMethods: readonly string[] = [
    ...SAFE_EVM_METHODS,
    "eth_sendRawTransaction", "eth_newFilter", "eth_newBlockFilter",
    "eth_newPendingTransactionFilter", "eth_getFilterChanges", "eth_getFilterLogs", "eth_uninstallFilter",
  ];
  const drpcSupportedMethods: readonly string[] = supportedMethods.filter((method) => !drpcUnsupportedMethods.includes(method));
  const baseCapabilities = {
    debug: false, trace: false, batch: false,
    subscriptions: false, pinning: false, blockTags: verifiedBlockTags,
  } as const;
  return [
    {
      url: FLARE_QUICKNODE_RPC_URL,
      supportedMethods,
      capabilities: { ...baseCapabilities, archive: true },
    },
    {
      url: "https://flare.gateway.tenderly.co",
      supportedMethods,
      capabilities: { ...baseCapabilities, archive: true },
    },
    {
      url: "https://flare.drpc.org",
      supportedMethods: drpcSupportedMethods,
      unsupportedMethods: drpcUnsupportedMethods,
      // The free tier serves no state behind the head ("Unknown state. First available state
      // is <head>"), answers 101-block log ranges and rejects 1000-block ranges (code 35),
      // and rejects batches larger than 3.
      capabilities: { ...baseCapabilities, archive: false, maxLogBlockRange: 100 },
    },
    {
      url: "https://rpc.ankr.com/flare",
      supportedMethods,
      capabilities: { ...baseCapabilities, archive: true },
    },
    {
      url: FLARE_RPC_URL,
      supportedMethods,
      // State 128 blocks back already returns "missing trie node". The node's own error is
      // "requested too many blocks ..., maximum is set to 30" for eth_getLogs.
      capabilities: { ...baseCapabilities, archive: false, maxLogBlockRange: 30 },
    },
  ];
}

/** @internal Runtime-only Flare defaults without documentation provenance metadata. */
export const FLARE_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildRuntimeEndpoints();

const FLARE_MAINNET_METADATA = [
  {
    id: "flare-quicknode-public",
    provider: "QuickNode",
    websocketUrl: FLARE_QUICKNODE_WS_URL,
    sourceUrls: ["https://dev.flare.network/network/overview"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "flare-tenderly-public",
    provider: "Tenderly",
    websocketUrl: "wss://flare.gateway.tenderly.co",
    sourceUrls: [
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "flare-drpc-public",
    provider: "dRPC",
    websocketUrl: "wss://flare.drpc.org",
    sourceUrls: [
      "https://chainlist.org/chain/14",
      "https://drpc.org/chainlist/flare-mainnet-rpc",
      "https://drpc.org/docs/howitworks/ratelimiting",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "flare-ankr-public",
    provider: "Ankr",
    websocketUrl: "wss://rpc.ankr.com/flare/ws",
    sourceUrls: [
      "https://dev.flare.network/network/overview",
      "https://chainlist.org/chain/14",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "flare-public",
    provider: "Flare",
    websocketUrl: FLARE_WS_URL,
    sourceUrls: [
      "https://dev.flare.network/network/overview",
      "https://chainlist.org/chain/14",
    ],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly FlarePublicRpcEndpoint[] =>
  FLARE_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...FLARE_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * No numeric provider quota or batch ceiling was documented. Capabilities record live
 * probes (2026-11-08): `archive` is true only where `eth_getBalance` at block 1 was
 * served. Batching, pinning, debug, trace and subscriptions stay off.
 */
export const FLARE_MAINNET_REGISTRY: readonly FlarePublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const FLARE_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(FLARE_MAINNET_RUNTIME_ENDPOINTS);

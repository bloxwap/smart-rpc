import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const CELO_RPC_URL = "https://forno.celo.org";
export const CELO_WEBSOCKET_URL = "wss://forno.celo.org/ws";
export const CELO_SEPOLIA_RPC_URL = "https://forno.celo-sepolia.celo-testnet.org";
export const CELO_SEPOLIA_WEBSOCKET_URL = "wss://forno.celo-sepolia.celo-testnet.org/ws";

/** Public endpoint metadata; absent numeric limits are not provider guarantees. */
export interface CeloPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Provider-published WebSocket URL; absent when the provider documents HTTP only. */
  readonly websocketUrl?: string;
}

const sources = [
  "https://docs.celo.org/learn/network/overview",
  "https://docs.celo.org/build/tools/nodes/forno",
] as const;

const FORNO_UNSUPPORTED = ["eth_sendTransaction", "eth_sign", "eth_signTransaction"] as const;
const DRPC_UNSUPPORTED = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
] as const;

const celoCaps = (archive = false) => ({
  archive,
  pinning: false,
  blockTags: ["latest", "pending"] as const,
  batch: false,
  debug: false,
  trace: false,
  subscriptions: false,
});

function buildMainnetRuntimeEndpoints(): readonly EthereumEndpointConfig[] {
  const nonArchive = celoCaps(false);
  return [
    { url: CELO_RPC_URL, unsupportedMethods: FORNO_UNSUPPORTED, capabilities: nonArchive },
    { url: "https://rpc.ankr.com/celo", capabilities: nonArchive },
    { url: "https://celo-rpc.publicnode.com", capabilities: nonArchive },
    { url: "https://celo.gateway.tenderly.co", capabilities: nonArchive },
    { url: "https://celo.api.pocket.network", capabilities: nonArchive },
  ];
}

function buildSepoliaRuntimeEndpoints(): readonly EthereumEndpointConfig[] {
  const nonArchive = celoCaps(false);
  const archive = celoCaps(true);
  return [
    { url: CELO_SEPOLIA_RPC_URL, unsupportedMethods: FORNO_UNSUPPORTED, capabilities: nonArchive },
    { url: "https://rpc.ankr.com/celo_sepolia", capabilities: archive },
    { url: "https://celo-sepolia.drpc.org", unsupportedMethods: DRPC_UNSUPPORTED, capabilities: archive },
    { url: "https://celo-sepolia.gateway.tenderly.co", capabilities: archive },
  ];
}

/** @internal Runtime-only Celo mainnet defaults without documentation provenance metadata. */
export const CELO_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildMainnetRuntimeEndpoints();

/** @internal Runtime-only Celo Sepolia defaults without documentation provenance metadata. */
export const CELO_SEPOLIA_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildSepoliaRuntimeEndpoints();

function meta(
  id: string,
  provider: string,
  websocketUrl: string | undefined,
  sourceUrls: readonly string[],
): Pick<CeloPublicRpcEndpoint, "id" | "provider" | "sourceUrls" | "reviewedAt" | "websocketUrl"> {
  return {
    id,
    provider,
    sourceUrls,
    ...(websocketUrl === undefined ? {} : { websocketUrl }),
    reviewedAt: "2026-12-08",
  };
}

function buildMainnetRegistry(): readonly CeloPublicRpcEndpoint[] {
  const metadata = [
    meta("celo-forno-mainnet", "cLabs Forno", CELO_WEBSOCKET_URL, [...sources, "https://chainlist.org/chain/42220"]),
    meta("celo-ankr-mainnet", "Ankr", "wss://rpc.ankr.com/celo", ["https://www.ankr.com/docs/rpc-service/chains/chains-list/c-i/", "https://chainlist.org/chain/42220"]),
    meta("celo-publicnode-mainnet", "PublicNode", "wss://celo-rpc.publicnode.com", ["https://celo.publicnode.com/", "https://chainlist.org/chain/42220"]),
    meta("celo-tenderly-mainnet", "Tenderly", "wss://celo.gateway.tenderly.co", ["https://docs.tenderly.co/node-rpc/rpc-reference", "https://chainlist.org/chain/42220"]),
    meta("celo-pocket-mainnet", "Pocket Network", undefined, ["https://docs.pocket.network/developers/supported-chains/", "https://chainlist.org/chain/42220"]),
  ];
  return CELO_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...metadata[index]!, ...endpoint }));
}

function buildSepoliaRegistry(): readonly CeloPublicRpcEndpoint[] {
  const metadata = [
    meta("celo-forno-sepolia", "cLabs Forno", CELO_SEPOLIA_WEBSOCKET_URL, [...sources, "https://chainlist.org/chain/11142220"]),
    meta("celo-ankr-sepolia", "Ankr", "wss://rpc.ankr.com/celo_sepolia", ["https://www.ankr.com/docs/rpc-service/chains/chains-list/c-i/", "https://chainlist.org/chain/11142220"]),
    meta("celo-drpc-sepolia", "dRPC", "wss://celo-sepolia.drpc.org", ["https://drpc.org/chainlist/celo-sepolia-rpc", "https://drpc.org/docs/howitworks/ratelimiting", "https://chainlist.org/chain/11142220"]),
    meta("celo-tenderly-sepolia", "Tenderly", "wss://celo-sepolia.gateway.tenderly.co", ["https://docs.tenderly.co/node-rpc/rpc-reference", "https://chainlist.org/chain/11142220"]),
  ];
  return CELO_SEPOLIA_RUNTIME_ENDPOINTS.map((endpoint, index) => ({ ...metadata[index]!, ...endpoint }));
}

/**
 * Mainnet HTTP defaults. Undocumented numeric quotas are intentionally omitted.
 * dRPC mainnet (https://celo.drpc.org) was removed on 2026-11-08: across three
 * independent runs it answered 25-90% of eth_blockNumber/eth_getBalance/
 * eth_getTransactionCount calls with HTTP 400 `-32601 method does not exist`,
 * which the pool treats as a terminal capability error, not an outage.
 */
export const CELO_MAINNET_REGISTRY: readonly CeloPublicRpcEndpoint[] =
  /* @__PURE__ */ buildMainnetRegistry();
export const CELO_SEPOLIA_REGISTRY: readonly CeloPublicRpcEndpoint[] =
  /* @__PURE__ */ buildSepoliaRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const CELO_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(CELO_MAINNET_RUNTIME_ENDPOINTS);
export const CELO_SEPOLIA_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(CELO_SEPOLIA_RUNTIME_ENDPOINTS);

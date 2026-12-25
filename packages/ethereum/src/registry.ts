/**
 * Keyless Ethereum mainnet RPCs advertised by their operators.
 *
 * `rps`/`burst` appear only where the operator publishes a numeric keyless allowance;
 * where none is published they are left unspecified rather than invented.
 * Capabilities record direct live evidence (reviewedAt); omitted values stay unknown.
 * Sources and review dates make endpoint additions and removals auditable.
 * Provider documentation does not imply a successful live health check.
 * @module
 */

import type { PublicRpcEndpoint } from "@smart-rpc/core";

import type { EthereumEndpointCapabilities } from "./capabilities.js";
import type { EthereumEndpointConfig } from "./evm.js";

/** A registry entry. Budgets are optional because most keyless services publish none. */
export interface EthereumPublicRpcEndpoint extends Omit<PublicRpcEndpoint, "rps" | "burst"> {
  readonly rps?: number | undefined;
  readonly burst?: number | undefined;
  readonly capabilities?: EthereumEndpointCapabilities | undefined;
}

const DRPC_FILTER_METHODS = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
] as const;

/** @internal Runtime-only Ethereum mainnet defaults without documentation provenance metadata. */
export const ETHEREUM_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] = [
  {
    url: "https://eth.drpc.org",
    // The published free-tier CU allowance applies to keyed free accounts; keyless public
    // endpoints use separate, unpublished per-network limits, so no budget is asserted.
    unsupportedMethods: DRPC_FILTER_METHODS,
    // "Batch requests are limited to 3 items" (rate-limiting docs; a 4-item batch is rejected).
    // Keyless eth_getLogs rejects spans over ~101 blocks with code 35 regardless of result count.
    capabilities: { archive: true, batch: true, maxBatchSize: 3, maxLogBlockRange: 100 },
  },
  {
    url: "https://mainnet.rpc.sentio.xyz",
    // Live-verified 2026-12-08: distinct historical archive state at block 1, 5-item JSON-RPC
    // batches (10-item batches return 429), and eth_getLogs capped at 1,000 blocks.
    capabilities: { archive: true, batch: true, maxBatchSize: 5, maxLogBlockRange: 1_000 },
  },
  {
    url: "https://mainnet.gateway.tenderly.co",
    // Keyless limits are a 1 GB/day per-IP egress cap, not a request rate.
    // Over 3,000 log results returns -32602, indistinguishable from invalid caller params.
    // Route log queries to the other providers instead of making that terminal error.
    unsupportedMethods: ["eth_getLogs"],
    capabilities: { archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://ethereum-public.nodies.app",
    // Live-verified 2026-12-08: distinct historical archive state at block 1 and 10-item batches.
    // Replaces slower NOWNodes (220ms) and Pocket (195ms) defaults.
    capabilities: { archive: true, batch: true, maxBatchSize: 10 },
  },
  {
    url: "https://ethereum-rpc.publicnode.com",
    // No numeric keyless limit is published. Historical state (even ~1,000 blocks back)
    // returns HTTP 403 "Archive requests require a personal token".
    capabilities: { archive: false, batch: true, maxBatchSize: 10 },
  },
];

const ETHEREUM_MAINNET_METADATA = [
  {
    id: "ethereum-drpc",
    provider: "dRPC",
    sourceUrls: [
      "https://drpc.org/docs/ethereum-api",
      "https://drpc.org/docs/howitworks/ratelimiting",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "ethereum-sentio",
    provider: "Sentio",
    sourceUrls: [
      "https://chainlist.org/chain/1",
      "https://docs.sentio.xyz/docs/supported-network",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "ethereum-tenderly",
    provider: "Tenderly",
    sourceUrls: [
      "https://docs.tenderly.co/node-rpc/rpc-reference",
      "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "ethereum-nodies",
    provider: "Nodies",
    sourceUrls: [
      "https://docs.nodies.app/",
      "https://chainlist.org/chain/1",
    ],
    reviewedAt: "2026-12-08",
  },
  {
    id: "ethereum-publicnode",
    provider: "PublicNode",
    sourceUrls: ["https://ethereum.publicnode.com/"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly EthereumPublicRpcEndpoint[] =>
  ETHEREUM_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...ETHEREUM_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/** Public HTTP endpoints eligible for the default Ethereum mainnet pool. */
export const ETHEREUM_MAINNET_REGISTRY: readonly EthereumPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

/** Public URL list retained for callers that supply their own endpoint budgets. */
export const ETHEREUM_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(ETHEREUM_MAINNET_RUNTIME_ENDPOINTS);

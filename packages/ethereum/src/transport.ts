/**
 * Ethereum JSON-RPC transport.
 *
 * Routing lives in `@smart-rpc/core`. This package supplies `eth_blockNumber` probes,
 * `eth_chainId` quarantine, block-tag pinning, native HTTP batching, and lazy viem `webSocket()` children.
 * @module
 */

import type { BudgetConfig } from "@smart-rpc/core/budget";
import type { RpcPool } from "@smart-rpc/core/types";

import {
  createEvmTransport,
  type EthereumEndpoint,
  type EthereumEndpointConfig,
  type EthereumOptions,
} from "./evm.js";
import { ETHEREUM_MAINNET_REGISTRY } from "./registry.js";

export { ETHEREUM_MAINNET_ENDPOINTS } from "./registry.js";
export type { EthereumEndpoint, EthereumEndpointConfig, EthereumOptions };

/** CAIP-2 id for Ethereum mainnet. */
export const ETHEREUM_MAINNET_CAIP = "eip155:1";

/** Ethereum transport for `createSmartRpc({ transports })`. */
export function ethereum(options: EthereumOptions = {}): RpcPool {
  return createEvmTransport(options, defaultMainnetEndpoints);
}

function defaultMainnetEndpoints(): readonly EthereumEndpoint[] {
  // Capabilities and provider budgets are routing facts: dropping them would send archive reads to a
  // latest-only node, oversize batches or log ranges, or let URLs of one provider overspend its quota.
  return ETHEREUM_MAINNET_REGISTRY.map((entry) => {
    const shared = entry as { providerGroup?: string | undefined; providerBudget?: BudgetConfig | undefined };
    return {
      url: entry.url,
      rps: entry.rps,
      burst: entry.burst,
      unsupportedMethods: entry.unsupportedMethods,
      capabilities: entry.capabilities,
      providerGroup: shared.providerGroup,
      providerBudget: shared.providerBudget,
    };
  });
}

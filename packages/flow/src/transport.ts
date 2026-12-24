import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { FLOW_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const FLOW_CHAIN_ID = 747;
export const FLOW_MAINNET_CAIP = "eip155:747";
export const FLOW_NATIVE_CURRENCY = {"name":"FLOW","symbol":"FLOW","decimals":18} as const;

/** ~800ms Flow EVM blocks (measured 2026-12-17: 200 blocks in 160s). Lag tolerance is one block. */
const FLOW_BLOCK_TIME_MS = 800;

export interface FlowOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Flow EVM mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function flow(options: FlowOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: FLOW_CHAIN_ID,
    chainIds: [FLOW_MAINNET_CAIP],
    endpoints: options.endpoints ?? FLOW_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? FLOW_BLOCK_TIME_MS,
  });
}

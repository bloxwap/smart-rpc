import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { SHAPE_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const SHAPE_CHAIN_ID = 360;
export const SHAPE_MAINNET_CAIP = "eip155:360";
export const SHAPE_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s OP Stack blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const SHAPE_BLOCK_TIME_MS = 2000;

export interface ShapeOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Shape mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function shape(options: ShapeOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: SHAPE_CHAIN_ID,
    chainIds: [SHAPE_MAINNET_CAIP],
    endpoints: options.endpoints ?? SHAPE_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? SHAPE_BLOCK_TIME_MS,
  });
}

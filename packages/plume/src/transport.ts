import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { PLUME_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const PLUME_CHAIN_ID = 98866;
export const PLUME_MAINNET_CAIP = "eip155:98866";
export const PLUME_NATIVE_CURRENCY = {"name":"Plume","symbol":"PLUME","decimals":18} as const;

/** ~400ms Arbitrum Orbit blocks (measured 2026-12-17: 200 blocks in 78s). Lag tolerance scales to ~1s of blocks. */
const PLUME_BLOCK_TIME_MS = 400;

export interface PlumeOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Plume mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function plume(options: PlumeOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: PLUME_CHAIN_ID,
    chainIds: [PLUME_MAINNET_CAIP],
    endpoints: options.endpoints ?? PLUME_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? PLUME_BLOCK_TIME_MS,
  });
}

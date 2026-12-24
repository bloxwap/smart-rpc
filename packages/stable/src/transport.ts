import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { STABLE_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const STABLE_CHAIN_ID = 988;
export const STABLE_MAINNET_CAIP = "eip155:988";
export const STABLE_NATIVE_CURRENCY = {"name":"USDT0","symbol":"USDT0","decimals":18} as const;

/** ~700ms stablecoin L1 blocks (measured 2026-12-17: 200 blocks in 139s). Lag tolerance is one block. */
const STABLE_BLOCK_TIME_MS = 700;

export interface StableOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Stable mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function stable(options: StableOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: STABLE_CHAIN_ID,
    chainIds: [STABLE_MAINNET_CAIP],
    endpoints: options.endpoints ?? STABLE_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? STABLE_BLOCK_TIME_MS,
  });
}

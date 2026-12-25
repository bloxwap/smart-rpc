import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { SOMNIA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const SOMNIA_CHAIN_ID = 5031;
export const SOMNIA_MAINNET_CAIP = "eip155:5031";
export const SOMNIA_NATIVE_CURRENCY = {"name":"SOMI","symbol":"SOMI","decimals":18} as const;

/** 100ms high-throughput blocks (measured 2026-12-17: 200 blocks in 20s). Lag tolerance scales to ~1s of blocks (maxLag 10). */
const SOMNIA_BLOCK_TIME_MS = 100;

export interface SomniaOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Somnia mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function somnia(options: SomniaOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: SOMNIA_CHAIN_ID,
    chainIds: [SOMNIA_MAINNET_CAIP],
    endpoints: options.endpoints ?? SOMNIA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? SOMNIA_BLOCK_TIME_MS,
  });
}

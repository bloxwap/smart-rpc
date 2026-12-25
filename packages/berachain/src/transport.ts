import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { BERACHAIN_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const BERACHAIN_CHAIN_ID = 80094;
export const BERACHAIN_MAINNET_CAIP = "eip155:80094";
export const BERACHAIN_NATIVE_CURRENCY = { name: "BERA", symbol: "BERA", decimals: 18 } as const;

/** 2s blocks (measured 2026-12-17: 1,000 blocks in 2,000s). Lag tolerance is one block. */
const BERACHAIN_BLOCK_TIME_MS = 2_000;

export interface BerachainOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Berachain mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function berachain(options: BerachainOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: BERACHAIN_CHAIN_ID,
    chainIds: [BERACHAIN_MAINNET_CAIP],
    endpoints: options.endpoints ?? BERACHAIN_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? BERACHAIN_BLOCK_TIME_MS,
  });
}

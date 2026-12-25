import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { MEGAETH_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const MEGAETH_CHAIN_ID = 4326;
export const MEGAETH_MAINNET_CAIP = "eip155:4326";
export const MEGAETH_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

/** 1s EVM blocks (measured 2026-12-17: 1,000 blocks in 1,000s; mini-blocks stream separately at ~10ms). */
const MEGAETH_BLOCK_TIME_MS = 1_000;

export interface MegaethOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** MegaETH mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function megaeth(options: MegaethOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: MEGAETH_CHAIN_ID,
    chainIds: [MEGAETH_MAINNET_CAIP],
    endpoints: options.endpoints ?? MEGAETH_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? MEGAETH_BLOCK_TIME_MS,
  });
}

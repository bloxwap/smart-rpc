import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { SCROLL_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const SCROLL_CHAIN_ID = 534352;
export const SCROLL_MAINNET_CAIP = "eip155:534352";
export const SCROLL_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

/** 2s blocks (measured 2026-12-17: 1,000 blocks in 2,000s). Lag tolerance is one block. */
const SCROLL_BLOCK_TIME_MS = 2_000;

export interface ScrollOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Scroll mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function scroll(options: ScrollOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: SCROLL_CHAIN_ID,
    chainIds: [SCROLL_MAINNET_CAIP],
    endpoints: options.endpoints ?? SCROLL_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? SCROLL_BLOCK_TIME_MS,
  });
}

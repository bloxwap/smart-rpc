import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { UNICHAIN_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const UNICHAIN_CHAIN_ID = 130;
export const UNICHAIN_MAINNET_CAIP = "eip155:130";
export const UNICHAIN_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

/** 1s blocks (measured 2026-12-17: 1,000 blocks in 1,000s). Lag tolerance is one block. */
const UNICHAIN_BLOCK_TIME_MS = 1_000;

export interface UnichainOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Unichain mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function unichain(options: UnichainOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: UNICHAIN_CHAIN_ID,
    chainIds: [UNICHAIN_MAINNET_CAIP],
    endpoints: options.endpoints ?? UNICHAIN_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? UNICHAIN_BLOCK_TIME_MS,
  });
}

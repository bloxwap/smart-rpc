import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { APECHAIN_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const APECHAIN_CHAIN_ID = 33139;
export const APECHAIN_MAINNET_CAIP = "eip155:33139";
export const APECHAIN_NATIVE_CURRENCY = {"name":"ApeCoin","symbol":"APE","decimals":18} as const;

/** ~1s Arbitrum Orbit blocks (measured 2026-12-17: 200 blocks in 228s). Lag tolerance is one block. */
const APECHAIN_BLOCK_TIME_MS = 1000;

export interface ApeChainOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** ApeChain mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function apechain(options: ApeChainOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: APECHAIN_CHAIN_ID,
    chainIds: [APECHAIN_MAINNET_CAIP],
    endpoints: options.endpoints ?? APECHAIN_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? APECHAIN_BLOCK_TIME_MS,
  });
}

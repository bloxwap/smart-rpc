import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { MORPH_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const MORPH_CHAIN_ID = 2818;
export const MORPH_MAINNET_CAIP = "eip155:2818";
export const MORPH_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** ~1.8s hybrid L2 blocks (measured 2026-12-17: 200 blocks in 354s). Lag tolerance is one block. */
const MORPH_BLOCK_TIME_MS = 1800;

export interface MorphOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Morph mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function morph(options: MorphOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: MORPH_CHAIN_ID,
    chainIds: [MORPH_MAINNET_CAIP],
    endpoints: options.endpoints ?? MORPH_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? MORPH_BLOCK_TIME_MS,
  });
}

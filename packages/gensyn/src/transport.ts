import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { GENSYN_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const GENSYN_CHAIN_ID = 685689;
export const GENSYN_MAINNET_CAIP = "eip155:685689";
export const GENSYN_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 2s rollup blocks (measured 2026-12-17: 200 blocks in 400s). Lag tolerance is one block. */
const GENSYN_BLOCK_TIME_MS = 2000;

export interface GensynOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Gensyn mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function gensyn(options: GensynOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: GENSYN_CHAIN_ID,
    chainIds: [GENSYN_MAINNET_CAIP],
    endpoints: options.endpoints ?? GENSYN_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? GENSYN_BLOCK_TIME_MS,
  });
}

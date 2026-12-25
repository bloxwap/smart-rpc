import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { KATANA_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const KATANA_CHAIN_ID = 747474;
export const KATANA_MAINNET_CAIP = "eip155:747474";
export const KATANA_NATIVE_CURRENCY = {"name":"Ether","symbol":"ETH","decimals":18} as const;

/** 1s blocks (measured 2026-12-17: 200 blocks in 200s). Lag tolerance is one block. */
const KATANA_BLOCK_TIME_MS = 1000;

export interface KatanaOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Katana mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function katana(options: KatanaOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: KATANA_CHAIN_ID,
    chainIds: [KATANA_MAINNET_CAIP],
    endpoints: options.endpoints ?? KATANA_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? KATANA_BLOCK_TIME_MS,
  });
}

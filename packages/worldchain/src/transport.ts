import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { WORLDCHAIN_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const WORLDCHAIN_CHAIN_ID = 480;
export const WORLDCHAIN_MAINNET_CAIP = "eip155:480";
export const WORLDCHAIN_NATIVE_CURRENCY = { name: "Ether", symbol: "ETH", decimals: 18 } as const;

/** 2s blocks (measured 2026-12-17: 1,000 blocks in 2,000s). Lag tolerance is one block. */
const WORLDCHAIN_BLOCK_TIME_MS = 2_000;

export interface WorldchainOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** World Chain mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function worldchain(options: WorldchainOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: WORLDCHAIN_CHAIN_ID,
    chainIds: [WORLDCHAIN_MAINNET_CAIP],
    endpoints: options.endpoints ?? WORLDCHAIN_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? WORLDCHAIN_BLOCK_TIME_MS,
  });
}

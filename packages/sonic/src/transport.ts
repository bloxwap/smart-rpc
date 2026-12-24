import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { SONIC_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const SONIC_CHAIN_ID = 146;
export const SONIC_MAINNET_CAIP = "eip155:146";
export const SONIC_NATIVE_CURRENCY = { name: "Sonic", symbol: "S", decimals: 18 } as const;

/** ~1.5s blocks (measured 2026-12-17: 1,546ms average over 1,000 blocks). Lag tolerance is one block. */
const SONIC_BLOCK_TIME_MS = 1_500;

export interface SonicOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Sonic mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function sonic(options: SonicOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: SONIC_CHAIN_ID,
    chainIds: [SONIC_MAINNET_CAIP],
    endpoints: options.endpoints ?? SONIC_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? SONIC_BLOCK_TIME_MS,
  });
}

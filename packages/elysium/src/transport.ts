import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { ELYSIUM_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const ELYSIUM_CHAIN_ID = 99901;
export const ELYSIUM_MAINNET_CAIP = "eip155:99901";
export const ELYSIUM_NATIVE_CURRENCY = { name: "HYPE", symbol: "HYPE", decimals: 18 } as const;

/** ~120ms Orbit blocks (measured 2026-12-17: 110-124ms over 100 and 1,000 blocks). Lag tolerance is eight blocks. */
const ELYSIUM_BLOCK_TIME_MS = 120;

export interface ElysiumOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Elysium mainnet transport (Kinetiq L2 settling to HyperEVM); shared EVM adapter owns routing and failure policy. */
export function elysium(options: ElysiumOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: ELYSIUM_CHAIN_ID,
    chainIds: [ELYSIUM_MAINNET_CAIP],
    endpoints: options.endpoints ?? ELYSIUM_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? ELYSIUM_BLOCK_TIME_MS,
  });
}

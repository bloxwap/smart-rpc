import type { RpcPool } from "@smart-rpc/core";
import { evmTransport, type EthereumOptions } from "@smart-rpc/ethereum/evm";

import { TEMPO_MAINNET_RUNTIME_ENDPOINTS } from "./registry.js";

export const TEMPO_CHAIN_ID = 4217;
export const TEMPO_MAINNET_CAIP = "eip155:4217";
/** Tempo pays transaction fees in supported USD stablecoins rather than a volatile native coin. */
export const TEMPO_NATIVE_CURRENCY = { name: "US Dollar", symbol: "USD", decimals: 18 } as const;

/** ~500ms blocks (measured 2026-12-17: 537-540ms over 100 and 1,000 blocks). Lag tolerance is two blocks. */
const TEMPO_BLOCK_TIME_MS = 500;

export interface TempoOptions extends Omit<EthereumOptions, "chainId" | "chainIds"> {}

/** Tempo mainnet transport; shared EVM adapter and core pool own routing and failure policy. */
export function tempo(options: TempoOptions = {}): RpcPool {
  return evmTransport({
    ...options,
    chainId: TEMPO_CHAIN_ID,
    chainIds: [TEMPO_MAINNET_CAIP],
    endpoints: options.endpoints ?? TEMPO_MAINNET_RUNTIME_ENDPOINTS,
    blockTimeMs: options.blockTimeMs ?? TEMPO_BLOCK_TIME_MS,
  });
}

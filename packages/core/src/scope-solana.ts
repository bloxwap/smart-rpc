import {
  compileWithCategorizer,
  type RequestCategory,
  type RequestScope,
  type SolanaRequestCategory,
} from "./scope-common.js";

/** Solana method memberships for each {@link SolanaRequestCategory}. */
export const SOLANA_CATEGORY_METHODS: Readonly<Record<SolanaRequestCategory, readonly string[]>> = {
  state: [
    "getAccountInfo",
    "getBalance",
    "getMultipleAccounts",
    "getProgramAccounts",
    "getTokenAccountBalance",
    "getTokenAccountsByDelegate",
    "getTokenAccountsByOwner",
    "getTokenLargestAccounts",
    "getTokenSupply",
    "getSupply",
    "getLargestAccounts",
    "getMinimumBalanceForRentExemption",
    "getStakeMinimumDelegation",
    "getVoteAccounts",
    "getLeaderSchedule",
    "getInflationGovernor",
    "getInflationRate",
    "getInflationReward",
  ],
  blocks: [
    "getSlot",
    "getBlockHeight",
    "getBlock",
    "getBlocks",
    "getBlocksWithLimit",
    "getBlockTime",
    "getBlockCommitment",
    "getBlockProduction",
    "getFirstAvailableBlock",
    "getEpochInfo",
    "getEpochSchedule",
    "getLatestBlockhash",
    "isBlockhashValid",
    "getSlotLeader",
    "getSlotLeaders",
  ],
  transactions: [
    "getTransaction",
    "getTransactionCount",
    "getSignaturesForAddress",
    "getSignatureStatuses",
    "getRecentPrioritizationFees",
    "getFeeForMessage",
    "simulateTransaction",
  ],
  writes: ["sendTransaction", "requestAirdrop"],
  meta: ["getGenesisHash", "getVersion", "getHealth", "getIdentity", "getClusterNodes", "minimumLedgerSlot"],
};

let solanaMethodMap: ReadonlyMap<string, SolanaRequestCategory> | undefined;

function getSolanaMethodMap(): ReadonlyMap<string, SolanaRequestCategory> {
  return (solanaMethodMap ??= new Map(
    Object.entries(SOLANA_CATEGORY_METHODS).flatMap(([category, methods]) =>
      methods.map((method) => [method, category as SolanaRequestCategory] as const),
    ),
  ));
}

export function categorizeSolanaMethod(method: string): RequestCategory | undefined {
  return getSolanaMethodMap().get(method);
}

/** Tree-shakeable Solana-only scope compiler. */
export function compileSolanaRequestScope(
  scope: RequestScope | undefined,
  identityMethod?: string,
): ((method: string) => boolean) | undefined {
  return compileWithCategorizer(scope, categorizeSolanaMethod, identityMethod);
}

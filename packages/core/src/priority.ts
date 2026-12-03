/**
 * Dynamic connector priority and endpoint tier/transport weighting.
 *
 * Applications can adjust routing priority at runtime (e.g. `"normal"` or `"low"` while passively
 * polling with no open position, `"high"` while actively trading) or per request. Priority applies
 * soft score multipliers to keyed and WebSocket endpoints so latency, lag, budgets, and circuit
 * breakers still drive failover cleanly whenever a preferred endpoint degrades.
 * @module
 */

/** Runtime routing priority for a pool, multi-chain connector, or single request. */
export type RpcPriority = "low" | "normal" | "high";

/** Whether an endpoint is a public/free RPC or an authenticated/keyed provider. */
export type EndpointTier = "free" | "keyed";

/** Wire transport kind of an endpoint. */
export type EndpointTransport = "http" | "websocket";

/** Weight multipliers applied at one priority level. Higher values divide the score further (more preferred). */
export interface PriorityWeightMultipliers {
  /** Multiplier applied to free endpoints (`tier: "free"`). */
  readonly free?: number | undefined;
  /** Multiplier applied to keyed endpoints (`tier: "keyed"`). */
  readonly keyed?: number | undefined;
  /** Extra multiplier applied to WebSocket endpoints (`transport: "websocket"`). */
  readonly websocket?: number | undefined;
}

/** Optional per-priority overrides for {@link DEFAULT_PRIORITY_MULTIPLIERS}. */
export type PriorityMultipliers = Partial<Record<RpcPriority, PriorityWeightMultipliers>>;

/** Resolved, validated multiplier table for all three priority levels. */
export type ResolvedPriorityMultipliers = Readonly<
  Record<RpcPriority, Readonly<Required<PriorityWeightMultipliers>>>
>;

/**
 * Default soft-priority weight multipliers.
 *
 * - `"low"`: biases toward free RPCs to conserve keyed quota during passive polling.
 * - `"normal"`: neutral (`1x` everywhere), preserving configured endpoint weights and default P2C balance.
 * - `"high"`: boosts keyed endpoints (`2x`) and WebSockets (`1.5x`, compounding to `3x` for keyed WSS)
 *   for latency-sensitive active trading while retaining automatic failover to healthy free endpoints.
 */
export const DEFAULT_PRIORITY_MULTIPLIERS: ResolvedPriorityMultipliers = {
  low: { free: 1.5, keyed: 0.5, websocket: 1 },
  normal: { free: 1, keyed: 1, websocket: 1 },
  high: { free: 1, keyed: 2, websocket: 1.5 },
};

const VALID_PRIORITIES: readonly RpcPriority[] = ["low", "normal", "high"];
const VALID_TIERS: readonly EndpointTier[] = ["free", "keyed"];
const VALID_TRANSPORTS: readonly EndpointTransport[] = ["http", "websocket"];

/** Validate a runtime priority value. */
export function validatePriority(value: unknown, where = "smart-rpc priority"): RpcPriority {
  if (typeof value === "string" && (VALID_PRIORITIES as readonly string[]).includes(value)) {
    return value as RpcPriority;
  }
  throw new Error(`${where} must be "low", "normal", or "high", got ${String(value)}.`);
}

/** Validate an endpoint tier value. */
export function validateEndpointTier(value: unknown, where = "smart-rpc endpoint.tier"): EndpointTier {
  if (typeof value === "string" && (VALID_TIERS as readonly string[]).includes(value)) {
    return value as EndpointTier;
  }
  throw new Error(`${where} must be "free" or "keyed", got ${String(value)}.`);
}

/** Validate an endpoint transport value. */
export function validateEndpointTransport(value: unknown, where = "smart-rpc endpoint.transport"): EndpointTransport {
  if (typeof value === "string" && (VALID_TRANSPORTS as readonly string[]).includes(value)) {
    return value as EndpointTransport;
  }
  throw new Error(`${where} must be "http" or "websocket", got ${String(value)}.`);
}

/** Infer whether an endpoint URL uses WebSocket (`ws:` / `wss:`) or HTTP. */
export function inferEndpointTransport(url: string): EndpointTransport {
  return /^wss?:\/\//i.test(url) ? "websocket" : "http";
}

/** Validate and merge optional per-priority multiplier overrides over {@link DEFAULT_PRIORITY_MULTIPLIERS}. */
export function resolvePriorityMultipliers(overrides?: PriorityMultipliers): ResolvedPriorityMultipliers {
  if (!overrides) return DEFAULT_PRIORITY_MULTIPLIERS;
  const resolveLevel = (level: RpcPriority): Readonly<Required<PriorityWeightMultipliers>> => {
    const base = DEFAULT_PRIORITY_MULTIPLIERS[level];
    const custom = overrides[level];
    if (!custom) return base;
    return {
      free: positiveMultiplier(custom.free, base.free, `smart-rpc priorityMultipliers.${level}.free`),
      keyed: positiveMultiplier(custom.keyed, base.keyed, `smart-rpc priorityMultipliers.${level}.keyed`),
      websocket: positiveMultiplier(custom.websocket, base.websocket, `smart-rpc priorityMultipliers.${level}.websocket`),
    };
  };
  return {
    low: resolveLevel("low"),
    normal: resolveLevel("normal"),
    high: resolveLevel("high"),
  };
}

/** Compute the effective priority weight multiplier for an endpoint. */
export function priorityMultiplier(
  priority: RpcPriority,
  tier: EndpointTier,
  transport: EndpointTransport,
  table: ResolvedPriorityMultipliers = DEFAULT_PRIORITY_MULTIPLIERS,
): number {
  const row = table[priority];
  const tierFactor = tier === "keyed" ? row.keyed : row.free;
  const transportFactor = transport === "websocket" ? row.websocket : 1;
  return tierFactor * transportFactor;
}

function positiveMultiplier(value: number | undefined, fallback: number, where: string): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${where} must be a finite number above 0, got ${String(value)}.`);
  }
  return value;
}

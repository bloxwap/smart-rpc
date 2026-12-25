/**
 * Multi-chain keyed provider expansion, redaction, and weighting.
 *
 * Applications pass their own API keys or domain-restricted client IDs at runtime; no credentials
 * are ever stored in this library. Each configured provider automatically expands across every
 * supported CAIP-2 chain transport, assigns redacted display labels/URLs so keys never leak into
 * events or snapshots, and applies fixed keyed weights ahead of public fallback registries.
 * @module
 */

import type { BudgetConfig } from "./budget.js";
import {
  inferEndpointTransport,
  validateEndpointTier,
  type EndpointTier,
  type EndpointTransport,
} from "./priority.js";
import { validateRequestScope, type RequestScope } from "./scope-common.js";

/** Default routing weight for keyed endpoints relative to public fallbacks (weight 1). */
export const DEFAULT_KEYED_WEIGHT = 2;

/** Default weighting mode for keyed endpoints: stay preferred over public priors after warmup. */
export const DEFAULT_KEYED_WEIGHTING = "fixed" as const;

/** Structural capability flags shared with EVM transports without importing chain packages. */
export interface ProviderEndpointCapabilities {
  readonly archive?: boolean | undefined;
  readonly blockTags?: readonly ("latest" | "pending" | "safe" | "finalized" | "earliest")[] | undefined;
  readonly debug?: boolean | undefined;
  readonly trace?: boolean | undefined;
  readonly subscriptions?: boolean | undefined;
  readonly pinning?: boolean | undefined;
  readonly batch?: boolean | undefined;
  readonly maxBatchSize?: number | undefined;
  readonly maxLogBlockRange?: number | undefined;
  readonly maxLogTopics?: number | undefined;
}

/** Per-provider key configuration. */
export interface ProviderKeyConfig {
  /** API key or domain-restricted public client ID. Blank strings are treated as unset. */
  readonly key: string;
  /** Routing weight above 0. Default: provider default or {@link DEFAULT_KEYED_WEIGHT}. */
  readonly weight?: number | undefined;
  /** Keep weight fixed or fade it as a prior. Default: providers `weighting` (`"fixed"`). */
  readonly weighting?: "fixed" | "prior" | undefined;
  /** Sustained requests/second budget override for each chain endpoint. */
  readonly rps?: number | undefined;
  /** Burst size override for each chain endpoint. */
  readonly burst?: number | undefined;
  /** Account-wide budget shared by endpoints belonging to this provider group. */
  readonly providerBudget?: BudgetConfig | undefined;
  /**
   * Share `providerBudget` across chains inside a `PoolShareScope` instead of scoping it per chain.
   * Defaults to `true` when `providerBudget` is set.
   */
  readonly crossChainBudget?: boolean | undefined;
  /** Extra HTTP headers merged onto upstream requests. */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  /** Optional CAIP-2 chain allowlist (e.g. `["eip155:999", "eip155:1"]`). */
  readonly chains?: readonly string[] | undefined;
  /** Restrict which request categories or exact methods route to this provider. */
  readonly scope?: RequestScope | undefined;
}

export type ProviderKeyInput = string | ProviderKeyConfig;

/** URL resolution output for one provider on one CAIP-2 chain. */
export interface ProviderResolvedUrl {
  readonly url: string;
  /** Redacted display URL safe for events, snapshots, and errors. */
  readonly publicUrl: string;
  /** Optional provider authentication headers (e.g. `TRON-PRO-API-KEY`). */
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly unsupportedMethods?: readonly string[] | undefined;
  readonly capabilities?: ProviderEndpointCapabilities | undefined;
}

/** Blueprint for a multi-chain keyed RPC provider. Pass custom entries via `definitions`. */
export interface ProviderDefinition {
  readonly name: string;
  /** Resolve a CAIP-2 chain id and key into an endpoint, or undefined when unsupported. */
  readonly resolve: (chainId: string, key: string) => ProviderResolvedUrl | undefined;
  readonly defaultWeight?: number | undefined;
  readonly defaultRps?: number | undefined;
  readonly defaultBurst?: number | undefined;
}

/** Per-chain provisioned endpoint (e.g. Chainstack, QuickNode, or a dedicated node). */
export interface CustomProviderEndpoint {
  readonly url: string;
  /** Redacted display URL for events, snapshots, and errors. Default: origin of `url`. */
  readonly publicUrl?: string | undefined;
  /** Public runtime label. Default: `custom:<chainId>:<index>`. */
  readonly label?: string | undefined;
  readonly weight?: number | undefined;
  readonly weighting?: "fixed" | "prior" | undefined;
  /** Endpoint tier for dynamic priority weighting. Default: `"keyed"`. */
  readonly tier?: EndpointTier | undefined;
  readonly rps?: number | undefined;
  readonly burst?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly providerGroup?: string | undefined;
  readonly providerBudget?: BudgetConfig | undefined;
  readonly crossChainBudget?: boolean | undefined;
  readonly unsupportedMethods?: readonly string[] | undefined;
  readonly capabilities?: ProviderEndpointCapabilities | undefined;
  /** Restrict which request categories or exact methods route to this endpoint. */
  readonly scope?: RequestScope | undefined;
}

/** Resolved keyed endpoint ready to be merged into a transport pool. */
export interface ProviderEndpoint {
  readonly provider: string;
  readonly id: string;
  readonly url: string;
  /** Redacted display URL safe for events, snapshots, and errors. */
  readonly publicUrl: string;
  readonly weight: number;
  readonly weighting: "fixed" | "prior";
  readonly tier: EndpointTier;
  readonly transport: EndpointTransport;
  readonly rps?: number | undefined;
  readonly burst?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly providerGroup?: string | undefined;
  readonly providerBudget?: BudgetConfig | undefined;
  readonly crossChainBudget?: boolean | undefined;
  readonly unsupportedMethods?: readonly string[] | undefined;
  readonly capabilities?: ProviderEndpointCapabilities | undefined;
  readonly scope?: RequestScope | undefined;
}

export interface ProvidersOptions {
  /** Alchemy API key (expands across supported EVM chains, Solana, Tron, Bitcoin, and TON). */
  readonly alchemy?: ProviderKeyInput | undefined;
  /** dRPC API key (expands across supported EVM chains, Solana, Tron, Bitcoin, TON, and XRPL). */
  readonly drpc?: ProviderKeyInput | undefined;
  /** Dwellir API key (expands across supported EVM chains, Solana, Tron, and Bitcoin). */
  readonly dwellir?: ProviderKeyInput | undefined;
  /** thirdweb client ID (domain-restricted public key; expands to any `eip155:<chainId>`). */
  readonly thirdweb?: ProviderKeyInput | undefined;
  /** OnFinality API key (expands across supported EVM chains). */
  readonly onfinality?: ProviderKeyInput | undefined;
  /** TronGrid Pro API key (`TRON-PRO-API-KEY` header; expands across Tron mainnet, Shasta, and Nile). */
  readonly trongrid?: ProviderKeyInput | undefined;
  /** Additional multi-chain provider definitions to extend the built-in catalog. */
  readonly definitions?: readonly ProviderDefinition[] | undefined;
  /** Keys for additional or overridden providers by definition `name`. */
  readonly keys?: Readonly<Record<string, ProviderKeyInput | undefined>> | undefined;
  /** Per-chain provisioned endpoints keyed by CAIP-2 chain id (e.g. Chainstack, QuickNode). */
  readonly custom?: Readonly<Record<string, readonly CustomProviderEndpoint[]>> | undefined;
  /** Default routing weight for keyed endpoints. Default: {@link DEFAULT_KEYED_WEIGHT}. */
  readonly weight?: number | undefined;
  /** Default weighting mode for keyed endpoints. Default: `"fixed"`. */
  readonly weighting?: "fixed" | "prior" | undefined;
  /**
   * Append built-in public defaults behind keyed endpoints as fallback.
   * Set `false` to route exclusively to keyed endpoints on chains they cover. Default: `true`.
   */
  readonly includePublicDefaults?: boolean | undefined;
  /** Default request scope applied to every provider in this bundle unless overridden per provider. */
  readonly scope?: RequestScope | undefined;
}

/** Multi-chain keyed provider resolver passed to any supported chain transport. */
export interface RpcProviders {
  readonly includePublicDefaults: boolean;
  /** Active configured provider names (never contains raw keys). */
  readonly configuredProviders: readonly string[];
  /** Keyed endpoints for `chainId` (CAIP-2), ordered by descending weight. */
  endpointsFor(chainId: string): readonly ProviderEndpoint[];
  /** True when at least one keyed endpoint is configured for `chainId`. */
  supports(chainId: string): boolean;
}

const DRPC_FILTER_METHODS: readonly string[] = [
  "eth_newFilter",
  "eth_newBlockFilter",
  "eth_newPendingTransactionFilter",
  "eth_getFilterChanges",
  "eth_getFilterLogs",
  "eth_uninstallFilter",
];

const HYPEREVM_EXTENSION_METHODS: readonly string[] = [
  "eth_bigBlockGasPrice",
  "eth_usingBigBlocks",
  "eth_getSystemTxsByBlockHash",
  "eth_getSystemTxsByBlockNumber",
];

function stringMap(entries: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  return new Map(Object.entries(entries));
}

const ALCHEMY_SLUGS: ReadonlyMap<string, string> = /* @__PURE__ */ stringMap({
  "eip155:1": "eth-mainnet",
  "eip155:10": "opt-mainnet",
  "eip155:25": "cronos-mainnet",
  "eip155:56": "bnb-mainnet",
  "eip155:100": "gnosis-mainnet",
  "eip155:130": "unichain-mainnet",
  "eip155:137": "polygon-mainnet",
  "eip155:143": "monad-mainnet",
  "eip155:146": "sonic-mainnet",
  "eip155:204": "opbnb-mainnet",
  "eip155:288": "boba-mainnet",
  "eip155:324": "zksync-mainnet",
  "eip155:360": "shape-mainnet",
  "eip155:480": "worldchain-mainnet",
  "eip155:747": "flow-mainnet",
  "eip155:988": "stable-mainnet",
  "eip155:998": "hyperliquid-testnet",
  "eip155:999": "hyperliquid-mainnet",
  "eip155:1088": "metis-mainnet",
  "eip155:1868": "soneium-mainnet",
  "eip155:2020": "ronin-mainnet",
  "eip155:2818": "morph-mainnet",
  "eip155:4217": "tempo-mainnet",
  "eip155:4326": "megaeth-mainnet",
  "eip155:5000": "mantle-mainnet",
  "eip155:8453": "base-mainnet",
  "eip155:33139": "apechain-mainnet",
  "eip155:34443": "mode-mainnet",
  "eip155:42018": "mythos-mainnet",
  "eip155:42161": "arb-mainnet",
  "eip155:42220": "celo-mainnet",
  "eip155:43114": "avax-mainnet",
  "eip155:48900": "zircuit-mainnet",
  "eip155:57073": "ink-mainnet",
  "eip155:59144": "linea-mainnet",
  "eip155:60808": "bob-mainnet",
  "eip155:80094": "berachain-mainnet",
  "eip155:97477": "doma-mainnet",
  "eip155:98866": "plume-mainnet",
  "eip155:99901": "elysium-mainnet",
  "eip155:534352": "scroll-mainnet",
  "eip155:685689": "gensyn-mainnet",
  "eip155:747474": "katana-mainnet",
  "eip155:7777777": "zora-mainnet",
  "eip155:11142220": "celo-sepolia",
  "solana:mainnet": "solana-mainnet",
  "solana:devnet": "solana-devnet",
  "tron:mainnet": "tron-mainnet",
  "tron:0x2b6653dc": "tron-mainnet",
  "bip122:000000000019d6689c085ae165831e93": "bitcoin-mainnet",
  "bitcoin:mainnet": "bitcoin-mainnet",
  "ton:mainnet": "ton-mainnet",
  "ton:-239": "ton-mainnet",
});

const DRPC_SLUGS: ReadonlyMap<string, string> = /* @__PURE__ */ stringMap({
  "eip155:1": "ethereum",
  "eip155:10": "optimism",
  "eip155:14": "flare",
  "eip155:25": "cronos",
  "eip155:56": "bsc",
  "eip155:100": "gnosis",
  "eip155:130": "unichain",
  "eip155:137": "polygon",
  "eip155:146": "sonic",
  "eip155:169": "manta-pacific",
  "eip155:196": "xlayer",
  "eip155:204": "opbnb",
  "eip155:288": "boba-eth",
  "eip155:324": "zksync",
  "eip155:480": "worldchain",
  "eip155:988": "stable",
  "eip155:998": "hyperliquid-testnet",
  "eip155:999": "hyperliquid",
  "eip155:1088": "metis",
  "eip155:1868": "soneium",
  "eip155:2020": "ronin",
  "eip155:2818": "morph",
  "eip155:4217": "tempo",
  "eip155:4326": "megaeth",
  "eip155:5000": "mantle",
  "eip155:8453": "base",
  "eip155:33139": "apechain",
  "eip155:34443": "mode",
  "eip155:42161": "arbitrum",
  "eip155:42220": "celo",
  "eip155:42793": "etherlink",
  "eip155:43114": "avalanche",
  "eip155:48900": "zircuit",
  "eip155:57073": "ink",
  "eip155:59144": "linea",
  "eip155:60808": "bob",
  "eip155:80094": "berachain",
  "eip155:97477": "doma",
  "eip155:98866": "plume",
  "eip155:99901": "elysium",
  "eip155:534352": "scroll",
  "eip155:747474": "katana",
  "eip155:7777777": "zora",
  "eip155:11142220": "celo-sepolia",
  "solana:mainnet": "solana",
  "solana:devnet": "solana-devnet",
  "tron:mainnet": "tron",
  "tron:0x2b6653dc": "tron",
  "tron:shasta": "tron-shasta",
  "tron:0x94a9059e": "tron-shasta",
  "tron:nile": "tron-nile",
  "tron:0xcd8690dc": "tron-nile",
  "bip122:000000000019d6689c085ae165831e93": "bitcoin",
  "bitcoin:mainnet": "bitcoin",
  "bip122:000000000933ea01ad0ee984209779ba": "bitcoin-testnet",
  "bitcoin:testnet": "bitcoin-testnet",
  "ton:mainnet": "ton",
  "ton:-239": "ton",
  "ton:testnet": "ton-testnet",
  "ton:-3": "ton-testnet",
  "xrpl:0": "xrpl",
  "xrpl:mainnet": "xrpl",
});

const DWELLIR_SLUGS: ReadonlyMap<string, string> = /* @__PURE__ */ stringMap({
  "eip155:1": "ethereum-mainnet",
  "eip155:10": "optimism-mainnet",
  "eip155:25": "cronos-mainnet-archive",
  "eip155:56": "bsc-mainnet",
  "eip155:130": "unichain-mainnet",
  "eip155:137": "polygon-mainnet",
  "eip155:146": "sonic-mainnet-archive",
  "eip155:169": "manta-pacific-archive",
  "eip155:288": "boba-mainnet",
  "eip155:324": "zksync-era-mainnet-full",
  "eip155:480": "worldchain-mainnet",
  "eip155:988": "stable-mainnet",
  "eip155:998": "hyperliquid-testnet-evm",
  "eip155:999": "hyperliquid-mainnet-evm",
  "eip155:2020": "ronin-mainnet",
  "eip155:4217": "tempo-mainnet",
  "eip155:4326": "megaeth-mainnet",
  "eip155:5000": "mantle-mainnet",
  "eip155:8453": "base-mainnet",
  "eip155:42161": "arbitrum-mainnet",
  "eip155:43114": "avalanche-mainnet",
  "eip155:59144": "linea-mainnet-archive",
  "eip155:80094": "berachain-mainnet",
  "eip155:99901": "elysium-mainnet-archive",
  "eip155:534352": "scroll-mainnet",
  "eip155:7777777": "zora-mainnet",
  "solana:mainnet": "solana-mainnet",
  "tron:mainnet": "tron-mainnet",
  "tron:0x2b6653dc": "tron-mainnet",
  "bip122:000000000019d6689c085ae165831e93": "bitcoin-mainnet",
  "bitcoin:mainnet": "bitcoin-mainnet",
});

const ONFINALITY_PATHS: ReadonlyMap<string, string> = /* @__PURE__ */ stringMap({
  "eip155:1": "https://eth.api.onfinality.io/rpc",
  "eip155:10": "https://optimism.api.onfinality.io/rpc",
  "eip155:56": "https://bsc.api.onfinality.io/rpc",
  "eip155:130": "https://unichain.api.onfinality.io/rpc",
  "eip155:137": "https://polygon.api.onfinality.io/rpc",
  "eip155:146": "https://sonic.api.onfinality.io/rpc",
  "eip155:324": "https://zksync.api.onfinality.io/rpc",
  "eip155:999": "https://hyperliquid.api.onfinality.io/evm",
  "eip155:1088": "https://metis.api.onfinality.io/rpc",
  "eip155:8453": "https://base.api.onfinality.io/rpc",
  "eip155:42161": "https://arbitrum.api.onfinality.io/rpc",
  "eip155:43114": "https://avalanche.api.onfinality.io/rpc",
  "eip155:534352": "https://scroll.api.onfinality.io/rpc",
});

const TRONGRID_PATHS: ReadonlyMap<string, string> = /* @__PURE__ */ stringMap({
  "tron:mainnet": "https://api.trongrid.io",
  "tron:0x2b6653dc": "https://api.trongrid.io",
  "tron:shasta": "https://api.shasta.trongrid.io",
  "tron:0x94a9059e": "https://api.shasta.trongrid.io",
  "tron:nile": "https://nile.trongrid.io",
  "tron:0xcd8690dc": "https://nile.trongrid.io",
});

/** Built-in multi-chain keyed provider definitions. */
export const BUILTIN_PROVIDERS: readonly ProviderDefinition[] = [
  {
    name: "alchemy",
    defaultRps: 12,
    defaultBurst: 20,
    resolve(chainId, key) {
      const slug = ALCHEMY_SLUGS.get(chainId);
      if (!slug) return undefined;
      return {
        url: `https://${slug}.g.alchemy.com/v2/${encodeURIComponent(key)}`,
        publicUrl: `https://${slug}.g.alchemy.com/v2/[redacted]`,
        capabilities: { batch: true },
      };
    },
  },
  {
    name: "drpc",
    defaultRps: 20,
    defaultBurst: 30,
    resolve(chainId, key) {
      const slug = DRPC_SLUGS.get(chainId);
      if (!slug) return undefined;
      const unsupportedMethods = chainId === "eip155:999"
        ? [...DRPC_FILTER_METHODS, ...HYPEREVM_EXTENSION_METHODS]
        : chainId.startsWith("eip155:")
          ? DRPC_FILTER_METHODS
          : undefined;
      return {
        url: `https://lb.drpc.org/ogrpc?network=${slug}&dkey=${encodeURIComponent(key)}`,
        publicUrl: `https://lb.drpc.org/ogrpc?network=${slug}`,
        unsupportedMethods,
        capabilities: { batch: true },
      };
    },
  },
  {
    name: "dwellir",
    defaultRps: 15,
    defaultBurst: 20,
    resolve(chainId, key) {
      const slug = DWELLIR_SLUGS.get(chainId);
      if (!slug) return undefined;
      return {
        url: `https://api-${slug}.n.dwellir.com/${encodeURIComponent(key)}`,
        publicUrl: `https://api-${slug}.n.dwellir.com/[redacted]`,
        capabilities: { batch: true },
      };
    },
  },
  {
    name: "thirdweb",
    defaultRps: 10,
    defaultBurst: 20,
    resolve(chainId, key) {
      const match = /^eip155:(\d+)$/.exec(chainId);
      if (!match) return undefined;
      const numeric = match[1];
      return {
        url: `https://${numeric}.rpc.thirdweb.com/${encodeURIComponent(key)}`,
        publicUrl: `https://${numeric}.rpc.thirdweb.com/[redacted]`,
        capabilities: { batch: true },
      };
    },
  },
  {
    name: "onfinality",
    defaultRps: 10,
    defaultBurst: 15,
    resolve(chainId, key) {
      const base = ONFINALITY_PATHS.get(chainId);
      if (!base) return undefined;
      return {
        url: `${base}?apikey=${encodeURIComponent(key)}`,
        publicUrl: base,
        capabilities: { batch: true },
      };
    },
  },
  {
    name: "trongrid",
    defaultRps: 15,
    defaultBurst: 30,
    resolve(chainId, key) {
      const base = TRONGRID_PATHS.get(chainId);
      if (!base) return undefined;
      return {
        url: base,
        publicUrl: base,
        headers: { "TRON-PRO-API-KEY": key },
      };
    },
  },
];

interface ActiveProvider {
  readonly definition: ProviderDefinition;
  readonly config: ProviderKeyConfig;
  readonly chains: ReadonlySet<string> | undefined;
}

/**
 * Create a multi-chain keyed provider bundle from runtime API keys / client IDs.
 *
 * Pass the returned object to any transport (`hyperevm({ providers })`, `ethereum({ providers })`,
 * `base({ providers })`, `solana({ providers })`, etc.). Each transport resolves only the providers
 * that support its chain and prepends them ahead of public defaults in descending weight order.
 */
export function createProviders(options: ProvidersOptions = {}): RpcProviders {
  if (typeof options !== "object" || options === null) {
    throw new Error("createProviders() options must be an object.");
  }
  const defaultWeight = options.weight ?? DEFAULT_KEYED_WEIGHT;
  assertWeight(defaultWeight, "createProviders().weight");
  const defaultWeighting = options.weighting ?? DEFAULT_KEYED_WEIGHTING;
  assertWeighting(defaultWeighting, "createProviders().weighting");
  validateRequestScope(options.scope, "createProviders().scope");
  const includePublicDefaults = options.includePublicDefaults ?? true;

  const definitions = new Map<string, ProviderDefinition>();
  for (const def of BUILTIN_PROVIDERS) definitions.set(def.name, def);
  const customNames = new Set<string>();
  for (const def of options.definitions ?? []) {
    if (def.name.trim() === "") throw new Error("createProviders() definition name must not be empty.");
    if (customNames.has(def.name)) throw new Error(`createProviders() duplicate definition "${def.name}".`);
    customNames.add(def.name);
    definitions.set(def.name, def);
  }

  const keyEntries: [string, ProviderKeyInput | undefined][] = [
    ["alchemy", options.alchemy],
    ["drpc", options.drpc],
    ["dwellir", options.dwellir],
    ["thirdweb", options.thirdweb],
    ["onfinality", options.onfinality],
    ["trongrid", options.trongrid],
    ...Object.entries(options.keys ?? {}),
  ];

  const activeByName = new Map<string, ActiveProvider>();
  for (const [name, raw] of keyEntries) {
    if (raw === undefined) continue;
    const definition = definitions.get(name);
    if (!definition) throw new Error(`createProviders() unknown provider "${name}". Register it in definitions.`);
    const config = normalizeKeyInput(raw, name);
    if (!config) continue;
    if (config.weight !== undefined) assertWeight(config.weight, `createProviders().${name}.weight`);
    if (config.weighting !== undefined) assertWeighting(config.weighting, `createProviders().${name}.weighting`);
    validateRequestScope(config.scope, `createProviders().${name}.scope`);
    activeByName.set(name, {
      definition,
      config,
      chains: config.chains ? new Set(config.chains) : undefined,
    });
  }

  const customByChain = new Map<string, readonly ProviderEndpoint[]>();
  for (const [chainId, entries] of Object.entries(options.custom ?? {})) {
    const resolved: ProviderEndpoint[] = entries.map((entry, index) => {
      const parsed = parseUrl(entry.url, `createProviders().custom["${chainId}"][${index}].url`);
      const weight = entry.weight ?? defaultWeight;
      assertWeight(weight, `createProviders().custom["${chainId}"][${index}].weight`);
      const weighting = entry.weighting ?? defaultWeighting;
      assertWeighting(weighting, `createProviders().custom["${chainId}"][${index}].weighting`);
      const tier = entry.tier === undefined
        ? "keyed"
        : validateEndpointTier(entry.tier, `createProviders().custom["${chainId}"][${index}].tier`);
      validateRequestScope(entry.scope, `createProviders().custom["${chainId}"][${index}].scope`);
      return {
        provider: "custom",
        id: entry.label ?? `custom:${chainId}:${index + 1}`,
        url: entry.url,
        publicUrl: entry.publicUrl ?? parsed.origin,
        weight,
        weighting,
        tier,
        transport: inferEndpointTransport(entry.url),
        rps: entry.rps,
        burst: entry.burst,
        headers: entry.headers,
        providerGroup: entry.providerGroup,
        providerBudget: entry.providerBudget,
        crossChainBudget: entry.crossChainBudget,
        unsupportedMethods: entry.unsupportedMethods,
        capabilities: entry.capabilities,
        scope: entry.scope ?? options.scope,
      };
    });
    if (resolved.length > 0) customByChain.set(chainId, resolved);
  }

  const active = [...activeByName.values()];
  const configuredProviders = [
    ...active.map((entry) => entry.definition.name),
    ...(customByChain.size > 0 ? ["custom"] : []),
  ];

  const resolveChain = (chainId: string): readonly ProviderEndpoint[] => {
    const list: ProviderEndpoint[] = [];
    for (const { definition, config, chains } of active) {
      if (chains && !chains.has(chainId)) continue;
      const target = definition.resolve(chainId, config.key);
      if (!target) continue;
      const weight = config.weight ?? definition.defaultWeight ?? defaultWeight;
      const weighting = config.weighting ?? defaultWeighting;
      list.push({
        provider: definition.name,
        id: `${definition.name}:${chainId}`,
        url: target.url,
        publicUrl: target.publicUrl,
        weight,
        weighting,
        tier: "keyed",
        transport: inferEndpointTransport(target.url),
        rps: config.rps ?? definition.defaultRps,
        burst: config.burst ?? (config.rps === undefined ? definition.defaultBurst : undefined),
        headers: target.headers
          ? { ...target.headers, ...config.headers }
          : config.headers,
        providerGroup: config.providerBudget ? `provider:${definition.name}` : undefined,
        providerBudget: config.providerBudget,
        crossChainBudget: config.providerBudget ? (config.crossChainBudget ?? true) : undefined,
        unsupportedMethods: target.unsupportedMethods,
        capabilities: target.capabilities,
        scope: config.scope ?? options.scope,
      });
    }
    const custom = customByChain.get(chainId);
    if (custom) list.push(...custom);
    return list
      .map((endpoint, index) => ({ endpoint, index }))
      .sort((left, right) => right.endpoint.weight - left.endpoint.weight || left.index - right.index)
      .map(({ endpoint }) => endpoint);
  };

  return {
    includePublicDefaults,
    configuredProviders,
    endpointsFor: resolveChain,
    supports: (chainId: string): boolean => resolveChain(chainId).length > 0,
  };
}

function normalizeKeyInput(input: ProviderKeyInput, name: string): ProviderKeyConfig | undefined {
  const config = typeof input === "string" ? { key: input } : input;
  if (typeof config !== "object" || config === null || typeof config.key !== "string") {
    throw new Error(`createProviders().${name}.key must be a string.`);
  }
  const trimmed = config.key.trim();
  if (trimmed === "") return undefined;
  if (trimmed !== config.key) throw new Error(`createProviders().${name}.key must not have leading or trailing whitespace.`);
  try {
    encodeURIComponent(config.key);
  } catch {
    throw new Error(`createProviders().${name}.key must be a valid UTF-16 string without lone surrogates.`);
  }
  return config;
}

function assertWeight(weight: number, label: string): void {
  if (!(Number.isFinite(weight) && weight > 0)) {
    throw new Error(`${label} must be a finite number above 0.`);
  }
}

function assertWeighting(weighting: string, label: string): void {
  if (weighting !== "fixed" && weighting !== "prior") {
    throw new Error(`${label} must be "fixed" or "prior".`);
  }
}

function parseUrl(value: string, label: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${label} must be a valid URL.`);
  }
}

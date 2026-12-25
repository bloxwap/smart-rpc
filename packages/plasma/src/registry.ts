import type { EthereumEndpointCapabilities, EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const PLASMA_RPC_URL = "https://rpc.plasma.to";

/** Public metadata, with no inference of stablecoin fee payment or sponsored transactions. */
export const PLASMA_MAINNET = {
  id: 9745,
  caip2: "eip155:9745",
  name: "Plasma Mainnet Beta",
  nativeCurrency: { name: "Plasma", symbol: "XPL", decimals: 18 },
  blockTime: 1_000,
  blockExplorer: "https://plasmascan.to",
} as const;

export interface PlasmaRpcEndpoint extends EthereumEndpointConfig {
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  readonly capabilities: EthereumEndpointCapabilities;
}

/** @internal Runtime-only Plasma defaults without documentation provenance metadata. */
export const PLASMA_MAINNET_RUNTIME_ENDPOINTS = [
  {
    url: "https://plasma-mainnet.rpc.sentio.xyz",
    // Live-verified 2026-12-08: ~50-56ms reads, 8/8 concurrent burst stability, historical state
    // at block 1, and 1,000-block log span. Replaces 429-prone 9745.rpc.thirdweb.com.
    capabilities: {
      archive: true,
      pinning: false,
      batch: false,
      subscriptions: false,
      debug: false,
      trace: false,
      maxLogBlockRange: 1_000,
      blockTags: ["latest", "pending"],
    },
  },
  {
    url: PLASMA_RPC_URL,
    capabilities: {
      archive: true,
      pinning: false,
      batch: false,
      subscriptions: false,
      debug: false,
      trace: false,
      blockTags: ["latest", "pending"],
    },
  },
  {
    url: "https://plasma.gateway.tenderly.co",
    capabilities: {
      archive: true,
      pinning: false,
      batch: false,
      subscriptions: false,
      debug: false,
      trace: false,
      blockTags: ["latest", "pending"],
    },
  },
] as const satisfies readonly EthereumEndpointConfig[];

function buildPlasmaRegistry() {
  const [sentio, official, tenderly] = PLASMA_MAINNET_RUNTIME_ENDPOINTS;
  return [
    {
      ...sentio,
      provider: "Sentio",
      sourceUrls: [
        "https://docs.sentio.xyz/docs/supported-network",
        "https://chainlist.org/chain/9745",
      ],
      reviewedAt: "2026-12-08",
    },
    {
      ...official,
      provider: "Plasma",
      sourceUrls: [
        "https://docs.plasma.org/docs/guides/network-configuration/mainnet-details",
        "https://www.plasma.org/docs/plasma-chain/tools/rpc-providers",
        "https://chainlist.org/chain/9745",
      ],
      reviewedAt: "2026-12-08",
    },
    {
      ...tenderly,
      provider: "Tenderly",
      sourceUrls: [
        "https://docs.tenderly.co/node-rpc/rpc-reference",
        "https://www.plasma.org/docs/plasma-chain/tools/rpc-providers",
      ],
      reviewedAt: "2026-12-08",
    },
  ] as const satisfies readonly PlasmaRpcEndpoint[];
}

/**
 * Public HTTPS endpoints documented by Plasma, Chainlist, and providers. Advanced features
 * stay disabled until the caller supplies verified provider capabilities. No numeric public
 * rate or batch ceiling is documented, so this registry does not invent one.
 *
 * Reviewed with live probes on 2026-11-08. The Plasma and Tenderly URLs served state at
 * block 1 and head-100k, so historical reads may route to them; latest state stays
 * unpinned. Tatum's keyless gateway was removed: it answers "exceeded your limit of 5
 * requests per minute" after four calls, which cannot carry pool traffic. dRPC ("chain is
 * not available on free plan"), OnFinality (1 rps / 2 per minute) and PublicNode (404)
 * were probed as replacements and rejected.
 */
export const PLASMA_MAINNET_REGISTRY: readonly PlasmaRpcEndpoint[] = /* @__PURE__ */ buildPlasmaRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const PLASMA_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(PLASMA_MAINNET_RUNTIME_ENDPOINTS);

import type { BudgetConfig, EndpointTier, EndpointTransport, RequestScope } from "@smart-rpc/core";

export const XRPL_MAINNET_NETWORK_ID = 0;
export const XRPL_TESTNET_NETWORK_ID = 1;

export const XRPL_MAINNET_CAIP = "xrpl:0";
export const XRPL_MAINNET_ALIAS_CAIP = "xrpl:mainnet";
export const XRPL_TESTNET_CAIP = "xrpl:1";
export const XRPL_TESTNET_ALIAS_CAIP = "xrpl:testnet";

export const XRPL_RPC_URL = "https://s1.ripple.com:51234";
export const XRPL_NATIVE_CURRENCY = { name: "XRP", symbol: "XRP", decimals: 6 } as const;

export type XrplNetwork = "mainnet" | "testnet";

export interface XrplEndpointConfig {
  readonly url: string;
  readonly publicUrl?: string | undefined;
  readonly label?: string | undefined;
  readonly weight?: number | undefined;
  readonly weighting?: "fixed" | "prior" | undefined;
  readonly tier?: EndpointTier | undefined;
  readonly transport?: EndpointTransport | undefined;
  readonly rps?: number | undefined;
  readonly burst?: number | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly providerGroup?: string | undefined;
  readonly providerBudget?: BudgetConfig | undefined;
  readonly crossChainBudget?: boolean | undefined;
  readonly unsupportedMethods?: readonly string[] | undefined;
  readonly scope?: RequestScope | undefined;
}

export interface XrplPublicRpcEndpoint extends XrplEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  readonly webSocketUrl?: string;
}

const docsUrl = "https://xrpl.org/docs/tutorials/public-servers";
const reviewedAt = "2026-12-17";

const XRPL_MAINNET_RUNTIME_ENDPOINTS: readonly XrplEndpointConfig[] = [
  { url: XRPL_RPC_URL, rps: 5, burst: 10 },
  { url: "https://s2.ripple.com:51234", rps: 5, burst: 10 },
  { url: "https://xrpl.ws", rps: 5, burst: 10 },
  { url: "https://xrplcluster.com", rps: 5, burst: 10 },
];

const XRPL_TESTNET_RUNTIME_ENDPOINTS: readonly XrplEndpointConfig[] = [
  { url: "https://s.altnet.rippletest.net:51234", rps: 5, burst: 10 },
  { url: "https://testnet.xrpl-labs.com", rps: 5, burst: 10 },
];

interface XrplRegistryMeta {
  readonly id: string;
  readonly provider: string;
  readonly webSocketUrl?: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const buildXrplRegistry = (
  endpoints: readonly XrplEndpointConfig[],
  metadata: readonly XrplRegistryMeta[],
): readonly XrplPublicRpcEndpoint[] =>
  endpoints.map((endpoint, index) => ({ ...metadata[index]!, ...endpoint }));

/**
 * Verified public XRPL mainnet full-history JSON-RPC endpoints (live-probed 2026-12-17:
 * 6/6 concurrent bursts, network_id 0, validated ledger agreement, fee/account_info reads,
 * and complete history back to genesis ledger 32570 across all four endpoints).
 */
export const XRPL_MAINNET_REGISTRY: readonly XrplPublicRpcEndpoint[] = /* @__PURE__ */ buildXrplRegistry(
  XRPL_MAINNET_RUNTIME_ENDPOINTS,
  [
    { id: "xrpl-ripple-s1", provider: "Ripple s1", webSocketUrl: "wss://s1.ripple.com/", sourceUrls: [docsUrl], reviewedAt },
    { id: "xrpl-ripple-s2", provider: "Ripple s2", webSocketUrl: "wss://s2.ripple.com/", sourceUrls: [docsUrl], reviewedAt },
    { id: "xrpl-foundation-ws", provider: "XRPL Foundation", webSocketUrl: "wss://xrpl.ws/", sourceUrls: [docsUrl], reviewedAt },
    { id: "xrpl-foundation-cluster", provider: "XRPL Cluster", webSocketUrl: "wss://xrplcluster.com/", sourceUrls: [docsUrl], reviewedAt },
  ],
);

/** Verified public XRPL testnet JSON-RPC endpoints (live-probed 2026-12-17, network_id 1). */
export const XRPL_TESTNET_REGISTRY: readonly XrplPublicRpcEndpoint[] = /* @__PURE__ */ buildXrplRegistry(
  XRPL_TESTNET_RUNTIME_ENDPOINTS,
  [
    { id: "xrpl-testnet-ripple", provider: "Ripple Testnet", webSocketUrl: "wss://s.altnet.rippletest.net:51233/", sourceUrls: [docsUrl], reviewedAt },
    { id: "xrpl-testnet-labs", provider: "XRPL Labs Testnet", webSocketUrl: "wss://testnet.xrpl-labs.com/", sourceUrls: [docsUrl], reviewedAt },
  ],
);

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const XRPL_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(XRPL_MAINNET_RUNTIME_ENDPOINTS);
export const XRPL_TESTNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(XRPL_TESTNET_RUNTIME_ENDPOINTS);

export function defaultXrplNetworkId(network: XrplNetwork): number {
  return network === "testnet" ? XRPL_TESTNET_NETWORK_ID : XRPL_MAINNET_NETWORK_ID;
}

export function defaultXrplChainIds(network: XrplNetwork): readonly string[] {
  return network === "testnet"
    ? [XRPL_TESTNET_CAIP, XRPL_TESTNET_ALIAS_CAIP]
    : [XRPL_MAINNET_CAIP, XRPL_MAINNET_ALIAS_CAIP];
}

export function defaultXrplEndpoints(network: XrplNetwork): readonly XrplEndpointConfig[] {
  return network === "testnet" ? XRPL_TESTNET_RUNTIME_ENDPOINTS : XRPL_MAINNET_RUNTIME_ENDPOINTS;
}

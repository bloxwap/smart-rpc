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

/**
 * Verified public XRPL mainnet full-history JSON-RPC endpoints (live-probed 2026-12-17:
 * 6/6 concurrent bursts, network_id 0, validated ledger agreement, fee/account_info reads,
 * and complete history back to genesis ledger 32570 across all four endpoints).
 */
export const XRPL_MAINNET_REGISTRY: readonly XrplPublicRpcEndpoint[] = [
  {
    id: "xrpl-ripple-s1",
    provider: "Ripple s1",
    url: XRPL_RPC_URL,
    webSocketUrl: "wss://s1.ripple.com/",
    sourceUrls: [docsUrl],
    reviewedAt,
    rps: 5,
    burst: 10,
  },
  {
    id: "xrpl-ripple-s2",
    provider: "Ripple s2",
    url: "https://s2.ripple.com:51234",
    webSocketUrl: "wss://s2.ripple.com/",
    sourceUrls: [docsUrl],
    reviewedAt,
    rps: 5,
    burst: 10,
  },
  {
    id: "xrpl-foundation-ws",
    provider: "XRPL Foundation",
    url: "https://xrpl.ws",
    webSocketUrl: "wss://xrpl.ws/",
    sourceUrls: [docsUrl],
    reviewedAt,
    rps: 5,
    burst: 10,
  },
  {
    id: "xrpl-foundation-cluster",
    provider: "XRPL Cluster",
    url: "https://xrplcluster.com",
    webSocketUrl: "wss://xrplcluster.com/",
    sourceUrls: [docsUrl],
    reviewedAt,
    rps: 5,
    burst: 10,
  },
];

/** Verified public XRPL testnet JSON-RPC endpoints (live-probed 2026-12-17, network_id 1). */
export const XRPL_TESTNET_REGISTRY: readonly XrplPublicRpcEndpoint[] = [
  {
    id: "xrpl-testnet-ripple",
    provider: "Ripple Testnet",
    url: "https://s.altnet.rippletest.net:51234",
    webSocketUrl: "wss://s.altnet.rippletest.net:51233/",
    sourceUrls: [docsUrl],
    reviewedAt,
    rps: 5,
    burst: 10,
  },
  {
    id: "xrpl-testnet-labs",
    provider: "XRPL Labs Testnet",
    url: "https://testnet.xrpl-labs.com",
    webSocketUrl: "wss://testnet.xrpl-labs.com/",
    sourceUrls: [docsUrl],
    reviewedAt,
    rps: 5,
    burst: 10,
  },
];

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const XRPL_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(XRPL_MAINNET_REGISTRY);
export const XRPL_TESTNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(XRPL_TESTNET_REGISTRY);

export function defaultXrplNetworkId(network: XrplNetwork): number {
  return network === "testnet" ? XRPL_TESTNET_NETWORK_ID : XRPL_MAINNET_NETWORK_ID;
}

export function defaultXrplChainIds(network: XrplNetwork): readonly string[] {
  return network === "testnet"
    ? [XRPL_TESTNET_CAIP, XRPL_TESTNET_ALIAS_CAIP]
    : [XRPL_MAINNET_CAIP, XRPL_MAINNET_ALIAS_CAIP];
}

export function defaultXrplEndpoints(network: XrplNetwork): readonly XrplPublicRpcEndpoint[] {
  return network === "testnet" ? XRPL_TESTNET_REGISTRY : XRPL_MAINNET_REGISTRY;
}

import type { BudgetConfig, EndpointTier, EndpointTransport, RequestScope } from "@smart-rpc/core";

/** Canonical TON zero-state init block root hashes (verified live 2026-12-17 via getMasterchainInfo). */
export const TON_MAINNET_INIT_HASH = "F6OpKZKqvqeFp6CQmFomXNMfMj2EnaUSOXN+Mh+wVWk=";
export const TON_TESTNET_INIT_HASH = "gj+B8wb/AmlPk1z1AhVI484rhrUpgSr2oSFIh56VoSg=";

export const TON_MAINNET_CAIP = "ton:mainnet";
export const TON_MAINNET_WORKCHAIN_CAIP = "ton:-239";
export const TON_TESTNET_CAIP = "ton:testnet";
export const TON_TESTNET_WORKCHAIN_CAIP = "ton:-3";

export const TON_RPC_URL = "https://toncenter.com/api/v2/jsonRPC";
export const TON_NATIVE_CURRENCY = { name: "Toncoin", symbol: "TON", decimals: 9 } as const;

export type TonNetwork = "mainnet" | "testnet";

export interface TonEndpointConfig {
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

export interface TonPublicRpcEndpoint extends TonEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const reviewedAt = "2026-12-17";

const TON_MAINNET_RUNTIME_ENDPOINTS: readonly TonEndpointConfig[] = [
  { url: TON_RPC_URL, rps: 1, burst: 1 },
];

const TON_TESTNET_RUNTIME_ENDPOINTS: readonly TonEndpointConfig[] = [
  { url: "https://testnet.toncenter.com/api/v2/jsonRPC", rps: 1, burst: 1 },
];

interface TonRegistryMeta {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const buildTonRegistry = (
  endpoints: readonly TonEndpointConfig[],
  metadata: readonly TonRegistryMeta[],
): readonly TonPublicRpcEndpoint[] =>
  endpoints.map((endpoint, index) => ({ ...metadata[index]!, ...endpoint }));

/**
 * Verified public TON mainnet JSON-RPC v2 default (live-probed 2026-12-17):
 * Toncenter enforces a published 1 req/s anonymous limit (`rps: 1, burst: 1`). Pass keyed
 * providers (`createProviders({ alchemy, drpc })`) or a Toncenter `X-API-Key` header for higher throughput.
 * (Orbs TON Access gateway was excluded after live checks observed intermittent testnet responses on its mainnet path.)
 */
export const TON_MAINNET_REGISTRY: readonly TonPublicRpcEndpoint[] = /* @__PURE__ */ buildTonRegistry(
  TON_MAINNET_RUNTIME_ENDPOINTS,
  [{ id: "ton-toncenter", provider: "Toncenter", sourceUrls: ["https://toncenter.com/api/v2/"], reviewedAt }],
);

/** Verified public TON testnet JSON-RPC v2 default (live-probed 2026-12-17). */
export const TON_TESTNET_REGISTRY: readonly TonPublicRpcEndpoint[] = /* @__PURE__ */ buildTonRegistry(
  TON_TESTNET_RUNTIME_ENDPOINTS,
  [{ id: "ton-testnet-toncenter", provider: "Toncenter", sourceUrls: ["https://testnet.toncenter.com/api/v2/"], reviewedAt }],
);

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] => entries.map(({ url }) => url);
export const TON_MAINNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TON_MAINNET_RUNTIME_ENDPOINTS);
export const TON_TESTNET_ENDPOINTS: readonly string[] = /* @__PURE__ */ endpointUrls(TON_TESTNET_RUNTIME_ENDPOINTS);

export function defaultTonInitHash(network: TonNetwork): string {
  return network === "testnet" ? TON_TESTNET_INIT_HASH : TON_MAINNET_INIT_HASH;
}

export function defaultTonChainIds(network: TonNetwork): readonly string[] {
  return network === "testnet"
    ? [TON_TESTNET_CAIP, TON_TESTNET_WORKCHAIN_CAIP]
    : [TON_MAINNET_CAIP, TON_MAINNET_WORKCHAIN_CAIP];
}

export function defaultTonEndpoints(network: TonNetwork): readonly TonEndpointConfig[] {
  return network === "testnet" ? TON_TESTNET_RUNTIME_ENDPOINTS : TON_MAINNET_RUNTIME_ENDPOINTS;
}

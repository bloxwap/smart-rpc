import type { EthereumEndpointCapabilities, EthereumEndpointConfig } from "@smart-rpc/ethereum";

export const INK_RPC_URL = "https://rpc-gel.inkonchain.com";
export const INK_SECONDARY_RPC_URL = "https://rpc-qnd.inkonchain.com";
/** A preconfirmation stream, deliberately excluded from RPC pools. */
export const INK_SUBBLOCKS_URL = "wss://subblocks.inkonchain.com/ws";

/** Documented URLs, not a guarantee of subscription or archive service. */
export interface InkPublicEndpoint extends EthereumEndpointConfig {
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
  /** Documented WebSocket URLs; empty when the operator documents none. */
  readonly websocketUrls: readonly string[];
  readonly capabilities: EthereumEndpointCapabilities;
}

const sources = [
  "https://docs.inkonchain.com/general/network-information",
  "https://docs.inkonchain.com/tools/rpc",
] as const;

/** @internal Runtime-only Ink defaults without documentation provenance metadata. */
export const INK_MAINNET_RUNTIME_ENDPOINTS = [
  {
    url: "https://ink.gateway.tenderly.co",
    capabilities: {
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: true,
      maxBatchSize: 10,
      blockTags: ["latest", "pending"],
    },
  },
  {
    url: "https://ink-rpc.publicnode.com",
    capabilities: {
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: true,
      maxBatchSize: 10,
      blockTags: ["latest", "pending"],
    },
  },
  {
    url: "https://rpc-ten.inkonchain.com",
    capabilities: {
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: true,
      maxBatchSize: 10,
      blockTags: ["latest", "pending"],
    },
  },
  {
    url: INK_SECONDARY_RPC_URL,
    capabilities: {
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: true,
      maxBatchSize: 10,
      blockTags: ["latest", "pending"],
    },
  },
  {
    url: INK_RPC_URL,
    capabilities: {
      archive: true,
      debug: false,
      trace: false,
      subscriptions: false,
      pinning: false,
      batch: true,
      maxBatchSize: 10,
      blockTags: ["latest", "pending"],
    },
  },
] as const satisfies readonly EthereumEndpointConfig[];

function buildInkRegistry() {
  const [tenderly, publicnode, rpcTen, quicknode, gelato] = INK_MAINNET_RUNTIME_ENDPOINTS;
  return [
    {
      ...tenderly,
      provider: "Tenderly",
      sourceUrls: [
        "https://docs.tenderly.co/node-rpc/rpc-reference",
        "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits",
        "https://chainlist.org/chain/57073",
      ],
      reviewedAt: "2026-12-08",
      websocketUrls: ["wss://ink.gateway.tenderly.co"],
    },
    {
      ...publicnode,
      provider: "PublicNode",
      sourceUrls: ["https://ink.publicnode.com/", "https://chainlist.org/chain/57073"],
      reviewedAt: "2026-12-08",
      websocketUrls: ["wss://ink-rpc.publicnode.com"],
    },
    {
      ...rpcTen,
      provider: "Tenderly",
      sourceUrls: [...sources, "https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits"],
      reviewedAt: "2026-12-08",
      websocketUrls: ["wss://rpc-ten.inkonchain.com"],
    },
    {
      ...quicknode,
      provider: "QuickNode",
      sourceUrls: [...sources, "https://chainlist.org/chain/57073"],
      reviewedAt: "2026-12-08",
      websocketUrls: ["wss://rpc-qnd.inkonchain.com"],
    },
    {
      ...gelato,
      provider: "Gelato",
      sourceUrls: [...sources, "https://chainlist.org/chain/57073"],
      reviewedAt: "2026-12-08",
      // The RPC guide and network table document different Gelato WS hostnames.
      websocketUrls: ["wss://ws-gel.inkonchain.com", "wss://rpc-gel.inkonchain.com"],
    },
  ] as const satisfies readonly InkPublicEndpoint[];
}

/**
 * HTTP defaults, re-verified live on 2026-11-08. Every listed provider served historical
 * state back to genesis (`archive: true`) and a 10-item JSON batch (`batch: true`).
 * `maxBatchSize: 10` is the largest size verified across them (Tenderly answered a 20-item
 * batch with 429), not a published maximum. Debug, trace, subscriptions, numeric pinning
 * and safe/finalized tags stay disabled: providers disagreed on the finalized head.
 * Only Pocket publishes a numeric keyless allowance; no other request quota is asserted.
 */
export const INK_MAINNET_REGISTRY: readonly InkPublicEndpoint[] = /* @__PURE__ */ buildInkRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const INK_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(INK_MAINNET_RUNTIME_ENDPOINTS);

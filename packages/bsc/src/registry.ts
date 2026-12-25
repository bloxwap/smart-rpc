import type { EthereumEndpointConfig } from "@smart-rpc/ethereum";

/** Official BNB Smart Chain mainnet dataseed. */
export const BSC_RPC_URL = "https://bsc-dataseed.bnbchain.org";

/** Published public allowance; this is shared by a provider/IP, not multiplied by URL. */
export const BSC_PUBLIC_RATE_LIMIT = { requests: 10_000, windowMs: 300_000 } as const;

/** Conservative local allowance below the documented public ceiling. */
export const BSC_PROVIDER_BUDGET = { rps: 10, burst: 20 } as const;

/** BSC-specific APIs require an explicitly configured capable provider. */
export const BSC_EXTENSION_METHODS: readonly string[] = [
  "eth_getHeaderByNumber",
  "eth_newFinalizedHeaderFilter",
  "eth_getFinalizedHeader",
  "eth_getFinalizedBlock",
  "eth_getBlobSidecarByTxHash",
  "eth_getBlobSidecars",
  "eth_health",
  "eth_getTransactionsByBlockNumber",
  "eth_getTransactionDataAndReceipt",
];

export interface BscPublicRpcEndpoint extends EthereumEndpointConfig {
  readonly id: string;
  readonly provider: string;
  readonly sourceUrls: readonly string[];
  readonly reviewedAt: string;
}

const chainList = "https://chainlist.org/chain/56";
const networkDocs = "https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/";

function buildRuntimeEndpoints(): readonly EthereumEndpointConfig[] {
  const bscBlockTags = ["latest", "pending"] as const;
  const dataseedRuntime = (url: string): EthereumEndpointConfig => ({
    url,
    rps: 5,
    burst: 10,
    providerGroup: "bnb-public-dataseeds",
    providerBudget: BSC_PROVIDER_BUDGET,
    unsupportedMethods: ["eth_getLogs", ...BSC_EXTENSION_METHODS],
    capabilities: {
      archive: false,
      pinning: false,
      blockTags: bscBlockTags,
      debug: false,
      trace: false,
      subscriptions: false,
      batch: false,
    },
  });
  return [
    {
      url: "https://bsc.rpc.sentio.xyz",
      unsupportedMethods: [...BSC_EXTENSION_METHODS],
      capabilities: {
        archive: true,
        pinning: false,
        blockTags: bscBlockTags,
        debug: false,
        trace: false,
        subscriptions: false,
        batch: false,
        maxLogBlockRange: 1_000,
      },
    },
    dataseedRuntime("https://bsc-dataseed-public.bnbchain.org"),
    dataseedRuntime(BSC_RPC_URL),
    dataseedRuntime("https://bsc-dataseed1.ninicoin.io"),
    {
      url: "https://bsc-rpc.publicnode.com",
      unsupportedMethods: [...BSC_EXTENSION_METHODS],
      capabilities: {
        archive: false,
        pinning: false,
        blockTags: bscBlockTags,
        debug: false,
        trace: false,
        subscriptions: false,
        batch: false,
      },
    },
  ];
}

/** @internal Runtime-only BSC mainnet defaults without documentation provenance metadata. */
export const BSC_MAINNET_RUNTIME_ENDPOINTS: readonly EthereumEndpointConfig[] =
  /* @__PURE__ */ buildRuntimeEndpoints();

const BSC_MAINNET_METADATA = [
  {
    id: "bsc-sentio",
    provider: "Sentio",
    sourceUrls: [chainList, "https://docs.sentio.xyz/docs/supported-network"],
    reviewedAt: "2026-12-08",
  },
  {
    id: "bnb-public-dataseed",
    provider: "BNB Chain public dataseeds",
    sourceUrls: [networkDocs, chainList],
    reviewedAt: "2026-12-08",
  },
  {
    id: "bnb-dataseed",
    provider: "BNB Chain public dataseeds",
    sourceUrls: [networkDocs, chainList],
    reviewedAt: "2026-12-08",
  },
  {
    id: "bnb-ninicoin-dataseed",
    provider: "BNB Chain public dataseeds",
    sourceUrls: [networkDocs, chainList],
    reviewedAt: "2026-12-08",
  },
  {
    id: "bsc-publicnode",
    provider: "PublicNode",
    sourceUrls: [networkDocs, chainList, "https://bsc.publicnode.com/"],
    reviewedAt: "2026-12-08",
  },
] as const;

const buildRegistry = (): readonly BscPublicRpcEndpoint[] =>
  BSC_MAINNET_RUNTIME_ENDPOINTS.map((endpoint, index) => ({
    ...BSC_MAINNET_METADATA[index]!,
    ...endpoint,
  }));

/**
 * Source-backed public HTTPS defaults. Optional capabilities are not inferred from chain compatibility.
 * `archive` is enabled only where repeated live probes (2026-11-08: block 1 plus five spread
 * historical blocks, on separate runs) returned historical state. Pocket answered those on BSC
 * but not consistently on its other chains' supplier sets, so it stays disabled there.
 */
export const BSC_MAINNET_REGISTRY: readonly BscPublicRpcEndpoint[] =
  /* @__PURE__ */ buildRegistry();

const endpointUrls = (entries: readonly { readonly url: string }[]): readonly string[] =>
  entries.map(({ url }) => url);

export const BSC_MAINNET_ENDPOINTS: readonly string[] =
  /* @__PURE__ */ endpointUrls(BSC_MAINNET_RUNTIME_ENDPOINTS);

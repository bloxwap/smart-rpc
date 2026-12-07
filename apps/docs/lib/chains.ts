export type ChainFamily = "evm" | "solana" | "tron";

export interface ChainTransportInfo {
  readonly name: string;
  readonly slug: string;
  readonly family: ChainFamily;
  readonly caip2: string;
  readonly subpath: string;
  readonly href: string;
  readonly networks?: string;
}

export const FAMILY_LABELS: Record<ChainFamily, string> = {
  evm: "EVM",
  solana: "Solana",
  tron: "Tron",
};

/** All 22 built-in chain subpaths exported by @bloxwap/smart-rpc. */
export const CHAINS: readonly ChainTransportInfo[] = [
  {
    name: "Ethereum",
    slug: "ethereum",
    family: "evm",
    caip2: "eip155:1",
    subpath: "@bloxwap/smart-rpc/ethereum",
    href: "/docs/transports/ethereum",
  },
  {
    name: "HyperEVM",
    slug: "hyperevm",
    family: "evm",
    caip2: "eip155:999",
    subpath: "@bloxwap/smart-rpc/hyperevm",
    href: "/docs/transports/hyperevm",
    networks: "+ testnet",
  },
  {
    name: "Solana",
    slug: "solana",
    family: "solana",
    caip2: "solana:mainnet",
    subpath: "@bloxwap/smart-rpc/solana",
    href: "/docs/transports/solana",
    networks: "devnet · testnet",
  },
  {
    name: "Tron",
    slug: "tron",
    family: "tron",
    caip2: "tron:0x2b6653dc",
    subpath: "@bloxwap/smart-rpc/tron",
    href: "/docs/transports/tron",
    networks: "shasta · nile",
  },
  {
    name: "Base",
    slug: "base",
    family: "evm",
    caip2: "eip155:8453",
    subpath: "@bloxwap/smart-rpc/base",
    href: "/docs/transports/base",
  },
  {
    name: "Arbitrum One",
    slug: "arbitrum",
    family: "evm",
    caip2: "eip155:42161",
    subpath: "@bloxwap/smart-rpc/arbitrum",
    href: "/docs/transports/arbitrum",
  },
  {
    name: "OP Mainnet",
    slug: "optimism",
    family: "evm",
    caip2: "eip155:10",
    subpath: "@bloxwap/smart-rpc/optimism",
    href: "/docs/transports/optimism",
  },
  {
    name: "Polygon PoS",
    slug: "polygon",
    family: "evm",
    caip2: "eip155:137",
    subpath: "@bloxwap/smart-rpc/polygon",
    href: "/docs/transports/polygon",
  },
  {
    name: "BNB Smart Chain",
    slug: "bsc",
    family: "evm",
    caip2: "eip155:56",
    subpath: "@bloxwap/smart-rpc/bsc",
    href: "/docs/transports/bsc",
  },
  {
    name: "Avalanche C-Chain",
    slug: "avalanche",
    family: "evm",
    caip2: "eip155:43114",
    subpath: "@bloxwap/smart-rpc/avalanche",
    href: "/docs/transports/avalanche",
  },
  {
    name: "Monad",
    slug: "monad",
    family: "evm",
    caip2: "eip155:143",
    subpath: "@bloxwap/smart-rpc/monad",
    href: "/docs/transports/monad",
  },
  {
    name: "Ink",
    slug: "ink",
    family: "evm",
    caip2: "eip155:57073",
    subpath: "@bloxwap/smart-rpc/ink",
    href: "/docs/transports/ink",
  },
  {
    name: "Mantle",
    slug: "mantle",
    family: "evm",
    caip2: "eip155:5000",
    subpath: "@bloxwap/smart-rpc/mantle",
    href: "/docs/transports/mantle",
  },
  {
    name: "Gnosis",
    slug: "gnosis",
    family: "evm",
    caip2: "eip155:100",
    subpath: "@bloxwap/smart-rpc/gnosis",
    href: "/docs/transports/gnosis",
  },
  {
    name: "Celo",
    slug: "celo",
    family: "evm",
    caip2: "eip155:42220",
    subpath: "@bloxwap/smart-rpc/celo",
    href: "/docs/transports/celo",
    networks: "+ sepolia",
  },
  {
    name: "Flare",
    slug: "flare",
    family: "evm",
    caip2: "eip155:14",
    subpath: "@bloxwap/smart-rpc/flare",
    href: "/docs/transports/flare",
  },
  {
    name: "X Layer",
    slug: "xlayer",
    family: "evm",
    caip2: "eip155:196",
    subpath: "@bloxwap/smart-rpc/xlayer",
    href: "/docs/transports/xlayer",
  },
  {
    name: "opBNB",
    slug: "opbnb",
    family: "evm",
    caip2: "eip155:204",
    subpath: "@bloxwap/smart-rpc/opbnb",
    href: "/docs/transports/opbnb",
  },
  {
    name: "Arc",
    slug: "arc",
    family: "evm",
    caip2: "eip155:5042",
    subpath: "@bloxwap/smart-rpc/arc",
    href: "/docs/transports/arc",
  },
  {
    name: "Plasma",
    slug: "plasma",
    family: "evm",
    caip2: "eip155:9745",
    subpath: "@bloxwap/smart-rpc/plasma",
    href: "/docs/transports/plasma",
  },
  {
    name: "Etherlink",
    slug: "etherlink",
    family: "evm",
    caip2: "eip155:42793",
    subpath: "@bloxwap/smart-rpc/etherlink",
    href: "/docs/transports/etherlink",
  },
  {
    name: "Robinhood Chain",
    slug: "robinhood",
    family: "evm",
    caip2: "eip155:4663",
    subpath: "@bloxwap/smart-rpc/robinhood",
    href: "/docs/transports/robinhood",
  },
] as const;

export const CHAIN_COUNTS = {
  all: CHAINS.length,
  evm: CHAINS.filter((chain) => chain.family === "evm").length,
  solana: CHAINS.filter((chain) => chain.family === "solana").length,
  tron: CHAINS.filter((chain) => chain.family === "tron").length,
} as const;

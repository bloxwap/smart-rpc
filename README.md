# Smart RPC

Performance-optimized, multi-chain JSON-RPC routing for TypeScript. One package includes the shared router and every built-in transport.

## Install

```sh
npm install @bloxwap/smart-rpc
```

Node.js 22.12 or later is required.

## Use

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { ethereum } from "@bloxwap/smart-rpc/ethereum";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";
import { solana } from "@bloxwap/smart-rpc/solana";

const rpc = createSmartRpc({
  transports: [ethereum(), hyperevm(), solana()],
});

const block = await rpc.request({
  chainId: "eip155:999",
  method: "eth_blockNumber",
  params: [],
});
```

Every chain uses a subpath of `@bloxwap/smart-rpc`, so application bundles include only imported transports. The release package contains no private workspace dependencies.

## Keyed providers

Pass runtime API keys or client IDs to `createProviders()` to automatically expand keyed endpoints across every supported transport ahead of built-in public fallbacks. Blank values are ignored, and keys are redacted from events, snapshots, and errors.

```ts
import { createProviders, createSmartRpc } from "@bloxwap/smart-rpc";
import { ethereum } from "@bloxwap/smart-rpc/ethereum";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";
import { solana } from "@bloxwap/smart-rpc/solana";

const providers = createProviders({
  alchemy: process.env.ALCHEMY_API_KEY,
  drpc: process.env.DRPC_API_KEY,
  dwellir: process.env.DWELLIR_API_KEY,
  thirdweb: process.env.THIRDWEB_CLIENT_ID,
  onfinality: process.env.ONFINALITY_API_KEY,
  trongrid: process.env.TRONGRID_API_KEY,
});

const rpc = createSmartRpc({
  transports: [ethereum({ providers }), hyperevm({ providers }), solana({ providers })],
});
```

| Key option | Provider | Credential | Default budget | Supported networks |
| --- | --- | --- | --- | --- |
| `alchemy` | Alchemy | API key | 12 rps / 20 burst | Ethereum, OP Mainnet, BNB Smart Chain, Gnosis, Polygon, Monad, opBNB, HyperEVM (mainnet & testnet), Mantle, Base, Arbitrum One, Celo, Avalanche, Ink, Celo Sepolia, Solana (mainnet & devnet), Tron mainnet |
| `drpc` | dRPC | API key (`dkey`) | 20 rps / 30 burst | Ethereum, OP Mainnet, Flare, BNB Smart Chain, Gnosis, Polygon, X Layer, opBNB, HyperEVM (mainnet & testnet), Mantle, Base, Arbitrum One, Celo, Etherlink, Avalanche, Ink, Celo Sepolia, Solana (mainnet & devnet), Tron (mainnet, Shasta & Nile) |
| `dwellir` | Dwellir | API key | 15 rps / 20 burst | Ethereum, OP Mainnet, BNB Smart Chain, Polygon, HyperEVM (mainnet & testnet), Mantle, Base, Arbitrum One, Avalanche, Solana mainnet, Tron mainnet |
| `thirdweb` | thirdweb | Client ID | 10 rps / 20 burst | Any EVM chain (`eip155:<chainId>`) |
| `onfinality` | OnFinality | API key | 10 rps / 15 burst | Ethereum, OP Mainnet, BNB Smart Chain, Polygon, HyperEVM mainnet, Base, Arbitrum One, Avalanche |
| `trongrid` | TronGrid | Pro API key (`TRON-PRO-API-KEY`) | 15 rps / 30 burst | Tron (mainnet, Shasta & Nile) |
| `definitions` + `keys` | Custom multi-chain | Custom resolver | Configurable | Any custom `ProviderDefinition` registered by name |
| `custom` | Per-chain URLs | Dedicated URL / headers | Configurable | Any CAIP-2 chain ID (e.g. QuickNode, Chainstack, Helius, or private nodes) |

Each key accepts either a string or an options object (`{ key, weight, weighting, rps, burst, providerBudget, crossChainBudget, headers, chains, scope }`). Set `includePublicDefaults: false` to route exclusively to keyed endpoints on chains they cover.

Caller-visible enforcement is listed in the [migration guide](apps/docs/content/docs/migration.md). Solana unknown methods are single-shot, `earliest` is not an alias of block 0, Solana `getTransaction` is immutable only at `finalized`, and HyperEVM probes block hashes so a forward reorg drops cached state.

## Documentation

The Next.js and Fumadocs application lives in [`apps/docs`](apps/docs). It includes the complete performance-feature table, installation, configuration, transport notes, public RPC registries, migration guidance, benchmarks, and research.

```sh
pnpm install
pnpm docs:dev
```

The documentation development server runs on port 3901. Build the static site with `pnpm docs:build`.

## Repository layout

| Path | Role |
| --- | --- |
| `apps/docs` | Documentation application and content. |
| `packages/smart-rpc` | Single published, split ESM bundle. |
| `packages/*` | Private core and chain workspaces compiled into the published package. |
| `examples/quick-start` | Minimal consumer example. |
| `scripts` | Maintenance and public RPC verification. |

## Develop

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm docs:check
pnpm docs:build
```

See [development](apps/docs/content/docs/development.mdx) for workflows and bundle details, and the [library reference](apps/docs/content/docs/reference.md) for complete API behavior and defaults.

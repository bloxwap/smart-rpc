<h1 align="center">Bloxwap Smart RPC</h1>

<p align="center"><strong>Performance-optimized, multi-chain JSON-RPC routing for TypeScript. <a href="https://bloxwap.github.io/smart-rpc/">Read the docs</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/smart-rpc"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/smart-rpc?style=flat-square&amp;color=blue"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/smart-rpc"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/smart-rpc?style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/smart-rpc/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/bloxwap/smart-rpc/ci.yml?branch=main&amp;label=CI&amp;style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/smart-rpc&amp;config=%7B%22esbuild%22%3A%7B%22external%22%3A%5B%22viem%22%5D%7D%7D"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Fsmart-rpc%26config%3D%257B%2522esbuild%2522%253A%257B%2522external%2522%253A%255B%2522viem%2522%255D%257D%257D&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/smart-rpc/blob/main/packages/smart-rpc/LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@bloxwap/smart-rpc?style=flat-square&amp;color=blue"></a>
</p>

## Features

- **Multi-chain routing.** Route requests by CAIP-2 chain ID across 57 built-in EVM, SVM, Tron, Bitcoin, TON, and XRPL transports.
- **Adaptive endpoint selection.** Per-method latency scoring, safe-read racing, failover, bounded retries, circuit breakers, and chain-identity checks.
- **Bounded caching.** Freshness-aware reads, in-flight coalescing, rolling log indexes, reorg invalidation, and optional warm-start score persistence.
- **Provider-aware traffic control.** Endpoint and provider-group budgets, rate-limit cooldowns, head-lag awareness, and capability-aware routing.
- **Flexible providers.** Documented public defaults, dedicated endpoints, keyed-provider expansion, and custom provider definitions.
- **Split ESM output.** One package with chain subpath exports; the root registers no transports, and bundlers can exclude unused chains.
- **Tested.** CI enforces 100% statement, branch, function, and line coverage.

## Installation

```sh
npm install @bloxwap/smart-rpc
```

Node.js `>=22.12.0` is required. The package is ESM-only (`sideEffects: false`) and exports the core router at the root without importing any transport; each chain is imported from its own subpath (`@bloxwap/smart-rpc/<chain>`) so bundlers include only the chains your app uses.

HTTP requests use `fetch` on every chain. The EVM transports load the included `viem` dependency when a WebSocket connection is needed. You do not install a second smart-rpc package for a chain.

## Release status

[Version 0.10.2 on npm](https://www.npmjs.com/package/@bloxwap/smart-rpc/v/0.10.2) adds HTTP redirect blocking, bounded HTTP response sizing (`maxResponseBytes`, default 16 MiB), strict Tron/Bitcoin path validation, hardened URL/credential redaction, pool-sharing isolation for Bitcoin/TON/XRPL, and an updated `viem` dependency. Expect breaking changes before `1.0`. See the [changelog](https://github.com/bloxwap/smart-rpc/blob/main/packages/smart-rpc/CHANGELOG.md) before upgrading.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { ethereum } from "@bloxwap/smart-rpc/ethereum";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";
import { solana } from "@bloxwap/smart-rpc/solana";
import { tron } from "@bloxwap/smart-rpc/tron";

const rpc = createSmartRpc({
  transports: [ethereum(), hyperevm(), solana(), tron()],
});

const blockNumber = await rpc.request({
  chainId: "eip155:999",
  method: "eth_blockNumber",
  params: [],
});
```

Importing the package root does not register every transport; pass the transports you want to `createSmartRpc()`. Unknown Solana methods are single-shot. The EVM block tag `earliest` is sent unchanged rather than rewritten to `0x0`. Solana `getTransaction` is cached without an age limit only at `finalized`. HyperEVM probes `eth_getBlockByNumber("latest", false)` and drops cached state when a block hash or its parent changes. See the [migration notes](https://bloxwap.github.io/smart-rpc/docs/migration/) for the full list of caller-visible behavior.

### Supported chains

Import each transport factory from its subpath of `@bloxwap/smart-rpc`:

| Transport and provider notes | Subpath / factory | CAIP-2 chain ID |
| --- | --- | --- |
| [Ethereum](https://bloxwap.github.io/smart-rpc/docs/transports/ethereum/) | `ethereum` | `eip155:1` |
| [HyperEVM](https://bloxwap.github.io/smart-rpc/docs/transports/hyperevm/) | `hyperevm` | `eip155:999`, `eip155:998` |
| [Solana](https://bloxwap.github.io/smart-rpc/docs/transports/solana/) | `solana` | `solana:mainnet`, `solana:devnet`, `solana:testnet` (plus genesis-hash CAIP-2 chain IDs) |
| [Tron](https://bloxwap.github.io/smart-rpc/docs/transports/tron/) | `tron` | `tron:0x2b6653dc`, `tron:mainnet` (plus Shasta and Nile aliases) |
| [BNB Smart Chain](https://bloxwap.github.io/smart-rpc/docs/transports/bsc/) | `bsc` | `eip155:56` |
| [Polygon PoS](https://bloxwap.github.io/smart-rpc/docs/transports/polygon/) | `polygon` | `eip155:137` |
| [Base](https://bloxwap.github.io/smart-rpc/docs/transports/base/) | `base` | `eip155:8453` |
| [Arbitrum One](https://bloxwap.github.io/smart-rpc/docs/transports/arbitrum/) | `arbitrum` | `eip155:42161` |
| [Monad](https://bloxwap.github.io/smart-rpc/docs/transports/monad/) | `monad` | `eip155:143` |
| [X Layer](https://bloxwap.github.io/smart-rpc/docs/transports/xlayer/) | `xlayer` | `eip155:196` |
| [Robinhood Chain](https://bloxwap.github.io/smart-rpc/docs/transports/robinhood/) | `robinhood` | `eip155:4663` |
| [Plasma](https://bloxwap.github.io/smart-rpc/docs/transports/plasma/) | `plasma` | `eip155:9745` |
| [Ink](https://bloxwap.github.io/smart-rpc/docs/transports/ink/) | `ink` | `eip155:57073` |
| [OP Mainnet](https://bloxwap.github.io/smart-rpc/docs/transports/optimism/) | `optimism` | `eip155:10` |
| [opBNB](https://bloxwap.github.io/smart-rpc/docs/transports/opbnb/) | `opbnb` | `eip155:204` |
| [Arc](https://bloxwap.github.io/smart-rpc/docs/transports/arc/) | `arc` | `eip155:5042` |
| [Etherlink](https://bloxwap.github.io/smart-rpc/docs/transports/etherlink/) | `etherlink` | `eip155:42793` |
| [Avalanche C-Chain](https://bloxwap.github.io/smart-rpc/docs/transports/avalanche/) | `avalanche` | `eip155:43114` |
| [Celo](https://bloxwap.github.io/smart-rpc/docs/transports/celo/) | `celo` | `eip155:42220`, `eip155:11142220` |
| [Gnosis](https://bloxwap.github.io/smart-rpc/docs/transports/gnosis/) | `gnosis` | `eip155:100` |
| [Mantle](https://bloxwap.github.io/smart-rpc/docs/transports/mantle/) | `mantle` | `eip155:5000` |
| [Flare](https://bloxwap.github.io/smart-rpc/docs/transports/flare/) | `flare` | `eip155:14` |
| [Unichain](https://bloxwap.github.io/smart-rpc/docs/transports/unichain/) | `unichain` | `eip155:130` |
| [World Chain](https://bloxwap.github.io/smart-rpc/docs/transports/worldchain/) | `worldchain` | `eip155:480` |
| [Linea](https://bloxwap.github.io/smart-rpc/docs/transports/linea/) | `linea` | `eip155:59144` |
| [Tempo](https://bloxwap.github.io/smart-rpc/docs/transports/tempo/) | `tempo` | `eip155:4217` |
| [Sonic](https://bloxwap.github.io/smart-rpc/docs/transports/sonic/) | `sonic` | `eip155:146` |
| [Berachain](https://bloxwap.github.io/smart-rpc/docs/transports/berachain/) | `berachain` | `eip155:80094` |
| [Scroll](https://bloxwap.github.io/smart-rpc/docs/transports/scroll/) | `scroll` | `eip155:534352` |
| [Elysium](https://bloxwap.github.io/smart-rpc/docs/transports/elysium/) | `elysium` | `eip155:99901` |
| [zkSync Era](https://bloxwap.github.io/smart-rpc/docs/transports/zksync/) | `zksync` | `eip155:324` |
| [MegaETH](https://bloxwap.github.io/smart-rpc/docs/transports/megaeth/) | `megaeth` | `eip155:4326` |
| [Soneium](https://bloxwap.github.io/smart-rpc/docs/transports/soneium/) | `soneium` | `eip155:1868` |
| [Katana](https://bloxwap.github.io/smart-rpc/docs/transports/katana/) | `katana` | `eip155:747474` |
| [Plume](https://bloxwap.github.io/smart-rpc/docs/transports/plume/) | `plume` | `eip155:98866` |
| [Cronos](https://bloxwap.github.io/smart-rpc/docs/transports/cronos/) | `cronos` | `eip155:25` |
| [Ronin](https://bloxwap.github.io/smart-rpc/docs/transports/ronin/) | `ronin` | `eip155:2020` |
| [ApeChain](https://bloxwap.github.io/smart-rpc/docs/transports/apechain/) | `apechain` | `eip155:33139` |
| [Flow EVM](https://bloxwap.github.io/smart-rpc/docs/transports/flow/) | `flow` | `eip155:747` |
| [Metis](https://bloxwap.github.io/smart-rpc/docs/transports/metis/) | `metis` | `eip155:1088` |
| [Morph](https://bloxwap.github.io/smart-rpc/docs/transports/morph/) | `morph` | `eip155:2818` |
| [Mode](https://bloxwap.github.io/smart-rpc/docs/transports/mode/) | `mode` | `eip155:34443` |
| [Somnia](https://bloxwap.github.io/smart-rpc/docs/transports/somnia/) | `somnia` | `eip155:5031` |
| [Stable](https://bloxwap.github.io/smart-rpc/docs/transports/stable/) | `stable` | `eip155:988` |
| [BOB](https://bloxwap.github.io/smart-rpc/docs/transports/bob/) | `bob` | `eip155:60808` |
| [Boba Network](https://bloxwap.github.io/smart-rpc/docs/transports/boba/) | `boba` | `eip155:288` |
| [Doma](https://bloxwap.github.io/smart-rpc/docs/transports/doma/) | `doma` | `eip155:97477` |
| [Gensyn](https://bloxwap.github.io/smart-rpc/docs/transports/gensyn/) | `gensyn` | `eip155:685689` |
| [Manta Pacific](https://bloxwap.github.io/smart-rpc/docs/transports/manta/) | `manta` | `eip155:169` |
| [Shape](https://bloxwap.github.io/smart-rpc/docs/transports/shape/) | `shape` | `eip155:360` |
| [Zora](https://bloxwap.github.io/smart-rpc/docs/transports/zora/) | `zora` | `eip155:7777777` |
| [Mythos](https://bloxwap.github.io/smart-rpc/docs/transports/mythos/) | `mythos` | `eip155:42018` |
| [Zircuit](https://bloxwap.github.io/smart-rpc/docs/transports/zircuit/) | `zircuit` | `eip155:48900` |
| [Eclipse](https://bloxwap.github.io/smart-rpc/docs/transports/eclipse/) | `eclipse` | `solana:eclipse`, `solana:eclipse-testnet` (plus genesis-hash IDs) |
| [Bitcoin](https://bloxwap.github.io/smart-rpc/docs/transports/bitcoin/) | `bitcoin` | `bip122:000000000019d6689c085ae165831e93`, `bitcoin:mainnet` (plus testnet & testnet4) |
| [TON](https://bloxwap.github.io/smart-rpc/docs/transports/ton/) | `ton` | `ton:mainnet`, `ton:-239` (plus testnet `ton:-3`) |
| [XRP Ledger](https://bloxwap.github.io/smart-rpc/docs/transports/xrpl/) | `xrpl` | `xrpl:0`, `xrpl:mainnet` (plus testnet `xrpl:1`) |

For example, import `{ base }` from `"@bloxwap/smart-rpc/base"` and register `base()`. The 49 additional EVM factories share the same EVM adapter and policies. Each factory verifies its own network identity. Endpoint options support dedicated URLs, HTTP headers, provider quotas, and explicit capabilities. Unknown or disabled archive, finality, batching, trace/debug, and subscription support should be checked with the provider before enabling it. Chain-specific restrictions are documented in the linked notes.

### Public defaults and registries

Each transport includes documented free HTTP RPC defaults that do not require an API key. Ethereum covers mainnet; HyperEVM covers mainnet and testnet in separate pools; Solana selects mainnet, devnet, or testnet with its `cluster` option; Tron selects mainnet, Shasta, or Nile with its `network` option and routes both native FullNode / SolidityNode HTTP calls and EVM-compatible `/jsonrpc` calls through one pool. These endpoints use the shared core routing strategy: adaptive scoring, safe-read racing, chain-identity checks, failover, circuit breakers, request budgets, coalescing, caching, and health probes.

Registry metadata includes provider names, source URLs, review dates, capabilities, and budgets where available. The budgets cover requests, retries, identity checks, and probes within the pool; provider groups share a quota across their URLs. They do not guarantee provider capacity or coordinate usage across pools or processes. Free services requiring an account or API key stay opt-in through `endpoints`.

```ts
import { ETHEREUM_MAINNET_REGISTRY } from "@bloxwap/smart-rpc/ethereum";
import { HYPEREVM_MAINNET_REGISTRY, HYPEREVM_TESTNET_REGISTRY } from "@bloxwap/smart-rpc/hyperevm";
import { MAINNET_REGISTRY, DEVNET_REGISTRY, TESTNET_REGISTRY } from "@bloxwap/smart-rpc/solana";
import { TRON_MAINNET_REGISTRY, TRON_SHASTA_REGISTRY, TRON_NILE_REGISTRY } from "@bloxwap/smart-rpc/tron";
```

An explicit `endpoints` array replaces defaults for the selected network. For `hyperevm()` serving both networks, `endpoints` replaces mainnet and `testnetEndpoints` replaces testnet. For `hyperevm({ chainId: 998 })`, `endpoints` selects testnet endpoints. The official HyperEVM mainnet RPC retains its 1.5 requests/second, burst 3 budget.

## Keyed providers

Pass runtime API keys or client IDs to `createProviders()` to automatically expand keyed endpoints across every supported transport ahead of built-in public defaults. Blank values are ignored, and keys are redacted from events, snapshots, and errors.

```ts
import { createProviders, createSmartRpc } from "@bloxwap/smart-rpc";
import { ethereum } from "@bloxwap/smart-rpc/ethereum";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";
import { solana } from "@bloxwap/smart-rpc/solana";
import { tron } from "@bloxwap/smart-rpc/tron";

const providers = createProviders({
  alchemy: process.env.ALCHEMY_API_KEY,
  drpc: process.env.DRPC_API_KEY,
  dwellir: process.env.DWELLIR_API_KEY,
  thirdweb: process.env.THIRDWEB_CLIENT_ID,
  onfinality: process.env.ONFINALITY_API_KEY,
  trongrid: process.env.TRONGRID_API_KEY,
});

const rpc = createSmartRpc({
  transports: [
    ethereum({ providers }),
    hyperevm({ providers }),
    solana({ providers }),
    tron({ providers }),
  ],
});
```

| Key option | Provider | Credential | Default budget | Supported networks |
| --- | --- | --- | --- | --- |
| `alchemy` | Alchemy | API key | 12 rps / 20 burst | Ethereum, OP Mainnet, Cronos, BNB Smart Chain, Gnosis, Unichain, Polygon, Monad, Sonic, opBNB, Boba Network, zkSync Era, Shape, World Chain, Flow EVM, Stable, HyperEVM (mainnet and testnet), Metis, Soneium, Ronin, Morph, Tempo, MegaETH, Mantle, Base, ApeChain, Mode, Mythos, Arbitrum One, Celo, Avalanche, Zircuit, Ink, Linea, BOB, Berachain, Doma, Plume, Elysium, Scroll, Gensyn, Katana, Zora, Celo Sepolia, Solana (mainnet and devnet), Tron mainnet, Bitcoin mainnet, TON mainnet |
| `drpc` | dRPC | API key (`dkey`) | 20 rps / 30 burst | Ethereum, OP Mainnet, Flare, Cronos, BNB Smart Chain, Gnosis, Unichain, Polygon, Sonic, Manta Pacific, X Layer, opBNB, Boba Network, zkSync Era, World Chain, Stable, HyperEVM (mainnet and testnet), Metis, Soneium, Ronin, Morph, Tempo, MegaETH, Mantle, Base, ApeChain, Mode, Arbitrum One, Celo, Etherlink, Avalanche, Zircuit, Ink, Linea, BOB, Berachain, Doma, Plume, Elysium, Scroll, Katana, Zora, Celo Sepolia, Solana (mainnet and devnet), Tron (mainnet, Shasta, and Nile), Bitcoin (mainnet and testnet), TON (mainnet and testnet), XRPL mainnet |
| `dwellir` | Dwellir | API key | 15 rps / 20 burst | Ethereum, OP Mainnet, Cronos, BNB Smart Chain, Unichain, Polygon, Sonic, Manta Pacific, Boba Network, zkSync Era, World Chain, Stable, HyperEVM (mainnet and testnet), Ronin, Tempo, MegaETH, Mantle, Base, Arbitrum One, Avalanche, Linea, Berachain, Elysium, Scroll, Zora, Solana mainnet, Tron mainnet, Bitcoin mainnet |
| `thirdweb` | thirdweb | Client ID | 10 rps / 20 burst | Any EVM chain (`eip155:<chainId>`) |
| `onfinality` | OnFinality | API key | 10 rps / 15 burst | Ethereum, OP Mainnet, BNB Smart Chain, Unichain, Polygon, Sonic, zkSync Era, HyperEVM mainnet, Metis, Base, Arbitrum One, Avalanche, Scroll |
| `trongrid` | TronGrid | Pro API key (`TRON-PRO-API-KEY`) | 15 rps / 30 burst | Tron (mainnet, Shasta, and Nile) |
| `definitions` + `keys` | Custom multi-chain | Custom resolver | Configurable | Any custom `ProviderDefinition` registered by name |
| `custom` | Per-chain URLs | Dedicated URL / headers | Configurable | Any CAIP-2 chain ID (e.g., QuickNode, Chainstack, Helius, or private nodes) |

Each key accepts either a string or an options object (`{ key, weight, weighting, rps, burst, providerBudget, crossChainBudget, headers, chains, scope }`). Set `includePublicDefaults: false` to route exclusively to keyed endpoints on chains they cover.

Provider inventory, restrictions, API-key options, and the repository's `pnpm check:rpcs` verification command are documented in [Public RPCs](https://bloxwap.github.io/smart-rpc/docs/public-rpcs/).

## Documentation

Read the live [documentation site](https://bloxwap.github.io/smart-rpc/docs/), including the [quick start](https://bloxwap.github.io/smart-rpc/docs/quick-start/), [configuration guide](https://bloxwap.github.io/smart-rpc/docs/configuration/), [transport inventory](https://bloxwap.github.io/smart-rpc/docs/transports/), [Public RPCs](https://bloxwap.github.io/smart-rpc/docs/public-rpcs/), [library reference](https://bloxwap.github.io/smart-rpc/docs/reference/), and [migration guide](https://bloxwap.github.io/smart-rpc/docs/migration/). Source code, issues, and contributor guides live in the [Bloxwap Smart RPC repository](https://github.com/bloxwap/smart-rpc).

## Security

Load provider credentials from environment variables or a secret store; never commit them. `createProviders()` redacts keys from events, snapshots, and errors. Public RPC registries are researched snapshots, not guarantees of future availability or undocumented capabilities.

## License

[MIT](https://github.com/bloxwap/smart-rpc/blob/main/packages/smart-rpc/LICENSE)

<h1 align="center">Smart RPC</h1>

<p align="center"><strong>Performance-optimized, multi-chain JSON-RPC routing for TypeScript. <a href="apps/docs/content/docs/index.mdx">Read the docs</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/smart-rpc"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/smart-rpc?color=blue&style=flat-square"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/smart-rpc"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/smart-rpc.svg?style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/smart-rpc&amp;config=%7B%22esbuild%22%3A%7B%22external%22%3A%5B%22viem%22%5D%7D%7D"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Fsmart-rpc%26config%3D%257B%2522esbuild%2522%253A%257B%2522external%2522%253A%255B%2522viem%2522%255D%257D%257D&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
</p>

## Features

- **Multi-chain routing.** Route requests by CAIP-2 chain ID through built-in EVM, Solana, and Tron transports.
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

Node.js 22.12 or later is required. The package is ESM-only and includes every built-in transport; `viem` is installed as a dependency for EVM HTTP and WebSocket connections.

## Release status

`0.6.0` is available on [npm](https://www.npmjs.com/package/@bloxwap/smart-rpc); expect breaking changes before `1.0`. See the [changelog](packages/smart-rpc/CHANGELOG.md) before upgrading.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { ethereum } from "@bloxwap/smart-rpc/ethereum";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";
import { solana } from "@bloxwap/smart-rpc/solana";

const rpc = createSmartRpc({
  transports: [ethereum(), hyperevm(), solana()],
});

const blockNumber = await rpc.request({
  chainId: "eip155:999",
  method: "eth_blockNumber",
  params: [],
});
```

A request reaches only the transport that registered its CAIP-2 chain ID. Import each factory from `@bloxwap/smart-rpc/<chain>` and pass it to `createSmartRpc()`; no separate chain package is required. See the [transport inventory](apps/docs/content/docs/transports.mdx) for subpaths and network IDs.

Built-in factories use documented keyless public endpoints by default. Passing `endpoints` replaces the selected network's defaults; a dual-network `hyperevm()` uses `testnetEndpoints` for testnet. Endpoint budgets are local safeguards, not provider capacity or uptime guarantees. Review [Public RPCs](apps/docs/content/docs/public-rpcs.md) before production use.

### Keyed providers

`createProviders()` expands runtime credentials into keyed endpoints ahead of the public defaults. It supports Alchemy, dRPC, Dwellir, thirdweb, OnFinality, TronGrid, custom definitions, and per-chain URLs.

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

Blank values are ignored. Each key accepts a string or an options object (`{ key, weight, weighting, rps, burst, providerBudget, crossChainBudget, headers, chains, scope }`). Set `includePublicDefaults: false` to route exclusively to keyed endpoints on chains they cover. See [keyed-provider details](packages/smart-rpc/README.md#keyed-providers) for supported networks and default budgets.

Unknown Solana methods are single-shot. The EVM block tag `earliest` is sent unchanged rather than treated as block 0. Solana `getTransaction` is retained without an age limit only at `finalized`. HyperEVM block-hash and parent-hash probes drop cached state after an observed reorg. See the [migration guide](apps/docs/content/docs/migration.md) for all caller-visible behavior.

## Documentation

The documentation source lives in [`apps/docs/content/docs`](apps/docs/content/docs). Start with the [quick start](apps/docs/content/docs/quick-start.mdx), [configuration guide](apps/docs/content/docs/configuration.mdx), and [library reference](apps/docs/content/docs/reference.md); transport notes, benchmarks, migration guidance, and research are included alongside them.

The Next.js and Fumadocs app lives in [`apps/docs`](apps/docs). Run `pnpm docs:dev` to serve it on port 3901, or `pnpm docs:build` for a static export.

## Development

Node.js 22.12 or later and pnpm 10 are required. The published package lives in [`packages/smart-rpc`](packages/smart-rpc); private core and chain workspaces are compiled into its split ESM bundle.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm coverage
pnpm build
pnpm docs:check
pnpm docs:build
```

See the [development guide](apps/docs/content/docs/development.mdx) for repository layout, bundle details, and automation.

## Security

Load provider credentials from environment variables or a secret store; never commit them. `createProviders()` redacts keys from events, snapshots, and errors. Public RPC registries are researched snapshots, not guarantees of future availability or undocumented capabilities.

## License

[MIT](LICENSE)

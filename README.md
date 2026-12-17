<h1 align="center">Bloxwap Smart RPC</h1>

<p align="center"><strong>Performance-optimized, multi-chain JSON-RPC routing for TypeScript. <a href="https://bloxwap.github.io/smart-rpc/">Read the docs</a>.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@bloxwap/smart-rpc"><img alt="npm version" src="https://img.shields.io/npm/v/@bloxwap/smart-rpc?style=flat-square&amp;color=blue"></a>
  <a href="https://www.npmjs.com/package/@bloxwap/smart-rpc"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@bloxwap/smart-rpc?style=flat-square&amp;color=blue"></a>
  <a href="https://github.com/bloxwap/smart-rpc/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/bloxwap/smart-rpc/ci.yml?branch=main&amp;label=CI&amp;style=flat-square"></a>
  <a href="https://bundlejs.com/?q=@bloxwap/smart-rpc&amp;config=%7B%22esbuild%22%3A%7B%22external%22%3A%5B%22viem%22%5D%7D%7D"><img alt="Bundle size" src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fdeno.bundlejs.com%2F%3Fq%3D%40bloxwap%2Fsmart-rpc%26config%3D%257B%2522esbuild%2522%253A%257B%2522external%2522%253A%255B%2522viem%2522%255D%257D%257D&amp;query=%24.size.compressedSize&amp;label=minzipped+size&amp;style=flat-square&amp;color=blue"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/npm/l/@bloxwap/smart-rpc?style=flat-square&amp;color=blue"></a>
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

Node.js `>=22.12.0` is required. The package is ESM-only (`sideEffects: false`) and includes all 57 built-in transports. HTTP requests use `fetch`. The EVM transports load the included `viem` dependency when a WebSocket connection is needed.

## Release status

[Version 0.10.0 on npm](https://www.npmjs.com/package/@bloxwap/smart-rpc/v/0.10.0) adds 25 built-in chain transports — 21 EVM chains plus Eclipse (SVM), Bitcoin (JSON-RPC + Esplora REST), TON (HTTP API v2), and XRPL (`rippled` JSON-RPC) — bringing the package to 57 chains (68 networks) with expanded keyed-provider coverage, request scopes, and per-subpath tree-shaking verification. Expect breaking changes before `1.0`. See the [changelog](packages/smart-rpc/CHANGELOG.md) before upgrading.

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

A request reaches only the transport that registered its CAIP-2 chain ID. Import each factory from `@bloxwap/smart-rpc/<chain>` and pass it to `createSmartRpc()`; no separate chain package is required. See the [transport inventory](https://bloxwap.github.io/smart-rpc/docs/transports/) for subpaths and network IDs.

Built-in factories use documented keyless public endpoints by default. Passing `endpoints` replaces the selected network's defaults; a dual-network `hyperevm()` uses `testnetEndpoints` for testnet. Endpoint budgets are local safeguards, not provider capacity or uptime guarantees. Review [Public RPCs](https://bloxwap.github.io/smart-rpc/docs/public-rpcs/) before production use.

### Keyed providers

`createProviders()` expands runtime credentials into keyed endpoints ahead of the public defaults. It supports Alchemy, dRPC, Dwellir, thirdweb, OnFinality, TronGrid, custom definitions, and per-chain URLs.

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

Blank values are ignored. Each key accepts a string or an options object (`{ key, weight, weighting, rps, burst, providerBudget, crossChainBudget, headers, chains, scope }`). Set `includePublicDefaults: false` to route exclusively to keyed endpoints on chains they cover. See [keyed-provider details](packages/smart-rpc/README.md#keyed-providers) for supported networks and default budgets.

Unknown Solana methods are single-shot. The EVM block tag `earliest` is sent unchanged rather than treated as block 0. Solana `getTransaction` is retained without an age limit only at `finalized`. HyperEVM block-hash and parent-hash probes drop cached state after an observed reorg. See the [migration guide](https://bloxwap.github.io/smart-rpc/docs/migration/) for all caller-visible behavior.

## Documentation

Read the live [documentation site](https://bloxwap.github.io/smart-rpc/docs/), starting with the [quick start](https://bloxwap.github.io/smart-rpc/docs/quick-start/), [configuration guide](https://bloxwap.github.io/smart-rpc/docs/configuration/), [transport inventory](https://bloxwap.github.io/smart-rpc/docs/transports/), and [library reference](https://bloxwap.github.io/smart-rpc/docs/reference/). Transport notes, benchmarks, migration guidance, and research live alongside them, and package-level details are in the [package README](packages/smart-rpc/README.md).

The documentation source lives in [`apps/docs/content/docs`](apps/docs/content/docs), and the Next.js and Fumadocs app lives in [`apps/docs`](apps/docs). Run `pnpm docs:dev` to serve it locally at `http://localhost:3901`, or `pnpm docs:build` for a static export.

## Development

This repository is a pnpm workspace requiring Node.js `>=22.12.0` and pnpm 10. The published package lives in [`packages/smart-rpc`](packages/smart-rpc); private core and chain workspaces are compiled into its split ESM bundle.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm coverage
pnpm build
pnpm docs:check
pnpm docs:build
```

Run `pnpm check:rpcs` to verify live public RPC registries against the documented endpoints. See the [development guide](https://bloxwap.github.io/smart-rpc/docs/development/) for repository layout, bundle details, and automation.

## Security

Load provider credentials from environment variables or a secret store; never commit them. `createProviders()` redacts keys from events, snapshots, and errors. Public RPC registries are researched snapshots, not guarantees of future availability or undocumented capabilities.

## License

[MIT](LICENSE)

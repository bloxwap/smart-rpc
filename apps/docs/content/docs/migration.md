---
title: Migration from smart-hyperevm and smart-solana
description: Migrate from smart-hyperevm and smart-solana to the unified @bloxwap/smart-rpc package.
---

This is the map for moving [bloxwap/smart-hyperevm](https://github.com/bloxwap/smart-hyperevm) (`092b8f9`) and [bloxwap/smart-solana](https://github.com/bloxwap/smart-solana) (`ff5891a`) onto this repo. v1 is one published package, `@bloxwap/smart-rpc`, with the shared router and thin transports compiled in. It is not a drop-in rename of either package.

Callers install that package only:

```sh
npm install @bloxwap/smart-rpc
```

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";
import { solana } from "@bloxwap/smart-rpc/solana";
```

The workspace packages below are private. They are how the repo is organized. They are not on npm, and they are not peer dependencies. The release build of `@bloxwap/smart-rpc` compiles them into `dist/index.js` and the subpath entries.

## Where the code goes

| Today | In this repo | Published as |
| --- | --- | --- |
| `smart-hyperevm` `transport/_score.ts`, `_breaker.ts`, `_race.ts`, `_budget.ts`, `_coalesce.ts`, `_pin.ts`, `_scoreboard.ts`, the send loop in `transport/mod.ts` | private `@smart-rpc/core` | `@bloxwap/smart-rpc` |
| `transport/_methods.ts` (idempotency, reverts, block-not-held) | private `@smart-rpc/core` `evm-methods.ts`, passed in by the ethereum transport | `@bloxwap/smart-rpc` |
| Native HTTP JSON-RPC `fetch` client, lazy viem `webSocket()` connections, `eth_chainId`, `eth_blockNumber` | private `@smart-rpc/ethereum` | `@bloxwap/smart-rpc/ethereum` |
| Chain 999 / 998, `https://rpc.hyperliquid.xyz/evm`, official 1.5 rps burst 3, HyperCore precompile pin-skip | private `@smart-rpc/hyperevm`, which calls `ethereum()` | `@bloxwap/smart-rpc/hyperevm` |
| `smart-solana` method safety, genesis hashes, default public endpoints, `getSlot` / `getGenesisHash` | private `@smart-rpc/solana` | `@bloxwap/smart-rpc/solana` |
| Public endpoint discovery and registry data | Source-backed registries in the Ethereum, HyperEVM, and Solana packages; the shared pool ranks endpoints at runtime. | Each transport subpath |
| HyperEVM mainnet registry rankings | Ported as HyperEVM-only rolling probe history, deterministic ranking, establishment caps, and persisted default weights. | `packages/hyperevm/registry` |
| Warm-start persistence | private `@smart-rpc/core` `warmstart.ts`, with opaque endpoint labels and serialized saves | `@bloxwap/smart-rpc` |
| Rolling `eth_getLogs` index | private `@smart-rpc/core` `log-index.ts`, integrated with the read cache and pool | `@bloxwap/smart-rpc` |

Callers that use `createPublicClient({ transport: smartHyperevm() })` can use `asViemTransport(options)` from the ethereum subpath. It delegates to pools and keeps routing policy out of the viem adapter. Equivalent clients share one pool, while chain, timeout, and retry variants remain isolated; matching variants spend factory-scoped endpoint and provider budgets. The ethereum transport uses a native `fetch` JSON-RPC client for HTTP and lazily imports viem `webSocket()` only for WebSocket URLs.

## What stays the same

Core defaults are the HyperEVM transport at `092b8f9`, for every chain:

- EWMA constants in `_score.ts` (`latencyMix` 0.6, alphas 0.4 / 0.2 / 0.5 / 0.05, `errorAlpha` 0.3, `livenessAlpha` 0.15, `errorWeight` 8, `queueWeight` 0.25, prior 250ms, confidence 5, method blend 3). The linear in-flight term was softened in v0.7.0 from `1 + n + 0.25 n²` to `1 + 0.25 n + 0.25 n²` (`1 + 0.25 * n + queueWeight * n²`) so light concurrency stays on fast load-balanced endpoints while deeper queues still shed load quadratically.
- Power-of-two-choices, top-2 race for safe reads.
- Breaker: 3 failures, 5s cooldown, doubling to 60s. Probe success does not clear a streak that holds a failed call. `Retry-After` on an endpoint failure such as HTTP 503 ejects immediately. Unlike the reference, a rate limit (HTTP 429, `-32005`) does not eject: the endpoint cools down for its `Retry-After` and its request rate adapts (see [Rate limits](/docs/reference/#rate-limits)).
- 2 extra retries, 10s attempt timeout, immediate failover when another endpoint is up, jittered backoff from 100ms capped at 2s.
- Probe every 4s, stop after 60s idle. Liveness is separate from the latency EWMA.
- Stale heads (30s) and outlier heads (`maxAhead` 1000, and no reference when only two heads disagree) match `_scoreboard.ts`.
- Block-tag pinning matches `_pin.ts`, including the 1s freshness window. HyperEVM keeps the precompile exception (`0x…0800`–`0x…08ff`). Ethereum leaves that skip off: those addresses are not special on Ethereum. The reference always skips them because it only speaks HyperEVM.

## Caller-visible behavior

These checks used to be assumptions. They are now enforced, and a few of them change results callers can observe:

- Solana methods that are not on the known-read allowlist are sent once. They are not raced, retried, or coalesced. `sendTransaction` and `sendRawTransaction` still fail over as rebroadcasts. Pass `safeMethods` for a custom read. Names that send, sign, submit, or airdrop are ignored.
- `getTransaction` stays in the cache without an age limit only when the request commitment is `finalized` (including the omitted default). `processed` and `confirmed` expire with the normal fresh window.
- The block tag `earliest` is no longer treated as block `0` or rewritten to `0x0`. It keeps its own cache key and is sent through unchanged. `eth_getLogs` ranges that use `earliest` are not filled from the rolling index.
- HyperEVM probes call `eth_getBlockByNumber("latest", false)`. A replaced block hash, or a new block whose parent hash is not the hash last seen at the parent height, drops the read cache and the pin. Numbered balances, calls, and receipts stay fresh for the normal age window. A `finalized` tag is the result kept without that age check. Hash-identified block reads stay cached.
- An endpoint's chain identity is re-checked during background probes after `identityRefreshMs` (5 minutes by default) and after a viem WebSocket reconnect. A different `eth_chainId` or `getGenesisHash` quarantines the endpoint.
- A repeated sharing key with different endpoints, headers, or policy throws. A repeated `budgetKey` with a different `rps` or `burst` throws. Every acquire in one scope must pass the same `now` function.
- Official HyperEVM URLs match after host case is folded and a trailing slash is removed, including the 1.5 rps / burst 3 budget and the official log caps.
- `retryCount`, breaker thresholds and cooldowns, score coefficients, head-lag and pin numbers, and timer delays are rejected when they are outside the documented range. `retryCount` must be a non-negative safe integer. Breaker cooldown must be positive and no larger than `maxCooldown`. Configured timeouts, hedge delays, and the derived operation timeout must be from 1 to 2147483647 milliseconds.
- A Solana HTTP 200 body is accepted only when `jsonrpc` is `"2.0"` and `id` is the id that was sent.

Scoring constants, the breaker schedule (3 failures, 5s doubling to 60s), 2 retries, the 10s attempt timeout, 100ms–2s jittered backoff, 4s probes, and the 60s idle stop are unchanged.

## What changes, and why

The brief says to follow the HyperEVM reference when it disagrees with smart-solana. These smart-solana behaviors are not copied:

- Backoff base 150ms and cap 30s. Core uses 100ms to 2s.
- A successful probe resetting call failures. Core keeps the HyperEVM rule: probes do not clear call failures.
- Per-method cache TTLs (400ms to hours). Core uses the HyperEVM window: 2 seconds and one freshness unit of lag. Solana still chooses which methods may be cached; `getSlot` is the freshness unit.

`solana:mainnet`, `solana:devnet`, and `solana:testnet` are aliases. Each cluster also registers `solana:<genesis hash>`, which is the CAIP-2 chain reference from the Solana namespace. `createSmartRpc` matches the string the caller passes. It does not guess.

Public endpoint registries are now included as transport data. HyperEVM mainnet and testnet each use their own list, including the official URL and documented public alternatives. Ethereum mainnet and each Solana cluster use the same approach. Registry entries carry provider/source metadata and conservative request budgets; core owns runtime scoring and fallback. HyperEVM mainnet additionally loads its own `registry/mainnet.json` historical weights and `registry/history.json` observations, seeded from the reference registry rather than a new one-day probe. Other chains do not load that data. See [Public RPCs](/docs/public-rpcs/) for sources, limitations, and verification commands.

An explicit `endpoints` array still replaces the defaults. For `hyperevm()` serving both chains, `endpoints` selects mainnet endpoints and `testnetEndpoints` selects testnet endpoints. The official HyperEVM mainnet budget remains 1.5 rps, burst 3. Solana's public endpoint budgets now account for provider-specific limits instead of carrying over the old endpoint settings unchanged.

Automatic health probes preserve the last available token on budgeted endpoints so slow-refill public services can still serve requests. Explicit `probe()` calls may spend it. Concurrent probes share one pending sweep, and timed-out attempts cancel their underlying request.

The read cache includes canonical plans, background hot-key refresh, and rolling log indexes. State reads, hashes, `eth_chainId`, and covered log ranges are cached. Hash-identified block reads and `eth_chainId` are always immutable; on HyperEVM, `finalized`-tag, EIP-1898 `{ blockHash }`, and `blockHash` log reads also stay immutable, while numbered state, transactions, and receipts stay bounded fresh entries across all chains and invalidate on observed reorgs. Generated log reads preserve endpoint capabilities and operation budgets; unsupported latest-derived numeric reads fall back to the unchanged original query without being indexed. Filters, subscriptions, gas estimates, and nonces at `"latest"` remain uncached.

Score persistence is implemented in core. Every pool accepts `persist` and exposes `scores()` / `restoreScores()`. Snapshots use explicit public labels or opaque URL hashes for unlabeled endpoints, restored books are weak priors, and asynchronous saves are serialized newest-last. `localStoragePersistence` provides a safe browser adapter.

## Suggested order

1. Point new callers at `npm install @bloxwap/smart-rpc` and the subpath for the chain they use (`@bloxwap/smart-rpc/hyperevm`, `@bloxwap/smart-rpc/solana`). Keep smart-hyperevm and smart-solana published until those callers move. Do not publish the private workspace packages.
2. Use `asViemTransport(options)` from the ethereum subpath for `createPublicClient`. For HyperEVM, set `chainId: 999`, `skipPrecompiles: true`, the HyperEVM endpoints, and `HYPEREVM_SAFE_METHODS`; the adapter supplies equivalent-client sharing and budget coordination.
3. Review and refresh the included source-backed endpoint registries with `pnpm check:rpcs` after building. Preserve provider budgets and separate chain identities; the public defaults ship through the transport subpaths.
4. Configure the pool's `persist` option when scores should survive restarts, or call `scores()` / `restoreScores()` directly.
5. Replace smart-solana's transport internals with the Solana code in this repo. Reconcile new public endpoints into the source-backed cluster registries. Do not bring its breaker or backoff numbers back.

A process that keeps the old `smart-hyperevm` package alongside this adapter still has two independent budget stores. Migrate equivalent clients to one adapter scope, or give the old and new transports separate allowances.

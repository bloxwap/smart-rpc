# @bloxwap/smart-rpc

## 0.10.4

### Patch Changes

- f295850: Eliminate redundant main-thread work in warm-start score persistence:

  - Skip periodic `WarmStart` snapshot creation and `persistence.save()` calls when no score mutations occurred since the previous save (tracking a monotonic `Scoreboard.scoreRevision()` counter alongside dirty flags for `restore()` and failed writes).
  - Defer `localStoragePersistence.save()` serialization (`JSON.stringify`) and `localStorage.setItem` via `requestIdleCallback` (falling back to `setTimeout(..., 0)`), coalescing pending snapshots before flush.
  - Flush deferred `localStoragePersistence` writes synchronously via `flush()` on pool `close()`, `document` `visibilitychange` (`hidden`), and `window` `pagehide` (writing immediately when already hidden).

## 0.10.3

### Patch Changes

- 365dd9f: Repository health sweep covering crash hardening, bundle reduction, and dead-code cleanup:

  - Harden JSON-RPC parsers (`ethereum`, `solana`, `tron`, `bitcoin`, `ton`, `xrpl`) against malformed HTTP 200 HTML/JSON payloads, spec-tolerant `error: null` replies with results, `id: null` error preservation, `Retry-After` header propagation, and strict `http:`/`https:` endpoint URL validation.
  - Harden core error redaction, routing, scoring, budgets, caching, coalescing, warmstart, `PoolShareScope`, `WebSocketPool`, `requestLogs`, `supportsEvmRequest`, and HyperEVM ranking against shared-DAG secret leaks, `__proto__` collisions, quadratic ReDoS, `NaN`/`Infinity` poisoning, throwing getters/Proxies, cyclic/BigInt fingerprints, and post-close warmstart races.
  - Reduce published package size and tree-shaken bundles by separating runtime endpoints from documentation provenance metadata, dropping published sourcemaps, and tightening declaration types across chain registries.
  - Remove unused internal helpers and dead fallback branches while keeping 100% test coverage.

## 0.10.2

### Patch Changes

- 408893c: Security audit fixes and dependency updates:

  - Reject path traversal, dot-segments, percent-encoding, query/fragment injection, and non-canonical aliases in Tron native HTTP API and Bitcoin Esplora REST routing, `RequestScope` enforcement, and caching.
  - Block HTTP redirects (`redirect: "error"` plus 3xx response rejection) across all runtime HTTP RPC clients to prevent redirect-based SSRF and cross-origin custom header leakage.
  - Enforce bounded streaming HTTP response buffering (`maxResponseBytes`, default 16 MiB) across all runtime HTTP RPC clients.
  - Harden secret URL and credential redaction across HTTP and WebSocket transports (including automatic redaction of userinfo/query URLs, normalized `fetchUrl` variants, viem error properties, `data`, `stack`, `DOMException`, and `cause` chains).
  - Enforce `PoolShareScope` credential and policy isolation (`credentials` and `shareId`) in Bitcoin, TON, and XRPL transports.
  - Guard WebSocket `newHeads` forwarding and `observeHead()` against forged block height outliers, bound per-method scoreboard and learned-unsupported maps, and use cryptographically random 128-bit bounded/expiring stateful filter handles.
  - Add peer-median head-outlier rejection and mass-disqualification rewrite safeguards to the HyperEVM registry ranker.
  - Update `viem` to `^2.58.15` and compatible workspace dependencies.

## 0.10.1

### Patch Changes

- 487f989: Process large shared responses once, and keep cache eviction fast at any size.

  - **Concurrent identical reads**: when many callers wait on the same uncached block or `eth_getLogs` response, the cache now ingests it once instead of once per caller. In local benchmarks with 100 callers, CPU time fell about 9x for a block with 200 full transactions and about 3.6x for a 1,000-log query. Single requests and cache hits are unchanged.
  - **Cache eviction**: evicting the oldest entry now takes constant time instead of slowing down as the cache grows.
  - **Fix**: a caller that modifies its result can no longer change what later cache hits return when several callers shared the response.
  - **HyperEVM**: refreshed the public RPC rankings.

## 0.10.0

### Minor Changes

- 63271c3: Add 25 built-in chain transports (21 EVM + Eclipse, Bitcoin, TON, and XRPL), expand keyed providers and request scoping, and verify per-subpath tree-shaking across all 57 subpaths.

  - **12 Tier 2b EVM chain subpaths** (Relay + LI.FI): `@bloxwap/smart-rpc/soneium` (`eip155:1868`), `/katana` (`eip155:747474`), `/plume` (`eip155:98866`), `/cronos` (`eip155:25`), `/ronin` (`eip155:2020`), `/apechain` (`eip155:33139`), `/flow` (`eip155:747`), `/metis` (`eip155:1088`), `/morph` (`eip155:2818`), `/mode` (`eip155:34443`), `/somnia` (`eip155:5031`), and `/stable` (`eip155:988`).
  - **9 Tier 2c EVM chain subpaths** (Relay): `@bloxwap/smart-rpc/bob` (`eip155:60808`), `/boba` (`eip155:288`), `/doma` (`eip155:97477`), `/gensyn` (`eip155:685689`), `/manta` (`eip155:169`), `/shape` (`eip155:360`), `/zora` (`eip155:7777777`), `/mythos` (`eip155:42018`), and `/zircuit` (`eip155:48900`).
  - **4 multi-provider non-EVM chain subpaths** (bringing the package to 57 built-in chains / 68 networks / 240 keyless public endpoints):
    - `@bloxwap/smart-rpc/eclipse` (`solana:eclipse`, `solana:eclipse-testnet`): SVM transport composing the extracted `@smart-rpc/solana/svm` core so Eclipse bundles exclude Solana's public registries.
    - `@bloxwap/smart-rpc/bitcoin` (`bip122:000000000019d6689c085ae165831e93`, `bitcoin:mainnet`, `bitcoin:testnet`, `bitcoin:testnet4`): hybrid Bitcoin Core JSON-RPC + Esplora REST pool with genesis-hash identity verification.
    - `@bloxwap/smart-rpc/ton` (`ton:mainnet`, `ton:-239`, `ton:testnet`, `ton:-3`): TON HTTP API v2 JSON-RPC transport with canonical zero-state `init.root_hash` identity verification.
    - `@bloxwap/smart-rpc/xrpl` (`xrpl:0`, `xrpl:mainnet`, `xrpl:1`, `xrpl:testnet`): XRPL `rippled` JSON-RPC transport with `server_info` `network_id` verification.
  - **Request scoping & keyed providers**: Added `BITCOIN_CATEGORY_METHODS`, `TON_CATEGORY_METHODS`, and `XRPL_CATEGORY_METHODS` scopes in `@bloxwap/smart-rpc` and expanded `createProviders()` across Alchemy, dRPC, Dwellir, and OnFinality (including Bitcoin, TON, and XRPL).
  - **Tree-shaking verification**: Verified all 57 chain subpaths, root imports, and constant-only imports bundle cleanly with zero cross-chain leakage and zero `viem` leakage on non-EVM or root imports.

## 0.9.0

### Minor Changes

- e03b87c: Add 10 built-in EVM chain transports, expand keyed providers, and lock tree-shaking guarantees across all 32 subpaths.

  - **10 new EVM chain subpaths** (bringing the package to 32 built-in chains / 38 networks): `@bloxwap/smart-rpc/unichain` (`eip155:130`), `/worldchain` (`eip155:480`), `/linea` (`eip155:59144`), `/tempo` (`eip155:4217`), `/sonic` (`eip155:146`), `/berachain` (`eip155:80094`), `/scroll` (`eip155:534352`), `/elysium` (`eip155:99901`), `/zksync` (`eip155:324`), and `/megaeth` (`eip155:4326`), each backed by live-verified keyless public RPC registries with measured capabilities and block cadences.
  - **Keyed provider expansion (`createProviders`)**: Added live-verified Alchemy, dRPC, and Dwellir endpoints for all 10 new chains and OnFinality endpoints for Unichain, Sonic, zkSync Era, and Scroll.
  - **Tree-shaking hardening & verification**: Kept all new registries side-effect free with `/* @__PURE__ */` URL derivation so constant-only imports drop registries, pools, and `viem`, and expanded esbuild bundle tests verifying every subpath (`ethereum`..`megaeth`, `solana`, `tron`, root `createSmartRpc`, root `createProviders`, and selective multi-chain bundles) excludes unused chains and registries.

## 0.8.0

### Minor Changes

- 6eacb8f: Reduce cold-start latency across all 22 transports.

  - Use `pool.warmup({ maxEndpoints: 2, waitFor: "first" })` to continue after the first matching chain identity. Other checks finish in the background. The default remains `"all"`.
  - A provider that finishes verification while a safe read is pending can fill an open race slot. This can cost an additional read within the configured race width and budgets. Set `race: false` to opt out.
  - EVM HTTP pools use a native JSON-RPC client and load viem on demand for WebSockets. With `batch: "auto"`, eligible endpoints can verify identity and report a head in one HTTP POST during `probe()`. Both RPC items count toward provider budgets, and the pool discards unverified heads.
  - Reduce work in endpoint scoring, cache lookups, coalescing, log indexing, and Solana and Tron method checks. Reuse verified identity results for eligible identity reads and skip redundant background head probes.

## 0.7.0

### Minor Changes

- 53d78f2: Core router speedups, WebSocket resilience improvements, stress benchmark gates, and faster burst-verified public RPC defaults across all 22 supported chains:

  - **Core router & cache performance**:
    - Raised default `cache.hotMinReads` from `1` to `2`, eliminating one-shot background cache refresh storms (cutting upstream sends per success by ~59% and HTTP 429 throttles by ~96% across live benchmarks).
    - Excluded background cache refreshes and health probes from foreground `inflight` counts so maintenance traffic cannot skew endpoint routing scores.
    - Softened light-concurrency queueing inflation (`1 + 0.25*q + queueWeight*q^2`) so concurrent reads stay on fast leaders while preserving quadratic overload shedding under saturation.
    - Replaced the 100ms cold-start backup hedge timer with immediate parallel top-2 `eth_chainId` verification when racing is enabled and operation budget permits (cutting stalled-primary cold-start escape from ~125ms to ~33ms).
    - Optimized `Scoreboard` hot paths (`O(1)` `#inflight()`, `O(E)` fast-path `#heads()`, in-place history trimming, and `O(1)` `#lag()` at tip).
  - **WebSocket connection & failover reliability**:
    - Fixed viem async `getRpcClient()`/`getSocket()` handling in `connectViem()`, deduplicated connection-level `eth_chainId` verification, and shared a single socket close listener per WebSocket connection.
    - Parallelized `WebSocketPool` failover subscription replay and added idle-triggered active liveness heartbeats (`heartbeatInterval` / `heartbeatTimeout`) to detect half-open blackholed sockets.
  - **Public RPC registry refresh (all 22 chain packages)**:
    - Substituted fast, burst-tested keyless endpoints (Sentio, Nodies, Tenderly, OAT, Ankr, BNB Ninicoin, Pocket) with live-verified `archive`, `maxBatchSize`, `maxLogBlockRange`, and `precompiles` capabilities—cutting median router p50 from 79.2ms to 48.6ms (-38.7%) and mean router p95 from 158.5ms to 95.0ms (-40.0%) across 21 benchmarked chains (including HyperEVM 89.3ms → 48.4ms p50, Ethereum 75.1ms → 41.6ms, Arbitrum 90.0ms → 45.4ms, Base 90.6ms → 45.5ms, Etherlink 133.1ms → 46.6ms, Mantle 102.1ms → 45.8ms).
    - Removed burst-failing `*.rpc.thirdweb.com` public-good defaults and slow 190–712ms defaults; verified 109/109 endpoints passing live identity, head, balance, and call checks.
    - Updated HyperEVM's weekly ranker probe to skip the HyperCore precompile probe for endpoints declaring `capabilities.precompiles: false`.
  - **Offline stress benchmark suite (`pnpm bench:stress`)**:
    - Added loopback HTTP/WebSocket fault-injection harness and 47 SLO regression gates covering connection speed, reconnection/blackhole failover, 1,000 RPS open-loop traffic, overload backpressure, and soak stability.

## 0.6.1

### Patch Changes

- 3cc9fc0: Bump the org security workflows to v1.1.1.

## 0.6.0

### Minor Changes

- 41422d5: Add Tron support at `@bloxwap/smart-rpc/tron`. `tron()` routes Tron's native FullNode / SolidityNode HTTP API (`/wallet/*`, `/walletsolidity/*`) for reads and broadcasts, and its EVM-compatible JSON-RPC (`/jsonrpc`, `eth_*`), through one pool on mainnet, Shasta, or Nile, registered under CAIP-2 ids such as `tron:mainnet` and `tron:0x2b6653dc`. `createProviders()` expands TronGrid, Alchemy, and Dwellir keys to Tron endpoints, and request scoping gains `TRON_CATEGORY_METHODS` / `TronRequestCategory`.

### Patch Changes

- 5d3029f: Fix issues found reviewing the routing, cache, and budget wins:

  - **Budgets**: `costByMethod` now charges each bucket in its own units, so an endpoint's requests-per-second bucket (or a learned one) is no longer charged a provider's compute units. A call costing more than a bucket's capacity is still admitted once the bucket is full, but is charged in full, so heavy methods keep to the configured rate (previously up to several times over). Spare/probe funding checks use the same rule.
  - **Coalescing**: a caller that joins an in-flight read started by another batch or request no longer inherits that starter's deadline or attempt ceiling; if the shared run ended because the starter's operation ran out, the joiner retries once under its own.
  - **Cache**: timed answers (HyperCore precompiles) whose lifetime is shorter than the refresh tick are no longer refreshed in the background, which spent a read per key per tick on answers that mostly expired unread.
  - **HyperEVM**: the dual-network transport's `observeHead()` now requires `chainId` instead of feeding one head to both networks; `cache: { timedMaxAgeMs: undefined }` keeps the 500ms default, and a smaller `maxAgeMs` also caps it.
  - **Solana**: secret-URL scrubbing no longer replaces a `DOMException` abort/timeout with a `TypeError`; `getSignaturesForAddress` is coalesced but no longer cached and refreshed in the background.
  - **WebSocket pool**: subscriptions made during a failover are replayed instead of silently dropped, `unsubscribe()` no longer throws when no upstream exists, heads below the highest seen are dropped (no cache wipe on failover to a lagging endpoint), a closed RPC pool no longer blocks `onData`, and reconnects after a total outage retry with capped, jittered backoff.
  - **Logs**: `requestLogs()` bisects only on range/size-limit errors (not API-key or plan errors) and checks every per-endpoint error.
  - **Rate limits**: `x-ratelimit-reset` values given as epoch milliseconds are recognized.
  - **Priority**: identical reads at different priorities no longer share one in-flight call; each shared-pool lease keeps its own `setPriority` (it no longer reroutes other tenants); `createSmartRpc().priority()` reports the transports' common priority (`"normal"` when they differ) instead of the first transport's. A caller that joins a background refresh refused for budget retries under its own rules.
  - **Capabilities**: `precompiles: false` also routes `eth_estimateGas`, `eth_createAccessList` and `debug_traceCall` to precompiles away from the endpoint.
  - **WebSocket listeners**: viem socket `close` listeners are removed when a subscription ends or the socket is replaced, instead of piling up across failovers.
  - **Core**: `isRangeLimitError()` is exported; `requestLogs()` uses it, so range-limit wording lives in one place.

  Speedups:

  - Cache and coalescing keys are built roughly 5× faster (no cycle-tracking set, an insertion sort for small key sets, plain quoting for strings that need no escaping): cache hits +40–50%, request planning +60% in the core benchmark.
  - A settled call's signal is aborted with a shared reason instead of a fresh `DOMException`, which took a quarter of the pool's per-request CPU; pool `request()` throughput rose about 40% with instant endpoints.
  - Budget checks no longer allocate per candidate during endpoint picks.

## 0.5.0

### Minor Changes

- 662dc91: Add multi-chain keyed providers (`createProviders`), request scoping (`scope`) and zero-chatter `onDemand` mode, dynamic connector priority (`priority` / `setPriority`), multi-endpoint WebSocket failover (`createWebSocketPool`), and HyperEVM / core routing, cache, and budget wins:

  - **Multi-chain keyed providers (`createProviders`)**: Pass runtime API keys or domain-restricted client IDs (Alchemy, dRPC, Dwellir, thirdweb, OnFinality, custom definitions, and per-chain endpoints) to automatically expand across supported EVM chains and Solana with redacted public labels/URLs, secret-URL error scrubbing (including Solana `fetchFn` errors), fixed keyed weights (`weight: 2`, `weighting: "fixed"`), and cross-chain shared `providerBudget` (`crossChainBudget: true`).
  - **Dynamic connector priority (`priority` / `setPriority`)**: Adjust routing priority (`"low"`, `"normal"`, `"high"`) dynamically on any pool, dual-network `hyperevm()`, or `createSmartRpc()` connector—or per request via `request.priority`—applying soft weight multipliers by endpoint `tier` (`"free"` / `"keyed"`) and `transport` (`"http"` / `"websocket"`) with automatic failover.
  - **Request scoping (`scope`) and `onDemand` mode**: Scope pools or individual keyed providers by category (`state`, `gas`, `writes`, `blocks`, `transactions`, `logs`, `filters`, `meta`, `debug`, `trace`) or exact methods, and set `onDemand: true` for WebSocket-first apps to disable background probes, hot-key refreshes, and racing.
  - **WebSocket failover & head bridge**: Add `createWebSocketPool()` with verified multi-endpoint failover, automatic subscription replay, and `pool.observeHead()` to feed WS `newHeads` directly into head tracking, local `eth_blockNumber`, and reorg invalidation without HTTP polling; export verified HyperEVM WebSocket endpoints (`HYPEREVM_MAINNET_WEBSOCKET_ENDPOINTS`, `HYPEREVM_TESTNET_WEBSOCKET_ENDPOINTS`).
  - **Cache, quota, and latency wins**: Add `cache.hotMinReads`, `cache.maxRefreshesPerTick`, `cache.timedMaxAgeMs` (default `500ms` for HyperCore precompiles on HyperEVM), `identityRefreshMs` (default 5 minutes), `mode: "metered"` adaptive-hedge preset, `costByMethod` CU-weighted budgets, `pool.warmup()`, shared `requestBatch()` coalescing, monotonic clock injection in `Coalescer` and `WarmStart`, `x-ratelimit-reset` header fallback, `batch: "auto"`, `capabilities.precompiles`, auto-bisecting `requestLogs()`, selective `blockHashProbeTop`, and refreshed HyperEVM registry (adding Pocket Network, updating verified archive/batch/log capabilities, fixing cold-TLS probe bias, and demoting lagging Stakely).

### Patch Changes

- 662dc91: Coalesce duplicate safe reads within each batch and recognize Solana signature status and address history lookups as safe reads. Cached latest reads now check the endpoint heads once, and immutable hits skip that check.

## 0.4.0

### Minor Changes

- 2a9edad: Add a `weighting` pool option. `"fixed"` (the default) keeps dividing an endpoint's score by its weight for the life of the pool. `"prior"` treats the weight as a belief held before measurement and fades it to neutral over the endpoint's first five latency samples.

  Behaviour change: `hyperevm()` now defaults to `weighting: "prior"`. Its registry weights come from weekly probe history, and as permanent divisors they ranked a 450ms established endpoint ahead of 120ms endpoints with capped weights. Pass `weighting: "fixed"` to keep explicit weights permanent.

  Refresh the HyperEVM and Solana defaults from a live audit on 2026-11-27. HyperEVM: add Purroof Group, and raise the budgets of Hypurrscan, dRPC and PublicNode from 1 to 4 requests/second after each sustained 5 requests/second for 60 seconds (Stakely and the official RPC are unchanged). Solana mainnet: remove Solana Vibe Station, which timed out on every connection, raise PublicNode to 4 requests/second and the official endpoint's burst to 6. On the router benchmark HyperEVM's p50 fell from 561ms to 122ms.

  Document `pool.probe()` for warming a new pool and a longer keep-alive `fetchFn` for Node servers, where the default 4-second idle timeout adds a handshake to requests after a pause.

## 0.3.0

### Minor Changes

- 7ef8901: Re-audit every public registry against live benchmarks: remove dead, stale or persistently throttled endpoints (Celo dRPC, Polygon ZAN, Ink dRPC, Robinhood thirdweb, Etherlink dRPC, Plasma and Solana mainnet Tatum, Solana testnet Web3CDN), add documented replacements (Polygon QuickNode, Celo thirdweb, Ink Pocket, Robinhood GlobalStake, Plasma Tenderly), and correct archive flags, log-range caps, unsupported methods and documented budgets.

  Improve routing quality: time-aligned head lag, block-time-aware lag tolerance per chain (`blockTimeMs` / Solana `slotTimeMs`, now declared by every chain: Ethereum 12s, Polygon 1.5s and Gnosis 5s join the rest, tightening their default `maxLag` from 2 to 1), lagging endpoints no longer lead head-sensitive reads when a fresh endpoint is available, race losers are scored instead of aborted, unsampled endpoints get the second race slot, and races, hedges and cache refreshes spend only spare tokens.

  Rate limits now throttle instead of ejecting: `Retry-After` is honoured exactly (up to 300s), otherwise a short doubling cooldown, with multiplicative budget decrease and additive recovery, and a learned budget for unbudgeted endpoints. A new `throttle` event and `throttledMs` snapshot field report it. Behaviour change: a pool whose only endpoints are all inside a rate-limit hold rejects with `BudgetExhaustedError` for that window rather than ejecting and retrying them.

  Provider restrictions (token-gated methods, address-required log filters, response-size and range ceilings, including messages carried in JSON-RPC `data` or non-JSON-RPC error bodies) fail over to another endpoint without a breaker strike, while genuine invalid-params errors stay terminal.

### Patch Changes

- 7ef8901: Reduce cache-key allocation, avoid redundant LRU updates, and copy cached log results only once while preserving caller isolation. Refresh built-in endpoint ordering from live identity and state-read measurements, remove failing or paid-only public defaults, and refresh HyperEVM's rolling eligibility history. Extend the RPC audit with repeated latency samples and state-method checks.
- 9535054: Classify provider block-range limit errors in linear time. A long, crafted error message from an endpoint could previously stall the event loop for seconds while the failover check ran.
- 7ef8901: Start fresh HyperEVM default pools in their curated eligible endpoint order until a request-latency sample or restored score exists. Then resume normal weighted routing. Custom endpoint weights retain the previous startup behavior; `coldStart: "weighted"` explicitly opts out. Identity verification, capability checks, rate budgets, and circuit breakers still apply.
- 7ef8901: Handle both outcomes of a shared identity check, so a policy hook that throws while the check is failing rejects the call without also raising an unhandled promise rejection.

## 0.2.2

### Patch Changes

- 056e7be: Raise the `viem` dependency range to `^2.57.20` so the published package picks up ox 0.14.67's ABI decode size cap.

## 0.2.1

### Patch Changes

- e4cd714: Publish with npm trusted publishing (OIDC) and provenance instead of an automation token.

## 0.2.0

### Minor Changes

- a5c4630: Add eighteen EVM chain transport subpaths with documented public endpoints and chain-specific capabilities. Harden shared operation budgets, provider quotas, method safety, pinning, caching, batching, and dedicated WebSocket sessions across the transports.
- 9df94f3: Enforce pool invariants that were previously assumptions. Solana unknown methods are single-shot, `earliest` is not rewritten to `0x0`, `getTransaction` is cached without an age limit only at `finalized`, and HyperEVM probes `eth_getBlockByNumber("latest", false)` so a forward reorg drops cached state. Sharing keys, chain ids, breaker and score settings, clocks, and JSON-RPC replies are validated.
- 4f2f051: Add canonical read-cache plans, bounded hot-key background refresh, immutable-params memoization, and fresh monotonic local block numbers. Preserve chain-specific finality policies, HyperCore precompile cache keys, capability and budget checks, exact-block proof requirements, and zero-capacity refresh suppression across every transport.
- 4f2f051: Rank HyperEVM mainnet defaults from rolling identity, head/lag, per-method latency, HyperCore precompile, and realistic log-range observations. Apply established and new-node weight caps, preserve explicit endpoint overrides and registry metadata, and add a bounded pull-request workflow with bad-run rewrite safeguards.
- ad87045: Initial release of `@bloxwap/smart-rpc`. One package: import the core from the root and each chain from a subpath. Transports are compiled in and are not separate installs.
- e50e9ea: Add source-backed public RPC registries for Ethereum, HyperEVM, and Solana, with provider budgets and method restrictions feeding the existing smart transport. Export registry metadata through the chain subpaths and add an opt-in identity/head checker.

  Forward timeout cancellation to upstream requests, coalesce overlapping health probes, reserve foreground capacity during automatic probes, and reject malformed Solana responses so they trigger fallback.

- 4f2f051: Add bounded rolling `eth_getLogs` indexes with exact tail fetching, hot-key refresh, reorg invalidation, shared cache accounting, and capability-safe fallback to original latest queries. Preserve HyperEVM-only immutable block-hash results and latest-only public provider restrictions.
- 4f2f051: Add factory-scoped pool leases with shared learned state, cache, coalescing, probe scheduling, and coordinated endpoint/provider budgets across all built-in transports. Add a viem adapter with equivalent-client reuse and safe independent close behavior.
- 4f2f051: Add opt-in warm-start score persistence to every pool transport. Export validated versioned score snapshots, weak restore priors, sync/async storage adapters with throttled saves and telemetry, and a safe `localStorage` adapter.

### Patch Changes

- 37fa6c8: Expire idle hot keys before head-driven refreshes, including when periodic refresh is disabled. Return successful full log responses without a duplicate RPC when the rolling window or storage limit cannot retain the entire query.
- 4f2f051: Include the package license in the published tarball and update documentation links for the new Fumadocs application.

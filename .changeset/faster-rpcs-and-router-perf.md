---
"@bloxwap/smart-rpc": minor
---

Core router speedups, WebSocket resilience improvements, stress benchmark gates, and faster burst-verified public RPC defaults across all 22 supported chains:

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

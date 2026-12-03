---
"@bloxwap/smart-rpc": patch
---

Fix issues found reviewing the routing, cache, and budget wins:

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

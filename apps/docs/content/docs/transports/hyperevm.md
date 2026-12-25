---
title: HyperEVM
description: "HyperEVM mainnet (eip155:999) and testnet (eip155:998) transport defaults, cold-start ordering, and precompile flags."
---

`hyperevm()` composes the shared Ethereum adapter for HyperEVM mainnet (`eip155:999`) and testnet (`eip155:998`). Both use HYPE with 18 decimals. Pass `chainId: 999` or `chainId: 998` to select one network. Registration does not open a connection; `eth_chainId` is checked before an endpoint receives a user call.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { hyperevm } from "@bloxwap/smart-rpc/hyperevm";

const rpc = createSmartRpc({ transports: [hyperevm()] });
await rpc.request({ chainId: "eip155:999", method: "eth_blockNumber" });
```

The [official network documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm) lists the mainnet URL `https://rpc.hyperliquid.xyz/evm` and testnet URL `https://rpc.hyperliquid-testnet.xyz/evm`. Both retain a conservative local budget of 1.5 requests/second, burst 3. This stays below the official RPC's [documented 100 requests per minute](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits) and is not a service guarantee. `HYPEREVM_MAINNET_REGISTRY` includes seven eligible defaults: Sentio (`https://hyperevm.rpc.sentio.xyz`), PublicNode, dRPC, and Hypurrscan use 4 requests/second, burst 8; Purroof Group uses 3, burst 6; Hyperliquid uses 1.5, burst 3; and Pocket Network uses 10, burst 20 (conservative below its published 2,000 requests/minute/IP limit). Stakely (`rps: 1, burst: 2`) remains in the registry metadata as `eligible: false` and does not enter the active default pool. A 429 still lowers a budget at runtime. Public alternatives and their sources remain exported in `HYPEREVM_MAINNET_REGISTRY` and `HYPEREVM_TESTNET_REGISTRY`.

Fresh default pools use `coldStart: "ordered"`: the curated eligible registry order establishes the initial preference while weights are neutral. After the first sampled request finishes, historical weights and learned scores apply. The weights are priors (`weighting: "prior"`): each one fades to neutral over that endpoint's first five live latency samples, so a capped new node that the pool measures as fast is not held behind a slower established one. Pass `weighting: "fixed"` to keep weights permanent. Restored score books use weighted routing immediately. This avoids choosing a slow established node solely because faster eligible nodes have capped historical weights. Identity checks, failure penalties, capabilities, and request budgets remain enforced throughout.

Set `coldStart: "weighted"` to retain weighted selection from the first call. Explicit endpoint configurations use that behavior by default. Reusing the same pool also retains verified identities and connection state across requests; constructing a pool for each request repeats those startup costs.

## Requested state and capabilities

The official RPC supports latest state reads; historical block and transaction metadata do not imply archive state access. Its capability record disables numeric pinning of latest reads and historical state routing. A request for unsupported state fails or selects a configured capable endpoint; it is never rewritten to latest. The [JSON-RPC reference](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/json-rpc) documents these restrictions.

Five eligible mainnet defaults enable historical archive state routing (`Sentio`, `dRPC`, `PublicNode`, `Purroof Group`, and `Pocket Network`), verified with repeated historical WHYPE balance reads. Hypurrscan and the official RPC answered numeric blocks with current state (and ineligible Stakely answered inconsistently across mixed upstreams), so they keep `archive: false` and never answer historical reads silently from latest state. Numeric pinning of latest reads stays off on public defaults. Observed log ceilings are 10,000 blocks on PublicNode, Purroof Group, and Pocket Network, 1,000 on Sentio and Hypurrscan (and ineligible Stakely), 100 on dRPC's free plan (mainnet and testnet), and 50 on the official RPC. HTTP batching (`batch: true` or `batch: "auto"` to enable batching only on endpoints declaring `capabilities.batch: true`) is supported on verified providers (`maxBatchSize: 3` on dRPC; `maxBatchSize: 5` on Sentio; `maxBatchSize: 10` on PublicNode, Purroof Group, Pocket Network, and Hypurrscan) and remains disabled on the official RPC. Providers that reject HyperEVM extension methods (`Sentio`, `dRPC`, and `Purroof Group` on mainnet; system-tx methods on `dRPC` testnet) declare them in `unsupportedMethods` so extension calls route directly to capable nodes. Sentio also sets `capabilities.precompiles: false` because it does not execute HyperCore read precompiles (`0x…0800`–`0x…08ff`), and you can set `capabilities.precompiles: false` on any custom endpoint with the same restriction so precompile calls route only to capable nodes. The ranking probe caps its log page at each endpoint's declared range, so a documented limit is not counted as downtime. Public defaults otherwise disable unverified debug/trace, subscription, and additional finality-tag capabilities. These flags control what this client enables; they do not assert that every public provider lacks those features. Supply verified capabilities with a dedicated endpoint to opt in:

```ts
const transport = hyperevm({
  chainId: 999,
  endpoints: [
    "https://rpc.hyperliquid.xyz/evm",
    {
      url: process.env.HYPEREVM_ARCHIVE_RPC!,
      headers: { authorization: `Bearer ${process.env.HYPEREVM_RPC_TOKEN!}` },
      capabilities: { archive: true, pinning: true, blockTags: ["latest", "safe", "finalized"] },
    },
  ],
});
```

Only enable tags that the selected provider supports. Endpoint URLs are opaque; the official RPC has no WebSocket JSON-RPC endpoint. Verified public WebSocket URLs (`wss://hyperliquid-rpc.publicnode.com`, `wss://hyperliquid.drpc.org`, `wss://rpc.purroofgroup.com` on mainnet, and `wss://hyperliquid-testnet.drpc.org` on testnet) are exported separately via `HYPEREVM_MAINNET_WEBSOCKET_ENDPOINTS` and `HYPEREVM_TESTNET_WEBSOCKET_ENDPOINTS` without opening sockets at import or factory construction time. Pass them to `createWebSocketPool({ endpoints: HYPEREVM_MAINNET_WEBSOCKET_ENDPOINTS, expectedChainId: 999, onHead: (head) => pool.observeHead(head) })` for automatic WS failover, subscription replay, and zero-polling head updates into an `onDemand: true` or `mode: "metered"` HTTP pool. On the dual-network transport (no `chainId` option), `observeHead()` requires the head's network, as in `onHead: (head) => transport.observeHead({ ...head, chainId: "eip155:999" })`; omitting `chainId` throws rather than feeding one network's head into the other's head tracking. A provider's WS URL is never synthesized from its HTTP URL. Core filters/subscriptions remain governed by the shared adapter's connection rules.

The official log query limits are 50 blocks and four topic positions. Use the exported `requestLogs(pool, filter, { maxBlockRange: 50, minBlockRange: 1, autoBisect: true, maxRequests: 100 })` helper with a selected-network pool to split explicit numeric ranges while preserving filters and ordering. With `autoBisect: true` (default), chunks that hit a provider restriction error are recursively bisected down to `minBlockRange` within `maxRequests` without returning partial results. Direct oversized requests and excessive topic positions are rejected before sending a log call. Historical-state gating does not prevent historical log queries. Range splitting consumes the same operation budget as retries and hedges. No HTTP batch maximum is assumed for HyperEVM.

Rolling log indexes share the cache's entry/byte bounds and reorg invalidation. Public latest-only endpoints never receive a latest-derived numeric cache fetch: the transport sends the unchanged original latest query and does not index that unpinned response. Confirmed block-hash log results are immutable under HyperEVM policy; other chains keep them fresh and reorg-bounded.

## HyperCore and gas behavior

HyperEVM's small and large blocks share an increasing EVM block-number sequence. `eth_gasPrice` and `eth_bigBlockGasPrice` return separate base fees, and `eth_usingBigBlocks` reports an account's block mode. The transport forwards those values unchanged and does not calculate Ethereum slot or finality timing. The [dual-block specification](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/dual-block-architecture) explains this distinction.

`HYPEREVM_SAFE_METHODS` permits those read extensions and `eth_getSystemTxsByBlockHash` / `eth_getSystemTxsByBlockNumber` to use shared safe-read routing. Caller `nonIdempotentMethods` still overrides the allowlist. System-transaction fields remain intact. Transaction submissions do not race, cache or coalesce. A selected-network transport exposes `requestBatch()` with ordered success/error results and one shared operation budget. A dual-network transport partitions mixed-network batches by each item's explicit chain ID and preserves input order. Each network pool shares one operation budget across its own items. Unknown or missing chain IDs reject only those items without sending them upstream.

Calls to HyperCore read precompiles in `0x…0800`–`0x…08ff` retain their supplied tag when latest pinning is enabled on capable providers, and are excluded from endpoints declaring `capabilities.precompiles: false`. Their cache entries ignore that tag, use age-bounded keys governed by `cache.timedMaxAgeMs` (default `500` ms, capped by `cache.maxAgeMs`; set `0` to bypass caching precompile reads), and refresh on hot-key ticks. `finalized`-tag reads, EIP-1898 `{ blockHash }` reads, and `blockHash` log queries use immutable entries under HyperEVM's cache policy, while numbered state, transactions, and receipts stay bounded fresh entries and block-hash probes invalidate cached state on any observed reorg; pending inclusion results are never retained. Ordinary archive state availability does not guarantee historical hypothetical precompile results. See the [read-precompile reference](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/interacting-with-hypercore).

HyperEVM uses Cancun without blobs. The client preserves RPC results rather than inventing blob support or replacing a zero priority-fee quote. Error code `10055` alone is not a retry verdict: nonce, funds and underpriced replacement messages are deterministic, while a duplicate transaction hash is handled as already known. Shared core error classification supplies these rules.

Blocks arrive every about 1s for small blocks on mainnet and testnet (measured 2026-11-08: 1,000 mainnet blocks in 983s), so the factory passes `blockTimeMs: 1000` and the default `headLag.maxLag` is 1 block, about one second of staleness. An endpoint further behind does not lead, race or hedge `latest`, `pending` or other head reads while a fresh endpoint can serve them; it still serves block-number, block-hash, `safe`/`finalized` and transaction reads, and remains a failover. Pass `blockTimeMs` or `headLag: { maxLag }` to change it.

## Verification

`pnpm --filter @smart-rpc/hyperevm test` runs offline identity, pool-isolation, budget, precompile, capability, log-range and extension/error fixtures. Shared Ethereum/core tests cover cancellation, batching partial results, stale heads and probe failure accounting. Public smoke checks are explicit:

```sh
SMART_RPC_LIVE_HYPEREVM=1 pnpm --filter @smart-rpc/hyperevm test
```

The smoke test checks the official mainnet identity, head, gas quotes and a one-block log query. It does not claim archive, WS or finality-tag support and never runs by default in CI. Documentation was reviewed on 2026-11-06; public endpoint availability can change.

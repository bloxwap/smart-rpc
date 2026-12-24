---
title: Monad
description: "Monad mainnet transport (eip155:143) defaults, native MON metadata, batch ceilings, and eth_getLogs block limits."
---

`monad()` registers `eip155:143`, with native currency MON (18 decimals). It composes the shared Ethereum adapter and core pool; routing, identity quarantine, retries, coalescing, cancellation and breaker accounting stay in core.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { monad } from "@bloxwap/smart-rpc/monad";

const rpc = createSmartRpc({ transports: [monad()] });
await rpc.request({ chainId: "eip155:143", method: "eth_blockNumber" });
```

`MONAD_MAINNET_REGISTRY` (re-verified on 2026-12-08 alongside the [network registry](https://docs.monad.xyz/developer-essentials/network-information)) supplies five keyless HTTP defaults:

| Endpoint | Local budget | Items per batch | Historical state | `eth_getLogs` blocks |
| --- | --- | --- | --- | --- |
| `monad-mainnet.rpc.sentio.xyz` (Sentio) | 20/s, burst 20 | 5 | No | 1,000 |
| `rpc3.monad.xyz` (Ankr) | 20/s, burst 20 (300/10s) | 10 | No | 1,000 |
| `monad.gateway.tenderly.co` (Tenderly) | 20/s, burst 20 | 10 | No | 1,000 |
| `rpc2.monad.xyz` (Goldsky Edge) | 20/s, burst 20 (300/10s) | 10 | Yes | Not limited by the registry |
| `rpc.monad.xyz` (Monad Foundation) | 2/s, burst 3 (20/s; 5 batches/s) | 100 | Yes | 100 |

These are conservative local limits, not uptime guarantees. Each provider has its own provider group: Foundation uses 2 requests/s, burst 3 (also keeping singleton batches below its documented 5 batches/s limit); Sentio, Ankr, Tenderly, and Goldsky Edge each use 20/s, burst 20. Identity checks and probes consume those budgets. Sharing applies inside one pool, not across processes or other applications using the same IP. `batch` remains opt-in and each endpoint caps batch size. Custom endpoints replace defaults and accept headers and capability overrides.

Sentio, Ankr, and Tenderly exclude historical-state and debug requests and numeric latest-state pinning; historical state and numeric pinning route to Goldsky Edge and Monad Foundation. Historical requests are never changed to latest. Advertised WebSocket URLs are exported as metadata; default pools use HTTP. Wide `eth_getLogs` requests above 100 blocks skip `rpc.monad.xyz`, and ranges above 1,000 blocks route to Goldsky Edge.

Monad produces a block about every 300ms (measured 2026-11-08: 1,000 blocks in 304s). The factory passes `blockTimeMs: 300`, so the default `headLag.maxLag` is 3 blocks, about one second (it was a fixed ten-block grace before). An endpoint further behind does not lead, race or hedge head reads while a fresh endpoint can. `MONAD_HEAD_LAG` keeps the ten-second stale threshold and 200-block outlier threshold and no longer sets `maxLag`. All of these can be overridden through `blockTimeMs` or `headLag`. These are routing settings, not finality timing. `latest`, `safe`, `finalized` and `pending` pass through distinctly, and extra result fields are preserved. Trace calls retain their explicit options object. [Historical state availability](https://docs.monad.xyz/developer-essentials/historical-data) is a provider property.

Run deterministic fixtures with `pnpm --filter @smart-rpc/monad test`. Optional capability checks use `MONAD_RPC_INTEGRATION=1 pnpm --filter @smart-rpc/monad test` and `MONAD_WS_INTEGRATION=1 pnpm --filter @smart-rpc/monad test`. They check identity, tags, archive reads, batch partial errors and documented WebSocket addresses. They do not stress provider ceilings or run in ordinary CI.

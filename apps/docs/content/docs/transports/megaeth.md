---
title: MegaETH
description: "MegaETH mainnet transport (eip155:4326) defaults, EVM block cadence, verified archive coverage, and provider registry notes."
---

`megaeth()` serves MegaETH mainnet (`eip155:4326`) with native ETH (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { megaeth } from "@bloxwap/smart-rpc/megaeth";

const rpc = createSmartRpc({ transports: [megaeth()] });
await rpc.request({ chainId: "eip155:4326", method: "eth_blockNumber" });
```

`MEGAETH_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: dRPC, MegaETH official (`https://mainnet.megaeth.com/rpc`), Sentio, Tenderly, and GlobalStake. All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** dRPC, MegaETH official, Tenderly, and GlobalStake returned distinct historical nonces at block 1 and mid-history (`archive: true`). Sentio pruned early blocks (`archive: false`).
- **Finality tags:** All five defaults agreed on exact `safe` and `finalized` block heights, while Sentio's `earliest` height differed; `blockTags` defaults to `["latest", "pending", "safe", "finalized"]`.
- **HTTP batching and logs:** Batching caps at 3 items on dRPC, 5 on Sentio, and 10 on MegaETH official, Tenderly, and GlobalStake. dRPC, MegaETH official, and Sentio exclude stateful filter methods; dRPC and Sentio cap `eth_getLogs` at 100 blocks.

Standard EVM blocks arrive every ~1s (measured 2026-12-17: 1,000 blocks in 1,000s; mini-blocks stream separately at ~10ms), so the factory sets `blockTimeMs: 1000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir, and thirdweb.

---
title: World Chain
description: "World Chain mainnet transport (eip155:480) defaults, verified archive coverage, and provider configuration."
---

`worldchain()` serves World Chain mainnet (`eip155:480`) with native ETH (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { worldchain } from "@bloxwap/smart-rpc/worldchain";

const rpc = createSmartRpc({ transports: [worldchain()] });
await rpc.request({ chainId: "eip155:480", method: "eth_blockNumber" });
```

`WORLDCHAIN_MAINNET_REGISTRY` contains two keyless HTTPS defaults verified live on 2026-12-17: the official Alchemy-backed public endpoint (`https://worldchain-mainnet.g.alchemy.com/public`) and dRPC (`https://worldchain.drpc.org`). The smaller pool is intentional: other public candidates returned 404 or failed 8-request concurrent burst checks.

- **Historical state (`archive`):** Both defaults served distinct historical nonces at block 1 and mid-history and are marked `archive: true`.
- **Finality tags:** Both defaults agreed on `safe`, `finalized`, and `earliest` block heights during review, so `blockTags` includes `["latest", "pending", "safe", "finalized", "earliest"]`.
- **HTTP batching and logs:** Batching caps at 10 items on the official public endpoint and 3 on dRPC. Both cap `eth_getLogs` spans at 100 blocks and exclude stateful filter methods.

Blocks arrive every ~2s (measured 2026-12-17: 1,000 blocks in 2,000s), so the factory sets `blockTimeMs: 2000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir, and thirdweb.

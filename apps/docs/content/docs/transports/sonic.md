---
title: Sonic
description: "Sonic mainnet transport (eip155:146) defaults, verified archive coverage, batch caps, and provider registry notes."
---

`sonic()` serves Sonic mainnet (`eip155:146`) with native S (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { sonic } from "@bloxwap/smart-rpc/sonic";

const rpc = createSmartRpc({ transports: [sonic()] });
await rpc.request({ chainId: "eip155:146", method: "eth_blockNumber" });
```

`SONIC_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: dRPC, Sentio, Tenderly, PublicNode, and Sonic Labs official (`https://rpc.soniclabs.com`). All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** All five defaults returned distinct historical state at block 1 and are marked `archive: true`.
- **Finality tags:** All five defaults answered `safe`, `finalized`, and `earliest` consistently, so `blockTags` includes `["latest", "pending", "safe", "finalized", "earliest"]`.
- **HTTP batching and logs:** Batching caps at 3 items on dRPC, 5 on Sentio and Tenderly, and 10 on PublicNode and Sonic Labs official. dRPC and Sentio exclude stateful filter methods and cap `eth_getLogs` at 100 blocks.

Blocks averaged ~1.5s (measured 2026-12-17: 1,546ms over 1,000 blocks), so the factory sets `blockTimeMs: 1500` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir (`sonic-mainnet-archive`), OnFinality, and thirdweb.

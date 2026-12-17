---
title: Elysium
description: "Elysium mainnet transport (eip155:99901) defaults, Orbit block cadence, archive coverage, and provider registry notes."
---

`elysium()` serves Elysium mainnet (`eip155:99901`), Kinetiq's Arbitrum Orbit L2 settling to HyperEVM with native HYPE (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { elysium } from "@bloxwap/smart-rpc/elysium";

const rpc = createSmartRpc({ transports: [elysium()] });
await rpc.request({ chainId: "eip155:99901", method: "eth_blockNumber" });
```

`ELYSIUM_MAINNET_REGISTRY` contains three keyless HTTPS defaults verified live on 2026-12-17: dRPC, PublicNode, and Elysium official (`https://rpc.elysium.kinetiq.xyz`). All three passed 8-request concurrent burst checks.

- **Historical state (`archive`):** dRPC and Elysium official returned distinct historical contract state at block 1 vs latest (`archive: true`). PublicNode prunes historical state (`archive: false`).
- **Finality tags:** All three defaults agreed on `safe`, `finalized`, and `earliest` block heights, so `blockTags` includes `["latest", "pending", "safe", "finalized", "earliest"]`.
- **HTTP batching and logs:** Batching caps at 3 items on dRPC and 10 on PublicNode and Elysium official. dRPC excludes stateful filter methods and caps `eth_getLogs` at 100 blocks.

Blocks arrive every ~120ms (measured 2026-12-17: 110–124ms over 100 and 1,000 blocks), so the factory sets `blockTimeMs: 120` (default `headLag.maxLag: 8`, about one second of staleness). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir (`elysium-mainnet-archive`), and thirdweb.

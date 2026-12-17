---
title: Berachain
description: "Berachain mainnet transport (eip155:80094) defaults, verified archive coverage, batch caps, and provider registry notes."
---

`berachain()` serves Berachain mainnet (`eip155:80094`) with native BERA (18 decimals). It composes the Ethereum adapter and core pool, sharing routing, retries, cancellation, budgets, caches, and identity quarantine with other EVM transports.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { berachain } from "@bloxwap/smart-rpc/berachain";

const rpc = createSmartRpc({ transports: [berachain()] });
await rpc.request({ chainId: "eip155:80094", method: "eth_blockNumber" });
```

`BERACHAIN_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: Sentio, dRPC, Berachain official (`https://rpc.berachain.com`), PublicNode, and Tenderly. All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** Sentio, dRPC, Berachain official, and Tenderly returned distinct historical contract state at block 1 vs latest (`archive: true`). PublicNode prunes historical state (`archive: false`).
- **Finality tags:** All five defaults answered CometBFT `safe`, `finalized`, and `earliest` tags consistently, so `blockTags` includes `["latest", "pending", "safe", "finalized", "earliest"]`.
- **HTTP batching and logs:** Batching caps at 3 items on dRPC, 5 on Sentio, and 10 on Berachain official, PublicNode, and Tenderly. Sentio and dRPC exclude stateful filter methods and cap `eth_getLogs` at 100 blocks.

Blocks arrive every ~2s (measured 2026-12-17: 1,000 blocks in 2,000s), so the factory sets `blockTimeMs: 2000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir, and thirdweb.

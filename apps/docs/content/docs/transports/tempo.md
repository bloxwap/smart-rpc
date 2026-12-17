---
title: Tempo
description: "Tempo mainnet transport (eip155:4217) defaults, stablecoin gas metadata, archive coverage, and provider registry notes."
---

`tempo()` serves Tempo mainnet (`eip155:4217`), a payments-focused Layer 1 EVM chain where fees are paid in supported USD stablecoins (`TEMPO_NATIVE_CURRENCY`: USD, 18 decimals). It composes the Ethereum adapter and core pool, passing raw EVM quantities and error details through unchanged.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { tempo } from "@bloxwap/smart-rpc/tempo";

const rpc = createSmartRpc({ transports: [tempo()] });
await rpc.request({ chainId: "eip155:4217", method: "eth_blockNumber" });
```

`TEMPO_MAINNET_REGISTRY` contains four keyless HTTPS defaults verified live on 2026-12-17: dRPC, Tenderly, PublicNode, and Tempo official (`https://rpc.tempo.xyz`). All four passed 8-request concurrent burst checks.

- **Historical state (`archive`):** dRPC, Tenderly, and Tempo official returned distinct historical nonces at block 1 and mid-history (`archive: true`). PublicNode requires a personal token for archive state (`archive: false`).
- **Finality tags:** All four defaults agreed on deterministic `safe`, `finalized`, and `earliest` block tags, so `blockTags` includes `["latest", "pending", "safe", "finalized", "earliest"]`.
- **HTTP batching and logs:** Batching caps at 3 items on dRPC and 10 elsewhere. dRPC excludes stateful filter methods and caps `eth_getLogs` at 100 blocks. PublicNode excludes `eth_getLogs`.

Blocks arrive every ~500ms (measured 2026-12-17: 537–540ms over 100 and 1,000 blocks), so the factory sets `blockTimeMs: 500` (default `headLag.maxLag: 2`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir, and thirdweb.

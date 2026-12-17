---
title: zkSync Era
description: "zkSync Era mainnet transport (eip155:324) defaults, verified archive coverage, batch caps, and provider registry notes."
---

`zksync()` serves zkSync Era mainnet (`eip155:324`) with native ETH (18 decimals). It composes the Ethereum adapter and core pool, preserving raw zkSync Era RPC fields, receipts, and custom EIP-712 transaction responses without reinterpretation.

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { zksync } from "@bloxwap/smart-rpc/zksync";

const rpc = createSmartRpc({ transports: [zksync()] });
await rpc.request({ chainId: "eip155:324", method: "eth_blockNumber" });
```

`ZKSYNC_MAINNET_REGISTRY` contains five keyless HTTPS defaults verified live on 2026-12-17: dRPC, Sentio, zkSync official (`https://mainnet.era.zksync.io`), Tenderly, and Pocket Network. All five passed 8-request concurrent burst checks.

- **Historical state (`archive`):** Sentio, zkSync official, and Tenderly returned distinct historical state at block 1 (`archive: true`). dRPC and Pocket Network pruned old history (`archive: false`).
- **Finality tags:** All five defaults agreed on `safe` and `finalized` heights during review, while dRPC and Pocket rejected `earliest`; `blockTags` defaults to `["latest", "pending", "safe", "finalized"]`.
- **HTTP batching and budgets:** Batching caps at 3 items on dRPC, 5 on Sentio and Tenderly, and 10 on zkSync official and Pocket Network. Pocket Network retains its published 2,000 requests/IP/minute limit (`rps: 33`). dRPC and Sentio exclude stateful filter methods and cap `eth_getLogs` at 100 blocks.

The factory sets `blockTimeMs: 1000` (default `headLag.maxLag: 1`). Keyed expansion via `createProviders()` supports Alchemy, dRPC, Dwellir (`zksync-era-mainnet-full`), OnFinality, and thirdweb.

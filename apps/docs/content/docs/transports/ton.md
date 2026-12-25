---
title: TON
description: TON HTTP API v2 JSON-RPC transport with zero-state init hash verification and masterchain seqno tracking.
---

`@bloxwap/smart-rpc/ton` routes TON mainnet (`ton:mainnet`, `ton:-239`) and testnet (`ton:testnet`, `ton:-3`) over TON HTTP API v2 JSON-RPC (`getMasterchainInfo`, `getAddressBalance`, `getAddressInformation`, `runGetMethod`, `estimateFee`, `sendBoc`) with canonical zero-state `init.root_hash` identity checks.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { ton } from "@bloxwap/smart-rpc/ton";

const rpc = createSmartRpc({ transports: [ton()] });
const info = await rpc.request({ chainId: "ton:mainnet", method: "getMasterchainInfo" });
```

## Verified public defaults

Verified live on 2026-12-17:

| Network | Provider | URL | Budget |
| :--- | :--- | :--- | :--- |
| Mainnet | Toncenter | `https://toncenter.com/api/v2/jsonRPC` | `rps: 1, burst: 1` |
| Testnet | Toncenter | `https://testnet.toncenter.com/api/v2/jsonRPC` | `rps: 1, burst: 1` |

Keyed providers expand automatically ahead of public defaults: `createProviders({ drpc })` covers both TON mainnet and testnet, and `createProviders({ alchemy })` covers TON mainnet (or pass a Toncenter `X-API-Key` header via `endpoints`).

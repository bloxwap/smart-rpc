---
title: Eclipse
description: Eclipse SVM Layer 2 transport composing @smart-rpc/solana with Eclipse mainnet and testnet genesis verification.
---

`@bloxwap/smart-rpc/eclipse` routes Eclipse SVM mainnet (`solana:eclipse`, `solana:EAQLJCV2mh23BsK2P9oYpV5CHVLDNHTxYss3URrNmg3s`) and testnet (`solana:eclipse-testnet`) by composing the Solana JSON-RPC pool with Eclipse's genesis hash checks and ~350ms slot cadence.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { eclipse } from "@bloxwap/smart-rpc/eclipse";

const rpc = createSmartRpc({ transports: [eclipse()] });
const slot = await rpc.request({ chainId: "solana:eclipse", method: "getSlot" });
```

## Verified public defaults

Verified live on 2026-12-17 (~350ms slot cadence; official public RPC enforces ~3 rps):

| Network | Provider | URL | Budget |
| :--- | :--- | :--- | :--- |
| Mainnet | Eclipse | `https://mainnetbeta-rpc.eclipse.xyz` | `rps: 3, burst: 6` |
| Testnet | Eclipse | `https://testnet.dev2.eclipsenetwork.xyz` | `rps: 3, burst: 6` |

For production throughput, pass dedicated Eclipse endpoints (such as Triton, Helius, or BlockPI) via `endpoints` or `createProviders({ custom: { "solana:eclipse": [{ url: "https://..." }] } })`.

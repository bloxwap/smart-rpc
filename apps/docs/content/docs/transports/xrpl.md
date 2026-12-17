---
title: XRP Ledger
description: XRPL JSON-RPC transport with network_id verification, validated ledger tracking, and full-history public defaults.
---

`@bloxwap/smart-rpc/xrpl` routes XRP Ledger mainnet (`xrpl:0`, `xrpl:mainnet`) and testnet (`xrpl:1`, `xrpl:testnet`) over rippled JSON-RPC (`server_info`, `ledger_closed`, `account_info`, `account_lines`, `tx`, `fee`, `submit`) with `network_id` quarantine checks and ~4s validated ledger cadence.

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { xrpl } from "@bloxwap/smart-rpc/xrpl";

const rpc = createSmartRpc({ transports: [xrpl()] });
const ledger = await rpc.request({ chainId: "xrpl:0", method: "ledger_closed" });
```

## Verified public defaults

Verified live on 2026-12-17 (full history from ledger 32,570 across all four mainnet endpoints):

| Network | Provider | URL |
| :--- | :--- | :--- |
| Mainnet | Ripple s1 | `https://s1.ripple.com:51234` |
| Mainnet | Ripple s2 | `https://s2.ripple.com:51234` |
| Mainnet | XRPL Foundation | `https://xrpl.ws` |
| Mainnet | XRPL Cluster | `https://xrplcluster.com` |
| Testnet | Ripple Testnet | `https://s.altnet.rippletest.net:51234` |
| Testnet | XRPL Labs Testnet | `https://testnet.xrpl-labs.com` |

Keyed dRPC credentials (`createProviders({ drpc })`) expand automatically to XRPL mainnet ahead of public defaults.

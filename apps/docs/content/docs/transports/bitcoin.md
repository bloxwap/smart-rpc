---
title: Bitcoin
description: Hybrid Bitcoin Core JSON-RPC and Esplora REST transport with genesis-hash verification and multi-provider defaults.
---

`@bloxwap/smart-rpc/bitcoin` routes Bitcoin mainnet (`bip122:000000000019d6689c085ae165831e93`, `bitcoin:mainnet`), testnet3 (`bitcoin:testnet`), and testnet4 (`bitcoin:testnet4`) over one `@smart-rpc/core` pool supporting both **Bitcoin Core JSON-RPC** (`getblockchaininfo`, `getblockcount`, `getblock`, `estimatesmartfee`, `sendrawtransaction`) and **Esplora REST** (`/blocks/tip/height`, `/address/<addr>/utxo`, `/tx/<txid>`, `POST /tx`).

## Usage

```ts
import { createSmartRpc } from "@bloxwap/smart-rpc";
import { bitcoin } from "@bloxwap/smart-rpc/bitcoin";

const rpc = createSmartRpc({ transports: [bitcoin()] });
const height = await rpc.request({ chainId: "bitcoin:mainnet", method: "getblockcount" });
const fees = await rpc.request({ chainId: "bitcoin:mainnet", method: "/fee-estimates" });
```

## Verified public defaults

Verified live on 2026-12-17:

| Network | Provider | URL | Interfaces |
| :--- | :--- | :--- | :--- |
| Mainnet | PublicNode | `https://bitcoin-rpc.publicnode.com` | JSON-RPC (batch 10) |
| Mainnet | Blockstream | `https://blockstream.info/api` | Esplora REST |
| Mainnet | Mempool.space | `https://mempool.space/api` | Esplora REST |
| Testnet3 | PublicNode | `https://bitcoin-testnet-rpc.publicnode.com` | JSON-RPC (batch 10) |
| Testnet3 | Blockstream | `https://blockstream.info/testnet/api` | Esplora REST |
| Testnet4 | Mempool.space | `https://mempool.space/testnet4/api` | Esplora REST |

Keyed providers (`createProviders({ alchemy, drpc, dwellir })`) expand automatically to Bitcoin JSON-RPC endpoints ahead of public defaults.

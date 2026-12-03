import { describe, expect, test } from "vitest";

import { tron } from "../src/index.js";

const live = process.env.SMART_RPC_LIVE_TRON === "1";

describe.skipIf(!live)("Tron live smoke tests", () => {
  test("queries mainnet native HTTP API and /jsonrpc", async () => {
    const pool = tron({ network: "mainnet", onDemand: true });
    try {
      const block = await pool.request({ method: "wallet/getnowblock" }) as {
        block_header?: { raw_data?: { number?: number } };
      };
      expect(block.block_header?.raw_data?.number).toBeGreaterThan(80_000_000);

      const hexHeight = await pool.request({ method: "eth_blockNumber" }) as string;
      expect(Number.parseInt(hexHeight, 16)).toBeGreaterThan(80_000_000);
    } finally {
      pool.close();
    }
  }, 20_000);

  test("queries Shasta and Nile testnets", async () => {
    const shasta = tron({ network: "shasta", onDemand: true });
    const nile = tron({ network: "nile", onDemand: true });
    try {
      const shastaHeight = await shasta.request({ method: "eth_blockNumber" }) as string;
      expect(Number.parseInt(shastaHeight, 16)).toBeGreaterThan(50_000_000);

      const nileBlock = await nile.request({ method: "wallet/getnowblock" }) as {
        block_header?: { raw_data?: { number?: number } };
      };
      expect(nileBlock.block_header?.raw_data?.number).toBeGreaterThan(50_000_000);
    } finally {
      shasta.close();
      nile.close();
    }
  }, 20_000);
});

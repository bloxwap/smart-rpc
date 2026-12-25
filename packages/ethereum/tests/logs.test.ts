import { describe, expect, test, vi } from "vitest";
import type { RpcPool, RpcRequest } from "@smart-rpc/core";
import { ethereum, requestLogs } from "../src/index.js";

type LogPool = Pick<RpcPool, "request" | "requestBatch">;
type Wire = { id: number; method: string; params: unknown[] };

function mockBatchPool(
  handler: (filter: { fromBlock?: string; toBlock?: string; [key: string]: unknown }) => Promise<unknown> | unknown,
) {
  const sent: { fromBlock?: string; toBlock?: string }[] = [];
  const request = vi.fn(async (req: RpcRequest) => {
    const filter = (req.params as [{ fromBlock?: string; toBlock?: string }])[0];
    sent.push(filter);
    return handler(filter);
  });
  const requestBatch = vi.fn(async (requests: readonly RpcRequest[]) =>
    Promise.allSettled(
      requests.map(async (req) => {
        const filter = (req.params as [{ fromBlock?: string; toBlock?: string }])[0];
        sent.push(filter);
        return handler(filter);
      }),
    ),
  );
  return { pool: { request, requestBatch } as unknown as LogPool, request, requestBatch, sent };
}

describe("requestLogs auto-range sizing and dynamic bisection", () => {
  test("defaults maxBlockRange to 1000 when options are omitted", async () => {
    const { pool, requestBatch } = mockBatchPool(({ fromBlock, toBlock }) => [{ fromBlock, toBlock }]);
    const logs = await requestLogs(pool, { fromBlock: "0x1", toBlock: "0x7d0" }); // blocks 1..2000
    expect(logs).toEqual([
      { fromBlock: "0x1", toBlock: "0x3e8" },
      { fromBlock: "0x3e9", toBlock: "0x7d0" },
    ]);
    expect(requestBatch).toHaveBeenCalledTimes(1);
  });

  test("validates minBlockRange as a positive safe integer not exceeding maxBlockRange", async () => {
    const { pool, request, requestBatch } = mockBatchPool(() => []);
    for (const invalid of [
      { minBlockRange: 0 },
      { minBlockRange: -1 },
      { minBlockRange: 1.5 },
      { minBlockRange: Number.NaN },
    ]) {
      await expect(requestLogs(pool, { fromBlock: "0x1", toBlock: "0xa" }, invalid))
        .rejects.toThrow("requestLogs limits must be positive safe integers.");
    }
    await expect(requestLogs(pool, { fromBlock: "0x1", toBlock: "0xa" }, { maxBlockRange: 10, minBlockRange: 11 }))
      .rejects.toThrow("requestLogs minBlockRange (11) cannot exceed maxBlockRange (10).");
    expect(request).not.toHaveBeenCalled();
    expect(requestBatch).not.toHaveBeenCalled();
  });

  test("recursively bisects failed chunks on provider restriction errors and preserves ascending block order", async () => {
    const { pool, requestBatch } = mockBatchPool(({ fromBlock, toBlock }) => {
      const start = Number.parseInt(fromBlock!, 16);
      const end = Number.parseInt(toBlock!, 16);
      // Blocks 5..8 are dense: reject any range overlapping 5..8 with span > 1.
      if (start <= 8 && end >= 5 && end - start + 1 > 1) {
        const err = Object.assign(new Error("Response is too big"), { code: -32008 });
        throw err;
      }
      const out: { block: number }[] = [];
      for (let b = start; b <= end; b += 1) out.push({ block: b });
      return out;
    });

    const logs = await requestLogs(pool, { fromBlock: "0x1", toBlock: "0xc", address: "0xabc" }, { maxBlockRange: 4 });
    expect(logs).toEqual(Array.from({ length: 12 }, (_, idx) => ({ block: idx + 1 })));
    // Wave 1: [1..4], [5..8] (fails), [9..12]
    // Wave 2: [5..6] (fails), [7..8] (fails)
    // Wave 3: [5..5], [6..6], [7..7], [8..8]
    expect(requestBatch).toHaveBeenCalledTimes(3);
  });

  test("stops bisecting at minBlockRange and rejects without returning partial logs", async () => {
    const { pool, requestBatch } = mockBatchPool(({ fromBlock, toBlock }) => {
      const start = Number.parseInt(fromBlock!, 16);
      if (start <= 2) throw new Error("Response is too big");
      return [{ fromBlock, toBlock }];
    });

    const caught: unknown = await requestLogs(
      pool,
      { fromBlock: "0x1", toBlock: "0x4" },
      { maxBlockRange: 4, minBlockRange: 2 },
    ).catch((err: unknown) => err);

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).message).toContain("no partial result");
    expect((caught as AggregateError).errors).toHaveLength(1);
    // Wave 1: [1..4] (span 4 > 2 -> bisect)
    // Wave 2: [1..2] (span 2 <= 2 -> stop), [3..4] (ok)
    expect(requestBatch).toHaveBeenCalledTimes(2);
  });

  test("does not bisect when autoBisect is false", async () => {
    const { pool, requestBatch } = mockBatchPool(() => {
      throw new Error("Response is too big");
    });

    await expect(
      requestLogs(pool, { fromBlock: "0x1", toBlock: "0x8" }, { maxBlockRange: 8, autoBisect: false }),
    ).rejects.toThrow("no partial result");
    expect(requestBatch).toHaveBeenCalledTimes(1);
  });

  test("does not bisect on non-restriction errors", async () => {
    const { pool, requestBatch } = mockBatchPool(() => {
      throw new Error("internal database outage");
    });

    await expect(
      requestLogs(pool, { fromBlock: "0x1", toBlock: "0x8" }, { maxBlockRange: 8 }),
    ).rejects.toThrow("no partial result");
    expect(requestBatch).toHaveBeenCalledTimes(1);
  });

  test("enforces total maxRequests budget across initial splits and recursive bisections", async () => {
    const { pool, requestBatch, sent } = mockBatchPool(({ fromBlock, toBlock }) => {
      const start = Number.parseInt(fromBlock!, 16);
      const end = Number.parseInt(toBlock!, 16);
      if (end - start + 1 > 1) throw new Error("query returned more than 10000 results");
      return [{ block: start }];
    });

    // Range 1..4 with maxBlockRange=4:
    // Wave 1: [1..4] (1 req, remaining 2)
    // Wave 2: [1..2], [3..4] (2 reqs, total 3, remaining 0) -> both fail, need 4 more > 0
    const caught: unknown = await requestLogs(
      pool,
      { fromBlock: "0x1", toBlock: "0x4" },
      { maxBlockRange: 4, maxRequests: 3 },
    ).catch((err: unknown) => err);

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).message).toContain("exceeding maxRequests 3");
    expect((caught as AggregateError).message).toContain("no partial result");
    expect((caught as AggregateError).errors).toHaveLength(2);
    expect(requestBatch).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(3);
  });

  test("throws when a fulfilled sibling returns a non-array even if another chunk would bisect", async () => {
    const { pool, requestBatch } = mockBatchPool(({ fromBlock }) => {
      if (fromBlock === "0x1") return { malformed: true };
      throw new Error("Response is too big");
    });

    await expect(
      requestLogs(pool, { fromBlock: "0x1", toBlock: "0x4" }, { maxBlockRange: 2 }),
    ).rejects.toThrow("eth_getLogs returned a non-array result.");
    expect(requestBatch).toHaveBeenCalledTimes(1);
  });

  test("bisects end-to-end against an ethereum() pool returning HyperEVM -32008 Response is too big", async () => {
    const logRanges: { fromBlock: string; toBlock: string }[] = [];
    const fetchFn = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const body = JSON.parse(String(init?.body)) as Wire | Wire[];
      const handle = (req: Wire) => {
        if (req.method === "eth_chainId") return { jsonrpc: "2.0", id: req.id, result: "0x1" };
        if (req.method === "eth_getLogs") {
          const filter = req.params[0] as { blockHash?: string; fromBlock?: string; toBlock?: string };
          if (filter.blockHash !== undefined) {
            return { jsonrpc: "2.0", id: req.id, result: [{ blockHash: filter.blockHash }] };
          }
          logRanges.push({ fromBlock: filter.fromBlock!, toBlock: filter.toBlock! });
          const start = Number.parseInt(filter.fromBlock!, 16);
          const end = Number.parseInt(filter.toBlock!, 16);
          if (end - start + 1 > 250) {
            return { jsonrpc: "2.0", id: req.id, error: { code: -32008, message: "Response is too big" } };
          }
          return { jsonrpc: "2.0", id: req.id, result: [{ blockNumber: filter.fromBlock, toBlock: filter.toBlock }] };
        }
        return { jsonrpc: "2.0", id: req.id, result: "0x0" };
      };
      return new Response(JSON.stringify(Array.isArray(body) ? body.map(handle) : handle(body)), {
        headers: { "content-type": "application/json" },
      });
    };

    const pool = ethereum({
      endpoints: ["https://hyperevm.example"],
      fetchFn,
      headLag: false,
      race: false,
      retryCount: 0,
      cache: false,
    });
    try {
      // Default maxBlockRange is 1000; 1..1000 -> fails -> [1..500], [501..1000] -> fail -> 4x250 -> succeed!
      const logs = await requestLogs(pool, { fromBlock: "0x1", toBlock: "0x3e8" });
      expect(logs).toEqual([
        { blockNumber: "0x1", toBlock: "0xfa" },
        { blockNumber: "0xfb", toBlock: "0x1f4" },
        { blockNumber: "0x1f5", toBlock: "0x2ee" },
        { blockNumber: "0x2ef", toBlock: "0x3e8" },
      ]);
      expect(logRanges).toHaveLength(7); // 1 + 2 + 4
      // Tags and blockHash queries still bypass splitting via pool.request
      const byHash = await requestLogs(pool, { blockHash: "0xabc" });
      expect(byHash).toEqual([{ blockHash: "0xabc" }]);
    } finally {
      pool.close();
    }
  });

  test("rejects cleanly with AggregateError when pool.requestBatch omits entries", async () => {
    await expect(
      requestLogs(
        { request: async () => [], requestBatch: async () => [] },
        { fromBlock: "0x1", toBlock: "0x10" },
        { maxBlockRange: 5 },
      ),
    ).rejects.toThrow("One or more log ranges failed; no partial result was returned.");
  });

  test("rejects null filters and defaults null options cleanly", async () => {
    const dummy = { request: async () => [], requestBatch: async () => [] };
    await expect(requestLogs(dummy, null as unknown as Record<string, unknown>)).rejects.toThrow(/filter must be an object/);
    await expect(requestLogs(dummy, { blockHash: "0xabc" }, null as unknown as Record<string, never>)).resolves.toEqual([]);
  });
});

import { describe, expect, test, vi } from "vitest";

import { assignLags, L1_BLOCK_NUMBER_PRECOMPILE, probeEndpoint } from "../.dev/probe.js";
import { HYPEREVM_MAINNET_ENDPOINTS, HYPEREVM_MAINNET_REGISTRY } from "../src/registry.js";
import {
  LOGS_RANGE_BLOCKS,
  LOGS_RANGE_PROBE,
  MAX_ELIGIBLE_MEDIAN_LAG,
  PRECOMPILE_PROBE,
  rankRegistry,
  type ProbeObservation,
} from "../src/registry/policy.js";

interface RpcRequest {
  method: string;
  params: unknown[];
}

const HEAD = 0x2fa_f080;
const L1_WORD = `0x${(123_456_789).toString(16).padStart(64, "0")}`;

function node(override: (request: RpcRequest) => Response | undefined = () => undefined): {
  fetchImpl: typeof fetch;
  requests: RpcRequest[];
} {
  const requests: RpcRequest[] = [];
  const fetchImpl = (async (_input: unknown, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as RpcRequest;
    requests.push(request);
    const custom = override(request);
    if (custom) return custom;
    const ok = (result: unknown) => Response.json({ jsonrpc: "2.0", id: 1, result });
    if (request.method === "eth_chainId") return ok("0x3e7");
    if (request.method === "eth_blockNumber") return ok(`0x${HEAD.toString(16)}`);
    if (request.method === "eth_getLogs") return ok([]);
    if (request.method === "eth_call") {
      const [target] = request.params as [{ to: string }];
      return ok(target.to === L1_BLOCK_NUMBER_PRECOMPILE ? L1_WORD : "0x");
    }
    return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "not found" } });
  }) as typeof fetch;
  return { fetchImpl, requests };
}

const URL_UNDER_TEST = "https://node.example/evm";
const NOW = new Date("2026-10-30T00:00:00.000Z");

describe("HyperEVM probe observations", () => {
  test("calls the L1 block number precompile with empty calldata", async () => {
    const { fetchImpl, requests } = node();
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
    const precompile = requests.find((request) => request.method === "eth_call" &&
      (request.params[0] as { to: string }).to === L1_BLOCK_NUMBER_PRECOMPILE);
    expect(L1_BLOCK_NUMBER_PRECOMPILE).toBe("0x0000000000000000000000000000000000000809");
    expect(precompile?.params).toEqual([{ to: L1_BLOCK_NUMBER_PRECOMPILE, data: "0x" }, "latest"]);
    expect(observation.methods[PRECOMPILE_PROBE]?.ok).toBe(true);
    expect(observation.ok).toBe(true);
  });

  test("queries an empty-address log page over 999 blocks ending at the head", async () => {
    const { fetchImpl, requests } = node();
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
    const ranges = requests.filter((request) => request.method === "eth_getLogs")
      .map((request) => request.params[0] as { fromBlock: string; toBlock: string });
    const wide = ranges.find((range) => range.fromBlock !== range.toBlock);
    expect(Number.parseInt(wide?.toBlock ?? "", 16)).toBe(HEAD);
    expect(Number.parseInt(wide?.toBlock ?? "", 16) - Number.parseInt(wide?.fromBlock ?? "", 16) + 1).toBe(LOGS_RANGE_BLOCKS);
    expect(observation.methods[LOGS_RANGE_PROBE]?.ok).toBe(true);
  });

  test("caps the log page at an endpoint's declared range so documented limits are not downtime", async () => {
    const { fetchImpl, requests } = node((request) => {
      if (request.method !== "eth_getLogs") return undefined;
      const range = request.params[0] as { fromBlock: string; toBlock: string };
      const width = Number.parseInt(range.toBlock, 16) - Number.parseInt(range.fromBlock, 16) + 1;
      return width > 50 ? Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "max 50 blocks" } }) : undefined;
    });
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW, logsRangeBlocks: 50 });
    const wide = requests.filter((request) => request.method === "eth_getLogs")
      .map((request) => request.params[0] as { fromBlock: string; toBlock: string })
      .find((range) => range.fromBlock !== range.toBlock);
    expect(Number.parseInt(wide?.toBlock ?? "", 16) - Number.parseInt(wide?.fromBlock ?? "", 16) + 1).toBe(50);
    expect(observation.methods[LOGS_RANGE_PROBE]?.ok).toBe(true);
  });

  test("records missing HyperCore support and makes the endpoint ineligible", async () => {
    const { fetchImpl } = node((request) => {
      const target = (request.params[0] as { to?: string } | undefined)?.to;
      if (request.method === "eth_call" && target === L1_BLOCK_NUMBER_PRECOMPILE) return Response.json({ jsonrpc: "2.0", id: 1, result: "0x" });
      return undefined;
    });
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
    expect(observation.ok).toBe(true);
    expect(observation.methods[PRECOMPILE_PROBE]?.ok).toBe(false);
    const [ranked] = rankRegistry([{ url: URL_UNDER_TEST }], [{ ...observation, lag: 0 }], NOW.getTime());
    expect(ranked).toMatchObject({ eligible: false, weight: 0 });
  });

  test("skips the HyperCore precompile probe when an endpoint declares precompiles: false", async () => {
    const { fetchImpl, requests } = node((request) => {
      const target = (request.params[0] as { to?: string } | undefined)?.to;
      if (request.method === "eth_call" && target === L1_BLOCK_NUMBER_PRECOMPILE) {
        return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32003, message: "out of gas" } });
      }
      return undefined;
    });
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW, probePrecompiles: false });
    expect(requests.some((request) => request.method === "eth_call" &&
      (request.params[0] as { to?: string }).to === L1_BLOCK_NUMBER_PRECOMPILE)).toBe(false);
    expect(observation.ok).toBe(true);
    expect(observation.methods[PRECOMPILE_PROBE]).toBeUndefined();
    const [ranked] = rankRegistry([{ url: URL_UNDER_TEST }], [{ ...observation, lag: 0 }], NOW.getTime());
    expect(ranked).toMatchObject({ eligible: true, rank: 1, stats: { precompileOk: null } });
  });

  test("rejects a zero precompile word", async () => {
    const { fetchImpl } = node((request) => {
      const target = (request.params[0] as { to?: string } | undefined)?.to;
      if (request.method === "eth_call" && target === L1_BLOCK_NUMBER_PRECOMPILE) {
        return Response.json({ jsonrpc: "2.0", id: 1, result: `0x${"0".repeat(64)}` });
      }
      return undefined;
    });
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
    expect(observation.methods[PRECOMPILE_PROBE]?.ok).toBe(false);
  });

  test("records a provider range cap without confusing it with single-block logs", async () => {
    const { fetchImpl } = node((request) => {
      if (request.method !== "eth_getLogs") return undefined;
      const [range] = request.params as [{ fromBlock: string; toBlock: string }];
      if (range.fromBlock === range.toBlock) return undefined;
      return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "query exceeds max block range 100" } });
    });
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
    expect(observation.methods.eth_getLogs?.ok).toBe(true);
    expect(observation.methods[LOGS_RANGE_PROBE]?.ok).toBe(false);
  });

  test("marks capability probes failed on the wrong chain", async () => {
    const { fetchImpl } = node((request) => request.method === "eth_chainId"
      ? Response.json({ jsonrpc: "2.0", id: 1, result: "0x3e6" })
      : undefined);
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
    expect(observation.chainIdOk).toBe(false);
    expect(observation.methods[PRECOMPILE_PROBE]?.ok).toBe(false);
    expect(observation.methods[LOGS_RANGE_PROBE]?.ok).toBe(false);
  });

  test("warms up TCP+TLS with an untimed eth_chainId call by default", async () => {
    let clock = 0;
    let chainCalls = 0;
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const { fetchImpl, requests } = node((request) => {
        if (request.method === "eth_chainId") {
          chainCalls += 1;
          clock += chainCalls === 1 ? 900 : 25;
        } else {
          clock += 30;
        }
        return undefined;
      });
      const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW });
      expect(requests.filter((request) => request.method === "eth_chainId")).toHaveLength(2);
      expect(observation.methods.eth_chainId).toEqual({ ms: 25, ok: true });
    } finally {
      nowSpy.mockRestore();
    }
  });

  test("skips the warmup call when warmup is false", async () => {
    const { fetchImpl, requests } = node();
    const observation = await probeEndpoint(URL_UNDER_TEST, { fetchImpl, now: NOW, warmup: false });
    expect(requests.filter((request) => request.method === "eth_chainId")).toHaveLength(1);
    expect(observation.methods.eth_chainId?.ok).toBe(true);
  });
});

describe("cold-TLS exclusion and stale-node demotion", () => {
  test("excludes eth_chainId cold-TLS latency from scoring while still requiring eth_chainId to succeed", () => {
    const fast = "https://cold-tls.example/evm";
    const badChain = "https://bad-chain-method.example/evm";
    const coldObs: ProbeObservation = {
      at: NOW.toISOString(),
      url: fast,
      ok: true,
      chainIdOk: true,
      head: HEAD,
      lag: 0,
      methods: {
        eth_chainId: { ms: 1_200, ok: true },
        eth_blockNumber: { ms: 40, ok: true },
        eth_call: { ms: 55, ok: true },
      },
    };
    const badChainObs: ProbeObservation = {
      ...coldObs,
      url: badChain,
      methods: {
        eth_chainId: { ms: 10, ok: false },
        eth_blockNumber: { ms: 10, ok: true },
      },
    };
    const chainOnly = "https://chain-only.example/evm";
    const chainOnlyObs: ProbeObservation = {
      ...coldObs,
      url: chainOnly,
      methods: {
        eth_chainId: { ms: 20, ok: true },
      },
    };
    const ranked = rankRegistry(
      [{ url: fast }, { url: badChain }, { url: chainOnly }],
      [coldObs, badChainObs, chainOnlyObs],
      NOW.getTime(),
    );
    expect(ranked.find((row) => row.url === fast)).toMatchObject({
      eligible: true,
      rank: 1,
      stats: { latencyMs: 55, tailMs: 55 },
    });
    expect(ranked.find((row) => row.url === badChain)).toMatchObject({
      eligible: false,
      weight: 0,
      rank: null,
      stats: { successes: 0 },
    });
    expect(ranked.find((row) => row.url === chainOnly)).toMatchObject({
      eligible: false,
      weight: 0,
      rank: null,
      stats: { latencyMs: null, tailMs: null },
    });
  });

  test("demotes endpoints whose median lag exceeds MAX_ELIGIBLE_MEDIAN_LAG while keeping moderate lag eligible", () => {
    const fresh = "https://fresh.example/evm";
    const moderate = "https://moderate.example/evm";
    const stale = "https://stale.example/evm";
    const obs = (url: string, lag: number): ProbeObservation => ({
      at: NOW.toISOString(),
      url,
      ok: true,
      chainIdOk: true,
      head: HEAD - lag,
      lag,
      methods: {
        eth_chainId: { ms: 20, ok: true },
        eth_blockNumber: { ms: 40, ok: true },
      },
    });
    const ranked = rankRegistry(
      [{ url: fresh }, { url: moderate }, { url: stale }],
      [obs(fresh, 0), obs(moderate, MAX_ELIGIBLE_MEDIAN_LAG), obs(stale, MAX_ELIGIBLE_MEDIAN_LAG + 0.5)],
      NOW.getTime(),
    );
    expect(ranked.find((row) => row.url === fresh)).toMatchObject({ eligible: true, rank: 1 });
    expect(ranked.find((row) => row.url === moderate)).toMatchObject({ eligible: true, rank: 2 });
    expect(ranked.find((row) => row.url === stale)).toMatchObject({ eligible: false, weight: 0, rank: null });
  });

  test("demotes flaky stakely-mainnet out of the default mainnet pool", () => {
    const stakely = HYPEREVM_MAINNET_REGISTRY.find((entry) => entry.id === "stakely-mainnet");
    expect(stakely).toMatchObject({ eligible: false, weight: 0, rank: null });
    expect(HYPEREVM_MAINNET_ENDPOINTS).not.toContain(stakely?.url);
  });
});

function observation(url: string, head: number, headAt: string): ProbeObservation {
  return { at: headAt, url, ok: true, chainIdOk: true, head, lag: null, headAt, methods: { eth_blockNumber: { ms: 10, ok: true } } };
}

describe("head lag adjustment", () => {
  test("projects an earlier head forward by one block per second", () => {
    const early = observation("https://early.example/evm", 1_000, "2026-10-30T00:00:00.000Z");
    const late = observation("https://late.example/evm", 1_004, "2026-10-30T00:00:04.000Z");
    expect(assignLags([early, late]).map((row) => row.lag)).toEqual([0, 0]);
  });

  test("keeps a real gap after time adjustment", () => {
    const stale = observation("https://stale.example/evm", 1_000, "2026-10-30T00:00:00.000Z");
    const tip = observation("https://tip.example/evm", 1_010, "2026-10-30T00:00:03.000Z");
    expect(assignLags([stale, tip]).map((row) => row.lag)).toEqual([7, 0]);
  });

  test("ignores a head from the wrong chain", () => {
    const wrong: ProbeObservation = { ...observation("https://wrong.example/evm", 5_000, "2026-10-30T00:00:05.000Z"), chainIdOk: false, ok: false };
    const right = observation("https://right.example/evm", 1_000, "2026-10-30T00:00:00.000Z");
    expect(assignLags([wrong, right]).map((row) => row.lag)).toEqual([null, 0]);
  });

  test.each([50, 1_000])("rejects a Byzantine endpoint inflating eth_blockNumber by +%i blocks", (inflation) => {
    const ts = "2026-10-30T00:00:00.000Z";
    const honest = Array.from({ length: 7 }, (_, i) => observation(`https://honest-${i}.example/evm`, 1_000_000, ts));
    const rogue = observation("https://rogue.example/evm", 1_000_000 + inflation, ts);
    const assigned = assignLags([...honest, rogue]);
    for (let i = 0; i < 7; i += 1) {
      expect(assigned[i]).toMatchObject({ ok: true, lag: 0 });
    }
    expect(assigned[7]).toMatchObject({ ok: false, lag: null });
  });

  test("does not penalize an honest peer when only two endpoints disagree past maxAhead", () => {
    const ts = "2026-10-30T00:00:00.000Z";
    const honest = observation("https://honest.example/evm", 1_000_000, ts);
    const rogue = observation("https://rogue.example/evm", 1_000_050, ts);
    const assigned = assignLags([honest, rogue]);
    expect(assigned[0]).toMatchObject({ ok: true, lag: null });
    expect(assigned[1]).toMatchObject({ ok: false, lag: null });
  });
});

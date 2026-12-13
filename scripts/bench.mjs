#!/usr/bin/env node
/**
 * Comprehensive offline performance benchmark suite for @bloxwap/smart-rpc.
 *
 * Covers:
 *  - core:        packages/core/.dev/benchmark.ts (cache, cache-mixed, logs, logs-cache, plan)
 *  - pool:        End-to-end Pool & Multi-Chain Router throughput (cache hit, single-shot miss, top-2 race, batching)
 *  - coalescer:   High-concurrency Coalescer & cancellation dedup
 *  - scoreboard:  Scoreboard pick/noteHead scaling across 5, 20, and 50 endpoints with moving clocks
 *  - logindex:    LogIndex ingestion, rolling tail-merge, reorg invalidation, and requestLogs() auto-bisection
 *  - errors:      Error classification hot paths across rate-limits, restrictions, reverts, and 8 KiB payloads
 *  - bundle:      Fresh-process cold import latency & esbuild raw/gzip/brotli bundle sizes
 *  - connect:     Real loopback HTTP/WS cold TTFA, warmup, stalled primary escape, keep-alive reuse, WS cold connect
 *  - reconnect:   HTTP hard crash, blackhole escape (race/hedge), 429 storm, outage TTFS, WS 50-sub drop & blackhole
 *  - load:        High-concurrency Scoreboard inflight scaling, 1000 RPS open-loop, 5x overload, reorg stampede, isolation
 *  - soak:        Sustained mixed HTTP+WS soak with latency drift, event-loop lag, memory, warnings, and handle leak checks
 *
 * Run `pnpm build` first. Zero network access required.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";

import {
  evaluateGates,
  runConnectSuite,
  runLoadSuite,
  runReconnectSuite,
  runSoakSuite,
} from "./bench-stress.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ALL_SUITES = [
  "core",
  "pool",
  "coalescer",
  "scoreboard",
  "logindex",
  "errors",
  "bundle",
  "connect",
  "reconnect",
  "load",
  "soak",
];

const HELP = `Usage: node scripts/bench.mjs [options]

Run the offline performance benchmark suite for @bloxwap/smart-rpc.

Options:
  --suite <list>    Comma-separated suites: ${ALL_SUITES.join(", ")} (default: all)
  --threads <list>  Worker thread counts for core suite (default: 1,2,4)
  --soak-ms <ms>    Duration for the soak suite in milliseconds (default: 6000)
  --check           Enforce SLO regression gates (exits non-zero if any gate fails)
  --json            Print machine-readable JSON output
  --help            Show this help
`;

function parseArgs(argv) {
  const options = { suites: [...ALL_SUITES], threads: "1,2,4", soakMs: 6_000, check: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--help" || arg === "-h") return { ...options, help: true };
    if (arg === "--json") { options.json = true; continue; }
    if (arg === "--check") { options.check = true; continue; }
    const next = argv[++i];
    if (!next || next.startsWith("--")) throw new Error(`${arg} requires a value.`);
    if (arg === "--suite") {
      const list = next.split(",").filter(Boolean);
      for (const s of list) {
        if (!ALL_SUITES.includes(s)) throw new Error(`Unknown suite: ${s}. Expected one of: ${ALL_SUITES.join(", ")}`);
      }
      options.suites = list;
    } else if (arg === "--threads") {
      options.threads = next;
    } else if (arg === "--soak-ms") {
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 600_000) {
        throw new Error("--soak-ms must be an integer from 1000 to 600000.");
      }
      options.soakMs = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))];
}

function measureSync(name, iterations, warmup, fn) {
  for (let i = 0; i < warmup; i += 1) fn(i);
  const start = performance.now();
  let checksum = 0;
  for (let i = 0; i < iterations; i += 1) checksum += fn(i);
  const elapsedMs = performance.now() - start;
  return {
    name,
    iterations,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    opsPerSec: Math.round((iterations / elapsedMs) * 1_000),
    usPerOp: Number(((elapsedMs * 1_000) / iterations).toFixed(3)),
    checksum,
  };
}

async function measureAsync(name, iterations, warmup, fn) {
  for (let i = 0; i < warmup; i += 1) await fn(i);
  const start = performance.now();
  let checksum = 0;
  for (let i = 0; i < iterations; i += 1) checksum += await fn(i);
  const elapsedMs = performance.now() - start;
  return {
    name,
    iterations,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    opsPerSec: Math.round((iterations / elapsedMs) * 1_000),
    usPerOp: Number(((elapsedMs * 1_000) / iterations).toFixed(3)),
    checksum,
  };
}

function runCoreSuite(threads) {
  const coreDir = join(ROOT, "packages/core");
  const tsupBin = join(coreDir, "node_modules/.bin/tsup");
  execFileSync(tsupBin, ["--config", "tsup.benchmark.config.ts"], { cwd: coreDir, stdio: "pipe" });
  const benchScript = join(coreDir, ".dev-dist/benchmark.js");
  const scenarios = ["cache", "cache-mixed", "logs", "logs-cache", "plan"];
  const output = {};
  for (const scenario of scenarios) {
    const raw = execFileSync(process.execPath, [benchScript, "--scenario", scenario, "--threads", threads, "--json"], {
      cwd: coreDir,
      encoding: "utf8",
    });
    const parsed = JSON.parse(raw);
    output[scenario] = parsed.results.map((r) => ({
      threads: r.threads,
      opsPerSec: Math.round(r.operationsPerSecond),
      elapsedMs: Number(r.elapsedMs.toFixed(2)),
      speedup: Number(r.speedup.toFixed(2)),
    }));
  }
  return output;
}

async function runPoolSuite(core, eth) {
  const results = [];
  const makePolicy = () => ({
    chainIds: ["eip155:1"],
    probeMethod: "eth_blockNumber",
    probeParams: [],
    parseHead: core.parseQuantity,
    headFromResult: core.blockNumberFromResult,
    identityMethod: "eth_chainId",
    identityParams: [],
    expectedIdentity: 1,
    parseIdentity: core.parseQuantity,
    isSafeMethod: (m) => core.isIdempotentMethod(m),
    shouldFailover: core.shouldFailover,
    isBenignMiss: core.isBlockNotHeldError,
    cachePolicy: core.evmCachePolicy(),
    pin: false,
  });

  // 1) Multi-chain router cache-hit path
  {
    let clock = 1_000;
    const pool = core.createPool({
      now: () => clock,
      verifyIdentity: false,
      headLag: false,
      cache: { refreshInterval: false, maxAgeMs: 60_000 },
      endpoints: [
        { id: "ep1", url: "https://ep1.example", call: async () => "0x" + "ab".repeat(32) },
      ],
      policy: makePolicy(),
    });
    const router = core.createSmartRpc({ transports: [pool] });
    const req = {
      chainId: "eip155:1",
      method: "eth_call",
      params: [{ to: "0x000000000000000000000000000000000000dead", data: "0x1234" }, "latest"],
    };
    await router.request(req);
    results.push(await measureAsync("router:cache-hit", 20_000, 1_000, async () => {
      const res = await router.request(req);
      return res.length;
    }));
    router.close();
  }

  // 2) Single-shot cache-miss through 5 budgeted endpoints
  {
    let clock = 1_000;
    const endpoints = Array.from({ length: 5 }, (_, i) => ({
      id: `ep${i}`,
      url: `https://ep${i}.example`,
      rps: 1_000_000,
      burst: 1_000_000,
      call: async () => "0x" + "cd".repeat(32),
    }));
    const pool = core.createPool({
      now: () => clock,
      verifyIdentity: false,
      headLag: { probeInterval: false, staleMs: 60_000 },
      cache: false,
      endpoints,
      policy: makePolicy(),
    });
    const router = core.createSmartRpc({ transports: [pool] });
    const req = {
      chainId: "eip155:1",
      method: "eth_call",
      params: [{ to: "0x000000000000000000000000000000000000dead", data: "0xabcd" }, "latest"],
    };
    results.push(await measureAsync("router:single-shot-miss", 10_000, 500, async (i) => {
      clock += (i & 3) === 0 ? 1 : 0;
      const res = await router.request(req);
      return res.length;
    }));
    router.close();
  }

  // 3) Top-2 safe-read racing with fast vs slow endpoint
  {
    let upstreamSends = 0;
    const pool = core.createPool({
      race: true,
      verifyIdentity: false,
      headLag: false,
      cache: false,
      endpoints: [
        {
          id: "fast",
          url: "https://fast.example",
          call: async () => {
            upstreamSends += 1;
            return "0x1";
          },
        },
        {
          id: "slow",
          url: "https://slow.example",
          call: async (_req, opts) => {
            upstreamSends += 1;
            return await new Promise((resolve, reject) => {
              const t = setTimeout(() => resolve("0x1"), 5);
              opts?.signal?.addEventListener("abort", () => {
                clearTimeout(t);
                reject(new DOMException("Aborted", "AbortError"));
              }, { once: true });
            });
          },
        },
      ],
      policy: makePolicy(),
    });
    const req = { method: "eth_getBalance", params: ["0x000000000000000000000000000000000000dead", "latest"] };
    const r = await measureAsync("router:top2-race", 2_000, 100, async () => {
      const out = await pool.request(req);
      return out.length;
    });
    r.upstreamSends = upstreamSends;
    results.push(r);
    pool.close();
  }

  // 4) Pool requestBatch(10)
  {
    const pool = core.createPool({
      verifyIdentity: false,
      headLag: false,
      cache: false,
      endpoints: [
        { id: "ep1", url: "https://ep1.example", call: async () => "0x100" },
        { id: "ep2", url: "https://ep2.example", call: async () => "0x100" },
      ],
      policy: makePolicy(),
    });
    const batch = Array.from({ length: 10 }, (_, i) => ({
      method: "eth_getBalance",
      params: [`0x${String(i + 1).padStart(40, "0")}`, "latest"],
    }));
    results.push(await measureAsync("router:batch-10", 1_000, 50, async () => {
      const out = await pool.requestBatch(batch);
      return out.length;
    }));
    pool.close();
  }

  // 5) Ethereum transport wire batch: "auto" (mocked fetch)
  {
    let fetchCalls = 0;
    const mockFetch = async (_url, init) => {
      fetchCalls += 1;
      const body = JSON.parse(init.body);
      const reply = (item) => ({
        jsonrpc: "2.0",
        id: item.id,
        result: item.method === "eth_chainId" ? "0x1" : "0x10",
      });
      const payload = Array.isArray(body) ? body.map(reply) : reply(body);
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const pool = eth.ethereum({
      verifyIdentity: false,
      headLag: false,
      cache: false,
      pinLatest: false,
      batch: "auto",
      fetchFn: mockFetch,
      endpoints: [
        { url: "https://batch.example", capabilities: { batch: true, maxBatchSize: 10 } },
      ],
    });
    const batch = Array.from({ length: 10 }, (_, i) => ({
      method: "eth_getBalance",
      params: [`0x${String(i + 1).padStart(40, "0")}`, "latest"],
    }));
    const r = await measureAsync("router:evm-batch-auto-10", 200, 10, async () => {
      const out = await pool.requestBatch(batch);
      return out.length;
    });
    r.wireFetchCalls = fetchCalls;
    results.push(r);
    pool.close();
  }

  return results;
}

async function runCoalescerSuite(core) {
  const results = [];

  // 1) High-concurrency 200 callers -> 4 keys (50x dedup)
  {
    const coalescer = new core.Coalescer(10_000);
    let upstreamRuns = 0;
    let joins = 0;
    const keys = ["eth_call:k0", "eth_call:k1", "eth_call:k2", "eth_call:k3"];
    const r = await measureAsync("coalescer:dedup-200x4", 100, 10, async () => {
      let release;
      const gate = new Promise((res) => { release = res; });
      const promises = [];
      for (let i = 0; i < 200; i += 1) {
        const key = keys[i & 3];
        promises.push(coalescer.request(
          key,
          undefined,
          async () => {
            upstreamRuns += 1;
            await gate;
            return "0xok";
          },
          () => { joins += 1; },
        ));
      }
      release();
      const settled = await Promise.all(promises);
      return settled.length;
    });
    r.callersPerRound = 200;
    r.callerOpsPerSec = Math.round((r.iterations * 200 / r.elapsedMs) * 1_000);
    r.dedupRatio = Number(((r.iterations + 10) * 200 / upstreamRuns).toFixed(1));
    results.push(r);
  }

  // 2) High-concurrency 100 callers with 50% mid-flight aborts
  {
    const coalescer = new core.Coalescer(10_000);
    const r = await measureAsync("coalescer:abort-50pct", 50, 5, async () => {
      let release;
      const gate = new Promise((res) => { release = res; });
      const controllers = [];
      const promises = [];
      for (let i = 0; i < 100; i += 1) {
        const ac = new AbortController();
        controllers.push(ac);
        promises.push(coalescer.request(
          i % 2 === 0 ? "eth_call:a" : "eth_call:b",
          ac.signal,
          async () => {
            await gate;
            return "0xok";
          },
          () => {},
        ));
      }
      for (let i = 0; i < 50; i += 1) controllers[i].abort();
      release();
      const settled = await Promise.allSettled(promises);
      let ok = 0;
      for (const s of settled) if (s.status === "fulfilled") ok += 1;
      return ok;
    });
    r.callerOpsPerSec = Math.round((r.iterations * 100 / r.elapsedMs) * 1_000);
    results.push(r);
  }

  return results;
}

function runScoreboardSuite(core) {
  const results = [];
  const emptyExclude = new Set();
  let seed = 1234567;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };

  for (const count of [5, 20, 50]) {
    let clock = 10_000;
    const endpoints = Array.from({ length: count }, (_, index) => ({
      id: `ep-${index}`,
      url: `https://ep-${index}.example`,
      weight: 1 + (index % 3) * 0.25,
      index,
      supports: () => true,
    }));
    const board = new core.Scoreboard(endpoints, {
      perMethod: true,
      headLag: true,
      maxLag: 2,
      staleMs: 120_000,
      now: () => clock,
      ejected: () => false,
      spent: () => false,
    });
    for (let i = 0; i < count; i += 1) {
      board.success(`ep-${i}`, "eth_call", 20 + (i % 10) * 5, true);
      board.noteHead(`ep-${i}`, 1_000_000 - (i % 3));
    }

    const bestIters = count === 50 ? 20_000 : 50_000;
    results.push(measureSync(`scoreboard:pick-best-${count}`, bestIters, 2_000, (i) => {
      if ((i & 3) === 0) clock += 1;
      const picked = board.pick("eth_call", emptyExclude, "best", rng);
      return picked ? picked.id.length : 0;
    }));

    clock = 10_000;
    for (let i = 0; i < count; i += 1) board.noteHead(`ep-${i}`, 1_000_000 - (i % 3));
    const p2cIters = count === 50 ? 40_000 : 80_000;
    results.push(measureSync(`scoreboard:pick-p2c-${count}`, p2cIters, 2_000, (i) => {
      if ((i & 3) === 0) clock += 1;
      const picked = board.pick("eth_call", emptyExclude, "p2c", rng);
      return picked ? picked.id.length : 0;
    }));
  }

  // noteHead scaling with 50 endpoints
  {
    let clock = 10_000;
    const count = 50;
    const endpoints = Array.from({ length: count }, (_, index) => ({
      id: `ep-${index}`,
      url: `https://ep-${index}.example`,
      weight: 1,
      index,
      supports: () => true,
    }));
    const board = new core.Scoreboard(endpoints, {
      perMethod: true,
      headLag: true,
      maxLag: 2,
      staleMs: 60_000,
      now: () => clock,
    });
    for (let i = 0; i < count; i += 1) board.noteHead(`ep-${i}`, 1_000_000);
    results.push(measureSync("scoreboard:noteHead-50", 5_000, 200, (i) => {
      clock += 1;
      const res = board.noteHead(`ep-${i % count}`, 1_000_000 + Math.floor(i / count));
      return res.best;
    }));
  }

  return results;
}

async function runLogIndexSuite(core, eth) {
  const results = [];
  const addr = "0x000000000000000000000000000000000000dead";
  const topic0 = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

  const makeLogs = (from, count) =>
    Array.from({ length: count }, (_, i) => ({
      address: addr,
      blockNumber: `0x${(from + i).toString(16)}`,
      logIndex: "0x0",
      transactionIndex: "0x0",
      transactionHash: `0x${String(from + i).padStart(64, "0")}`,
      blockHash: `0x${String(from + i).padStart(64, "a")}`,
      topics: [topic0],
      data: "0x0000000000000000000000000000000000000000000000000000000000000001",
      removed: false,
    }));

  // 1) Ingestion of 2,000 logs
  {
    const rawLogs = makeLogs(0, 2_000);
    const plan = core.planLogQuery([{ address: addr, topics: [topic0], fromBlock: "0x0", toBlock: "0x7cf" }]);
    results.push(measureSync("logindex:ingest-2000", 100, 10, () => {
      const idx = new core.LogIndex({ window: 2_500 });
      const miss = idx.lookup(plan, { head: 1_999, now: 1_000 });
      const ok = miss && !miss.hit ? miss.fetch.fill(rawLogs, 1_000) : false;
      return ok ? 2_000 : 0;
    }));
  }

  // 2) Rolling tail merge (50 new blocks onto 1,000-block rolling window)
  {
    const idx = new core.LogIndex({ window: 1_000 });
    const seedLogs = makeLogs(0, 1_000);
    const seedPlan = core.planLogQuery([{ address: addr, topics: [topic0], fromBlock: "0x0", toBlock: "0x3e7" }]);
    const seedMiss = idx.lookup(seedPlan, { head: 999, now: 1_000 });
    seedMiss.fetch.fill(seedLogs, 1_000);

    let head = 999;
    const prebuiltTails = Array.from({ length: 600 }, (_, step) => makeLogs(1_000 + step * 50, 50));
    let step = 0;
    results.push(measureSync("logindex:tail-merge-50", 500, 50, () => {
      const nextHead = head + 50;
      const plan = core.planLogQuery([{
        address: addr,
        topics: [topic0],
        fromBlock: `0x${(nextHead - 999).toString(16)}`,
        toBlock: "latest",
      }]);
      const miss = idx.lookup(plan, { head: nextHead, now: 2_000 + step });
      const ok = miss && !miss.hit ? miss.fetch.fill(prebuiltTails[step], 2_000 + step) : false;
      head = nextHead;
      step += 1;
      return ok ? 50 : 0;
    }));
  }

  // 3) Reorg invalidate + 500-log re-seed
  {
    const idx = new core.LogIndex({ window: 1_000 });
    const logs = makeLogs(1_000, 500);
    const plan = core.planLogQuery([{ address: addr, topics: [topic0], fromBlock: "0x3e8", toBlock: "0x5db" }]);
    results.push(measureSync("logindex:reorg-reseed-500", 200, 20, () => {
      idx.invalidate();
      const miss = idx.lookup(plan, { head: 1_499, now: 1_000 });
      const ok = miss && !miss.hit ? miss.fetch.fill(logs, 1_000) : false;
      return ok ? 500 : 0;
    }));
  }

  // 4) requestLogs() auto-bisection under simulated range-limit errors (1000 -> 125)
  {
    const mockPool = {
      async request() { return []; },
      async requestBatch(reqs) {
        return reqs.map((req) => {
          const filter = req.params[0];
          const from = Number(BigInt(filter.fromBlock));
          const to = Number(BigInt(filter.toBlock));
          if (to - from + 1 > 125) {
            return {
              status: "rejected",
              reason: new Error("eth_getLogs is limited to 125 blocks per request"),
            };
          }
          return { status: "fulfilled", value: [{ blockNumber: filter.fromBlock, logIndex: "0x0" }] };
        });
      },
    };
    const filter = { address: addr, fromBlock: "0x0", toBlock: "0x3e7" };
    results.push(await measureAsync("logindex:bisect-1000-to-125", 500, 50, async () => {
      const logs = await eth.requestLogs(mockPool, filter, { maxBlockRange: 1_000, minBlockRange: 1 });
      return logs.length;
    }));
  }

  return results;
}

function runErrorsSuite(core) {
  const pad = "x".repeat(6_000);
  const errors = [
    Object.assign(new Error(`HTTP 429: too many requests ${pad}`), { status: 429 }),
    Object.assign(new Error(`eth_getLogs limited to 1000 blocks ${pad}`), { code: -32602 }),
    Object.assign(new Error(`execution reverted: insufficient balance`), { code: 3 }),
    new Error(`header not found for block 0x123456`),
    new Error(`upstream gateway timeout ${pad}`),
  ];

  // Simulate pool.ts's multi-predicate error classification per failed attempt
  const r = measureSync("errors:classify-pool-4x", 40_000, 2_000, (i) => {
    const err = errors[i % errors.length];
    let score = 0;
    if (core.isBlockNotHeldError(err)) score += 1;
    else if (core.isRateLimitError(err)) score += 2;
    else if (core.isProviderRestriction(err)) score += 3;
    else if (core.shouldFailover(err)) score += 4;
    return score;
  });
  return [r];
}

async function runBundleSuite() {
  const esbuildPath = join(ROOT, "packages/smart-rpc/node_modules/esbuild/lib/main.js");
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const distDir = join(ROOT, "packages/smart-rpc/dist");

  const entries = [
    { name: ".", file: "index.js" },
    { name: "./ethereum", file: "ethereum.js" },
    { name: "./base", file: "base.js" },
    { name: "./solana", file: "solana.js" },
    { name: "./tron", file: "tron.js" },
    { name: "./hyperevm", file: "hyperevm.js" },
  ];

  const bundles = [];
  for (const entry of entries) {
    const entryPath = join(distDir, entry.file);
    const built = await esbuild.build({
      entryPoints: [entryPath],
      bundle: true,
      minify: true,
      format: "esm",
      platform: "neutral",
      target: "es2022",
      external: ["viem"],
      write: false,
      logLevel: "silent",
    });
    const code = built.outputFiles[0].contents;
    const gz = gzipSync(code, { level: 9 });
    const br = brotliCompressSync(code, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } });

    // Cold-start import latency in fresh Node subprocesses (5 samples)
    const times = [];
    const importUrl = pathToFileURL(entryPath).href;
    for (let run = 0; run < 5; run += 1) {
      const child = spawnSync(
        process.execPath,
        ["-e", `const t0 = performance.now(); await import(${JSON.stringify(importUrl)}); console.log(performance.now() - t0);`],
        { cwd: ROOT, encoding: "utf8" },
      );
      if (child.status !== 0) throw new Error(`Cold import failed for ${entry.name}: ${child.stderr}`);
      times.push(Number(child.stdout.trim()));
    }

    bundles.push({
      entry: entry.name,
      minBytes: code.byteLength,
      gzipBytes: gz.byteLength,
      brotliBytes: br.byteLength,
      coldImportMedianMs: Number(median(times).toFixed(2)),
      coldImportP95Ms: Number(percentile(times, 0.95).toFixed(2)),
    });
  }

  // Raw dist JS + shared chunk breakdown
  let totalJsRaw = 0;
  let totalJsGzip = 0;
  const chunks = [];
  for (const file of readdirSync(distDir)) {
    if (!file.endsWith(".js")) continue;
    const buf = readFileSync(join(distDir, file));
    const gz = gzipSync(buf, { level: 9 }).byteLength;
    totalJsRaw += buf.byteLength;
    totalJsGzip += gz;
    if (file.startsWith("chunk-")) {
      chunks.push({ file, rawBytes: buf.byteLength, gzipBytes: gz });
    }
  }
  chunks.sort((a, b) => b.rawBytes - a.rawBytes);

  return {
    entries: bundles,
    distSummary: {
      totalJsRawBytes: totalJsRaw,
      totalJsGzipBytes: totalJsGzip,
      chunks,
    },
  };
}

function formatBytes(n) {
  return `${(n / 1024).toFixed(2)} KB`;
}

function printHuman(report) {
  console.log(`smart-rpc offline benchmark (Node ${process.version}, ${process.platform}/${process.arch})\n`);

  if (report.core) {
    console.log("== Core CPU (packages/core/.dev/benchmark.ts) ==");
    for (const [scenario, rows] of Object.entries(report.core)) {
      const summary = rows.map((r) => `${r.threads}T: ${r.opsPerSec.toLocaleString()} ops/s (${r.elapsedMs}ms)`).join(" | ");
      console.log(`  ${scenario.padEnd(12)} ${summary}`);
    }
    console.log();
  }

  for (const section of ["pool", "coalescer", "scoreboard", "logindex", "errors"]) {
    if (!report[section]) continue;
    console.log(`== ${section} ==`);
    for (const row of report[section]) {
      const extra = [];
      if (row.callerOpsPerSec) extra.push(`callers: ${row.callerOpsPerSec.toLocaleString()} ops/s`);
      if (row.dedupRatio) extra.push(`dedup: ${row.dedupRatio}x`);
      if (row.upstreamSends !== undefined) extra.push(`upstream: ${row.upstreamSends}`);
      if (row.wireFetchCalls !== undefined) extra.push(`fetches: ${row.wireFetchCalls}`);
      console.log(
        `  ${row.name.padEnd(28)} ${row.opsPerSec.toLocaleString().padStart(12)} ops/s  (${String(row.usPerOp).padStart(8)} us/op)${extra.length ? `  [${extra.join(", ")}]` : ""}`,
      );
    }
    console.log();
  }

  if (report.bundle) {
    console.log("== Bundle Size (esbuild min, external: viem) & Cold Import ==");
    console.log("  entry          minified     gzip-9     brotli   cold-import (med / p95)");
    for (const row of report.bundle.entries) {
      console.log(
        `  ${row.entry.padEnd(12)} ${formatBytes(row.minBytes).padStart(10)} ${formatBytes(row.gzipBytes).padStart(10)} ${formatBytes(row.brotliBytes).padStart(10)}   ${String(row.coldImportMedianMs).padStart(6)} ms / ${row.coldImportP95Ms} ms`,
      );
    }
    console.log(
      `  dist total JS: ${formatBytes(report.bundle.distSummary.totalJsRawBytes)} raw / ${formatBytes(report.bundle.distSummary.totalJsGzipBytes)} gzip (${report.bundle.distSummary.chunks.map((c) => `${c.file}: ${formatBytes(c.rawBytes)}`).join(", ")})`,
    );
    console.log();
  }
  if (report.connect) {
    console.log("== connect (real loopback HTTP & WebSocket) ==");
    for (const row of report.connect) {
      const parts = [];
      if (row.p50Ms !== undefined) parts.push(`p50=${row.p50Ms}ms`);
      if (row.p95Ms !== undefined) parts.push(`p95=${row.p95Ms}ms`);
      if (row.p99Ms !== undefined) parts.push(`p99=${row.p99Ms}ms`);
      if (row.maxMs !== undefined) parts.push(`max=${row.maxMs}ms`);
      if (row.warmupP50Ms !== undefined) parts.push(`warmup=${row.warmupP50Ms}ms`);
      if (row.reuseRatio !== undefined) parts.push(`reuse=${(row.reuseRatio * 100).toFixed(1)}% (${row.newTcpDuringRun} new / ${row.httpRequests} reqs)`);
      if (row.elapsedMs !== undefined && row.p50Ms === undefined) parts.push(`elapsed=${row.elapsedMs}ms`);
      if (row.chainIdCalls !== undefined) parts.push(`eth_chainId=${row.chainIdCalls}`);
      if (row.subscribeCalls !== undefined) parts.push(`eth_subscribe=${row.subscribeCalls}`);
      if (row.warnings) parts.push(`WARN=${row.warnings}`);
      if (row.error) parts.push(`ERR=${row.error}`);
      console.log(`  ${row.name.padEnd(32)} ${parts.join("  ")}`);
    }
    console.log();
  }

  if (report.reconnect) {
    console.log("== reconnect (failover, recovery & blackhole detection) ==");
    for (const row of report.reconnect) {
      const parts = [];
      if (row.failed !== undefined) parts.push(`ok=${row.succeeded}/${row.offered} failed=${row.failed}`);
      if (row.p95Ms !== undefined) parts.push(`p95=${row.p95Ms}ms`);
      if (row.p99Ms !== undefined) parts.push(`p99=${row.p99Ms}ms`);
      if (row.maxMs !== undefined) parts.push(`max=${row.maxMs}ms`);
      if (row.ejectDetectMs !== undefined && row.ejectDetectMs !== null) parts.push(`eject=${row.ejectDetectMs}ms`);
      if (row.throttles !== undefined) parts.push(`throttles=${row.throttles} ejects=${row.ejects}`);
      if (row.ttfsMs !== undefined) parts.push(`ttfs=${row.ttfsMs ?? "TIMEOUT"}ms`);
      if (row.failoverMs !== undefined) parts.push(`failover=${row.failoverMs ?? "TIMEOUT"}ms`);
      if (row.firstEventAfterDropMs !== undefined) parts.push(`firstEvent=${row.firstEventAfterDropMs ?? "TIMEOUT"}ms`);
      if (row.chainIdCallsOnBackup !== undefined) parts.push(`backupChainId=${row.chainIdCallsOnBackup}`);
      if (row.detected !== undefined) parts.push(`detected=${row.detected}`);
      if (row.warnings) parts.push(`WARN=${row.warnings}`);
      if (row.error) parts.push(`ERR=${row.error}`);
      console.log(`  ${row.name.padEnd(32)} ${parts.join("  ")}`);
    }
    console.log();
  }

  if (report.load) {
    console.log("== load (heavy concurrency, open-loop & event-loop lag) ==");
    for (const row of report.load) {
      const parts = [];
      if (row.opsPerSec !== undefined) parts.push(`${row.opsPerSec.toLocaleString()} ops/s (${row.usPerOp} us/op)`);
      if (row.achievedRps !== undefined) parts.push(`${row.achievedRps} rps (maxConc=${row.maxConcurrency})`);
      if (row.failed !== undefined) parts.push(`failed=${row.failed}`);
      if (row.p99Ms !== undefined) parts.push(`p99=${row.p99Ms}ms max=${row.maxMs}ms`);
      if (row.cachedHotP99Ms !== undefined) parts.push(`cachedHotP99=${row.cachedHotP99Ms}ms`);
      if (row.dedupRatio !== undefined) parts.push(`dedup=${row.dedupRatio}x (${row.upstreamCalls} upstream) elapsed=${row.elapsedMs}ms`);
      if (row.batchSucceeded !== undefined) parts.push(`batch=${row.batchSucceeded}/${row.batchItems} elapsed=${row.elapsedMs}ms`);
      if (row.healthyP99Ms !== undefined) parts.push(`healthyP99=${row.healthyP99Ms}ms failed=${row.healthyFailed}`);
      if (row.eventLoopP99Ms !== undefined) parts.push(`elP99=${row.eventLoopP99Ms}ms elMax=${row.eventLoopMaxMs}ms`);
      if (row.elu !== undefined) parts.push(`elu=${(row.elu * 100).toFixed(1)}%`);
      if (row.warnings) parts.push(`WARN=${row.warnings}`);
      console.log(`  ${row.name.padEnd(32)} ${parts.join("  ")}`);
    }
    console.log();
  }

  if (report.soak) {
    const s = report.soak;
    console.log(`== soak (${s.durationMs}ms mixed HTTP+WS+faults) ==`);
    console.log(
      `  offered=${s.totalOffered} failed=${s.totalFailed} heads=${s.headsReceived} tcp=${s.tcpConnections} http=${s.httpRequests}`,
    );
    console.log(
      `  p99 drift: ${s.firstWindowP99Ms}ms -> ${s.lastWindowP99Ms}ms  |  eventLoop p99=${s.eventLoopP99Ms}ms max=${s.eventLoopMaxMs}ms elu=${(s.elu * 100).toFixed(1)}%`,
    );
    console.log(
      `  heap: ${s.heapBeforeMb}MB -> ${s.heapAfterMb}MB (delta ${s.heapDeltaMb >= 0 ? "+" : ""}${s.heapDeltaMb}MB)  |  leakedTimers=${s.leakedTimers} warnings=${s.warnings}`,
    );
    console.log();
  }

  if (report.gates && report.gates.total > 0) {
    console.log(`== Regression Gates (${report.gates.passed}/${report.gates.total} passed) ==`);
    for (const g of report.gates.gates) {
      const badge = g.pass ? "PASS" : "FAIL";
      console.log(`  [${badge}] ${g.name.padEnd(44)} actual=${String(g.actual).padEnd(10)} (${g.threshold})`);
    }
    console.log();
  }
}

async function loadCoreModule() {
  const esbuildPath = join(ROOT, "packages/smart-rpc/node_modules/esbuild/lib/main.js");
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const coreBenchDist = join(ROOT, "packages/core/.dev-dist/core-bench.mjs");
  await esbuild.build({
    entryPoints: [join(ROOT, "packages/core/src/index.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    outfile: coreBenchDist,
    logLevel: "error",
  });
  const [coreInternals, rootDist] = await Promise.all([
    import(pathToFileURL(coreBenchDist).href),
    import(pathToFileURL(join(ROOT, "packages/smart-rpc/dist/index.js")).href),
  ]);
  return { ...coreInternals, ...rootDist };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }

  const ethDist = join(ROOT, "packages/smart-rpc/dist/ethereum.js");
  const solDist = join(ROOT, "packages/smart-rpc/dist/solana.js");
  const [core, eth, sol] = await Promise.all([
    loadCoreModule(),
    import(pathToFileURL(ethDist).href),
    import(pathToFileURL(solDist).href),
  ]);

  const report = {
    timestamp: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
  };

  for (const suite of options.suites) {
    if (suite === "core") report.core = runCoreSuite(options.threads);
    else if (suite === "pool") report.pool = await runPoolSuite(core, eth);
    else if (suite === "coalescer") report.coalescer = await runCoalescerSuite(core);
    else if (suite === "scoreboard") report.scoreboard = runScoreboardSuite(core);
    else if (suite === "logindex") report.logindex = await runLogIndexSuite(core, eth);
    else if (suite === "errors") report.errors = runErrorsSuite(core);
    else if (suite === "bundle") report.bundle = await runBundleSuite();
    else if (suite === "connect") report.connect = await runConnectSuite({ core, eth, sol, rootDir: ROOT });
    else if (suite === "reconnect") report.reconnect = await runReconnectSuite({ core, eth, sol, rootDir: ROOT });
    else if (suite === "load") report.load = await runLoadSuite({ core, eth, sol, rootDir: ROOT });
    else if (suite === "soak") report.soak = await runSoakSuite({ core, eth, sol, rootDir: ROOT, soakMs: options.soakMs });
  }

  report.gates = evaluateGates(report);

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    printHuman(report);
  }

  if (options.check && report.gates.failed > 0) {
    process.exitCode = 1;
  }
}

await main();

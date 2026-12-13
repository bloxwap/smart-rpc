/**
 * Connection, Reconnection, Heavy Traffic Load, and Soak benchmark suites for @bloxwap/smart-rpc.
 *
 * Uses real local loopback HTTP/1.1 + RFC 6455 WebSocket servers from ./bench-harness.mjs so every
 * measurement exercises actual TCP sockets, undici keep-alive pooling, viem transports, circuit breakers,
 * budgets, coalescing, caching, and WebSocket failover with zero WAN noise.
 */

import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

import {
  activeResourceSummary,
  createLoopMonitor,
  createMockRpcHttpServer,
  createMockRpcWsServer,
  quantile,
  round,
  runOpenLoop,
  sleep,
} from "./bench-harness.mjs";

let viemSocketCachePromise;
async function clearLoopbackViemSockets(rootDir) {
  try {
    viemSocketCachePromise ??= import(
      pathToFileURL(join(rootDir, "packages/ethereum/node_modules/viem/_esm/utils/rpc/socket.js")).href
    );
    const mod = await viemSocketCachePromise;
    const cache = mod.socketClientCache;
    if (!cache) return;
    for (const [key, client] of [...cache.entries()]) {
      if (key.includes("127.0.0.1")) {
        try {
          client.close();
        } catch {
          // ignore
        }
        cache.delete(key);
      }
    }
  } catch {
    // ignore if viem internals move
  }
}

function makeSeededRng(initial = 1234567) {
  let seed = initial;
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
}

/**
 * Suite 1: Connection speed, cold TTFA, warmup, stalled primary escape, HTTP keep-alive reuse, WS cold connect.
 */
export async function runConnectSuite({ eth, sol, rootDir }) {
  const results = [];

  // 1) Cold TTFA: lazy verify vs warmup() vs stalled primary
  {
    const s0 = await createMockRpcHttpServer({ latencyMs: 15 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 15 });
    const s2 = await createMockRpcHttpServer({ latencyMs: 15 });
    try {
      const urls = [s0.url, s1.url, s2.url];
      const balanceReq = {
        method: "eth_getBalance",
        params: ["0x000000000000000000000000000000000000dead", "latest"],
      };

      // Lazy cold start (ordered)
      const lazyTimes = [];
      for (let i = 0; i < 5; i += 1) {
        const t0 = performance.now();
        const pool = eth.ethereum({
          endpoints: urls,
          coldStart: "ordered",
          verifyIdentity: true,
          headLag: { probeInterval: false },
          cache: false,
          race: false,
        });
        await pool.request(balanceReq);
        lazyTimes.push(performance.now() - t0);
        pool.close();
      }
      results.push({
        name: "connect:cold-ttfa-lazy",
        samples: lazyTimes.length,
        p50Ms: quantile(lazyTimes, 0.5),
        p95Ms: quantile(lazyTimes, 0.95),
        maxMs: round(Math.max(...lazyTimes), 2),
      });

      // Warmed-up first request (warmup() done before request)
      const warmTimes = [];
      const warmupDurations = [];
      for (let i = 0; i < 5; i += 1) {
        const pool = eth.ethereum({
          endpoints: urls,
          coldStart: "ordered",
          verifyIdentity: true,
          headLag: { probeInterval: false },
          cache: false,
          race: false,
        });
        const w0 = performance.now();
        await pool.warmup();
        warmupDurations.push(performance.now() - w0);
        const t0 = performance.now();
        await pool.request(balanceReq);
        warmTimes.push(performance.now() - t0);
        pool.close();
      }
      results.push({
        name: "connect:cold-ttfa-after-warmup",
        samples: warmTimes.length,
        p50Ms: quantile(warmTimes, 0.5),
        p95Ms: quantile(warmTimes, 0.95),
        warmupP50Ms: quantile(warmupDurations, 0.5),
      });

      // Stalled primary on cold start: ep0 blackholes, ep1/ep2 answer in 15ms
      s0.setMode("blackhole");
      const stallTimes = [];
      for (let i = 0; i < 3; i += 1) {
        const t0 = performance.now();
        const pool = eth.ethereum({
          endpoints: urls,
          coldStart: "ordered",
          verifyIdentity: true,
          headLag: { probeInterval: false },
          cache: false,
          timeout: 350,
          race: true,
        });
        await pool.request(balanceReq);
        stallTimes.push(performance.now() - t0);
        pool.close();
      }
      s0.setMode("ok");
      results.push({
        name: "connect:cold-stalled-primary",
        samples: stallTimes.length,
        p50Ms: quantile(stallTimes, 0.5),
        maxMs: round(Math.max(...stallTimes), 2),
      });

      // Cold pools on the same loopback servers. Keep a count of physical POSTs and logical RPCs
      // so a change that skips verification or duplicates the probe cannot look like a speedup.
      for (const batch of [false, "auto"]) {
        s0.resetStats();
        const times = [];
        for (let i = 0; i < 5; i++) {
          const pool = eth.ethereum({
            endpoints: [{ url: s0.url, capabilities: { batch: true, maxBatchSize: 2 } }],
            headLag: { probeInterval: false }, batch,
          });
          try {
            const start = performance.now();
            await pool.probe();
            times.push(performance.now() - start);
            if (pool.snapshot()[0].head !== s0.state.head) throw new Error("Probe did not observe the expected head.");
          } finally { pool.close(); }
        }
        results.push({
          name: batch ? "connect:probe-batched" : "connect:probe-serial",
          samples: times.length, p50Ms: quantile(times, 0.5), p95Ms: quantile(times, 0.95),
          httpRequests: s0.stats.httpRequests, rpcItems: s0.stats.rpcItems,
        });
      }

      // One identity arrives six times later than the other. Finish lingering checks outside the timer.
      s1.setLatency(90);
      for (const waitFor of ["all", "first"]) {
        const times = [];
        for (let i = 0; i < 5; i++) {
          const pool = eth.ethereum({ endpoints: [s0.url, s1.url], onDemand: true });
          try {
            const start = performance.now();
            await pool.warmup({ waitFor });
            times.push(performance.now() - start);
            await pool.warmup();
          } finally { pool.close(); }
        }
        results.push({
          name: `connect:warmup-${waitFor}`,
          samples: times.length, p50Ms: quantile(times, 0.5), p95Ms: quantile(times, 0.95),
        });
      }

      // A verifies first, then stalls on the actual read. B verifies later but can still win.
      s1.setLatency(30);
      const lateTimes = [];
      let backupWins = 0;
      for (let i = 0; i < 5; i++) {
        s0.setLatency(5);
        const pool = eth.ethereum({
          endpoints: [s0.url, s1.url], headLag: { probeInterval: false }, cache: false,
          onEvent(event) {
            if (event.type === "request" && event.endpoint === s0.url) s0.setLatency(200);
            if (event.type === "success" && event.endpoint === s1.url) backupWins++;
          },
        });
        try {
          const start = performance.now();
          await pool.request(balanceReq);
          lateTimes.push(performance.now() - start);
        } finally { pool.close(); }
      }
      results.push({
        name: "connect:cold-slow-read", samples: lateTimes.length, backupWins,
        p50Ms: quantile(lateTimes, 0.5), p95Ms: quantile(lateTimes, 0.95),
      });
    } finally {
      await Promise.all([s0.close(), s1.close(), s2.close()]);
    }
  }

  // 2) Real HTTP keep-alive connection reuse (single-shot, top-2 race, batch:auto, solana)
  // Each case uses fresh loopback servers and primes `concurrency` requests so reuseRatio
  // reflects steady-state keep-alive preservation rather than initial pool ramp-up.
  {
    const cases = [
      {
        name: "connect:keepalive-eth-single",
        kind: "eth",
        opts: { race: false, batch: false },
        total: 200,
        concurrency: 8,
      },
      {
        name: "connect:keepalive-eth-race",
        kind: "eth",
        opts: { race: true, batch: false },
        total: 200,
        concurrency: 8,
      },
      {
        name: "connect:keepalive-eth-batch",
        kind: "eth",
        opts: { race: false, batch: "auto" },
        total: 200,
        concurrency: 20,
      },
      {
        name: "connect:keepalive-solana",
        kind: "sol",
        opts: { race: false },
        total: 200,
        concurrency: 8,
      },
    ];

    for (const c of cases) {
      const s0 = await createMockRpcHttpServer({ latencyMs: 4 });
      const s1 = await createMockRpcHttpServer({ latencyMs: 4 });
      const pool = c.kind === "eth"
        ? eth.ethereum({
            endpoints: [
              { url: s0.url, capabilities: { batch: true, maxBatchSize: 10 } },
              { url: s1.url, capabilities: { batch: true, maxBatchSize: 10 } },
            ],
            verifyIdentity: true,
            headLag: { probeInterval: false },
            cache: false,
            pinLatest: false,
            ...c.opts,
          })
        : sol.solana({
            endpoints: [s0.url, s1.url],
            verifyIdentity: true,
            headLag: { probeInterval: false },
            cache: false,
            ...c.opts,
          });
      try {
        await pool.warmup();
        // Prime undici's per-origin keep-alive pool up to `c.concurrency`
        await Promise.all(
          Array.from({ length: c.concurrency * 2 }, (_, i) =>
            c.kind === "eth"
              ? pool.request({ method: "eth_getBalance", params: [`0x${(i + 1).toString(16).padStart(40, "0")}`, "latest"] })
              : pool.request({ method: "getBalance", params: [`1111111111111111111111111111111${(i % 9) + 1}`] }),
          ),
        );
        if (c.opts.race) await sleep(20);
        const baselineConns = s0.stats.connections + s1.stats.connections;
        const baselineReqs = s0.stats.httpRequests + s1.stats.httpRequests;
        const latencies = [];
        let cursor = 0;
        const t0 = performance.now();
        await Promise.all(
          Array.from({ length: c.concurrency }, async () => {
            while (cursor < c.total) {
              const i = cursor++;
              const reqStart = performance.now();
              if (c.kind === "eth") {
                await pool.request({
                  method: "eth_getBalance",
                  params: [`0x${(i + 1_000).toString(16).padStart(40, "0")}`, "latest"],
                });
              } else {
                await pool.request({
                  method: "getBalance",
                  params: [`1111111111111111111111111111111${(i % 9) + 1}`],
                });
              }
              latencies.push(performance.now() - reqStart);
            }
          }),
        );
        const elapsedMs = performance.now() - t0;
        if (c.opts.race) await sleep(20);
        const newConns = (s0.stats.connections + s1.stats.connections) - baselineConns;
        const totalConns = s0.stats.connections + s1.stats.connections;
        const httpReqs = (s0.stats.httpRequests + s1.stats.httpRequests) - baselineReqs;
        const reuseRatio = httpReqs > 0 ? round(1 - Math.min(httpReqs, newConns) / httpReqs, 4) : 1;

        results.push({
          name: c.name,
          requests: c.total,
          httpRequests: httpReqs,
          totalTcpConnections: totalConns,
          newTcpDuringRun: newConns,
          reuseRatio,
          p50Ms: quantile(latencies, 0.5),
          p95Ms: quantile(latencies, 0.95),
          p99Ms: quantile(latencies, 0.99),
          elapsedMs: round(elapsedMs, 2),
        });
      } finally {
        pool.close();
        await Promise.all([s0.close(), s1.close()]);
      }
    }
  }

  // 3) WebSocket cold connect: 1 subscription vs 50 concurrent subscriptions
  for (const subCount of [1, 50]) {
    const ws = await createMockRpcWsServer({ latencyMs: 20 });
    const monitor = createLoopMonitor(10);
    let pool;
    try {
      const t0 = performance.now();
      pool = eth.createWebSocketPool({
        endpoints: [ws.url],
        expectedChainId: 1,
        timeout: 5_000,
      });
      await Promise.all(
        Array.from({ length: subCount }, (_, i) =>
          pool.subscribe({
            params: i === 0 ? ["newHeads"] : ["logs", { address: `0x${(i + 1).toString(16).padStart(40, "0")}` }],
            onData: () => undefined,
          }),
        ),
      );
      const elapsedMs = performance.now() - t0;
      const loop = monitor.stop();
      results.push({
        name: `connect:ws-cold-sub-${subCount}`,
        subscriptions: subCount,
        elapsedMs: round(elapsedMs, 2),
        wsConnections: ws.stats.connections,
        chainIdCalls: ws.stats.requestsByMethod.eth_chainId ?? 0,
        subscribeCalls: ws.stats.requestsByMethod.eth_subscribe ?? 0,
        warnings: loop.warnings.length,
        warningDetails: loop.warnings.slice(0, 3),
      });
    } catch (error) {
      const loop = monitor.stop();
      results.push({
        name: `connect:ws-cold-sub-${subCount}`,
        subscriptions: subCount,
        elapsedMs: null,
        wsConnections: ws.stats.connections,
        chainIdCalls: ws.stats.requestsByMethod.eth_chainId ?? 0,
        subscribeCalls: ws.stats.requestsByMethod.eth_subscribe ?? 0,
        warnings: loop.warnings.length,
        error: String(error?.message ?? error),
      });
    } finally {
      pool?.close();
      await clearLoopbackViemSockets(rootDir);
      await ws.close();
    }
  }

  return results;
}

/**
 * Suite 2: Reconnection & failover speed (HTTP hard crash, blackhole escape, 429 storm,
 * total outage TTFS, WS 50-sub hard drop replay, WS silent half-open blackhole detection).
 */
export async function runReconnectSuite({ eth, rootDir }) {
  const results = [];

  // 1) HTTP hard crash (TCP RST) mid-stream under open-loop 100 RPS
  {
    const s0 = await createMockRpcHttpServer({ latencyMs: 8 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 12 });
    const s2 = await createMockRpcHttpServer({ latencyMs: 12 });
    const pool = eth.ethereum({
      endpoints: [s0.url, s1.url, s2.url],
      coldStart: "ordered",
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: false,
      pinLatest: false,
      race: false,
      timeout: 2_000,
    });
    try {
      await pool.warmup();
      let failovers = 0;
      let ejects = 0;
      let crashAt = 0;
      let ejectedAt = 0;
      const unsub = pool.onEvent((e) => {
        if (e.type === "failover") failovers += 1;
        if (e.type === "eject" && e.endpoint === s0.url && ejectedAt === 0) {
          ejects += 1;
          ejectedAt = performance.now();
        }
      });

      const crashTimer = setTimeout(() => {
        crashAt = performance.now();
        s0.setMode("rst");
      }, 350);

      const load = await runOpenLoop({
        rps: 100,
        durationMs: 1_200,
        request: (i) =>
          pool.request({
            method: "eth_getBalance",
            params: [`0x${(i + 1).toString(16).padStart(40, "0")}`, "latest"],
          }),
      });
      clearTimeout(crashTimer);
      unsub();

      results.push({
        name: "reconnect:http-hard-crash",
        offered: load.offered,
        succeeded: load.succeeded,
        failed: load.failed,
        failovers,
        ejects,
        ejectDetectMs: crashAt && ejectedAt ? round(ejectedAt - crashAt, 2) : null,
        p50Ms: load.p50Ms,
        p95Ms: load.p95Ms,
        p99Ms: load.p99Ms,
        maxMs: load.maxMs,
        eventLoopMaxMs: load.eventLoop.maxMs,
      });
    } finally {
      pool.close();
      await Promise.all([s0.close(), s1.close(), s2.close()]);
    }
  }

  // 2) HTTP gray failure / silent blackhole escape: race vs hedge
  for (const mode of ["race", "hedge"]) {
    const s0 = await createMockRpcHttpServer({ latencyMs: 8 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 12 });
    const s2 = await createMockRpcHttpServer({ latencyMs: 12 });
    const pool = eth.ethereum({
      endpoints: [s0.url, s1.url, s2.url],
      coldStart: "ordered",
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: false,
      pinLatest: false,
      race: mode === "race",
      hedge: mode === "hedge" ? { minDelay: 35, multiplier: 1.5 } : false,
      timeout: 500,
    });
    try {
      await pool.warmup();
      const stallTimer = setTimeout(() => s0.setMode("blackhole"), 250);
      const load = await runOpenLoop({
        rps: 60,
        durationMs: 1_100,
        request: (i) =>
          pool.request({
            method: "eth_getBalance",
            params: [`0x${(i + 1).toString(16).padStart(40, "0")}`, "latest"],
          }),
      });
      clearTimeout(stallTimer);

      results.push({
        name: `reconnect:http-blackhole-${mode}`,
        offered: load.offered,
        succeeded: load.succeeded,
        failed: load.failed,
        p50Ms: load.p50Ms,
        p95Ms: load.p95Ms,
        p99Ms: load.p99Ms,
        maxMs: load.maxMs,
        eventLoopMaxMs: load.eventLoop.maxMs,
      });
    } finally {
      pool.close();
      await Promise.all([s0.close(), s1.close(), s2.close()]);
    }
  }

  // 3) HTTP 429 storm + Retry-After throttling (must throttle, never eject breaker, 0 user failures)
  {
    const s0 = await createMockRpcHttpServer({ latencyMs: 8, retryAfterSec: 1 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 12 });
    const s2 = await createMockRpcHttpServer({ latencyMs: 12 });
    const pool = eth.ethereum({
      endpoints: [s0.url, s1.url, s2.url],
      coldStart: "ordered",
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: false,
      pinLatest: false,
      race: false,
      timeout: 2_000,
    });
    try {
      await pool.warmup();
      let throttles = 0;
      let ejects = 0;
      const unsub = pool.onEvent((e) => {
        if (e.type === "throttle") throttles += 1;
        if (e.type === "eject") ejects += 1;
      });
      const t1 = setTimeout(() => s0.setMode("http429"), 200);
      const t2 = setTimeout(() => s0.setMode("ok"), 700);
      const load = await runOpenLoop({
        rps: 80,
        durationMs: 1_200,
        request: (i) =>
          pool.request({
            method: "eth_getBalance",
            params: [`0x${(i + 1).toString(16).padStart(40, "0")}`, "latest"],
          }),
      });
      clearTimeout(t1);
      clearTimeout(t2);
      unsub();

      results.push({
        name: "reconnect:http-429-storm",
        offered: load.offered,
        succeeded: load.succeeded,
        failed: load.failed,
        throttles,
        ejects,
        p95Ms: load.p95Ms,
        p99Ms: load.p99Ms,
      });
    } finally {
      pool.close();
      await Promise.all([s0.close(), s1.close(), s2.close()]);
    }
  }

  // 4) Total outage -> recovery Time-to-First-Success (TTFS)
  {
    const s0 = await createMockRpcHttpServer({ latencyMs: 8 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 8 });
    const pool = eth.ethereum({
      endpoints: [s0.url, s1.url],
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: false,
      pinLatest: false,
      race: false,
      breaker: { threshold: 2, cooldown: 500, maxCooldown: 2_000 },
      timeout: 1_000,
    });
    try {
      await pool.warmup();
      // Cause total outage
      s0.setMode("http503");
      s1.setMode("http503");
      for (let i = 0; i < 4; i += 1) {
        await pool.request({ method: "eth_blockNumber", params: [] }).catch(() => undefined);
      }
      // Restore all endpoints and measure TTFS
      s0.setMode("ok");
      s1.setMode("ok");
      const restoreAt = performance.now();
      let ttfsMs = null;
      let attempts = 0;
      while (performance.now() - restoreAt < 3_000) {
        attempts += 1;
        try {
          await pool.request({ method: "eth_blockNumber", params: [] });
          ttfsMs = performance.now() - restoreAt;
          break;
        } catch {
          await sleep(25);
        }
      }
      results.push({
        name: "reconnect:http-outage-ttfs",
        recovered: ttfsMs !== null,
        ttfsMs: ttfsMs !== null ? round(ttfsMs, 2) : null,
        recoveryAttempts: attempts,
      });
    } finally {
      pool.close();
      await Promise.all([s0.close(), s1.close()]);
    }
  }

  // 5) WebSocket hard drop + 50-subscription replay failover speed
  {
    const ws0 = await createMockRpcWsServer({ latencyMs: 20 });
    const ws1 = await createMockRpcWsServer({ latencyMs: 20 });
    const monitor = createLoopMonitor(10);
    let pool;
    try {
      let failoverDoneAt = 0;
      let resolveFailover;
      const failoverDone = new Promise((r) => { resolveFailover = r; });

      let firstBackupHeadAt = 0;
      let resolveBackupHead;
      const backupHeadDone = new Promise((r) => { resolveBackupHead = r; });

      pool = eth.createWebSocketPool({
        endpoints: [
          { url: ws0.url, label: "ws0" },
          { url: ws1.url, label: "ws1" },
        ],
        expectedChainId: 1,
        timeout: 5_000,
        onEvent: (e) => {
          if (e.type === "failover" && e.to === "ws1") {
            failoverDoneAt = performance.now();
            resolveFailover();
          }
        },
      });

      const subCount = 50;
      let onBackup = false;
      await Promise.all(
        Array.from({ length: subCount }, (_, i) =>
          pool.subscribe({
            params: i === 0 ? ["newHeads"] : ["logs", { address: `0x${(i + 1).toString(16).padStart(40, "0")}` }],
            onData: () => {
              if (i === 0 && onBackup && firstBackupHeadAt === 0) {
                firstBackupHeadAt = performance.now();
                resolveBackupHead();
              }
            },
          }),
        ),
      );

      // Abruptly destroy ws0 TCP socket (hard drop / close 1006)
      const dropAt = performance.now();
      onBackup = true;
      ws0.dropAll("rst");

      await Promise.race([failoverDone, sleep(5_000)]);
      if (failoverDoneAt > 0) {
        ws1.broadcastHead(20_000_001);
        await Promise.race([backupHeadDone, sleep(1_000)]);
      }

      const loop = monitor.stop();
      results.push({
        name: "reconnect:ws-drop-replay-50",
        subscriptions: subCount,
        activeEndpoint: pool.activeEndpoint() ?? null,
        failoverMs: failoverDoneAt > 0 ? round(failoverDoneAt - dropAt, 2) : null,
        firstEventAfterDropMs: firstBackupHeadAt > 0 ? round(firstBackupHeadAt - dropAt, 2) : null,
        chainIdCallsOnBackup: ws1.stats.requestsByMethod.eth_chainId ?? 0,
        subscribeCallsOnBackup: ws1.stats.requestsByMethod.eth_subscribe ?? 0,
        warnings: loop.warnings.length,
        warningDetails: loop.warnings.slice(0, 3),
        eventLoopMaxMs: loop.maxMs,
      });
    } catch (error) {
      const loop = monitor.stop();
      results.push({
        name: "reconnect:ws-drop-replay-50",
        subscriptions: 50,
        activeEndpoint: pool?.activeEndpoint() ?? null,
        failoverMs: null,
        firstEventAfterDropMs: null,
        chainIdCallsOnBackup: ws1.stats.requestsByMethod.eth_chainId ?? 0,
        subscribeCallsOnBackup: ws1.stats.requestsByMethod.eth_subscribe ?? 0,
        warnings: loop.warnings.length,
        error: String(error?.message ?? error),
      });
    } finally {
      pool?.close();
      await clearLoopbackViemSockets(rootDir);
      await Promise.all([ws0.close(), ws1.close()]);
    }
  }

  // 6) WebSocket silent half-open blackhole detection & failover
  {
    const ws0 = await createMockRpcWsServer({ latencyMs: 15 });
    const ws1 = await createMockRpcWsServer({ latencyMs: 15 });
    let pool;
    try {
      let failoverDoneAt = 0;
      let resolveFailover;
      const failoverDone = new Promise((r) => { resolveFailover = r; });

      pool = eth.createWebSocketPool({
        endpoints: [
          { url: ws0.url, label: "ws0" },
          { url: ws1.url, label: "ws1" },
        ],
        expectedChainId: 1,
        timeout: 2_000,
        heartbeatInterval: 150,
        heartbeatTimeout: 200,
        onEvent: (e) => {
          if (e.type === "failover" && e.to === "ws1") {
            failoverDoneAt = performance.now();
            resolveFailover();
          }
        },
      });

      await pool.subscribe({ params: ["newHeads"], onData: () => undefined });
      // Verify healthy delivery first
      ws0.broadcastHead(20_000_001);
      await sleep(30);

      // Turn ws0 into a silent half-open blackhole (keeps TCP open, never replies)
      const blackholeAt = performance.now();
      ws0.setBlackhole(true);

      await Promise.race([failoverDone, sleep(1_200)]);
      results.push({
        name: "reconnect:ws-blackhole-detect",
        detected: failoverDoneAt > 0,
        activeEndpoint: pool.activeEndpoint() ?? null,
        failoverMs: failoverDoneAt > 0 ? round(failoverDoneAt - blackholeAt, 2) : 1_200,
      });
    } catch (error) {
      results.push({
        name: "reconnect:ws-blackhole-detect",
        detected: false,
        activeEndpoint: pool?.activeEndpoint() ?? null,
        failoverMs: null,
        error: String(error?.message ?? error),
      });
    } finally {
      pool?.close();
      await clearLoopbackViemSockets(rootDir);
      await Promise.all([ws0.close(), ws1.close()]);
    }
  }

  return results;
}

/**
 * Suite 3: Heavy traffic load, high-concurrency contention, overload backpressure,
 * reorg cache stampede, large payloads & batches, and multi-chain noisy-neighbor isolation.
 */
export async function runLoadSuite({ core, eth }) {
  const results = [];

  // 1) Scoreboard under 2,000 concurrent in-flight requests + moving heads
  {
    const rng = makeSeededRng();
    const emptyExclude = new Set();
    for (const { endpointsCount, inflightTotal } of [
      { endpointsCount: 20, inflightTotal: 2_000 },
      { endpointsCount: 50, inflightTotal: 1_000 },
    ]) {
      let clock = 10_000;
      const endpoints = Array.from({ length: endpointsCount }, (_, index) => ({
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
      for (let i = 0; i < endpointsCount; i += 1) {
        board.success(`ep-${i}`, "eth_call", 20 + (i % 10) * 4, true);
        board.noteHead(`ep-${i}`, 1_000_000 - (i % 2));
      }
      // Hold `inflightTotal` concurrent calls open across endpoints
      const enders = [];
      for (let i = 0; i < inflightTotal; i += 1) {
        enders.push(board.begin(`ep-${i % endpointsCount}`, 11_000));
      }

      const iterations = 4_000;
      const t0 = performance.now();
      let checksum = 0;
      for (let i = 0; i < iterations; i += 1) {
        if ((i & 15) === 0) {
          clock += 1;
          board.noteHead(`ep-${i % endpointsCount}`, 1_000_000 + Math.floor(i / 64));
        }
        const picked = board.pick("eth_call", emptyExclude, "best", rng);
        if (picked) checksum += picked.id.length;
      }
      const elapsedMs = performance.now() - t0;
      for (const end of enders) end();

      results.push({
        name: `load:scoreboard-${endpointsCount}ep-${inflightTotal}inf`,
        iterations,
        endpoints: endpointsCount,
        inflight: inflightTotal,
        elapsedMs: round(elapsedMs, 2),
        opsPerSec: Math.round((iterations / elapsedMs) * 1_000),
        usPerOp: round((elapsedMs * 1_000) / iterations, 3),
        checksum,
      });
    }
  }

  // 2) Open-loop heavy HTTP traffic: 1,000 RPS mixed workload across 5 real loopback servers
  {
    const servers = await Promise.all(
      Array.from({ length: 5 }, (_, i) => createMockRpcHttpServer({ latencyMs: 8 + i * 2 })),
    );
    const pool = eth.ethereum({
      endpoints: servers.map((s) => ({
        url: s.url,
        rps: 5_000,
        burst: 5_000,
        capabilities: { batch: true, maxBatchSize: 10 },
      })),
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: { refreshInterval: false, maxAgeMs: 2_000, maxEntries: 500 },
      pinLatest: true,
      race: true,
      timeout: 3_000,
    });
    try {
      await pool.warmup();
      // Seed heads so pinning & cache freshness are active
      await pool.probe();

      const hotAddrs = Array.from({ length: 16 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`);
      const load = await runOpenLoop({
        rps: 1_000,
        durationMs: 2_500,
        request: (i) => {
          const r = i % 20;
          if (r < 10) {
            // 50% Zipfian-like hot cacheable reads
            const idx = r < 6 ? r % 3 : r % hotAddrs.length;
            return pool.request({ method: "eth_getBalance", params: [hotAddrs[idx], "latest"] });
          }
          if (r < 17) {
            // 35% unique cache-miss reads
            return pool.request({
              method: "eth_call",
              params: [{ to: hotAddrs[0], data: `0x${i.toString(16).padStart(8, "0")}` }, "latest"],
            });
          }
          if (r < 19) {
            // 10% eth_getLogs
            return pool.request({
              method: "eth_getLogs",
              params: [{ address: hotAddrs[0], fromBlock: "0x1312cc0", toBlock: "0x1312d00" }],
            });
          }
          // 5% caller-aborted requests
          const ac = new AbortController();
          setTimeout(() => ac.abort(), 3).unref?.();
          return pool.request({
            method: "eth_call",
            params: [{ to: hotAddrs[1], data: `0xdead${i.toString(16).padStart(4, "0")}` }, "latest"],
            signal: ac.signal,
          }).catch(() => "aborted");
        },
      });

      const totalTcp = servers.reduce((acc, s) => acc + s.stats.connections, 0);
      const totalHttp = servers.reduce((acc, s) => acc + s.stats.httpRequests, 0);
      const stats = pool.cacheStats();
      results.push({
        name: "load:open-loop-1000rps",
        offered: load.offered,
        completed: load.completed,
        succeeded: load.succeeded,
        failed: load.failed,
        achievedRps: load.achievedRps,
        maxConcurrency: load.maxConcurrency,
        p50Ms: load.p50Ms,
        p95Ms: load.p95Ms,
        p99Ms: load.p99Ms,
        maxMs: load.maxMs,
        cacheHits: stats.hits,
        tcpConnections: totalTcp,
        httpRequests: totalHttp,
        eventLoopP99Ms: load.eventLoop.p99Ms,
        eventLoopMaxMs: load.eventLoop.maxMs,
        elu: load.eventLoop.elu,
        warnings: load.eventLoop.warnings.length,
      });
    } finally {
      pool.close();
      await Promise.all(servers.map((s) => s.close()));
    }
  }

  // 3) 5x Budget Overload & Backpressure: verify cached hot reads & event loop don't lock up
  {
    const servers = await Promise.all(
      Array.from({ length: 3 }, () => createMockRpcHttpServer({ latencyMs: 10 })),
    );
    const pool = eth.ethereum({
      endpoints: servers.map((s) => ({ url: s.url, rps: 50, burst: 50 })), // 150 RPS total capacity
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: { refreshInterval: false, maxAgeMs: 10_000 },
      pinLatest: false,
      race: false,
      timeout: 1_500,
    });
    try {
      await pool.warmup();
      const hotReq = { method: "eth_getBalance", params: ["0x000000000000000000000000000000000000cafe", "latest"] };
      await pool.request(hotReq); // Seed hot cache key

      const cachedLatencies = [];
      const load = await runOpenLoop({
        rps: 800, // >5x budget capacity
        durationMs: 1_500,
        request: async (i) => {
          if (i % 10 === 0) {
            const c0 = performance.now();
            await pool.request(hotReq);
            cachedLatencies.push(performance.now() - c0);
            return;
          }
          return pool.request({
            method: "eth_call",
            params: [{ to: "0x000000000000000000000000000000000000dead", data: `0x${i.toString(16).padStart(8, "0")}` }, "latest"],
          });
        },
      });

      results.push({
        name: "load:overload-5x-backpressure",
        offered: load.offered,
        succeeded: load.succeeded,
        failed: load.failed,
        maxConcurrency: load.maxConcurrency,
        cachedHotP99Ms: quantile(cachedLatencies, 0.99),
        cachedHotMaxMs: cachedLatencies.length ? round(Math.max(...cachedLatencies), 2) : 0,
        eventLoopP99Ms: load.eventLoop.p99Ms,
        eventLoopMaxMs: load.eventLoop.maxMs,
        elu: load.eventLoop.elu,
        warnings: load.eventLoop.warnings.length,
      });
    } finally {
      pool.close();
      await Promise.all(servers.map((s) => s.close()));
    }
  }

  // 4) Reorg Cache Stampede: 500 concurrent callers on 4 hot keys with AbortSignals
  {
    const s0 = await createMockRpcHttpServer({ latencyMs: 25 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 25 });
    const pool = eth.ethereum({
      endpoints: [s0.url, s1.url],
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: { refreshInterval: false, maxAgeMs: 10_000 },
      pinLatest: false,
      race: false,
    });
    try {
      await pool.warmup();
      const keys = Array.from({ length: 4 }, (_, i) => ({
        method: "eth_call",
        params: [{ to: `0x${(i + 1).toString(16).padStart(40, "0")}`, data: "0x1234" }, "latest"],
      }));
      for (const req of keys) await pool.request(req);
      s0.resetStats();
      s1.resetStats();

      const monitor = createLoopMonitor(10);
      // Trigger reorg invalidation via lower head observation
      pool.observeHead({ number: 20_000_005, hash: "0x" + "a".repeat(64) });
      pool.observeHead({ number: 20_000_005, hash: "0x" + "b".repeat(64) });

      const t0 = performance.now();
      const callers = 500;
      const settled = await Promise.allSettled(
        Array.from({ length: callers }, (_, i) => {
          const ac = new AbortController();
          if (i % 10 === 0) setTimeout(() => ac.abort(), 5).unref?.();
          return pool.request({ ...keys[i & 3], signal: ac.signal });
        }),
      );
      const elapsedMs = performance.now() - t0;
      const loop = monitor.stop();
      const fulfilled = settled.filter((s) => s.status === "fulfilled").length;
      const upstreamCalls = (s0.stats.requestsByMethod.eth_call ?? 0) + (s1.stats.requestsByMethod.eth_call ?? 0);

      results.push({
        name: "load:reorg-stampede-500",
        callers,
        fulfilled,
        upstreamCalls,
        dedupRatio: upstreamCalls > 0 ? round(callers / upstreamCalls, 1) : 0,
        elapsedMs: round(elapsedMs, 2),
        eventLoopP99Ms: loop.p99Ms,
        eventLoopMaxMs: loop.maxMs,
        warnings: loop.warnings.length,
      });
    } finally {
      pool.close();
      await Promise.all([s0.close(), s1.close()]);
    }
  }

  // 5) Large payload (2,000 logs ~350KB) + batch-100 stress
  {
    const s0 = await createMockRpcHttpServer({ latencyMs: 6, logCount: 2_000 });
    const s1 = await createMockRpcHttpServer({ latencyMs: 6, logCount: 2_000 });
    const pool = eth.ethereum({
      endpoints: [
        { url: s0.url, capabilities: { batch: true, maxBatchSize: 25 } },
        { url: s1.url, capabilities: { batch: true, maxBatchSize: 25 } },
      ],
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: { refreshInterval: false, maxAgeMs: 5_000 },
      pinLatest: false,
      batch: "auto",
      race: false,
      operationBudget: { maxRequests: 256, timeout: 10_000 },
    });
    try {
      await pool.warmup();
      const monitor = createLoopMonitor(10);
      const t0 = performance.now();

      // 30 concurrent large eth_getLogs hits/misses + 5 batches of 100 calls
      const logPromises = Array.from({ length: 30 }, (_, i) =>
        pool.request({
          method: "eth_getLogs",
          params: [{ address: `0x${((i % 5) + 1).toString(16).padStart(40, "0")}`, fromBlock: "0x1312cc0", toBlock: "0x1312d00" }],
        }),
      );
      const batchPromises = Array.from({ length: 5 }, (_, b) =>
        pool.requestBatch(
          Array.from({ length: 100 }, (_, i) => ({
            method: "eth_getBalance",
            params: [`0x${(b * 100 + i + 1).toString(16).padStart(40, "0")}`, "latest"],
          })),
        ),
      );
      const [logRes, batchRes] = await Promise.all([Promise.all(logPromises), Promise.all(batchPromises)]);
      const elapsedMs = performance.now() - t0;
      const loop = monitor.stop();
      const batchSucceeded = batchRes.flat().filter((r) => r.status === "fulfilled").length;

      results.push({
        name: "load:large-logs-and-batch100",
        logCalls: logRes.length,
        batchItems: 500,
        batchSucceeded,
        elapsedMs: round(elapsedMs, 2),
        eventLoopP99Ms: loop.p99Ms,
        eventLoopMaxMs: loop.maxMs,
        elu: loop.elu,
        warnings: loop.warnings.length,
      });
    } finally {
      pool.close();
      await Promise.all([s0.close(), s1.close()]);
    }
  }

  // 6) Multi-chain noisy-neighbor isolation in createSmartRpc
  {
    const badServer = await createMockRpcHttpServer({ chainId: 1, latencyMs: 10, mode: "http503" });
    const goodServer = await createMockRpcHttpServer({ chainId: 8453, latencyMs: 10, mode: "ok" });
    const chainA = eth.ethereum({
      chainId: 1,
      endpoints: [badServer.url],
      verifyIdentity: false,
      headLag: { probeInterval: false },
      cache: false,
      pinLatest: false,
      race: false,
      timeout: 300,
      breaker: { threshold: 2, cooldown: 200, maxCooldown: 500 },
    });
    const chainB = eth.ethereum({
      chainId: 8453,
      endpoints: [goodServer.url],
      verifyIdentity: true,
      headLag: { probeInterval: false },
      cache: false,
      pinLatest: false,
      race: false,
    });
    const router = core.createSmartRpc({ transports: [chainA, chainB] });
    try {
      await chainB.warmup();
      const healthyLatencies = [];
      let healthyFailed = 0;

      const monitor = createLoopMonitor(10);
      const noisyTask = runOpenLoop({
        rps: 400,
        durationMs: 1_500,
        request: (i) =>
          router.request({
            chainId: "eip155:1",
            method: "eth_call",
            params: [{ to: "0x000000000000000000000000000000000000dead", data: `0x${i.toString(16)}` }, "latest"],
          }).catch(() => undefined),
      });
      const healthyTask = runOpenLoop({
        rps: 50,
        durationMs: 1_500,
        request: async (i) => {
          const t0 = performance.now();
          try {
            await router.request({
              chainId: "eip155:8453",
              method: "eth_getBalance",
              params: [`0x${(i + 1).toString(16).padStart(40, "0")}`, "latest"],
            });
            healthyLatencies.push(performance.now() - t0);
          } catch {
            healthyFailed += 1;
          }
        },
      });
      await Promise.all([noisyTask, healthyTask]);
      const loop = monitor.stop();

      results.push({
        name: "load:multichain-isolation",
        healthyCompleted: healthyLatencies.length,
        healthyFailed,
        healthyP50Ms: quantile(healthyLatencies, 0.5),
        healthyP95Ms: quantile(healthyLatencies, 0.95),
        healthyP99Ms: quantile(healthyLatencies, 0.99),
        healthyMaxMs: healthyLatencies.length ? round(Math.max(...healthyLatencies), 2) : 0,
        eventLoopP99Ms: loop.p99Ms,
        eventLoopMaxMs: loop.maxMs,
      });
    } finally {
      router.close();
      await Promise.all([badServer.close(), goodServer.close()]);
    }
  }

  return results;
}

/**
 * Suite 4: Sustained soak test (mixed HTTP + WS + faults + reorgs + aborts) measuring
 * latency drift across windows, event-loop lag, memory stability, and zero leaked handles.
 */
export async function runSoakSuite({ eth, rootDir, soakMs = 6_000 }) {
  const servers = await Promise.all(
    Array.from({ length: 4 }, (_, i) => createMockRpcHttpServer({ latencyMs: 6 + i * 2 })),
  );
  const ws0 = await createMockRpcWsServer({ latencyMs: 10 });
  const ws1 = await createMockRpcWsServer({ latencyMs: 10 });

  await sleep(30);
  const handlesBefore = activeResourceSummary();

  const pool = eth.ethereum({
    endpoints: servers.map((s) => ({
      url: s.url,
      rps: 2_000,
      burst: 2_000,
      capabilities: { batch: true, maxBatchSize: 10 },
    })),
    verifyIdentity: true,
    headLag: { probeInterval: 1_500 },
    cache: { refreshInterval: 1_000, maxAgeMs: 2_000, maxEntries: 500 },
    pinLatest: true,
    race: true,
    timeout: 2_000,
  });

  const wsPool = eth.createWebSocketPool({
    endpoints: [
      { url: ws0.url, label: "ws0" },
      { url: ws1.url, label: "ws1" },
    ],
    expectedChainId: 1,
    timeout: 2_000,
    onHead: (head) => pool.observeHead(head),
  });

  try {
    await pool.warmup();
    await pool.probe();
    let headsReceived = 0;
    let wsError = null;
    try {
      await wsPool.subscribe({
        params: ["newHeads"],
        onData: () => { headsReceived += 1; },
      });
    } catch (err) {
      wsError = String(err?.message ?? err);
    }

    // Warmup burst before recording baseline heap
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        pool.request({ method: "eth_getBalance", params: [`0x${(i + 1).toString(16).padStart(40, "0")}`, "latest"] }),
      ),
    );
    globalThis.gc?.();
    const heapBeforeMb = round(process.memoryUsage().heapUsed / (1024 * 1024), 2);

    let headBlock = 20_000_000;
    const headTicker = setInterval(() => {
      headBlock += 1;
      for (const s of servers) s.setHead(headBlock);
      ws0.broadcastHead(headBlock);
      ws1.broadcastHead(headBlock);
    }, 300);
    headTicker.unref?.();

    // Inject periodic transient fault mid-soak (429 + WS drop)
    const faultTimers = [
      setTimeout(() => servers[0].setMode("http429"), Math.floor(soakMs * 0.3)),
      setTimeout(() => servers[0].setMode("ok"), Math.floor(soakMs * 0.45)),
      setTimeout(() => ws0.dropAll("rst"), Math.floor(soakMs * 0.55)),
    ];
    for (const t of faultTimers) t.unref?.();

    const monitor = createLoopMonitor(10);
    const windowMs = Math.max(1_000, Math.floor(soakMs / 3));
    const windows = [];
    const hotAddrs = Array.from({ length: 20 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`);
    let seq = 0;
    const started = performance.now();

    while (performance.now() - started < soakMs) {
      const remaining = soakMs - (performance.now() - started);
      const sliceMs = Math.min(windowMs, Math.max(250, remaining));
      const slice = await runOpenLoop({
        rps: 350,
        durationMs: sliceMs,
        request: () => {
          const i = seq++;
          const r = i % 20;
          if (r < 12) {
            return pool.request({ method: "eth_getBalance", params: [hotAddrs[i % hotAddrs.length], "latest"] });
          }
          if (r < 18) {
            return pool.request({
              method: "eth_call",
              params: [{ to: hotAddrs[0], data: `0x${i.toString(16).padStart(8, "0")}` }, "latest"],
            });
          }
          if (r === 18) {
            return pool.request({
              method: "eth_getLogs",
              params: [{ address: hotAddrs[0], fromBlock: `0x${(headBlock - 20).toString(16)}`, toBlock: "latest" }],
            });
          }
          const ac = new AbortController();
          setTimeout(() => ac.abort(), 4).unref?.();
          return pool.request({
            method: "eth_call",
            params: [{ to: hotAddrs[1], data: `0xabcd${i.toString(16)}` }, "latest"],
            signal: ac.signal,
          }).catch(() => "aborted");
        },
      });
      windows.push({
        offered: slice.offered,
        succeeded: slice.succeeded,
        failed: slice.failed,
        p50Ms: slice.p50Ms,
        p95Ms: slice.p95Ms,
        p99Ms: slice.p99Ms,
        eventLoopMaxMs: slice.eventLoop.maxMs,
      });
    }

    clearInterval(headTicker);
    for (const t of faultTimers) clearTimeout(t);
    const loop = monitor.stop();

    globalThis.gc?.();
    const heapAfterMb = round(process.memoryUsage().heapUsed / (1024 * 1024), 2);
    const totalTcp = servers.reduce((acc, s) => acc + s.stats.connections, 0);
    const totalHttp = servers.reduce((acc, s) => acc + s.stats.httpRequests, 0);

    pool.close();
    wsPool.close();
    await clearLoopbackViemSockets(rootDir);
    await Promise.all([...servers.map((s) => s.close()), ws0.close(), ws1.close()]);
    await sleep(50);

    const handlesAfter = activeResourceSummary();
    const leakedTimers = Math.max(0, (handlesAfter.Timeout ?? 0) - (handlesBefore.Timeout ?? 0));

    const firstP99 = windows[0]?.p99Ms ?? 0;
    const lastP99 = windows.at(-1)?.p99Ms ?? 0;
    const totalOffered = windows.reduce((a, w) => a + w.offered, 0);
    const totalFailed = windows.reduce((a, w) => a + w.failed, 0);

    return {
      durationMs: soakMs,
      totalOffered,
      totalFailed,
      headsReceived,
      wsError,
      tcpConnections: totalTcp,
      httpRequests: totalHttp,
      firstWindowP99Ms: firstP99,
      lastWindowP99Ms: lastP99,
      heapBeforeMb,
      heapAfterMb,
      heapDeltaMb: round(heapAfterMb - heapBeforeMb, 2),
      eventLoopP99Ms: loop.p99Ms,
      eventLoopMaxMs: loop.maxMs,
      elu: loop.elu,
      warnings: loop.warnings.length,
      warningDetails: loop.warnings.slice(0, 3),
      leakedTimers,
      windows,
    };
  } catch (error) {
    pool.close();
    wsPool.close();
    await clearLoopbackViemSockets(rootDir);
    await Promise.all([...servers.map((s) => s.close()), ws0.close(), ws1.close()]);
    throw error;
  }
}

/**
 * Evaluate strict regression SLO gates against whichever suites ran.
 */
export function evaluateGates(report) {
  const gates = [];
  const check = (name, actual, threshold, pass) => {
    gates.push({ name, actual, threshold, pass: Boolean(pass) });
  };
  const find = (section, name) => report[section]?.find((r) => r.name === name);

  if (report.connect) {
    for (const key of [
      "connect:keepalive-eth-single",
      "connect:keepalive-eth-race",
      "connect:keepalive-eth-batch",
      "connect:keepalive-solana",
    ]) {
      const row = find("connect", key);
      if (row) check(`${key}.reuseRatio`, row.reuseRatio, ">= 0.95", row.reuseRatio >= 0.95);
    }
    const ws50 = find("connect", "connect:ws-cold-sub-50");
    if (ws50) {
      check("connect:ws-cold-sub-50.error", ws50.error ?? null, "== null", !ws50.error);
      check("connect:ws-cold-sub-50.chainIdCalls", ws50.chainIdCalls, "== 1", ws50.chainIdCalls === 1);
      check("connect:ws-cold-sub-50.warnings", ws50.warnings, "== 0", ws50.warnings === 0);
      check("connect:ws-cold-sub-50.elapsedMs", ws50.elapsedMs, "< 250ms", ws50.elapsedMs !== null && ws50.elapsedMs < 250);
    }
    const stalled = find("connect", "connect:cold-stalled-primary");
    if (stalled) {
      check("connect:cold-stalled-primary.maxMs", stalled.maxMs, "< 250ms", stalled.maxMs < 250);
    }
    const paired = find("connect", "connect:probe-batched");
    if (paired) {
      check("connect:probe-batched.httpRequests", paired.httpRequests, "1 per sample", paired.httpRequests === paired.samples);
      check("connect:probe-batched.rpcItems", paired.rpcItems, "2 per sample", paired.rpcItems === paired.samples * 2);
    }
    const slowRead = find("connect", "connect:cold-slow-read");
    if (slowRead) check("connect:cold-slow-read.backupWins", slowRead.backupWins, "majority", slowRead.backupWins > slowRead.samples / 2);
  }

  if (report.reconnect) {
    const crash = find("reconnect", "reconnect:http-hard-crash");
    if (crash) {
      check("reconnect:http-hard-crash.failed", crash.failed, "== 0", crash.failed === 0);
      check("reconnect:http-hard-crash.p99Ms", crash.p99Ms, "< 150ms", crash.p99Ms < 150);
    }
    const bhRace = find("reconnect", "reconnect:http-blackhole-race");
    if (bhRace) {
      check("reconnect:http-blackhole-race.failed", bhRace.failed, "== 0", bhRace.failed === 0);
      check("reconnect:http-blackhole-race.p99Ms", bhRace.p99Ms, "< 150ms", bhRace.p99Ms < 150);
    }
    const bhHedge = find("reconnect", "reconnect:http-blackhole-hedge");
    if (bhHedge) {
      check("reconnect:http-blackhole-hedge.failed", bhHedge.failed, "== 0", bhHedge.failed === 0);
      check("reconnect:http-blackhole-hedge.p99Ms", bhHedge.p99Ms, "< 200ms", bhHedge.p99Ms < 200);
    }
    const storm = find("reconnect", "reconnect:http-429-storm");
    if (storm) {
      check("reconnect:http-429-storm.failed", storm.failed, "== 0", storm.failed === 0);
      check("reconnect:http-429-storm.ejects", storm.ejects, "== 0", storm.ejects === 0);
    }
    const ttfs = find("reconnect", "reconnect:http-outage-ttfs");
    if (ttfs) {
      check("reconnect:http-outage-ttfs.recovered", ttfs.recovered, "== true", ttfs.recovered === true);
      check("reconnect:http-outage-ttfs.ttfsMs", ttfs.ttfsMs, "< 1000ms", ttfs.ttfsMs !== null && ttfs.ttfsMs < 1_000);
    }
    const wsDrop = find("reconnect", "reconnect:ws-drop-replay-50");
    if (wsDrop) {
      check("reconnect:ws-drop-replay-50.failoverMs", wsDrop.failoverMs, "< 250ms", wsDrop.failoverMs !== null && wsDrop.failoverMs < 250);
      check("reconnect:ws-drop-replay-50.chainIdCallsOnBackup", wsDrop.chainIdCallsOnBackup, "== 1", wsDrop.chainIdCallsOnBackup === 1);
      check("reconnect:ws-drop-replay-50.warnings", wsDrop.warnings, "== 0", wsDrop.warnings === 0);
    }
    const wsBh = find("reconnect", "reconnect:ws-blackhole-detect");
    if (wsBh) {
      check("reconnect:ws-blackhole-detect.detected", wsBh.detected, "== true", wsBh.detected === true);
      check("reconnect:ws-blackhole-detect.failoverMs", wsBh.failoverMs, "< 700ms", wsBh.failoverMs !== null && wsBh.failoverMs < 700);
    }
  }

  if (report.load) {
    const sb20 = find("load", "load:scoreboard-20ep-2000inf");
    if (sb20) check("load:scoreboard-20ep-2000inf.usPerOp", sb20.usPerOp, "< 25us", sb20.usPerOp < 25);
    const sb50 = find("load", "load:scoreboard-50ep-1000inf");
    if (sb50) check("load:scoreboard-50ep-1000inf.usPerOp", sb50.usPerOp, "< 40us", sb50.usPerOp < 40);
    const open = find("load", "load:open-loop-1000rps");
    if (open) {
      check("load:open-loop-1000rps.failed", open.failed, "== 0", open.failed === 0);
      check("load:open-loop-1000rps.eventLoopP99Ms", open.eventLoopP99Ms, "< 40ms", open.eventLoopP99Ms < 40);
      check("load:open-loop-1000rps.eventLoopMaxMs", open.eventLoopMaxMs, "< 150ms", open.eventLoopMaxMs < 150);
      check("load:open-loop-1000rps.warnings", open.warnings, "== 0", open.warnings === 0);
    }
    const over = find("load", "load:overload-5x-backpressure");
    if (over) {
      check("load:overload-5x-backpressure.cachedHotP99Ms", over.cachedHotP99Ms, "< 25ms", over.cachedHotP99Ms < 25);
      check("load:overload-5x-backpressure.eventLoopP99Ms", over.eventLoopP99Ms, "< 50ms", over.eventLoopP99Ms < 50);
      check("load:overload-5x-backpressure.warnings", over.warnings, "== 0", over.warnings === 0);
    }
    const stampede = find("load", "load:reorg-stampede-500");
    if (stampede) {
      check("load:reorg-stampede-500.dedupRatio", stampede.dedupRatio, ">= 50x", stampede.dedupRatio >= 50);
      check("load:reorg-stampede-500.eventLoopMaxMs", stampede.eventLoopMaxMs, "< 100ms", stampede.eventLoopMaxMs < 100);
      check("load:reorg-stampede-500.warnings", stampede.warnings, "== 0", stampede.warnings === 0);
    }
    const big = find("load", "load:large-logs-and-batch100");
    if (big) {
      check("load:large-logs-and-batch100.batchSucceeded", big.batchSucceeded, "== 500", big.batchSucceeded === 500);
      check("load:large-logs-and-batch100.eventLoopMaxMs", big.eventLoopMaxMs, "< 150ms", big.eventLoopMaxMs < 150);
      check("load:large-logs-and-batch100.warnings", big.warnings, "== 0", big.warnings === 0);
    }
    const iso = find("load", "load:multichain-isolation");
    if (iso) {
      check("load:multichain-isolation.healthyFailed", iso.healthyFailed, "== 0", iso.healthyFailed === 0);
      check("load:multichain-isolation.healthyP99Ms", iso.healthyP99Ms, "< 80ms", iso.healthyP99Ms < 80);
    }
  }

  if (report.soak) {
    check("soak.wsError", report.soak.wsError ?? null, "== null", !report.soak.wsError);
    check("soak.headsReceived", report.soak.headsReceived, "> 0", report.soak.headsReceived > 0);
    check("soak.totalFailed", report.soak.totalFailed, "== 0", report.soak.totalFailed === 0);
    check("soak.eventLoopP99Ms", report.soak.eventLoopP99Ms, "< 50ms", report.soak.eventLoopP99Ms < 50);
    check("soak.warnings", report.soak.warnings, "== 0", report.soak.warnings === 0);
    check("soak.leakedTimers", report.soak.leakedTimers, "== 0", report.soak.leakedTimers === 0);
  }

  const passed = gates.filter((g) => g.pass).length;
  return { total: gates.length, passed, failed: gates.length - passed, gates };
}

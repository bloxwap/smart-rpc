/**
 * Deterministic local loopback HTTP/1.1 + RFC 6455 WebSocket fault-injection harness
 * and telemetry utilities for @bloxwap/smart-rpc offline performance benchmarks.
 *
 * Zero external dependencies — built purely on Node built-ins so benchmarks run offline,
 * deterministically, and with exact TCP socket / frame / event-loop visibility.
 */

import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

export function quantile(values, q) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1));
  return Number(sorted[idx].toFixed(3));
}

export function round(n, digits = 2) {
  return Number(n.toFixed(digits));
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * High-resolution event-loop lag, ELU, warning, and active-handle monitor.
 */
export function createLoopMonitor(resolution = 10) {
  const hist = monitorEventLoopDelay({ resolution });
  const warnings = [];
  const onWarning = (w) => {
    warnings.push(`${w.name}: ${w.message}`);
  };
  process.on("warning", onWarning);
  hist.enable();
  const startElu = performance.eventLoopUtilization();
  const startWall = performance.now();

  return {
    stop() {
      const elapsedMs = performance.now() - startWall;
      const elu = performance.eventLoopUtilization(startElu);
      hist.disable();
      process.off("warning", onWarning);
      return {
        elapsedMs: round(elapsedMs, 2),
        p50Ms: round(hist.percentile(50) / 1e6, 3),
        p95Ms: round(hist.percentile(95) / 1e6, 3),
        p99Ms: round(hist.percentile(99) / 1e6, 3),
        maxMs: round(hist.max / 1e6, 3),
        elu: round(elu.utilization, 4),
        warnings,
      };
    },
  };
}

/**
 * Summarize Node active handles/resources by type (Node 22+).
 */
export function activeResourceSummary() {
  const counts = {};
  if (typeof process.getActiveResourcesInfo === "function") {
    for (const kind of process.getActiveResourcesInfo()) {
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Open-loop arrival-rate load driver (no coordinated omission).
 * Emits requests on a steady schedule independent of response time.
 */
export async function runOpenLoop({ rps, durationMs, request, maxInflight = 4_000 }) {
  const monitor = createLoopMonitor(10);
  const latencies = [];
  const errorsByName = {};
  let offered = 0;
  let completed = 0;
  let succeeded = 0;
  let failed = 0;
  let droppedCap = 0;
  let inflight = 0;
  let maxConcurrency = 0;

  const inflightPromises = new Set();
  const start = performance.now();
  const endAt = start + durationMs;
  const tickMs = 5;
  let emitted = 0;

  const launch = (index) => {
    if (inflight >= maxInflight) {
      droppedCap += 1;
      return;
    }
    offered += 1;
    inflight += 1;
    if (inflight > maxConcurrency) maxConcurrency = inflight;
    const t0 = performance.now();
    const p = Promise.resolve()
      .then(() => request(index, t0 - start))
      .then(
        () => {
          succeeded += 1;
          latencies.push(performance.now() - t0);
        },
        (err) => {
          failed += 1;
          const name = err?.name || err?.constructor?.name || "Error";
          errorsByName[name] = (errorsByName[name] ?? 0) + 1;
          latencies.push(performance.now() - t0);
        },
      )
      .finally(() => {
        completed += 1;
        inflight -= 1;
        inflightPromises.delete(p);
      });
    inflightPromises.add(p);
  };

  while (true) {
    const now = performance.now();
    if (now >= endAt) break;
    const elapsedSec = (now - start) / 1_000;
    const target = Math.floor(elapsedSec * rps) + 1;
    while (emitted < target) {
      launch(emitted);
      emitted += 1;
    }
    const nextDueMs = (emitted / rps) * 1_000 - (performance.now() - start);
    const wait = Math.min(tickMs, Math.max(1, nextDueMs), Math.max(0, endAt - performance.now()));
    if (wait > 0) await sleep(wait);
  }

  await Promise.allSettled([...inflightPromises]);
  const totalElapsedMs = performance.now() - start;
  const loop = monitor.stop();

  return {
    targetRps: rps,
    durationMs,
    totalElapsedMs: round(totalElapsedMs, 2),
    offered,
    completed,
    succeeded,
    failed,
    droppedCap,
    achievedRps: round((completed / totalElapsedMs) * 1_000, 1),
    maxConcurrency,
    p50Ms: quantile(latencies, 0.5),
    p95Ms: quantile(latencies, 0.95),
    p99Ms: quantile(latencies, 0.99),
    p999Ms: quantile(latencies, 0.999),
    maxMs: latencies.length ? round(Math.max(...latencies), 3) : 0,
    errorsByName,
    eventLoop: loop,
  };
}

function makeFakeLogs(fromBlock, count) {
  const addr = "0x000000000000000000000000000000000000dead";
  const topic0 = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const out = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const blk = fromBlock + (i % 64);
    out[i] = {
      address: addr,
      blockNumber: `0x${blk.toString(16)}`,
      logIndex: `0x${i.toString(16)}`,
      transactionIndex: "0x0",
      transactionHash: `0x${String(i).padStart(64, "1")}`,
      blockHash: `0x${String(blk).padStart(64, "a")}`,
      topics: [topic0],
      data: "0x0000000000000000000000000000000000000000000000000000000000000001",
      removed: false,
    };
  }
  return out;
}

/**
 * Local real HTTP/1.1 JSON-RPC 2.0 server with exact TCP connection tracking and dynamic fault injection.
 */
export async function createMockRpcHttpServer(initial = {}) {
  const state = {
    chainId: initial.chainId ?? 1,
    genesisHash: initial.genesisHash ?? "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
    head: initial.head ?? 20_000_000,
    blockHashSalt: initial.blockHashSalt ?? "a",
    latencyMs: initial.latencyMs ?? 5,
    mode: initial.mode ?? "ok", // "ok" | "rst" | "blackhole" | "http503" | "http429"
    retryAfterSec: initial.retryAfterSec ?? 1,
    logCount: initial.logCount ?? 20,
    cachedLogs: null,
  };

  const stats = {
    connections: 0,
    httpRequests: 0,
    rpcItems: 0,
    requestsByMethod: {},
  };

  const sockets = new Set();
  const pendingTimers = new Set();

  function rpcResult(item) {
    const method = item.method;
    stats.rpcItems += 1;
    stats.requestsByMethod[method] = (stats.requestsByMethod[method] ?? 0) + 1;
    switch (method) {
      case "eth_chainId":
        return `0x${state.chainId.toString(16)}`;
      case "eth_blockNumber":
        return `0x${state.head.toString(16)}`;
      case "eth_getBalance":
        return "0xde0b6b3a7640000";
      case "eth_call":
        return "0x" + "ab".repeat(32);
      case "eth_getTransactionCount":
        return "0x2a";
      case "eth_gasPrice":
        return "0x3b9aca00";
      case "eth_sendRawTransaction":
        return "0x" + "cc".repeat(32);
      case "eth_getBlockByNumber": {
        const blkHex = `0x${state.head.toString(16)}`;
        return {
          number: blkHex,
          hash: `0x${String(state.head).padStart(64, state.blockHashSalt)}`,
          parentHash: `0x${String(state.head - 1).padStart(64, state.blockHashSalt)}`,
          timestamp: "0x67000000",
          transactions: [],
        };
      }
      case "eth_getLogs": {
        if (!state.cachedLogs || state.cachedLogs.length !== state.logCount) {
          state.cachedLogs = makeFakeLogs(state.head - 64, state.logCount);
        }
        return state.cachedLogs;
      }
      case "getGenesisHash":
        return state.genesisHash;
      case "getSlot":
        return state.head;
      case "getBalance":
        return { context: { slot: state.head }, value: 1_000_000_000 };
      case "getLatestBlockhash":
        return { context: { slot: state.head }, value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: state.head + 150 } };
      default:
        return "0x1";
    }
  }

  const server = createServer((req, res) => {
    stats.httpRequests += 1;
    if (state.mode === "rst") {
      req.socket.destroy();
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (state.mode === "rst") {
        req.socket.destroy();
        return;
      }
      if (state.mode === "blackhole") {
        // Accept TCP & body, intentionally never reply until client aborts or server closes.
        return;
      }
      const respond = () => {
        if (res.destroyed || res.writableEnded) return;
        if (state.mode === "rst") {
          req.socket.destroy();
          return;
        }
        if (state.mode === "blackhole") return;
        if (state.mode === "http503") {
          res.writeHead(503, { "content-type": "application/json", connection: "keep-alive" });
          res.end(JSON.stringify({ error: { code: -32000, message: "service unavailable" } }));
          return;
        }
        if (state.mode === "http429") {
          const headers = { "content-type": "application/json", connection: "keep-alive" };
          if (state.retryAfterSec > 0) headers["retry-after"] = String(state.retryAfterSec);
          res.writeHead(429, headers);
          res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "rate limit exceeded" } }));
          return;
        }
        let parsed;
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }));
          return;
        }
        const reply = (item) => ({ jsonrpc: "2.0", id: item.id, result: rpcResult(item) });
        const payload = Array.isArray(parsed) ? parsed.map(reply) : reply(parsed);
        const body = JSON.stringify(payload);
        res.writeHead(200, {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          connection: "keep-alive",
        });
        res.end(body);
      };

      if (state.latencyMs <= 0) {
        respond();
      } else {
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          respond();
        }, state.latencyMs);
        timer.unref?.();
        pendingTimers.add(timer);
      }
    });
  });

  server.keepAliveTimeout = 60_000;
  server.headersTimeout = 65_000;
  server.maxRequestsPerSocket = 0;

  server.on("connection", (socket) => {
    stats.connections += 1;
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const url = `http://127.0.0.1:${addr.port}`;

  return {
    url,
    state,
    stats,
    get activeSockets() {
      return sockets.size;
    },
    setMode(mode) {
      state.mode = mode;
      if (mode === "rst") {
        for (const s of sockets) s.destroy();
      }
    },
    setLatency(ms) {
      state.latencyMs = ms;
    },
    setHead(head, blockHashSalt) {
      state.head = head;
      if (blockHashSalt !== undefined) state.blockHashSalt = blockHashSalt;
    },
    resetStats() {
      stats.connections = 0;
      stats.httpRequests = 0;
      stats.rpcItems = 0;
      stats.requestsByMethod = {};
    },
    async close() {
      for (const t of pendingTimers) clearTimeout(t);
      pendingTimers.clear();
      for (const s of sockets) s.destroy();
      sockets.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

// --- Minimal RFC 6455 WebSocket framing (pure Node, zero external deps) ---

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendWsText(socket, text) {
  if (socket.destroyed || !socket.writable) return false;
  socket.write(encodeWsFrame(0x1, Buffer.from(text, "utf8")));
  return true;
}

function sendWsClose(socket, code = 1000) {
  if (socket.destroyed || !socket.writable) return;
  const payload = Buffer.allocUnsafe(2);
  payload.writeUInt16BE(code, 0);
  socket.end(encodeWsFrame(0x8, payload));
}

/**
 * Local real RFC 6455 WebSocket JSON-RPC 2.0 server for connect/reconnect/blackhole benchmarking.
 */
export async function createMockRpcWsServer(initial = {}) {
  const state = {
    chainId: initial.chainId ?? 1,
    head: initial.head ?? 20_000_000,
    latencyMs: initial.latencyMs ?? 15,
    blackhole: initial.blackhole ?? false,
    rejectUpgrade: initial.rejectUpgrade ?? false,
  };

  const stats = {
    connections: 0,
    requestsByMethod: {},
    eventsSent: 0,
  };

  let nextSubSeq = 1;
  const clients = new Map(); // socket -> { subs: Map<subId, topic> }
  const pendingTimers = new Set();

  const server = createServer((_req, res) => {
    res.writeHead(426, { "content-type": "text/plain" });
    res.end("Upgrade Required");
  });

  server.on("upgrade", (req, socket, head) => {
    if (state.rejectUpgrade) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);

    stats.connections += 1;
    const client = { socket, subs: new Map(), buffer: head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0) };
    clients.set(socket, client);

    const handleJsonRpc = (rawText) => {
      if (state.blackhole) return;
      let msg;
      try {
        msg = JSON.parse(rawText);
      } catch {
        return;
      }
      const method = msg.method;
      stats.requestsByMethod[method] = (stats.requestsByMethod[method] ?? 0) + 1;

      const reply = () => {
        if (state.blackhole || socket.destroyed) return;
        if (msg.id === null || msg.id === undefined) return; // Notification / viem ping
        let result;
        if (method === "eth_chainId") {
          result = `0x${state.chainId.toString(16)}`;
        } else if (method === "eth_blockNumber") {
          result = `0x${state.head.toString(16)}`;
        } else if (method === "net_version") {
          result = String(state.chainId);
        } else if (method === "eth_subscribe") {
          const subId = `0x${(nextSubSeq++).toString(16)}`;
          const topic = Array.isArray(msg.params) ? String(msg.params[0] ?? "newHeads") : "newHeads";
          client.subs.set(subId, topic);
          result = subId;
        } else if (method === "eth_unsubscribe") {
          const subId = Array.isArray(msg.params) ? String(msg.params[0] ?? "") : "";
          client.subs.delete(subId);
          result = true;
        } else {
          result = "0x1";
        }
        sendWsText(socket, JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
      };

      if (state.latencyMs <= 0) {
        reply();
      } else {
        const timer = setTimeout(() => {
          pendingTimers.delete(timer);
          reply();
        }, state.latencyMs);
        timer.unref?.();
        pendingTimers.add(timer);
      }
    };

    const parseBuffer = () => {
      let buf = client.buffer;
      while (buf.length >= 2) {
        const byte0 = buf[0];
        const byte1 = buf[1];
        const opcode = byte0 & 0x0f;
        const masked = (byte1 & 0x80) !== 0;
        let payloadLen = byte1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buf.length < 4) break;
          payloadLen = buf.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buf.length < 10) break;
          payloadLen = Number(buf.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        const frameLen = offset + maskLen + payloadLen;
        if (buf.length < frameLen) break;

        let payload = buf.subarray(offset + maskLen, frameLen);
        if (masked) {
          const mask = buf.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i += 1) {
            unmasked[i] = payload[i] ^ mask[i & 3];
          }
          payload = unmasked;
        }
        buf = buf.subarray(frameLen);

        if (opcode === 0x8) {
          if (!state.blackhole) sendWsClose(socket, 1000);
          else socket.destroy();
          break;
        } else if (opcode === 0x9) {
          if (!state.blackhole && !socket.destroyed) socket.write(encodeWsFrame(0xA, payload));
        } else if (opcode === 0x1) {
          handleJsonRpc(payload.toString("utf8"));
        }
      }
      client.buffer = buf;
    };

    socket.on("data", (chunk) => {
      client.buffer = client.buffer.length === 0 ? chunk : Buffer.concat([client.buffer, chunk]);
      parseBuffer();
    });
    socket.on("error", () => {
      clients.delete(socket);
    });
    socket.on("close", () => {
      clients.delete(socket);
    });
    if (client.buffer.length > 0) parseBuffer();
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const url = `ws://127.0.0.1:${addr.port}`;

  return {
    url,
    state,
    stats,
    get activeClients() {
      return clients.size;
    },
    get activeSubscriptions() {
      let total = 0;
      for (const c of clients.values()) total += c.subs.size;
      return total;
    },
    setLatency(ms) {
      state.latencyMs = ms;
    },
    setBlackhole(enabled) {
      state.blackhole = enabled;
    },
    setRejectUpgrade(enabled) {
      state.rejectUpgrade = enabled;
    },
    dropAll(kind = "rst") {
      for (const [socket] of [...clients]) {
        if (kind === "close") sendWsClose(socket, 1006);
        else socket.destroy();
        clients.delete(socket);
      }
    },
    broadcastHead(blockNumber, salt = "a") {
      if (state.blackhole) return 0;
      state.head = blockNumber;
      const result = {
        number: `0x${blockNumber.toString(16)}`,
        hash: `0x${String(blockNumber).padStart(64, salt)}`,
        parentHash: `0x${String(blockNumber - 1).padStart(64, salt)}`,
      };
      let sent = 0;
      for (const { socket, subs } of clients.values()) {
        for (const [subId, topic] of subs) {
          if (topic !== "newHeads") continue;
          const frame = JSON.stringify({
            jsonrpc: "2.0",
            method: "eth_subscription",
            params: { subscription: subId, result },
          });
          if (sendWsText(socket, frame)) {
            sent += 1;
            stats.eventsSent += 1;
          }
        }
      }
      return sent;
    },
    resetStats() {
      stats.connections = 0;
      stats.requestsByMethod = {};
      stats.eventsSent = 0;
    },
    async close() {
      for (const t of pendingTimers) clearTimeout(t);
      pendingTimers.clear();
      for (const [socket] of [...clients]) socket.destroy();
      clients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

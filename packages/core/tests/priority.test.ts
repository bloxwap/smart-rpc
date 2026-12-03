import { describe, expect, test } from "vitest";

import {
  DEFAULT_PRIORITY_MULTIPLIERS,
  Scoreboard,
  TransportClosedError,
  createPool,
  createPoolScope,
  createProviders,
  createSmartRpc,
  inferEndpointTransport,
  priorityMultiplier,
  resolvePriorityMultipliers,
  validateEndpointTier,
  validateEndpointTransport,
  validatePriority,
  type ChainPolicy,
  type PoolEndpointConfig,
  type RpcEvent,
  type RpcPriority,
} from "../src/index.js";

const POLICY: ChainPolicy = {
  chainIds: ["eip155:999"],
  probeMethod: "eth_blockNumber",
  parseHead: () => null,
  identityMethod: "eth_chainId",
  expectedIdentity: 999,
  parseIdentity: (value) => (value === "0x3e7" ? 999 : null),
  isSafeMethod: (method) => method !== "eth_sendRawTransaction",
};

describe("priority helpers and validation", () => {
  test("validates priority, tier, transport, and infers transport from URL", () => {
    expect(validatePriority("low")).toBe("low");
    expect(validatePriority("normal")).toBe("normal");
    expect(validatePriority("high")).toBe("high");
    expect(() => validatePriority("urgent")).toThrow(/must be "low", "normal", or "high"/);
    expect(() => validatePriority(123)).toThrow(/must be "low", "normal", or "high"/);

    expect(validateEndpointTier("free")).toBe("free");
    expect(validateEndpointTier("keyed")).toBe("keyed");
    expect(() => validateEndpointTier("paid")).toThrow(/must be "free" or "keyed"/);

    expect(validateEndpointTransport("http")).toBe("http");
    expect(validateEndpointTransport("websocket")).toBe("websocket");
    expect(() => validateEndpointTransport("grpc")).toThrow(/must be "http" or "websocket"/);

    expect(inferEndpointTransport("https://rpc.example")).toBe("http");
    expect(inferEndpointTransport("http://localhost:8545")).toBe("http");
    expect(inferEndpointTransport("wss://ws.example")).toBe("websocket");
    expect(inferEndpointTransport("WS://localhost:8546")).toBe("websocket");
  });

  test("resolves default and custom priority multipliers and computes tier * transport factors", () => {
    expect(resolvePriorityMultipliers()).toBe(DEFAULT_PRIORITY_MULTIPLIERS);
    const custom = resolvePriorityMultipliers({
      high: { keyed: 3, websocket: 2 },
      low: { free: 2 },
    });
    expect(custom.normal).toEqual(DEFAULT_PRIORITY_MULTIPLIERS.normal);
    expect(custom.low).toEqual({ free: 2, keyed: 0.5, websocket: 1 });
    expect(custom.high).toEqual({ free: 1, keyed: 3, websocket: 2 });

    expect(priorityMultiplier("normal", "free", "http")).toBe(1);
    expect(priorityMultiplier("normal", "keyed", "websocket")).toBe(1);
    expect(priorityMultiplier("low", "free", "http")).toBe(1.5);
    expect(priorityMultiplier("low", "keyed", "http")).toBe(0.5);
    expect(priorityMultiplier("high", "free", "http")).toBe(1);
    expect(priorityMultiplier("high", "free", "websocket")).toBe(1.5);
    expect(priorityMultiplier("high", "keyed", "http")).toBe(2);
    expect(priorityMultiplier("high", "keyed", "websocket")).toBe(3);
    expect(priorityMultiplier("high", "keyed", "websocket", custom)).toBe(6);

    expect(() => resolvePriorityMultipliers({ high: { keyed: 0 } })).toThrow(/finite number above 0/);
    expect(() => resolvePriorityMultipliers({ low: { free: -1 } })).toThrow(/finite number above 0/);
    expect(() => resolvePriorityMultipliers({ normal: { websocket: Number.POSITIVE_INFINITY } })).toThrow(
      /finite number above 0/,
    );
  });
});

describe("Scoreboard dynamic priority", () => {
  test("adjusts effective scores across low, normal, and high priority and supports per-call overrides", () => {
    const board = new Scoreboard(
      [
        { id: "free-http", url: "https://free.example", weight: 1, tier: "free", transport: "http", index: 0, supports: () => true },
        { id: "free-ws", url: "wss://free.example", weight: 1, tier: "free", transport: "websocket", index: 1, supports: () => true },
        { id: "keyed-http", url: "https://keyed.example", weight: 1, tier: "keyed", transport: "http", index: 2, supports: () => true },
        { id: "keyed-ws", url: "wss://keyed.example", weight: 1, tier: "keyed", transport: "websocket", index: 3, supports: () => true },
      ],
      { perMethod: false, headLag: false, maxLag: 2, staleMs: 30_000, now: () => 0, coldStart: "ordered" },
    );

    // Cold ordered start at normal priority preserves list order.
    expect(board.priority()).toBe("normal");
    expect(board.pick("eth_call", new Set(), "best", () => 0)?.id).toBe("free-http");

    // Per-call high priority immediately favors keyed WebSocket even on a cold ordered pool.
    expect(board.pick("eth_call", new Set(), "best", () => 0, "high")?.id).toBe("keyed-ws");

    // Give all four identical measured latency (100ms).
    for (const id of ["free-http", "free-ws", "keyed-http", "keyed-ws"]) {
      for (let i = 0; i < 5; i += 1) board.success(id, "eth_call", 100, true);
    }

    const scoreMap = (priority?: RpcPriority) =>
      Object.fromEntries(board.snapshot("eth_call", priority).map((row) => [row.id, row.score]));

    expect(scoreMap("normal")).toEqual({
      "free-http": 100,
      "free-ws": 100,
      "keyed-http": 100,
      "keyed-ws": 100,
    });
    expect(scoreMap("high")).toEqual({
      "free-http": 100,
      "free-ws": 100 / 1.5,
      "keyed-http": 50,
      "keyed-ws": 100 / 3,
    });
    expect(scoreMap("low")).toEqual({
      "free-http": 100 / 1.5,
      "free-ws": 100 / 1.5,
      "keyed-http": 200,
      "keyed-ws": 200,
    });

    // Switching scoreboard priority updates default picks and snapshots.
    expect(board.setPriority("high")).toBe("normal");
    expect(board.priority()).toBe("high");
    expect(board.pick("eth_call", new Set(), "best", () => 0)?.id).toBe("keyed-ws");
    expect(board.snapshot("eth_call").find((row) => row.id === "keyed-ws")).toMatchObject({
      tier: "keyed",
      transport: "websocket",
      score: 100 / 3,
    });

    expect(board.setPriority("low")).toBe("high");
    expect(board.pick("eth_call", new Set(), "best", () => 0)?.id).toBe("free-http");
  });
});

describe("RpcPool and SmartRpc dynamic priority", () => {
  test("switches cleanly between passive polling (low/normal) and active trading (high), with per-request override and failover", async () => {
    const hits: string[] = [];
    const events: RpcEvent[] = [];
    let keyedDown = false;
    let clock = 1_000;
    const makeEndpoint = (
      id: string,
      url: string,
      tier: "free" | "keyed",
      weight = 1,
    ): PoolEndpointConfig => ({
      id,
      url,
      tier,
      weight,
      call: async ({ method }) => {
        clock += 100;
        if (method === "eth_chainId") return "0x3e7";
        if (tier === "keyed" && keyedDown) throw new Error("upstream 503");
        hits.push(id);
        return `ok:${id}`;
      },
    });

    const pool = createPool({
      endpoints: [
        makeEndpoint("free-http", "https://free.example", "free", 1),
        makeEndpoint("free-ws", "wss://free-ws.example", "free", 1),
        makeEndpoint("keyed-http", "https://keyed.example", "keyed", 2),
        makeEndpoint("keyed-ws", "wss://keyed-ws.example", "keyed", 2),
      ],
      policy: POLICY,
      verifyIdentity: false,
      headLag: false,
      cache: false,
      race: false,
      now: () => clock,
      onEvent: (event) => events.push(event),
      random: () => 0,
    });

    try {
      expect(pool.priority()).toBe("normal");

      // Idle polling: set low priority to conserve keyed quota on free RPCs.
      pool.setPriority("low");
      pool.setPriority("low"); // idempotent: emits once
      expect(events.filter((event) => event.type === "priority")).toEqual([
        { type: "priority", previous: "normal", priority: "low" },
      ]);
      await expect(pool.request({ method: "eth_call", params: [] })).resolves.toBe("ok:free-http");

      // Single urgent trade request overrides pool priority without mutating pool state.
      await expect(pool.request({ method: "eth_sendRawTransaction", params: ["0x01"], priority: "high" }))
        .resolves.toBe("ok:keyed-ws");
      expect(pool.priority()).toBe("low");

      // User opens a position -> switch connector to high priority.
      pool.setPriority("high");
      await expect(pool.request({ method: "eth_call", params: [] })).resolves.toBe("ok:keyed-ws");

      // Snapshot reflects explicit priority override and endpoint tier/transport metadata.
      const highSnap = pool.snapshot("eth_call");
      const lowSnap = pool.snapshot("eth_call", "low");
      const keyedWsHigh = highSnap.find((row) => row.id === "keyed-ws")!;
      const keyedWsLow = lowSnap.find((row) => row.id === "keyed-ws")!;
      expect(keyedWsHigh.tier).toBe("keyed");
      expect(keyedWsHigh.transport).toBe("websocket");
      expect(keyedWsHigh.score).toBeLessThan(keyedWsLow.score);

      // Soft priority still fails over cleanly to healthy free endpoints when keyed endpoints fail.
      keyedDown = true;
      await expect(pool.request({ method: "eth_call", params: [] })).resolves.toBe("ok:free-http");

      // Invalid per-request priority is rejected.
      await expect(pool.request({ method: "eth_call", priority: "turbo" as RpcPriority }))
        .rejects.toThrow(/must be "low", "normal", or "high"/);
    } finally {
      pool.close();
    }

    // Mutating priority on a closed pool throws TransportClosedError.
    expect(() => pool.setPriority("normal")).toThrow(TransportClosedError);
  });

  test("validates endpoint tier/transport overrides, pool sharing fingerprints, and multi-chain SmartRpc setPriority", async () => {
    expect(() => createPool({
      endpoints: [{ id: "a", url: "https://a.example", tier: "gold" as "free", call: async () => "0x1" }],
      policy: POLICY,
    })).toThrow(/tier must be "free" or "keyed"/);

    expect(() => createPool({
      endpoints: [{ id: "a", url: "https://a.example", transport: "ipc" as "http", call: async () => "0x1" }],
      policy: POLICY,
    })).toThrow(/transport must be "http" or "websocket"/);

    // Explicit transport override works even on an https URL.
    const overridePool = createPool({
      endpoints: [{ id: "a", url: "https://a.example", tier: "keyed", transport: "websocket", call: async () => "0x1" }],
      policy: POLICY,
      verifyIdentity: false,
      headLag: false,
      priority: "high",
    });
    try {
      expect(overridePool.snapshot()[0]).toMatchObject({ tier: "keyed", transport: "websocket" });
      expect(overridePool.priority()).toBe("high");
    } finally {
      overridePool.close();
    }

    // PoolShareScope rejects mismatched priority config on the same sharing key.
    const scope = createPoolScope();
    const shared = createPool({
      endpoints: [{ id: "a", url: "https://a.example", call: async () => "0x1" }],
      policy: POLICY,
      headLag: false,
      priority: "normal",
      sharing: { scope, key: "p" },
    });
    try {
      expect(() => createPool({
        endpoints: [{ id: "a", url: "https://a.example", call: async () => "0x1" }],
        policy: POLICY,
        headLag: false,
        priority: "high",
        sharing: { scope, key: "p" },
      })).toThrow(/different endpoints, credentials, or policy/);
    } finally {
      shared.close();
      scope.close();
    }

    // createSmartRpc propagates setPriority across every registered chain transport.
    const p1 = createPool({
      endpoints: [{ id: "a", url: "https://a.example", call: async () => "0x1" }],
      policy: { ...POLICY, chainIds: ["eip155:1"] },
      headLag: false,
      priority: "low",
    });
    const p2 = createPool({
      endpoints: [{ id: "b", url: "https://b.example", call: async () => "0x3e7" }],
      policy: { ...POLICY, chainIds: ["eip155:999"] },
      headLag: false,
    });
    const customNoPriority = {
      chainIds: ["eip155:10"],
      request: async () => "0xa",
    };
    const router = createSmartRpc({ transports: [p1, p2, customNoPriority] });
    try {
      // p1 is "low" and p2 "normal": mixed priorities read as "normal" rather than the first transport's.
      expect(router.priority()).toBe("normal");
      p2.setPriority("low");
      expect(router.priority()).toBe("low");
      router.setPriority("high");
      expect(router.priority()).toBe("high");
      expect(p1.priority()).toBe("high");
      expect(p2.priority()).toBe("high");
      expect(() => router.setPriority("bad" as RpcPriority)).toThrow(/must be "low", "normal", or "high"/);
    } finally {
      router.close();
    }

    // Empty or non-priority-aware router defaults priority() to "normal".
    const minimalRouter = createSmartRpc({ transports: [customNoPriority] });
    expect(minimalRouter.priority()).toBe("normal");
    minimalRouter.close();
  });

  test("createProviders tags built-in and custom endpoints with tier and inferred transport", () => {
    const providers = createProviders({
      alchemy: "alc-key",
      custom: {
        "eip155:999": [
          { url: "wss://custom-keyed.example/ws/secret", label: "keyed-ws" },
          { url: "wss://public-ws.example", label: "public-ws", tier: "free" },
        ],
      },
    });
    const endpoints = providers.endpointsFor("eip155:999");
    expect(endpoints.find((entry) => entry.id === "alchemy:eip155:999")).toMatchObject({
      tier: "keyed",
      transport: "http",
    });
    expect(endpoints.find((entry) => entry.id === "keyed-ws")).toMatchObject({
      tier: "keyed",
      transport: "websocket",
    });
    expect(endpoints.find((entry) => entry.id === "public-ws")).toMatchObject({
      tier: "free",
      transport: "websocket",
    });

    expect(() => createProviders({
      custom: {
        "eip155:999": [{ url: "https://x.example", tier: "invalid" as "free" }],
      },
    })).toThrow(/must be "free" or "keyed"/);
  });
});

import { describe, expect, test } from "vitest";

import {
  Budgets,
  createProviders,
  resolveDefaultBudget,
  resolveEndpointBudget,
} from "../src/index.js";

describe("method-cost budget validation", () => {
  test("preserves valid costByMethod and defaultCost in resolveDefaultBudget", () => {
    const input = { eth_getLogs: 75, eth_call: 26, eth_blockNumber: 0.5 };
    const resolved = resolveDefaultBudget({
      rps: 330,
      burst: 660,
      costByMethod: input,
      defaultCost: 10,
    });
    expect(resolved).toEqual({
      rps: 330,
      burst: 660,
      costByMethod: { eth_getLogs: 75, eth_call: 26, eth_blockNumber: 0.5 },
      defaultCost: 10,
    });
    // Defensive copy prevents callers from mutating validated cost tables.
    input.eth_getLogs = 999;
    expect(resolved && resolved.costByMethod?.eth_getLogs).toBe(75);
  });

  test("rejects non-positive or non-finite defaultCost and costByMethod entries", () => {
    expect(() => resolveDefaultBudget({ rps: 10, defaultCost: 0 })).toThrow(
      "smart-rpc budget.defaultCost must be a finite number above 0.",
    );
    expect(() => resolveDefaultBudget({ rps: 10, defaultCost: -1 })).toThrow(
      "smart-rpc budget.defaultCost must be a finite number above 0.",
    );
    expect(() => resolveDefaultBudget({ rps: 10, defaultCost: Number.NaN })).toThrow(
      "smart-rpc budget.defaultCost",
    );
    expect(() => resolveDefaultBudget({ rps: 10, defaultCost: Number.POSITIVE_INFINITY })).toThrow(
      "smart-rpc budget.defaultCost",
    );

    expect(() => resolveDefaultBudget({ rps: 10, costByMethod: { eth_getLogs: 0 } })).toThrow(
      'smart-rpc budget.costByMethod["eth_getLogs"] must be a finite number above 0.',
    );
    expect(() => resolveDefaultBudget({ rps: 10, costByMethod: { eth_call: -5 } }, "custom")).toThrow(
      'custom.costByMethod["eth_call"] must be a finite number above 0.',
    );
    expect(() => resolveDefaultBudget({ rps: 10, costByMethod: { eth_call: Number.NaN } })).toThrow(
      'smart-rpc budget.costByMethod["eth_call"]',
    );
    expect(() => resolveDefaultBudget({ rps: 10, costByMethod: { eth_call: Number.POSITIVE_INFINITY } })).toThrow(
      'smart-rpc budget.costByMethod["eth_call"]',
    );
  });

  test("resolveEndpointBudget inherits, overrides, and validates method costs", () => {
    const fallback = {
      rps: 100,
      burst: 200,
      costByMethod: { eth_getLogs: 75 },
      defaultCost: 10,
    };

    // Transport budget=false turns everything off even with cost overrides.
    expect(resolveEndpointBudget({ costByMethod: { eth_call: 5 }, defaultCost: 2 }, false, "ep")).toBeUndefined();

    // Endpoint with only costByMethod inherits fallback rps, burst, and defaultCost.
    expect(resolveEndpointBudget({ costByMethod: { eth_call: 26 } }, fallback, "ep")).toEqual({
      rps: 100,
      burst: 200,
      costByMethod: { eth_call: 26 },
      defaultCost: 10,
    });

    // Endpoint with only defaultCost inherits fallback rps, burst, and costByMethod.
    expect(resolveEndpointBudget({ defaultCost: 2 }, fallback, "ep")).toEqual({
      rps: 100,
      burst: 200,
      costByMethod: { eth_getLogs: 75 },
      defaultCost: 2,
    });

    // Endpoint with rps override replaces burst with defaultBurst(rps) while inheriting fallback costs.
    expect(resolveEndpointBudget({ rps: 50 }, fallback, "ep")).toEqual({
      rps: 50,
      burst: 100,
      costByMethod: { eth_getLogs: 75 },
      defaultCost: 10,
    });

    // Endpoint with costByMethod or defaultCost and no rps anywhere is rejected.
    expect(() => resolveEndpointBudget({ costByMethod: { eth_call: 26 } }, undefined, "endpoint a")).toThrow(
      "endpoint a.costByMethod needs an rps, on the endpoint or in budget.",
    );
    expect(() => resolveEndpointBudget({ defaultCost: 5 }, undefined, "endpoint a")).toThrow(
      "endpoint a.defaultCost needs an rps, on the endpoint or in budget.",
    );

    // Invalid endpoint costs are rejected.
    expect(() => resolveEndpointBudget({ rps: 10, costByMethod: { eth_getLogs: -1 } }, undefined, "endpoint a")).toThrow(
      'endpoint a.costByMethod["eth_getLogs"] must be a finite number above 0.',
    );
    expect(() => resolveEndpointBudget({ rps: 10, defaultCost: 0 }, undefined, "endpoint a")).toThrow(
      "endpoint a.defaultCost must be a finite number above 0.",
    );
  });
});

describe("Budgets method-cost weighting", () => {
  test("charges endpoint overrides, provider-group costs, defaultCost, and fallback 1 per bucket", () => {
    let now = 0;
    const budgets = new Budgets(() => now);

    // Unbudgeted endpoint without group stays unlimited.
    budgets.configure("free", undefined);
    expect(budgets.remaining("free")).toBeNull();
    expect(budgets.take("free", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.remaining("unknown")).toBeNull();
    expect(budgets.take("unknown", { methods: ["eth_call"] })).toBe(true);

    // Endpoint with own costByMethod and defaultCost.
    budgets.configure("ep-full", {
      rps: 330,
      burst: 660,
      costByMethod: { eth_getLogs: 75, eth_call: 26 },
      defaultCost: 10,
    });
    expect(budgets.take("ep-full", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.remaining("ep-full")).toBe(585);
    expect(budgets.take("ep-full", { methods: ["eth_call"] })).toBe(true);
    expect(budgets.remaining("ep-full")).toBe(559);
    expect(budgets.take("ep-full", { methods: ["eth_blockNumber"] })).toBe(true);
    expect(budgets.remaining("ep-full")).toBe(549);
    expect(budgets.take("ep-full", { methods: [undefined] })).toBe(true);
    expect(budgets.remaining("ep-full")).toBe(539);
    // Prototype keys on costByMethod are ignored cleanly and fall back to defaultCost.
    expect(budgets.take("ep-full", { methods: ["toString"] })).toBe(true);
    expect(budgets.remaining("ep-full")).toBe(529);

    // Provider group with CU costs shared by endpoints with and without their own cost overrides.
    const providerBudget = {
      rps: 330,
      burst: 660,
      costByMethod: { eth_getLogs: 75, eth_call: 26 },
      defaultCost: 10,
    };
    budgets.configure("alchemy-unbudgeted", undefined, "provider:alchemy", providerBudget);
    budgets.configure("alchemy-no-cost", { rps: 100, burst: 200 }, "provider:alchemy", providerBudget);
    budgets.configure(
      "alchemy-partial",
      { rps: 100, burst: 200, costByMethod: { eth_getLogs: 120 } },
      "provider:alchemy",
      providerBudget,
    );
    budgets.configure(
      "alchemy-override-default",
      { rps: 100, burst: 200, defaultCost: 3 },
      "provider:alchemy",
      providerBudget,
    );

    expect(budgets.take("alchemy-unbudgeted", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.remaining("alchemy-unbudgeted")).toBe(585);
    expect(budgets.take("alchemy-unbudgeted", { methods: ["eth_blockNumber"] })).toBe(true);
    expect(budgets.remaining("alchemy-unbudgeted")).toBe(575);
    expect(budgets.take("alchemy-unbudgeted", { methods: [undefined] })).toBe(true);
    expect(budgets.remaining("alchemy-unbudgeted")).toBe(565);

    // Endpoint without own cost settings charges 1/request on its own bucket and provider CU on the shared bucket.
    expect(budgets.take("alchemy-no-cost", { methods: ["eth_call"] })).toBe(true);
    expect(budgets.remaining("alchemy-no-cost")).toBe(199);
    expect(budgets.remaining("alchemy-unbudgeted")).toBe(539);

    // Partial endpoint costByMethod charges 120 on its own bucket and 75 on the provider bucket.
    expect(budgets.take("alchemy-partial", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.remaining("alchemy-partial")).toBe(80);
    expect(budgets.remaining("alchemy-unbudgeted")).toBe(464);

    // Endpoint with explicit defaultCost charges 3 on its own bucket and 75 on the provider bucket.
    expect(budgets.take("alchemy-override-default", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.remaining("alchemy-override-default")).toBe(197);
    expect(budgets.remaining("alchemy-unbudgeted")).toBe(389);

    // Group with no provider budget remains unlimited.
    budgets.configure("group-only", undefined, "empty-group");
    expect(budgets.remaining("group-only")).toBeNull();
    expect(budgets.take("group-only", { methods: ["eth_getLogs"] })).toBe(true);

    // Learned bucket on unbudgeted endpoint still charges provider group's CU cost after cooldown.
    budgets.rateLimited("alchemy-unbudgeted", 1_000);
    now = 3_000;
    const beforeLearnedTake = budgets.remaining("alchemy-unbudgeted");
    expect(beforeLearnedTake).not.toBeNull();
    expect(budgets.take("alchemy-unbudgeted", { methods: ["eth_getLogs"] })).toBe(true);
  });

  test("has, take, and refillMs deduct and compute waits by request cost", () => {
    let now = 0;
    const budgets = new Budgets(() => now);
    budgets.configure("alchemy", {
      rps: 100,
      burst: 100,
      costByMethod: { eth_getLogs: 75, eth_call: 26 },
      defaultCost: 10,
    });

    const logsCost = { methods: ["eth_getLogs"] };
    const callCost = { methods: ["eth_call"] };
    const defaultCost = { methods: ["eth_blockNumber"] };

    expect(budgets.has("alchemy", logsCost)).toBe(true);
    expect(budgets.take("alchemy", logsCost)).toBe(true);
    expect(budgets.remaining("alchemy")).toBe(25);

    // Not enough tokens for a 26-CU call: refused atomically without deducting.
    expect(budgets.has("alchemy", callCost)).toBe(false);
    expect(budgets.take("alchemy", callCost)).toBe(false);
    expect(budgets.remaining("alchemy")).toBe(25);
    expect(budgets.refillMs(["alchemy"], callCost)).toBe(10);

    // Smaller 10-CU calls still fit.
    expect(budgets.has("alchemy", defaultCost)).toBe(true);
    expect(budgets.take("alchemy", defaultCost)).toBe(true);
    expect(budgets.remaining("alchemy")).toBe(15);
    expect(budgets.refillMs(["alchemy"], callCost)).toBe(110);

    // Refill for 110ms -> 26 tokens available -> eth_call succeeds.
    now = 110;
    expect(budgets.has("alchemy", callCost)).toBe(true);
    expect(budgets.refillMs(["alchemy"], callCost)).toBe(0);
    expect(budgets.take("alchemy", callCost)).toBe(true);
    expect(budgets.remaining("alchemy")).toBe(0);
  });

  test("admits cost > capacity once full and charges it in full, so the sustained rate holds", () => {
    let now = 0;
    const budgets = new Budgets(() => now);
    budgets.configure("small", {
      rps: 10,
      burst: 20,
      costByMethod: { eth_getLogs: 75 },
    });

    const heavy = { methods: ["eth_getLogs"] };

    // Bucket starts full at capacity (20): the heavy request goes and leaves the bucket 55 tokens in debt.
    expect(budgets.has("small", heavy)).toBe(true);
    expect(budgets.take("small", heavy)).toBe(true);
    expect(budgets.remaining("small")).toBe(0);

    // After 1s the bucket is still in debt (-45): no request of any size goes.
    now = 1_000;
    expect(budgets.remaining("small")).toBe(0);
    expect(budgets.has("small", 1)).toBe(false);
    expect(budgets.take("small", heavy)).toBe(false);
    // Full again after 75 tokens' worth of refill: 7.5s from the first take.
    expect(budgets.refillMs(["small"], heavy)).toBe(6_500);

    // 75 CU every 7.5s is the configured 10 CU/s, where charging only the capacity allowed 37.5 CU/s.
    now = 7_500;
    expect(budgets.has("small", heavy)).toBe(true);
    expect(budgets.take("small", heavy)).toBe(true);
    expect(budgets.remaining("small")).toBe(0);

    // A reserve is never clamped: a cost that fills the bucket is never spare.
    now = 30_000;
    expect(budgets.has("small", heavy)).toBe(true);
    expect(budgets.has("small", heavy, 1)).toBe(false);

    // Even after a rate limit shrinks burst capacity, the heavy request still goes once full.
    budgets.rateLimited("small", 1_000);
    now = 200_000;
    expect(budgets.has("small", heavy)).toBe(true);
    expect(budgets.take("small", heavy)).toBe(true);
    expect(budgets.remaining("small")).toBe(0);
  });

  test("method costs charge each bucket in its own units", () => {
    const budgets = new Budgets(() => 0);
    // The endpoint bucket counts requests; the provider bucket counts compute units.
    budgets.configure(
      "keyed",
      { rps: 10, burst: 10 },
      "provider:alchemy",
      { rps: 330, burst: 660, costByMethod: { eth_getLogs: 75 }, defaultCost: 10 },
    );
    expect(budgets.take("keyed", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.take("keyed", { methods: [undefined] })).toBe(true);
    // Two requests from the endpoint bucket, 85 CU from the provider bucket.
    expect(budgets.remaining("keyed")).toBe(8);
    // The provider's 575 CU left cover seven more log calls; the endpoint still has a request after them.
    for (let index = 0; index < 7; index += 1) expect(budgets.take("keyed", { methods: ["eth_getLogs"] })).toBe(true);
    expect(budgets.remaining("keyed")).toBe(1);
    expect(budgets.has("keyed", { methods: ["eth_getLogs"] })).toBe(false);
    expect(budgets.has("keyed", { methods: ["eth_chainId"] })).toBe(true);
    // Several methods sum per bucket: one request each from the endpoint, 75 + 10 CU from the provider.
    const other = new Budgets(() => 0);
    other.configure("keyed", { rps: 2, burst: 2 }, "p", { rps: 85, burst: 85, costByMethod: { eth_getLogs: 75 }, defaultCost: 10 });
    expect(other.has("keyed", { methods: ["eth_chainId", "eth_getLogs"] })).toBe(true);
    expect(other.has("keyed", { methods: ["eth_chainId", "eth_getLogs"] }, 1)).toBe(false);
    expect(other.refillMs(["keyed"], { methods: ["eth_getLogs"] })).toBe(0);
  });

  test("charges endpoint and shared provider buckets atomically with per-bucket clamping", () => {
    let now = 0;
    const budgets = new Budgets(() => now);
    const provider = { rps: 50, burst: 100, costByMethod: { eth_getLogs: 50 } };
    budgets.configure("chain-a", { rps: 10, burst: 10 }, "provider:alchemy", provider);
    budgets.configure("chain-b", undefined, "provider:alchemy", provider);

    // Drain provider bucket to 30 via chain-b.
    expect(budgets.take("chain-b", 70)).toBe(true);
    expect(budgets.remaining("chain-b")).toBe(30);
    expect(budgets.remaining("chain-a")).toBe(10);

    // chain-a wants cost 50: endpoint bucket is full (clamped to 10), but provider bucket only has 30.
    expect(budgets.has("chain-a", 50)).toBe(false);
    expect(budgets.take("chain-a", 50)).toBe(false);
    // Refused take leaves endpoint bucket untouched at 10.
    expect(budgets.remaining("chain-a")).toBe(10);
    expect(budgets.refillMs(["chain-a"], 50)).toBe(400);

    // After 400ms provider refills to 50 -> atomic take succeeds across both buckets.
    now = 400;
    expect(budgets.take("chain-a", 50)).toBe(true);
    expect(budgets.remaining("chain-a")).toBe(0);
    expect(budgets.remaining("chain-b")).toBe(0);
  });

  test("detects matching vs conflicting cost configs in Budgets.configure", () => {
    const budgets = new Budgets(() => 0);

    budgets.configure("a", {
      rps: 10,
      burst: 20,
      costByMethod: { eth_getLogs: 75, eth_call: 26 },
      defaultCost: 5,
    });
    expect(budgets.take("a", 5)).toBe(true);

    // Structurally equal config (new object instance) succeeds without refilling.
    budgets.configure("a", {
      rps: 10,
      burst: 20,
      costByMethod: { eth_call: 26, eth_getLogs: 75 },
      defaultCost: 5,
    });
    expect(budgets.remaining("a")).toBe(15);

    // Conflicting defaultCost or costByMethod throws.
    expect(() =>
      budgets.configure("a", {
        rps: 10,
        burst: 20,
        costByMethod: { eth_getLogs: 75, eth_call: 26 },
        defaultCost: 6,
      }),
    ).toThrow("Conflicting request budgets for endpoint a.");
    expect(() =>
      budgets.configure("a", {
        rps: 10,
        burst: 20,
        defaultCost: 5,
      }),
    ).toThrow("Conflicting request budgets for endpoint a.");
    expect(() =>
      budgets.configure("a", {
        rps: 10,
        burst: 20,
        costByMethod: { eth_getLogs: 75 },
        defaultCost: 5,
      }),
    ).toThrow("Conflicting request budgets for endpoint a.");
    expect(() =>
      budgets.configure("a", {
        rps: 10,
        burst: 20,
        costByMethod: { eth_getLogs: 75, eth_chainId: 26 },
        defaultCost: 5,
      }),
    ).toThrow("Conflicting request budgets for endpoint a.");
    expect(() =>
      budgets.configure("a", {
        rps: 10,
        burst: 20,
        costByMethod: { eth_getLogs: 75, eth_call: 30 },
        defaultCost: 5,
      }),
    ).toThrow("Conflicting request budgets for endpoint a.");

    // Missing costByMethod on initial config vs provided on re-configure throws.
    budgets.configure("no-costs", { rps: 10, burst: 20 });
    expect(() =>
      budgets.configure("no-costs", { rps: 10, burst: 20, costByMethod: { eth_getLogs: 75 } }),
    ).toThrow("Conflicting request budgets for endpoint no-costs.");

    // Provider group cost conflict checks.
    budgets.configure("p1", undefined, "acme", {
      rps: 100,
      burst: 200,
      costByMethod: { eth_getLogs: 75 },
      defaultCost: 10,
    });
    budgets.configure("p2", undefined, "acme", {
      rps: 100,
      burst: 200,
      costByMethod: { eth_getLogs: 75 },
      defaultCost: 10,
    });
    expect(() =>
      budgets.configure("p3", undefined, "acme", {
        rps: 100,
        burst: 200,
        costByMethod: { eth_getLogs: 75 },
        defaultCost: 12,
      }),
    ).toThrow("Conflicting request budgets for provider group acme.");
    expect(() =>
      budgets.configure("p4", undefined, "acme", {
        rps: 100,
        burst: 200,
        costByMethod: { eth_getLogs: 80 },
        defaultCost: 10,
      }),
    ).toThrow("Conflicting request budgets for provider group acme.");
  });
});

describe("createProviders cross-chain budget metadata and CU providerBudget", () => {
  test("defaults crossChainBudget to true when providerBudget is set on built-in providers", () => {
    const alchemyBudget = {
      rps: 330,
      burst: 660,
      costByMethod: { eth_getLogs: 75, eth_call: 26 },
      defaultCost: 10,
    };
    const providers = createProviders({
      alchemy: {
        key: "alc-secret",
        providerBudget: alchemyBudget,
      },
      drpc: {
        key: "drpc-secret",
        providerBudget: { rps: 200, burst: 400 },
        crossChainBudget: false,
      },
      dwellir: {
        key: "dw-secret",
      },
      custom: {
        "eip155:1": [
          {
            url: "https://node.example/key",
            providerGroup: "custom:acct",
            providerBudget: { rps: 50, burst: 100, costByMethod: { eth_getLogs: 50 } },
            crossChainBudget: true,
          },
          {
            url: "https://node2.example/key",
            providerGroup: "custom:local",
            providerBudget: { rps: 20, burst: 40 },
            crossChainBudget: false,
          },
          {
            url: "https://node3.example/key",
          },
        ],
      },
    });

    const eth = providers.endpointsFor("eip155:1");
    const alchemy = eth.find((e) => e.provider === "alchemy");
    const drpc = eth.find((e) => e.provider === "drpc");
    const dwellir = eth.find((e) => e.provider === "dwellir");
    const customShared = eth.find((e) => e.id === "custom:eip155:1:1");
    const customLocal = eth.find((e) => e.id === "custom:eip155:1:2");
    const customPlain = eth.find((e) => e.id === "custom:eip155:1:3");

    expect(alchemy?.providerGroup).toBe("provider:alchemy");
    expect(alchemy?.providerBudget).toEqual(alchemyBudget);
    expect(alchemy?.crossChainBudget).toBe(true);

    expect(drpc?.providerGroup).toBe("provider:drpc");
    expect(drpc?.crossChainBudget).toBe(false);

    expect(dwellir?.providerGroup).toBeUndefined();
    expect(dwellir?.crossChainBudget).toBeUndefined();

    expect(customShared?.crossChainBudget).toBe(true);
    expect(customShared?.providerBudget?.costByMethod).toEqual({ eth_getLogs: 50 });
    expect(customLocal?.crossChainBudget).toBe(false);
    expect(customPlain?.crossChainBudget).toBeUndefined();
  });

  test("rejects extreme/null budgets, preserves __proto__ costs, and ignores non-finite costs/retryAfterMs", () => {
    expect(() => resolveDefaultBudget(null as unknown as false)).toThrow(/must be a budget object/);
    expect(() => resolveDefaultBudget({ rps: Number.MAX_VALUE })).toThrow(/burst must be a finite number/);
    expect(() => resolveDefaultBudget({ rps: Number.MIN_VALUE, burst: 1 })).toThrow(/rps must be a finite number/);

    const protoCfg = resolveDefaultBudget({
      rps: 10,
      costByMethod: JSON.parse('{"__proto__": 10, "eth_call": 2}') as Record<string, number>,
    }) as { costByMethod?: Record<string, number> };
    expect(Object.hasOwn(protoCfg.costByMethod!, "__proto__")).toBe(true);
    expect(protoCfg.costByMethod!["__proto__"]).toBe(10);

    // Direct configure with MIN_VALUE never underflows rps to 0 on rateLimited().
    let now = 0;
    const tiny = new Budgets(() => now);
    tiny.configure("tiny", { rps: Number.MIN_VALUE, burst: 1 });
    expect(tiny.rateLimited("tiny", Number.NaN).cooldownMs).toBeGreaterThan(0);

    // Non-finite cost / reserve never poisons bucket tokens to NaN.
    const budgets = new Budgets(() => 0);
    budgets.configure("ep", { rps: 1, burst: 1 });
    expect(budgets.take("ep", Number.NaN)).toBe(false);
    expect(budgets.take("ep", Number.POSITIVE_INFINITY)).toBe(false);
    expect(budgets.has("ep", Number.NaN)).toBe(false);
    expect(budgets.has("ep", 1, Number.NaN)).toBe(false);
    expect(budgets.refillMs(["ep"], Number.NaN)).toBe(0);
    expect(budgets.remaining("ep")).toBe(1);
    expect(budgets.take("ep", 1)).toBe(true);
    expect(budgets.remaining("ep")).toBe(0);
    expect(budgets.take("ep", Number.NaN)).toBe(false);
    expect(budgets.remaining("ep")).toBe(0);
    expect(budgets.has("ep", 1_000_000)).toBe(false);
  });
});

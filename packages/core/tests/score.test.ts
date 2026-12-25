import { describe, expect, test } from "vitest";

import {
  computeEndpointScore,
  defaultScoreConfig,
  emptyStat,
  inflation,
  observe,
  serviceMs,
} from "../src/score.js";

describe("score constants", () => {
  test("match the HyperEVM reference at 092b8f9", () => {
    expect(defaultScoreConfig).toEqual({
      latencyMix: 0.6,
      ewmaAlphaUp: 0.4,
      ewmaAlphaDown: 0.2,
      tailAlphaUp: 0.5,
      tailAlphaDown: 0.05,
      errorAlpha: 0.3,
      livenessAlpha: 0.15,
      errorWeight: 8,
      lagWeight: 1,
      priorMs: 250,
      confidenceSamples: 5,
      methodBlendSamples: 3,
      queueWeight: 0.25,
    });
  });

  test("in-flight penalty is 1 + 0.25 n + 0.25 n^2", () => {
    expect(inflation(0)).toBe(1);
    expect(inflation(1)).toBeCloseTo(1 + 0.25 + 0.25);
    expect(inflation(2)).toBeCloseTo(1 + 0.5 + 0.25 * 4);
    expect(inflation(4)).toBeCloseTo(1 + 1 + 0.25 * 16);
    expect(inflation(4) - inflation(2)).toBeGreaterThan(inflation(2) - inflation(0));
  });
});

describe("computeEndpointScore", () => {
  test("a slower sample, an error, lag, in-flight work, and lower weight each worsen the score", () => {
    const fast = emptyStat();
    const slow = emptyStat();
    observe(fast, 40, true);
    observe(slow, 400, true);
    expect(computeEndpointScore(slow, undefined, false, 0, 1, 1, defaultScoreConfig)).toBeGreaterThan(
      computeEndpointScore(fast, undefined, false, 0, 1, 1, defaultScoreConfig),
    );

    const failing = emptyStat();
    observe(failing, 40, false);
    expect(computeEndpointScore(failing, undefined, false, 0, 1, 1, defaultScoreConfig)).toBeGreaterThan(
      computeEndpointScore(fast, undefined, false, 0, 1, 1, defaultScoreConfig),
    );
    expect(1 + defaultScoreConfig.errorWeight * failing.error).toBe(1 + 8);

    expect(computeEndpointScore(fast, undefined, false, 3, 1, 1, defaultScoreConfig)).toBeGreaterThan(
      computeEndpointScore(fast, undefined, false, 0, 1, 1, defaultScoreConfig),
    );
    expect(computeEndpointScore(fast, undefined, false, 0, 4, 1, defaultScoreConfig)).toBeGreaterThan(
      computeEndpointScore(fast, undefined, false, 0, 1, 1, defaultScoreConfig),
    );
    expect(computeEndpointScore(fast, undefined, false, 0, 1, 1, defaultScoreConfig)).toBeGreaterThan(
      computeEndpointScore(fast, undefined, false, 0, 1, 2, defaultScoreConfig),
    );
  });

  test("per-method stats take over once they have enough samples", () => {
    const global = emptyStat();
    observe(global, 50, true);
    const method = emptyStat();
    observe(method, 20, true);
    observe(method, 20, true);
    observe(method, 20, true);
    const blended = computeEndpointScore(global, method, true, 0, 1, 1, defaultScoreConfig);
    const onlyGlobal = computeEndpointScore(global, undefined, false, 0, 1, 1, defaultScoreConfig);
    expect(blended).toBeLessThan(onlyGlobal);
    expect(serviceMs(method)).toBeLessThan(serviceMs(global));
    expect(defaultScoreConfig.methodBlendSamples).toBe(3);
  });

  test("a successful answer faster than the prior is credited at once; slow and failure-only books keep the prior pull", () => {
    const fast = emptyStat();
    observe(fast, 40, true);
    expect(serviceMs(fast)).toBe(40);
    const measured = emptyStat();
    for (let sample = 0; sample < 5; sample += 1) observe(measured, 100, true);
    expect(serviceMs(fast)).toBeLessThan(serviceMs(measured));

    const slow = emptyStat();
    observe(slow, 500, true);
    expect(serviceMs(slow)).toBeCloseTo(0.2 * 500 + 0.8 * 250);
    const failed = emptyStat();
    observe(failed, 5, false);
    expect(serviceMs(failed)).toBeCloseTo(0.2 * 5 + 0.8 * 250);
  });

  test("the tail remembers a slow sample longer than the mean", () => {
    const stat = emptyStat();
    observe(stat, 50, true);
    observe(stat, 50, true);
    observe(stat, 50, true);
    const before = stat.tail;
    observe(stat, 500, true);
    const spiked = stat.tail;
    observe(stat, 50, true);
    expect(spiked).toBeGreaterThan(before);
    expect(stat.tail).toBeGreaterThan(stat.ewma);
  });
});

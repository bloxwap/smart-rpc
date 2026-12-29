import { afterEach, describe, expect, test, vi } from "vitest";

import { Coalescer } from "../src/coalesce.js";
import type { RpcEvent } from "../src/events.js";
import { Scoreboard } from "../src/scoreboard.js";
import { WarmStart, type ScorePersistence, type ScoreSnapshot } from "../src/warmstart.js";

type Progress = (waitMs?: number) => void;

interface Upstream {
  run: ReturnType<typeof vi.fn<(signal: AbortSignal | undefined, progress: Progress) => Promise<unknown>>>;
  resolve: (value: unknown) => void;
  progress: Progress;
}

function upstream(): Upstream {
  let resolve: (value: unknown) => void = () => undefined;
  const promise = new Promise<unknown>((res) => {
    resolve = res;
  });
  let report: Progress = () => undefined;
  const run = vi.fn((_signal: AbortSignal | undefined, progress: Progress) => {
    report = progress;
    return promise;
  });
  return {
    run,
    resolve,
    progress: (waitMs) => report(waitMs),
  };
}

function makeWarmStart(
  now: () => number,
  persistence: ScorePersistence,
  loadTimeoutMs = 100,
): { warm: WarmStart; board: Scoreboard; events: RpcEvent[] } {
  const board = new Scoreboard(
    [{ id: "a", url: "https://a.example", weight: 1, index: 0, supports: (): boolean => true }],
    { perMethod: true, headLag: false, maxLag: 2, staleMs: 30_000, now },
  );
  const events: RpcEvent[] = [];
  const warm = new WarmStart(board, {
    persistence,
    endpoints: [{ id: "a", label: "node-a" }],
    latencyCapMs: 1_000,
    loadTimeoutMs,
    now,
    emit: (event) => events.push(event),
  });
  return { warm, board, events };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Coalescer clock consistency", () => {
  test("uses the injected clock for deadline checks even when Date.now is frozen", async () => {
    vi.spyOn(Date, "now").mockReturnValue(999_999);
    let time = 1_000;
    const coalescer = new Coalescer(100, () => time);

    const first = upstream();
    const second = upstream();
    const third = upstream();
    const joined = vi.fn();

    const a = coalescer.request("k", undefined, first.run, () => {
      throw new Error("unexpected join");
    });

    // Advance injected clock halfway to deadline: caller joins.
    time = 1_050;
    const b = coalescer.request("k", undefined, second.run, joined);
    expect(joined).toHaveBeenCalledTimes(1);
    expect(second.run).not.toHaveBeenCalled();

    // Advance injected clock to deadline: a new caller starts its own request instead of joining.
    time = 1_100;
    const c = coalescer.request("k", undefined, third.run, () => {
      throw new Error("unexpected join after deadline");
    });
    expect(third.run).toHaveBeenCalledTimes(1);

    first.resolve("first");
    third.resolve("third");
    await expect(Promise.all([a, b, c])).resolves.toEqual(["first", "first", "third"]);
  });

  test("computes timer delays and progress extensions from the injected clock", async () => {
    vi.spyOn(Date, "now").mockReturnValue(500_000);
    const scheduled: { callback: () => void; delay: number }[] = [];
    vi.stubGlobal("setTimeout", (callback: () => void, delay: number): number => {
      scheduled.push({ callback, delay });
      return scheduled.length;
    });
    vi.stubGlobal("clearTimeout", () => undefined);

    let time = 2_000;
    const coalescer = new Coalescer(100, () => time);
    const first = upstream();
    const retry = upstream();

    const a = coalescer.request("k", undefined, first.run, () => undefined);
    time = 2_030;
    const b = coalescer.request("k", undefined, retry.run, () => undefined);
    expect(scheduled.map((t) => t.delay)).toEqual([70]);

    // Report progress at t=2_080 with waitMs=20 -> deadline becomes 2_080 + 20 + 100 = 2_200.
    time = 2_080;
    first.progress(20);

    // Timer fires at t=2_100 (before extended deadline 2_200): re-arms for remaining 100ms.
    time = 2_100;
    scheduled[0]!.callback();
    expect(retry.run).not.toHaveBeenCalled();
    expect(scheduled.map((t) => t.delay)).toEqual([70, 100]);

    // Advance injected clock to extended deadline and fire timer: waiter retries.
    time = 2_200;
    scheduled[1]!.callback();
    expect(retry.run).toHaveBeenCalledTimes(1);

    first.resolve("slow");
    retry.resolve("retried");
    await expect(Promise.all([a, b])).resolves.toEqual(["slow", "retried"]);
  });
});

describe("WarmStart clock consistency", () => {
  test("times out a hung load using options.now even when Date.now is frozen", () => {
    vi.spyOn(Date, "now").mockReturnValue(50_000);
    const timers: { run: () => void; wait: number }[] = [];
    vi.stubGlobal("setTimeout", (run: () => void, wait: number): number => {
      timers.push({ run, wait });
      return timers.length;
    });
    vi.stubGlobal("clearTimeout", () => undefined);

    let time = 10_000;
    const saves: ScoreSnapshot[] = [];
    const { warm, board, events } = makeWarmStart(
      () => time,
      {
        load: () => new Promise(() => {}),
        save: (snapshot) => void saves.push(snapshot),
        saveInterval: 0,
      },
      40,
    );

    board.success("a", "eth_call", 10, true);
    warm.touch();
    expect(timers).toHaveLength(1);

    // At +39ms, load has not timed out yet.
    time += 39;
    timers[0]!.run();
    expect(saves).toHaveLength(0);
    expect(events).toEqual([]);

    // At +40ms on options.now (with Date.now still frozen at 50_000), load times out and saves resume.
    time += 1;
    warm.touch();
    expect(timers).toHaveLength(2);
    timers[1]!.run();
    expect(saves).toHaveLength(1);
    expect(saves[0]?.savedAt).toBe(10_040);
    expect(events.map((event) => (event.type === "persist" ? event.operation : event.type))).toEqual(["load"]);
    warm.close();
  });

  test("re-arms a dropped timer and computes saveInterval wait from options.now when Date.now is frozen", () => {
    vi.spyOn(Date, "now").mockReturnValue(50_000);
    const timers: { run: () => void; wait: number }[] = [];
    const cleared: number[] = [];
    vi.stubGlobal("setTimeout", (run: () => void, wait: number): number => {
      timers.push({ run, wait });
      return timers.length;
    });
    vi.stubGlobal("clearTimeout", (id: number) => void cleared.push(id));

    let time = 20_000;
    const saves: ScoreSnapshot[] = [];
    const { warm, board } = makeWarmStart(() => time, {
      load: () => undefined,
      save: (snapshot) => void saves.push(snapshot),
      saveInterval: 100,
    });

    board.success("a", "eth_call", 10, true);
    warm.touch();
    expect(timers.map((t) => t.wait)).toEqual([100]);

    // Before due time on options.now, existing timer is kept.
    time += 99;
    warm.touch();
    expect(timers).toHaveLength(1);
    expect(cleared).toEqual([]);

    // At due time on options.now (with Date.now still frozen), dropped timer is cleared and re-armed with wait 0.
    time += 1;
    warm.touch();
    expect(cleared).toEqual([1]);
    expect(timers.map((t) => t.wait)).toEqual([100, 0]);

    timers[1]!.run();
    expect(saves).toHaveLength(1);
    expect(saves[0]?.savedAt).toBe(20_100);

    // 40ms later on options.now, the next scheduled save waits only the remaining 60ms.
    time += 40;
    warm.touch();
    expect(timers.map((t) => t.wait)).toEqual([100, 0, 60]);
    warm.close();
  });

  test("stays monotonic and respects options.now when Date.now jumps backwards", () => {
    let wall = 100_000;
    vi.spyOn(Date, "now").mockImplementation(() => wall);
    const timers: { run: () => void; wait: number }[] = [];
    vi.stubGlobal("setTimeout", (run: () => void, wait: number): number => {
      timers.push({ run, wait });
      return timers.length;
    });
    vi.stubGlobal("clearTimeout", () => undefined);

    let time = 100_000;
    const saves: ScoreSnapshot[] = [];
    const { warm, board } = makeWarmStart(
      () => time,
      {
        load: () => new Promise(() => {}),
        save: (snapshot) => void saves.push(snapshot),
        saveInterval: 50,
      },
      50,
    );

    board.success("a", "eth_call", 10, true);
    warm.touch();
    expect(timers.map((t) => t.wait)).toEqual([50]);

    // Simulate NTP stepping Date.now backwards by 60 seconds while options.now advances by 50ms.
    wall -= 60_000;
    time += 50;

    timers[0]!.run();
    expect(saves).toHaveLength(1);

    // Next schedule still uses saveInterval = 50, not stretched by the backward wall jump.
    warm.touch();
    expect(timers.map((t) => t.wait)).toEqual([50, 50]);
    warm.close();
  });
});

/**
 * Racing a safe read across the best-scored endpoints at once.
 *
 * The first answer wins. Pending losers are released, not aborted: they finish in the background, their
 * answers are discarded, and their latency is scored. Aborting a loser throws away its keep-alive connection,
 * so its next request pays a new TLS handshake, and a loser that never reports a sample is never learned.
 * Cancelling the whole race (the caller gave up) still aborts every call, without accounting.
 * @module
 */

import { toError } from "./error-util.js";

/** Endpoints raced at once when `race` is `true`. */
export const DEFAULT_RACE_WIDTH = 2;

export interface RaceOptions {
  /** Endpoints sent each safe read at once, at least 2. Default: 2. */
  width?: number | undefined;
}

/** One attempt in a race. */
export interface RaceCall {
  promise: Promise<unknown>;
  cancel: () => void;
  cancelled: () => boolean;
  /** Stop waiting for this call but let it finish and be scored. Calls without it are cancelled instead. */
  release?: (() => void) | undefined;
}

/** A spare race slot can be filled once this endpoint proves its chain identity. */
export interface LateRacer {
  ready: Promise<Error | undefined>;
  start: () => RaceCall | undefined;
}

/** Where racers come from. The pool backs this with its scoreboard, breaker, and chain gates. */
export interface RacePool<T extends { readonly id: string }> {
  /** Best remaining endpoint by score, outside `skip`. */
  next: (skip: ReadonlySet<string>) => T | undefined;
  /** `"ready"` to race now, `"unverified"` when its chain check has not passed, else `"unavailable"`. */
  state: (endpoint: T) => "ready" | "unverified" | "unavailable";
  /** Start or join the chain check of an unverified endpoint in the background. */
  verify: (endpoint: T) => void;
}

/** Racers after the lead, or 0 when `race` is off. Undefined races `DEFAULT_RACE_WIDTH`. */
export function resolveRace(value: boolean | RaceOptions | undefined): number {
  if (value === false) return 0;
  const width = typeof value === "object" && value !== null ? (value.width ?? DEFAULT_RACE_WIDTH) : DEFAULT_RACE_WIDTH;
  if (!Number.isInteger(width) || width < 2) {
    throw new Error(`smart-rpc race.width must be an integer of at least 2, got ${String(width)}.`);
  }
  return width - 1;
}

/**
 * Up to `count` endpoints to race beside the lead, best score first. Unverified endpoints are skipped, not awaited,
 * so the race starts at once. At most `count` of them get a background check per call.
 */
export function pickRacers<T extends { readonly id: string }>(
  count: number,
  exclude: ReadonlySet<string>,
  pool: RacePool<T>,
): T[] {
  const racers: T[] = [];
  const skip = new Set(exclude);
  let checks = 0;
  while (racers.length < count) {
    const candidate = pool.next(skip);
    if (!candidate) break;
    skip.add(candidate.id);
    const state = pool.state(candidate);
    if (state === "ready") {
      racers.push(candidate);
    } else if (state === "unverified" && checks < count) {
      checks += 1;
      pool.verify(candidate);
    }
  }
  return racers;
}

/**
 * Settle with the first success among `calls`. A failure waits for the others unless `decisive` says the
 * failover loop would stop on it anyway. When every call fails, reject with the last error and hand the
 * earlier ones to `failed`. Finishing the race releases every pending loser; cancelling it cancels them.
 * A late entrant only counts once it actually starts. A pending identity check can never delay failover.
 */
export function raceCalls(
  calls: readonly RaceCall[],
  decisive: (error: Error) => boolean,
  failed: (errors: readonly Error[]) => void,
  late?: readonly LateRacer[],
): RaceCall {
  let active = calls;
  let settled = false;
  let cancelled = false;
  let pending = calls.length;
  const settle = (loser: RaceCall): void => {
    if (loser.release) loser.release();
    else loser.cancel();
  };
  const errors: Error[] = [];
  const promise = new Promise<unknown>((resolve, reject) => {
    if (calls.length === 0) {
      reject(new Error("smart-rpc race has no calls."));
      return;
    }
    const track = (call: RaceCall): void => {
      call.promise.then(
        (result) => {
          if (settled) return;
          settled = true;
          for (const other of active) if (other !== call) settle(other);
          resolve(result);
        },
        (error: unknown) => {
          pending -= 1;
          if (settled) return;
          const wrapped = toError(error);
          let isDecisive = pending === 0;
          if (!isDecisive) {
            try {
              isDecisive = decisive(wrapped);
            } catch (callbackError) {
              settled = true;
              for (const other of active) if (other !== call) settle(other);
              reject(toError(callbackError));
              return;
            }
          }
          if (!isDecisive) {
            errors.push(wrapped);
            return;
          }
          settled = true;
          for (const other of active) if (other !== call) settle(other);
          try {
            failed(errors);
          } catch (callbackError) {
            reject(toError(callbackError));
            return;
          }
          reject(wrapped);
        },
      );
    };
    for (const call of calls) track(call);
    if (!late) return;
    for (const candidate of late) {
      void candidate.ready.then((error) => {
        if (error || settled || cancelled) return;
        const call = candidate.start();
        if (!call) return;
        active = [...active, call];
        pending += 1;
        track(call);
      }).catch(() => {
        // A speculative check or reservation failure must not interrupt a running read.
      });
    }
  });
  return {
    promise,
    cancel(): void {
      cancelled = true;
      for (const call of active) call.cancel();
    },
    cancelled: (): boolean => cancelled,
  };
}

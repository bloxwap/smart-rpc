import { MAX_TIMER_MS } from "./constants.js";
import { abortError } from "./error-util.js";
import { OperationBudgetExceededError, TimeoutError } from "./errors.js";
import type { OperationBudgetOptions } from "./types.js";

/** Reject a delay Node would schedule as 1ms. `allowZero` keeps an explicit immediate wait. */
export function assertTimerMs(value: number, where: string, allowZero = false): void {
  const smallest = allowZero ? 0 : 1;
  if (!Number.isFinite(value) || value < smallest || value > MAX_TIMER_MS) {
    throw new Error(`${where} must be from ${smallest} to ${MAX_TIMER_MS} milliseconds, got ${String(value)}.`);
  }
}

/** One operation owns its deadline and upstream counter, including all batch items. */
export class Operation {
  readonly controller = new AbortController();
  readonly signal: AbortSignal = this.controller.signal;
  readonly maxRequests: number;
  readonly #timer: ReturnType<typeof setTimeout>;
  readonly #unlink: (() => void) | undefined;
  #listeners: Set<(reason: unknown) => void> | undefined;
  #requests = 0;

  constructor(options: OperationBudgetOptions | undefined, attemptTimeout: number, parent?: AbortSignal) {
    this.maxRequests = options?.maxRequests ?? 64;
    const timeout = options?.timeout ?? attemptTimeout * 4;
    if (!Number.isSafeInteger(this.maxRequests) || this.maxRequests < 1) {
      throw new Error("operationBudget.maxRequests must be a positive safe integer.");
    }
    if (!Number.isFinite(timeout) || timeout < 1 || timeout > MAX_TIMER_MS) {
      throw new Error(`operationBudget.timeout must be from 1 to ${MAX_TIMER_MS} milliseconds, got ${String(timeout)}.`);
    }
    if (parent) {
      const abort = (): void => this.#abort(parent.reason);
      if (parent.aborted) {
        abort();
      } else {
        parent.addEventListener("abort", abort, { once: true });
        this.#unlink = () => parent.removeEventListener("abort", abort);
      }
    }
    this.#timer = setTimeout(() => this.#abort(new TimeoutError(timeout)), timeout);
    this.#timer.unref?.();
  }

  get remaining(): number {
    return this.maxRequests - this.#requests;
  }

  /** Lightweight internal abort subscription avoiding WebIDL EventTarget listener churn. */
  onAbort(listener: (reason: unknown) => void): () => void {
    if (this.signal.aborted) {
      listener(this.signal.reason);
      return noop;
    }
    const listeners = (this.#listeners ??= new Set());
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  check(): void {
    if (this.signal.aborted) throw abortError(this.signal);
    if (this.remaining === 0) throw new OperationBudgetExceededError(this.maxRequests);
  }

  take(): void {
    this.check();
    this.#requests += 1;
  }

  close(): void {
    clearTimeout(this.#timer);
    this.#unlink?.();
    this.#listeners?.clear();
  }

  #abort(reason: unknown): void {
    clearTimeout(this.#timer);
    this.#unlink?.();
    this.controller.abort(reason);
    const listeners = this.#listeners;
    if (!listeners || listeners.size === 0) return;
    const actual = this.signal.reason;
    const snapshot = [...listeners];
    listeners.clear();
    for (let i = 0; i < snapshot.length; i += 1) snapshot[i]!(actual);
  }
}

const noop = (): void => undefined;

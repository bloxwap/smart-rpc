import { Budgets } from "./budget.js";
import { TransportClosedError } from "./errors.js";
import type { RpcPriority } from "./priority.js";
import type { ObservedHead, PoolShareScope, RpcPool, RpcRequest, WarmupOptions } from "./types.js";
import type { RpcEvent } from "./events.js";

interface Entry {
  pool: RpcPool;
  references: number;
  closed: boolean;
  fingerprint: string;
}

/** Create an isolated owner for shared pools and their token buckets. */
export function createPoolScope(): PoolShareScope {
  const entries = new Map<string, Entry>();
  let budgets: Budgets | undefined;
  let clock: (() => number) | undefined;
  let clockReady = false;
  let closed = false;

  return {
    acquire(key, budgetKey, now, clockIdentity, fingerprint, build): RpcPool {
      if (closed) throw new TransportClosedError();
      if (key.trim() === "") throw new Error("smart-rpc sharing.key must not be empty.");
      if (budgetKey.trim() === "") throw new Error("smart-rpc sharing.budgetKey must not be empty.");
      if (!clockReady) {
        clock = clockIdentity;
        clockReady = true;
      } else if (clock !== clockIdentity) {
        throw new Error("smart-rpc sharing scope already uses a different now(). Every acquire in a scope must pass the same clock.");
      }
      let entry = entries.get(key);
      if (!entry) {
        budgets ??= new Budgets(now);
        entry = { pool: build(budgets), references: 0, closed: false, fingerprint };
        entries.set(key, entry);
      } else if (entry.fingerprint !== fingerprint) {
        throw new Error("smart-rpc sharing key is already used by a pool with different endpoints, credentials, or policy.");
      }
      entry.references += 1;
      return lease(entry, () => {
        if (entry.references > 0 || entries.get(key) !== entry) return;
        entries.delete(key);
        entry.closed = true;
        entry.pool.close();
      });
    },
    close(): void {
      if (closed) return;
      closed = true;
      const owned = [...entries.values()];
      entries.clear();
      for (const entry of owned) {
        /* v8 ignore next -- @preserve closed entries are removed from the map first */
        if (entry.closed) continue;
        entry.closed = true;
        entry.pool.close();
      }
    },
  };
}

function lease(entry: Entry, release: () => void): RpcPool {
  const listeners = new Set<() => void>();
  let closed = false;
  const unavailable = (): boolean => closed || entry.closed;
  const stopListening = (): void => {
    for (const stop of listeners) stop();
    listeners.clear();
  };
  return {
    chainIds: entry.pool.chainIds,
    endpoints: entry.pool.endpoints,
    async request(request: RpcRequest): Promise<unknown> {
      if (unavailable()) throw new TransportClosedError();
      return entry.pool.request(request);
    },
    async requestBatch(requests: readonly RpcRequest[]): Promise<PromiseSettledResult<unknown>[]> {
      if (unavailable()) throw new TransportClosedError();
      return entry.pool.requestBatch(requests);
    },
    probe(): Promise<void> {
      return unavailable() ? Promise.resolve() : entry.pool.probe();
    },
    warmup(options?: WarmupOptions): Promise<void> {
      return unavailable() ? Promise.resolve() : entry.pool.warmup(options);
    },
    observeHead(head: ObservedHead): void {
      if (unavailable()) throw new TransportClosedError();
      entry.pool.observeHead(head);
    },
    snapshot: (method?: string, priority?: RpcPriority) => entry.pool.snapshot(method, priority),
    priority: () => entry.pool.priority(),
    setPriority(priority: RpcPriority): void {
      if (unavailable()) throw new TransportClosedError();
      entry.pool.setPriority(priority);
    },
    scores: () => entry.pool.scores(),
    restoreScores: (snapshot: unknown) => unavailable() ? false : entry.pool.restoreScores(snapshot),
    cacheStats: () => entry.pool.cacheStats(),
    onEvent(listener: (event: RpcEvent) => void): () => void {
      if (unavailable()) return () => undefined;
      let active = true;
      const stopPool = entry.pool.onEvent(listener);
      const stop = (): void => {
        if (!active) return;
        active = false;
        listeners.delete(stop);
        stopPool();
      };
      listeners.add(stop);
      return stop;
    },
    close(): void {
      if (closed) return;
      closed = true;
      stopListening();
      if (entry.closed) return;
      entry.references -= 1;
      release();
    },
  };
}

/**
 * Per-endpoint memory: latency, errors, in-flight calls, and the newest head.
 *
 * Head rejection matches `@bloxwap/smart-hyperevm` `transport/_scoreboard.ts` at 092b8f9.
 * A fresh head further than `maxAhead` ahead of the median of the other fresh heads is ignored.
 * Heads older than `staleMs` stop affecting the score. Lag is time-aligned: an endpoint is compared with
 * the heads its peers had already reported when its own head arrived, never with blocks produced after it
 * was last sampled. On a fast chain a head sampled a few seconds earlier is otherwise mistaken for lag.
 * Power-of-two-choices draws two candidates and keeps the lower score, with the in-flight penalty applied
 * inside {@link endpointScore}.
 * @module
 */

import { DEFAULT_MAX_AHEAD, DEFAULT_MAX_UNITS_PER_SECOND } from "./constants.js";
import { unitRandom } from "./retry.js";
import type { EndpointSnapshot } from "./events.js";
import {
  priorityMultiplier,
  resolvePriorityMultipliers,
  validatePriority,
  type EndpointTier,
  type EndpointTransport,
  type PriorityMultipliers,
  type ResolvedPriorityMultipliers,
  type RpcPriority,
} from "./priority.js";
import {
  type MethodStat,
  type ScoreConfig,
  defaultScoreConfig,
  emptyStat,
  endpointScore,
  observe,
  observeLiveness,
} from "./score.js";

/** Identity of an endpoint the pool can call. */
export interface RankedEndpoint {
  readonly id: string;
  readonly url: string;
}

/** A concrete endpoint the scoreboard can rank. */
export interface ScoreboardEndpoint extends RankedEndpoint {
  weight: number;
  weighting?: "fixed" | "prior" | undefined;
  tier?: EndpointTier | undefined;
  transport?: EndpointTransport | undefined;
  index: number;
  supports: (method: string) => boolean;
}

interface EndpointState extends Omit<ScoreboardEndpoint, "tier" | "transport"> {
  tier: EndpointTier;
  transport: EndpointTransport;
  /** Deadlines of the calls in flight. A call past its deadline no longer counts. */
  inflight: Set<{ readonly until: number }>;
  /** Lower bound on `call.until` across `inflight`, for O(1) `#inflight()` when nothing has expired. */
  minInflightUntil: number;
  head: number | null;
  headAt: number;
  /** Recent head samples, oldest first, used as time-aligned lag references for peers. */
  history: HeadSample[];
  global: MethodStat;
  methods: Map<string, MethodStat>;
}

export interface ScoreboardOptions {
  perMethod: boolean;
  /** Prefer curated order with neutral weights until a latency sample or restored book exists. */
  coldStart?: "weighted" | "ordered" | undefined;
  /** `"prior"` fades each weight toward 1 as the endpoint's own latency samples arrive. Default: `"fixed"`. */
  weighting?: "fixed" | "prior" | undefined;
  headLag: boolean;
  maxLag: number;
  staleMs: number;
  /** Default: {@link DEFAULT_MAX_AHEAD}. */
  maxAhead?: number | undefined;
  /** Freshness units per second used to carry an older head forward. Default: 2. */
  maxUnitsPerSecond?: number | undefined;
  config?: ScoreConfig | undefined;
  now: () => number;
  /** Ejected endpoints. `pick` skips them unless every candidate is ejected. */
  ejected?: ((id: string) => boolean) | undefined;
  /** Endpoints out of request budget. `pick` skips them unless every candidate in the same breaker state is. */
  spent?: ((id: string) => boolean) | undefined;
  /** Initial routing priority. Default: `"normal"`. */
  priority?: RpcPriority | undefined;
  /** Custom tier/transport weight multipliers per priority level. */
  priorityMultipliers?: PriorityMultipliers | undefined;
}

/** Picks an endpoint and records what happened after the call. */
export class Scoreboard {
  readonly #endpoints: EndpointState[];
  readonly #byId: ReadonlyMap<string, EndpointState>;
  readonly #options: ScoreboardOptions;
  readonly #priorityTable: ResolvedPriorityMultipliers;
  #priority: RpcPriority;
  #headRevision = 0;
  #hasSamples = false;
  #headView: { revision: number; from: number; until: number; value: HeadView } | undefined;
  /** Books seeded from a stored snapshot, with when they were measured. The first live sample replaces one. */
  readonly #priors = new WeakMap<MethodStat, number>();

  constructor(endpoints: readonly ScoreboardEndpoint[], options: ScoreboardOptions) {
    this.#endpoints = endpoints.map((endpoint) => ({
      ...endpoint,
      tier: endpoint.tier ?? "free",
      transport: endpoint.transport ?? "http",
      inflight: new Set(),
      minInflightUntil: Number.POSITIVE_INFINITY,
      head: null,
      headAt: 0,
      history: [],
      global: emptyStat(),
      methods: new Map(),
    }));
    this.#byId = new Map(this.#endpoints.map((endpoint) => [endpoint.id, endpoint]));
    this.#options = options;
    this.#priority = validatePriority(options.priority ?? "normal");
    this.#priorityTable = resolvePriorityMultipliers(options.priorityMultipliers);
  }

  priority(): RpcPriority {
    return this.#priority;
  }

  setPriority(priority: RpcPriority): RpcPriority {
    const validated = validatePriority(priority);
    const previous = this.#priority;
    this.#priority = validated;
    return previous;
  }

  /**
   * Lowest score, or the better of two randomly drawn endpoints. Ejected endpoints are a last resort.
   * Spent endpoints come after funded ones of the same breaker state.
   */
  pick(
    method: string,
    exclude: ReadonlySet<string>,
    mode: "best" | "p2c",
    random: () => number,
    priority: RpcPriority = this.#priority,
  ): RankedEndpoint | undefined {
    const ejected = this.#options.ejected;
    const spent = this.#options.spent;
    const endpoints = this.#endpoints;
    if (mode === "best" || this.#orderedStart()) {
      let bestTier = 4;
      let best: EndpointState | undefined;
      let bestScore = 0;
      for (let i = 0; i < endpoints.length; i += 1) {
        const endpoint = endpoints[i]!;
        if (exclude.has(endpoint.id) || !endpoint.supports(method)) continue;
        const tier = (ejected?.(endpoint.id) ? 2 : 0) + (spent?.(endpoint.id) ? 1 : 0);
        if (tier > bestTier) continue;
        const score = this.#score(endpoint, method, priority);
        if (tier < bestTier || !best || score < bestScore || (!(bestScore < score) && endpoint.index <= best.index)) {
          bestTier = tier;
          best = endpoint;
          bestScore = score;
        }
      }
      return best ? { id: best.id, url: best.url } : undefined;
    }

    let bestTier = 4;
    const candidates: EndpointState[] = [];
    for (let i = 0; i < endpoints.length; i += 1) {
      const endpoint = endpoints[i]!;
      if (exclude.has(endpoint.id) || !endpoint.supports(method)) continue;
      const tier = (ejected?.(endpoint.id) ? 2 : 0) + (spent?.(endpoint.id) ? 1 : 0);
      if (tier > bestTier) continue;
      if (tier < bestTier) {
        bestTier = tier;
        candidates.length = 0;
      }
      candidates.push(endpoint);
    }
    if (candidates.length === 0) return undefined;
    const chosen = candidates.length === 1
      ? candidates[0]!
      : this.#p2c(candidates, method, random, priority);
    return { id: chosen.id, url: chosen.url };
  }

  /**
   * The first funded, closed endpoint, in list order, that has never produced a latency sample.
   * Used to explore with a race rival. Undefined when every candidate has been measured.
   */
  pickUnsampled(method: string, exclude: ReadonlySet<string>): RankedEndpoint | undefined {
    const ejected = this.#options.ejected;
    const spent = this.#options.spent;
    const chosen = this.#endpoints.find((endpoint) =>
      endpoint.global.n === 0 && !exclude.has(endpoint.id) && endpoint.supports(method) &&
      !ejected?.(endpoint.id) && !spent?.(endpoint.id));
    return chosen ? { id: chosen.id, url: chosen.url } : undefined;
  }

  /**
   * Count a call in flight for at most `ttlMs`. Returns the function that ends it.
   * Calling that again does nothing.
   */
  begin(id: string, ttlMs: number): () => void {
    const endpoint = this.#require(id);
    const now = this.#options.now();
    if (endpoint.minInflightUntil <= now) this.#inflight(endpoint);
    const until = now + ttlMs;
    const call = { until };
    endpoint.inflight.add(call);
    if (until < endpoint.minInflightUntil) endpoint.minInflightUntil = until;
    return (): void => {
      endpoint.inflight.delete(call);
      if (endpoint.inflight.size === 0) endpoint.minInflightUntil = Number.POSITIVE_INFINITY;
    };
  }

  success(id: string, method: string, latencyMs: number, sampleLatency: boolean): void {
    const endpoint = this.#require(id);
    const config = this.#config();
    if (!sampleLatency) {
      observeLiveness(endpoint.global, true, 0, config);
      return;
    }
    this.#hasSamples = true;
    observe(this.#live(endpoint.global), latencyMs, true, config);
    observe(this.#live(this.#method(endpoint, method)), latencyMs, true, config);
  }

  failure(id: string, method: string, latencyMs: number, sampleLatency: boolean, penaltyMs: number): void {
    const endpoint = this.#require(id);
    const config = this.#config();
    if (!sampleLatency) {
      observeLiveness(endpoint.global, false, penaltyMs, config);
      observeLiveness(this.#method(endpoint, method), false, penaltyMs, config);
      return;
    }
    this.#hasSamples = true;
    observe(this.#live(endpoint.global), latencyMs, false, config);
    observe(this.#live(this.#method(endpoint, method)), latencyMs, false, config);
  }

  /**
   * Seed an unmeasured book with a stored one measured at `at`. `method` `"*"` is the endpoint's global book.
   * False when the endpoint is unknown or the book already holds samples: live samples always win.
   */
  seed(id: string, method: string, stat: MethodStat, at: number): boolean {
    const endpoint = this.#byId.get(id);
    if (!endpoint) return false;
    const book = method === "*" ? endpoint.global : this.#method(endpoint, method);
    if (book.n > 0) return false;
    Object.assign(book, copyStat(stat));
    if (stat.n > 0) this.#hasSamples = true;
    this.#priors.set(book, at);
    return true;
  }

  /** Every book with samples. `at` is set on a seeded book no live sample has replaced yet. */
  books(): { id: string; method: string; stat: MethodStat; at: number | undefined }[] {
    return this.#endpoints.flatMap((endpoint) =>
      [["*", endpoint.global] as const, ...endpoint.methods]
        .filter(([, stat]) => stat.n > 0)
        .map(([method, stat]) => ({ id: endpoint.id, method, stat: copyStat(stat), at: this.#priors.get(stat) })),
    );
  }

  /**
   * Record a freshness sample. Returns lag behind the best believed head.
   * `trusted` is false when no reference is believed or this head is ignored as implausible.
   */
  noteHead(id: string, head: number): { best: number; lag: number; trusted: boolean } {
    const endpoint = this.#require(id);
    const now = this.#options.now();
    endpoint.head = head;
    endpoint.headAt = now;
    const history = endpoint.history;
    const cutoff = now - this.#options.staleMs;
    let drop = 0;
    while (drop < history.length && history[drop]!.at < cutoff) drop += 1;
    if (drop > 0) history.splice(0, drop);
    history.push({ endpoint, head, at: now });
    if (history.length > HEAD_HISTORY) history.splice(0, history.length - HEAD_HISTORY);
    this.#headRevision += 1;
    const view = this.#heads(now);
    const best = view.best ?? head;
    return { best, lag: this.#lag(endpoint, view) ?? Math.max(0, best - head), trusted: view.best !== null && !view.liars.has(endpoint) };
  }

  /**
   * Heads seen in the last `maxAgeMs`, capped at `staleMs`. `trusted` is false when no reference is believed
   * or the head is ignored as implausible.
   */
  heads(maxAgeMs: number): { id: string; head: number; ageMs: number; trusted: boolean }[] {
    const now = this.#options.now();
    const view = this.#heads(now);
    const maxAge = Math.min(maxAgeMs, this.#options.staleMs);
    const readings: { id: string; head: number; ageMs: number; trusted: boolean }[] = [];
    for (const endpoint of this.#endpoints) {
      if (endpoint.head === null || now - endpoint.headAt > maxAge) continue;
      readings.push({
        id: endpoint.id,
        head: endpoint.head,
        ageMs: Math.max(0, now - endpoint.headAt),
        trusted: view.best !== null && !view.liars.has(endpoint),
      });
    }
    return readings;
  }

  /**
   * How long to wait before cloning a safe read.
   * Cold endpoints use `minDelay`. After a few samples, wait until the call is slower than `multiplier` times the tail.
   */
  hedgeDelay(id: string, method: string, minDelay: number, multiplier: number): number {
    const endpoint = this.#require(id);
    const stat = endpoint.methods.get(method) ?? endpoint.global;
    if (stat.n < 3) return minDelay;
    const tail = stat.tail > 0 ? stat.tail : stat.ewma;
    const scaled = tail * multiplier;
    return scaled > minDelay ? scaled : minDelay;
  }

  snapshot(
    method: string,
    priority: RpcPriority = this.#priority,
  ): Omit<EndpointSnapshot, "quarantined" | "tokens" | "ejected" | "throttledMs">[] {
    const view = this.#heads(this.#options.now());
    return this.#endpoints.map((endpoint) => ({
      id: endpoint.id,
      url: endpoint.url,
      weight: endpoint.weight,
      tier: endpoint.tier,
      transport: endpoint.transport,
      inflight: this.#inflight(endpoint),
      head: endpoint.head,
      lag: this.#lag(endpoint, view),
      score: this.#score(endpoint, method, priority),
      methods: Object.fromEntries([
        ["*", copyStat(endpoint.global)],
        ...[...endpoint.methods.entries()].map(([name, stat]) => [name, copyStat(stat)]),
      ]),
    }));
  }

  #require(id: string): EndpointState {
    const endpoint = this.#byId.get(id);
    if (!endpoint) throw new Error(`Unknown RPC endpoint: ${id}`);
    return endpoint;
  }

  #method(endpoint: EndpointState, method: string): MethodStat {
    const existing = endpoint.methods.get(method);
    if (existing) return existing;
    const created = emptyStat();
    endpoint.methods.set(method, created);
    return created;
  }

  /** `stat`, emptied first when it is a seeded prior, so the first live sample replaces it instead of mixing in. */
  #live(stat: MethodStat): MethodStat {
    if (this.#priors.delete(stat)) Object.assign(stat, emptyStat());
    return stat;
  }

  #orderedStart(): boolean {
    return this.#options.coldStart === "ordered" && !this.#hasSamples;
  }

  #score(endpoint: EndpointState, method: string, priority: RpcPriority): number {
    return endpointScore({
      global: endpoint.global,
      method: endpoint.methods.get(method),
      perMethod: this.#options.perMethod,
      inflight: this.#inflight(endpoint),
      lagPenalty: this.#lagPenalty(endpoint),
      weight: this.#weight(endpoint, priority),
      config: this.#options.config ?? defaultScoreConfig,
    });
  }

  /**
   * The weight that divides the score. An ordered cold start uses a neutral base weight of 1. A `"prior"`
   * weight fades linearly to 1 over `confidenceSamples` of the endpoint's own samples, while `"fixed"`
   * keeps the endpoint's configured weight. Dynamic priority then scales the effective weight according
   * to the endpoint's tier (`"free"` vs `"keyed"`) and transport (`"http"` vs `"websocket"`).
   */
  #weight(endpoint: EndpointState, priority: RpcPriority): number {
    let base: number;
    if (this.#orderedStart()) {
      base = 1;
    } else if ((endpoint.weighting ?? this.#options.weighting) !== "prior") {
      base = endpoint.weight;
    } else {
      const config = this.#options.config ?? defaultScoreConfig;
      const confidence = Math.min(1, endpoint.global.n / config.confidenceSamples);
      base = 1 + (endpoint.weight - 1) * (1 - confidence);
    }
    return base * priorityMultiplier(priority, endpoint.tier, endpoint.transport, this.#priorityTable);
  }

  /** Calls in flight that are still inside their deadline. Expired ones are dropped. */
  #inflight(endpoint: EndpointState): number {
    if (endpoint.inflight.size === 0) return 0;
    const now = this.#options.now();
    if (now < endpoint.minInflightUntil) return endpoint.inflight.size;
    let nextMin = Number.POSITIVE_INFINITY;
    for (const call of endpoint.inflight) {
      if (call.until <= now) endpoint.inflight.delete(call);
      else if (call.until < nextMin) nextMin = call.until;
    }
    endpoint.minInflightUntil = nextMin;
    return endpoint.inflight.size;
  }

  /**
   * Blocks behind the highest believed head any endpoint had reported by the time this endpoint's head arrived,
   * or reported within {@link ALIGN_AFTER_MS} after it, carried back at `maxUnitsPerSecond`.
   * Null when there is no head, no believed reference, or this endpoint's head is ignored.
   */
  #lag(endpoint: EndpointState, view: HeadView): number | null {
    if (endpoint.head === null || view.best === null || view.liars.has(endpoint)) return null;
    const cached = view.lags.get(endpoint);
    if (cached !== undefined) return cached;
    if (endpoint.head >= view.best) {
      view.lags.set(endpoint, 0);
      return 0;
    }
    const now = this.#options.now();
    const unitsPerSecond = this.#options.maxUnitsPerSecond ?? DEFAULT_MAX_UNITS_PER_SECOND;
    let reference = endpoint.head;
    for (const peer of this.#endpoints) {
      if (view.liars.has(peer)) continue;
      for (const sample of peer.history) {
        // A peer's sample counts when it is still fresh and not above the believed best. One that arrived
        // shortly after ours (a race rival answering second) is carried back at the maximum production rate,
        // so a fast but lagging endpoint that always answers first is still caught.
        if (now - sample.at > this.#options.staleMs || sample.head > view.best) continue;
        const after = sample.at - endpoint.headAt;
        if (after > ALIGN_AFTER_MS) continue;
        const aligned = after > 0 ? sample.head - Math.ceil((after / 1_000) * unitsPerSecond) : sample.head;
        if (aligned > reference) reference = aligned;
      }
    }
    const lag = reference - endpoint.head;
    view.lags.set(endpoint, lag);
    return lag;
  }

  #config(): ScoreConfig {
    return this.#options.config ?? defaultScoreConfig;
  }

  /** True when the endpoint's head is known to trail the reference by more than `maxLag`, or is implausible. */
  lagging(id: string): boolean {
    const endpoint = this.#byId.get(id);
    return endpoint !== undefined && this.#lagPenalty(endpoint) > 1;
  }

  #lagPenalty(endpoint: EndpointState): number {
    if (!this.#options.headLag) return 1;
    const view = this.#heads(this.#options.now());
    if (endpoint.head !== null && view.best !== null && view.liars.has(endpoint)) {
      return 1 + this.#config().lagWeight * (endpoint.head - view.best);
    }
    const lag = this.#lag(endpoint, view);
    if (lag === null || lag <= this.#options.maxLag) return 1;
    return 1 + this.#config().lagWeight * (lag - this.#options.maxLag);
  }

  /**
   * The reference head, and the endpoints whose heads are ignored.
   *
   * A fresh head is implausible when it leads the median of the other fresh heads by more than `maxAhead`.
   * Older heads are carried forward at `maxUnitsPerSecond` before the comparison. The reference is the highest
   * head that is not implausible.
   *
   * One fresh head is its own reference. Two fresh heads more than `maxAhead` apart leave no reference.
   * With three or more the majority wins.
   */
  #heads(now: number): HeadView {
    const cached = this.#headView;
    if (cached && cached.revision === this.#headRevision && now >= cached.from && now <= cached.until) {
      return cached.value;
    }
    const staleMs = this.#options.staleMs;
    const fresh: HeadSample[] = [];
    let minFreshAt = Number.POSITIVE_INFINITY;
    let minHead = Number.POSITIVE_INFINITY;
    let maxHead = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < this.#endpoints.length; i += 1) {
      const endpoint = this.#endpoints[i]!;
      if (endpoint.head !== null && now - endpoint.headAt <= staleMs) {
        fresh.push({ endpoint, head: endpoint.head, at: endpoint.headAt });
        if (endpoint.headAt < minFreshAt) minFreshAt = endpoint.headAt;
        if (endpoint.head < minHead) minHead = endpoint.head;
        if (endpoint.head > maxHead) maxHead = endpoint.head;
      }
      // Track the oldest fresh history sample too so cached lags stay exact until the first sample expires.
      const history = endpoint.history;
      for (let j = 0; j < history.length; j += 1) {
        const sampleAt = history[j]!.at;
        if (now - sampleAt <= staleMs) {
          if (sampleAt < minFreshAt) minFreshAt = sampleAt;
          break;
        }
      }
    }
    const until = minFreshAt === Number.POSITIVE_INFINITY ? Number.POSITIVE_INFINITY : minFreshAt + staleMs;
    const maxAhead = this.#options.maxAhead ?? DEFAULT_MAX_AHEAD;
    const liars = new Set<EndpointState>();
    if (fresh.length > 1 && maxHead - minHead > maxAhead) {
      const unitsPerMs = (this.#options.maxUnitsPerSecond ?? DEFAULT_MAX_UNITS_PER_SECOND) / 1_000;
      const scratch = new Float64Array(fresh.length - 1);
      const mid = scratch.length >>> 1;
      for (let i = 0; i < fresh.length; i += 1) {
        const sample = fresh[i]!;
        let write = 0;
        for (let j = 0; j < fresh.length; j += 1) {
          if (j === i) continue;
          const other = fresh[j]!;
          const delta = sample.at - other.at;
          scratch[write] = delta > 0 ? other.head + delta * unitsPerMs : other.head;
          write += 1;
        }
        scratch.sort();
        if (sample.head > scratch[mid]! + maxAhead) liars.add(sample.endpoint);
      }
    }
    if (fresh.length === 2 && liars.size > 0) {
      const value = { best: null, liars: new Set<EndpointState>(), lags: new Map<EndpointState, number>() };
      this.#headView = { revision: this.#headRevision, from: now, until, value };
      return value;
    }
    let best: number | null = null;
    if (liars.size === 0) {
      best = fresh.length > 0 ? maxHead : null;
    } else {
      for (let i = 0; i < fresh.length; i += 1) {
        const sample = fresh[i]!;
        if (liars.has(sample.endpoint)) continue;
        if (best === null || sample.head > best) best = sample.head;
      }
    }
    const value = { best, liars, lags: new Map<EndpointState, number>() };
    this.#headView = { revision: this.#headRevision, from: now, until, value };
    return value;
  }

  #better(left: EndpointState, right: EndpointState, method: string, priority: RpcPriority): EndpointState {
    const leftScore = this.#score(left, method, priority);
    const rightScore = this.#score(right, method, priority);
    if (leftScore < rightScore) return left;
    if (rightScore < leftScore) return right;
    return left.index <= right.index ? left : right;
  }

  #p2c(candidates: readonly EndpointState[], method: string, random: () => number, priority: RpcPriority): EndpointState {
    const firstIndex = draw(random, candidates.length);
    const first = candidates[firstIndex]!;
    let secondIndex = draw(random, candidates.length);
    if (secondIndex === firstIndex) secondIndex = (firstIndex + 1) % candidates.length;
    const second = candidates[secondIndex]!;
    return this.#better(first, second, method, priority);
  }
}

interface HeadSample {
  readonly endpoint: EndpointState;
  readonly head: number;
  readonly at: number;
}

interface HeadView {
  readonly best: number | null;
  readonly liars: ReadonlySet<EndpointState>;
  /** Time-aligned lag per endpoint, filled lazily for this view. */
  readonly lags: Map<EndpointState, number>;
}

/** Head samples kept per endpoint for time-aligned lag. Older ones also age out after `staleMs`. */
const HEAD_HISTORY = 16;

/**
 * How long after an endpoint's head a peer's head may arrive and still be a lag reference, carried back at
 * `maxUnitsPerSecond`. Short, so a chain producing faster than that bound gains at most about one unit of error.
 */
const ALIGN_AFTER_MS = 500;

function copyStat(stat: MethodStat): MethodStat {
  return { ewma: stat.ewma, tail: stat.tail, error: stat.error, n: stat.n };
}

function draw(random: () => number, length: number): number {
  const scaled = Math.floor(unitRandom(random) * length);
  return scaled >= length ? length - 1 : scaled;
}

#!/usr/bin/env node
/**
 * Explicit, read-only network check of the registries in the release build.
 * Run `pnpm build` first. This script is intentionally outside the test suite.
 */

import { pathToFileURL } from "node:url";

const EVM_CHAINS = {
  bsc: 56, polygon: 137, base: 8453, arbitrum: 42161, monad: 143,
  xlayer: 196, robinhood: 4663, plasma: 9745, ink: 57073, optimism: 10,
  opbnb: 204, arc: 5042, etherlink: 42793, avalanche: 43114, celo: 42220,
  gnosis: 100, mantle: 5000, flare: 14, unichain: 130, worldchain: 480,
  linea: 59144, tempo: 4217, sonic: 146, berachain: 80094, scroll: 534352,
  elysium: 99901, zksync: 324, megaeth: 4326, soneium: 1868, katana: 747474,
  plume: 98866, cronos: 25, ronin: 2020, apechain: 33139, flow: 747,
  metis: 1088, morph: 2818, mode: 34443, somnia: 5031, stable: 988,
  bob: 60808, boba: 288, doma: 97477, gensyn: 685689, manta: 169,
  shape: 360, zora: 7777777, mythos: 42018, zircuit: 48900,
};
const PROTOCOLS = ["ethereum", "hyperevm", "solana", "eclipse", ...Object.keys(EVM_CHAINS)];

const HELP = `Usage: node scripts/check-rpcs.mjs [options]

Check each public RPC's chain identity, then its current block or slot.
No transactions are submitted. Build the workspace with pnpm build first.

Options:
  --protocol <name>   A transport subpath (default: all)
  --timeout <ms>      Deadline per HTTP request, 100–60000 (default: 10000)
  --concurrency <n>   Concurrent endpoint checks, 1–4 (default: 2)
  --samples <n>       Head/state samples per endpoint, 1–20 (default: 1)
  --state            Also measure balance reads and EVM eth_call
  --help             Show this help without importing packages or making requests

JSON is written to stdout. Exit status: 0 = all checks passed, 1 = an endpoint
failed a check, 2 = invalid arguments or a missing/invalid build. A connection
failure can reflect the local network; it does not establish a provider outage.
Checks are paced per provider using the most conservative configured budget.
Where no budget is documented, this checker uses one request/second.
Supported transports: ${PROTOCOLS.join(", ")}.
`;

class CheckFailure extends Error {
  constructor(category, message, details = {}) {
    super(message);
    this.category = category;
    this.details = details;
  }
}

export function parseOptions(args) {
  const options = { protocol: undefined, timeout: 10000, concurrency: 2, samples: 1, state: false };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--help" || flag === "-h") return { help: true };
    if (flag === "--state") { options.state = true; continue; }
    if (!["--protocol", "--timeout", "--concurrency", "--samples"].includes(flag)) {
      throw new Error(`Unknown argument: ${flag}`);
    }
    const value = args[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value.`);
    if (flag === "--protocol") {
      if (!PROTOCOLS.includes(value)) {
        throw new Error(`--protocol must be one of: ${PROTOCOLS.join(", ")}.`);
      }
      options.protocol = value;
    } else {
      const key = flag.slice(2);
      const number = Number(value);
      const [minimum, maximum] = key === "timeout" ? [100, 60000] : key === "samples" ? [1, 20] : [1, 4];
      if (!/^\d+$/.test(value) || !Number.isInteger(number) || number < minimum || number > maximum) {
        throw new Error(`${flag} must be an integer from ${minimum} to ${maximum}.`);
      }
      options[key] = number;
    }
  }
  return options;
}

export function validateGroups(groups) {
  for (const group of groups) {
    if (!Array.isArray(group.entries) || group.entries.length === 0 || group.identity === undefined) {
      throw new Error(`Missing ${group.protocol} ${group.network} registry or identity export. Run pnpm build.`);
    }
    for (const entry of group.entries) {
      if (!entry || typeof entry.url !== "string" || new URL(entry.url).protocol !== "https:" ||
          typeof entry.provider !== "string" || entry.provider.length === 0 ||
          (entry.rps !== undefined && (!Number.isFinite(entry.rps) || entry.rps <= 0))) {
        throw new Error(`Invalid registry entry in ${group.protocol} ${group.network}.`);
      }
    }
  }
  return groups;
}

export async function loadRegistries(protocol, importModule = (specifier) => import(specifier)) {
  const groups = [];
  if (!protocol || protocol === "ethereum") {
    const ethereum = await importModule("../packages/smart-rpc/dist/ethereum.js");
    groups.push({
      protocol: "ethereum", network: "mainnet", chainId: "eip155:1", identity: 1,
      entries: ethereum.ETHEREUM_MAINNET_REGISTRY,
    });
  }
  if (!protocol || protocol === "hyperevm") {
    const hyperevm = await importModule("../packages/smart-rpc/dist/hyperevm.js");
    groups.push(
      {
        protocol: "hyperevm", network: "mainnet", chainId: "eip155:999", identity: 999,
        entries: hyperevm.HYPEREVM_MAINNET_REGISTRY,
      },
      {
        protocol: "hyperevm", network: "testnet", chainId: "eip155:998", identity: 998,
        entries: hyperevm.HYPEREVM_TESTNET_REGISTRY,
      },
    );
  }
  if (!protocol || protocol === "solana") {
    const solana = await importModule("../packages/smart-rpc/dist/solana.js");
    groups.push(...["mainnet", "devnet", "testnet"].map((network) => ({
      protocol: "solana", network, chainId: `solana:${network}`,
      identity: solana[`${network.toUpperCase()}_GENESIS_HASH`],
      entries: solana[`${network.toUpperCase()}_REGISTRY`],
    })));
  }
  if (!protocol || protocol === "eclipse") {
    const eclipse = await importModule("../packages/smart-rpc/dist/eclipse.js");
    groups.push(
      {
        protocol: "eclipse", network: "mainnet", chainId: "solana:eclipse",
        identity: eclipse.ECLIPSE_MAINNET_GENESIS_HASH,
        entries: eclipse.ECLIPSE_MAINNET_REGISTRY,
      },
      {
        protocol: "eclipse", network: "testnet", chainId: "solana:eclipse-testnet",
        identity: eclipse.ECLIPSE_TESTNET_GENESIS_HASH,
        entries: eclipse.ECLIPSE_TESTNET_REGISTRY,
      },
    );
  }
  for (const [name, identity] of Object.entries(EVM_CHAINS)) {
    if (protocol && protocol !== name) continue;
    const transport = await importModule(`../packages/smart-rpc/dist/${name}.js`);
    groups.push({
      protocol: name, network: "mainnet", chainId: `eip155:${identity}`, identity,
      entries: transport[`${name.toUpperCase()}_MAINNET_REGISTRY`],
    });
    if (name === "celo") {
      groups.push({
        protocol: name, network: "sepolia", chainId: "eip155:11142220", identity: 11142220,
        entries: transport.CELO_SEPOLIA_REGISTRY,
      });
    }
  }
  return validateGroups(groups);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Pace requests across all networks belonging to a provider; do not spend bursts. */
export function providerPacer(groups, { now = () => performance.now(), sleep: wait = sleep } = {}) {
  const providers = new Map();
  for (const group of groups) {
    for (const entry of group.entries) {
      const key = entry.providerGroup ?? entry.provider;
      const current = providers.get(key);
      providers.set(key, {
        interval: Math.max(current?.interval ?? 0, Math.ceil(1000 / Math.min(entry.rps ?? 1, entry.providerBudget?.rps ?? Infinity))),
        next: 0,
      });
    }
  }
  return async (entry) => {
    const provider = providers.get(entry.providerGroup ?? entry.provider);
    const current = now();
    const reserved = Math.max(current, provider.next);
    provider.next = reserved + provider.interval;
    const delay = reserved - current;
    if (delay > 0) await wait(delay);
  };
}

/** Identity and head responses should be tiny; also bound the body while reading. */
async function readBody(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      length += chunk.value.byteLength;
      if (length > 65536) {
        await reader.cancel();
        throw new CheckFailure("malformed_response", "RPC response exceeded 64 KiB.");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

function rpcErrorCategory(error) {
  if (error.code === -16401 || /paid plans? only|restricted by plan|upgrade your subscription/i.test(error.message)) {
    return "plan_restricted";
  }
  if (/rate.?limit|too many requests|quota|capacity|credits? exceeded/i.test(error.message) || error.code === -32005) {
    return "rate_limited";
  }
  if (/unauthori[sz]ed|forbidden|authentication|invalid api.?key|api.?key required|missing api.?key/i.test(error.message)) {
    return "authentication_required";
  }
  return "rpc_error";
}

let nextRequestId = 1;
async function request(url, method, params, timeout) {
  const id = nextRequestId++;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        signal: controller.signal,
        redirect: "error",
      });
      if (!response.ok) {
        const category = response.status === 429 ? "rate_limited"
          : response.status === 401 ? "authentication_required"
            : response.status === 403 ? "access_denied" : "http_error";
        await response.body?.cancel();
        throw new CheckFailure(category, `HTTP ${response.status} ${response.statusText}`.trim(), {
          httpStatus: response.status,
          ...(response.headers.has("retry-after") ? { retryAfter: response.headers.get("retry-after") } : {}),
        });
      }
      let body;
      try {
        body = JSON.parse(await readBody(response));
      } catch (error) {
        if (error instanceof SyntaxError) throw new CheckFailure("malformed_response", "Response was not JSON.");
        throw error;
      }
      if (body === null || typeof body !== "object" || Array.isArray(body) || body.jsonrpc !== "2.0" ||
          body.id !== id || Object.hasOwn(body, "result") === Object.hasOwn(body, "error")) {
        throw new CheckFailure("malformed_response", "Response was not a matching JSON-RPC 2.0 result or error.");
      }
      if (Object.hasOwn(body, "error")) {
        const error = body.error;
        if (!error || !Number.isInteger(error.code) || typeof error.message !== "string") {
          throw new CheckFailure("malformed_response", "Response contained an invalid JSON-RPC error.");
        }
        throw new CheckFailure(rpcErrorCategory(error), error.message.slice(0, 500), { rpcCode: error.code });
      }
      return body.result;
    } catch (error) {
      if (error instanceof CheckFailure) throw error;
      if (controller.signal.aborted) throw new CheckFailure("timeout", `Request exceeded ${timeout} ms.`);
      throw new CheckFailure("network_error", error instanceof Error ? error.message : String(error), {
        ...(error?.cause?.code ? { networkCode: error.cause.code } : {}),
      });
    }
  } finally {
    clearTimeout(timer);
  }
}

function hexQuantity(value) {
  return typeof value === "string" && /^0x[\da-f]+$/i.test(value) ? BigInt(value) : undefined;
}

export function latencySummary(checks) {
  const times = checks.filter((check) => check.status === "passed").map((check) => check.durationMs).sort((a, b) => a - b);
  return {
    attempts: checks.length, successes: times.length, failures: checks.length - times.length,
    p50Ms: times.length ? times[Math.ceil(times.length * 0.5) - 1] : null,
    p95Ms: times.length ? times[Math.ceil(times.length * 0.95) - 1] : null,
    minMs: times[0] ?? null, maxMs: times.at(-1) ?? null,
  };
}

export async function checkEndpoint(group, entry, options, pace) {
  const started = performance.now();
  const isSolana = group.protocol === "solana" || group.protocol === "eclipse";
  const callTarget = group.protocol === "flow"
    ? "0x000000000000000000000000000000000000dEaD"
    : "0x0000000000000000000000000000000000000000";
  const checks = [];
  const reads = [
    { method: isSolana ? "getSlot" : "eth_blockNumber", params: isSolana ? [{ commitment: "processed" }] : [] },
    ...(options.state ? [{
      method: isSolana ? "getBalance" : "eth_getBalance",
      params: isSolana ? ["11111111111111111111111111111111", { commitment: "processed" }]
        : ["0x0000000000000000000000000000000000000000", "latest"],
    }] : []),
    ...(options.state && !isSolana ? [{
      method: "eth_call", params: [{ to: callTarget, data: "0x" }, "latest"],
    }] : []),
  ];
  const methods = [
    { method: isSolana ? "getGenesisHash" : "eth_chainId", params: [] },
    ...Array.from({ length: options.samples }, () => reads).flat(),
  ];
  for (const [index, spec] of methods.entries()) {
    await pace(entry);
    const requestStarted = performance.now();
    try {
      const result = await request(entry.url, spec.method, spec.params, options.timeout);
      if (index === 0) {
        const identity = isSolana ? result : hexQuantity(result);
        if (identity === undefined || (isSolana && (typeof identity !== "string" || identity.length === 0))) {
          throw new CheckFailure("malformed_response", "RPC returned an invalid chain identity.");
        }
        if (identity !== (isSolana ? group.identity : BigInt(group.identity))) {
          throw new CheckFailure("chain_mismatch", "RPC returned another chain's identity.", {
            expectedIdentity: group.identity, reportedIdentity: result,
          });
        }
      } else if (spec.method === "eth_call") {
        if (typeof result !== "string" || !/^0x(?:[\da-f]{2})*$/i.test(result)) {
          throw new CheckFailure("malformed_response", "RPC returned invalid call data.");
        }
      } else {
        const value = spec.method === "getBalance" ? result?.value : result;
        if (isSolana ? !Number.isSafeInteger(value) || value < 0 : hexQuantity(value) === undefined) {
          throw new CheckFailure("malformed_response", "RPC returned an invalid block, slot, or balance.");
        }
        if (spec.method === "getBalance" && (!Number.isSafeInteger(result?.context?.slot) || result.context.slot < 0)) {
          throw new CheckFailure("malformed_response", "RPC returned an invalid balance context.");
        }
      }
      checks.push({ method: spec.method, status: "passed", result, durationMs: Math.round(performance.now() - requestStarted) });
    } catch (error) {
      checks.push({
        method: spec.method, status: "failed", category: error.category,
        message: error.message, ...error.details, durationMs: Math.round(performance.now() - requestStarted),
      });
      // Never send reads to an unverified chain or keep probing a quota/access denial.
      if (index === 0 || ["rate_limited", "authentication_required", "access_denied", "plan_restricted"].includes(error.category)) break;
    }
  }
  return {
    protocol: group.protocol, network: group.network, chainId: group.chainId,
    id: entry.id, url: entry.url, provider: entry.provider,
    sourceUrls: entry.sourceUrls, reviewedAt: entry.reviewedAt,
    defaultEligible: entry.eligible !== false && entry.weight !== 0,
    budget: { rps: entry.rps, burst: entry.burst },
    status: checks.length === methods.length && checks.every((check) => check.status === "passed") ? "passed" : "failed",
    latency: Object.fromEntries([...new Set(methods.map(({ method }) => method))].map((method) => [
      method, latencySummary(checks.filter((check) => check.method === method)),
    ])),
    checks, durationMs: Math.round(performance.now() - started),
  };
}

function defaultSetExitCode(code) {
  process.exitCode = code;
}

export async function main(argv, deps = {}) {
  const stdout = deps.stdout ?? process.stdout;
  const load = deps.loadRegistries ?? loadRegistries;
  const pacer = deps.providerPacer ?? providerPacer;
  const check = deps.checkEndpoint ?? checkEndpoint;
  const setExitCode = deps.setExitCode ?? defaultSetExitCode;
  const options = parseOptions(argv);
  if (options.help) {
    stdout.write(HELP);
    return;
  }
  const groups = await load(options.protocol);
  const checkedAt = new Date().toISOString();
  const pace = pacer(groups);
  const queue = groups.flatMap((group) => group.entries.map((entry) => ({ group, entry })));
  const results = new Array(queue.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const index = cursor++;
      const { group, entry } = queue[index];
      results[index] = await check(group, entry, options, pace);
    }
  };
  await Promise.all(Array.from({ length: Math.min(options.concurrency, queue.length) }, worker));
  const passed = results.filter((result) => result.status === "passed").length;
  stdout.write(`${JSON.stringify({
    checkedAt, completedAt: new Date().toISOString(),
    scope: options.state ? "chain-identity-head-and-state" : "chain-identity-and-head", protocol: options.protocol ?? "all",
    note: "A passing check confirms these methods at this time only. Network errors may be local; provider availability and limits can change.",
    timeoutMs: options.timeout, concurrency: options.concurrency,
    samples: options.samples,
    latencyNote: "Per-request latency includes HTTP and body validation, excludes provider pacing. Identity is the cold request; read samples reuse connections. Percentiles cover successful samples only; inspect failures and sample counts too.",
    total: results.length, passed, failed: results.length - passed, results,
  }, null, 2)}\n`);
  setExitCode(passed === results.length ? 0 : 1);
}

export async function runCli(argv, deps = {}) {
  const stderr = deps.stderr ?? process.stderr;
  const setExitCode = deps.setExitCode ?? defaultSetExitCode;
  try {
    await main(argv, { ...deps, setExitCode });
  } catch (error) {
    stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    if (error?.code === "ERR_MODULE_NOT_FOUND") stderr.write("Run pnpm install and pnpm build before checking RPCs.\n");
    setExitCode(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runCli(process.argv.slice(2));

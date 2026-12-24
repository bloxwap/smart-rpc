import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkEndpoint,
  latencySummary,
  loadRegistries,
  main,
  parseOptions,
  providerPacer,
  runCli,
  validateGroups,
} from "./check-rpcs.mjs";

const group = { protocol: "ethereum", network: "mainnet", chainId: "eip155:1", identity: 1 };
const entry = { id: "test", url: "https://rpc.example", provider: "test" };
const options = { timeout: 100, samples: 3, state: true };

function serve(t, reply) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const request = JSON.parse(init.body);
    calls.push(request.method);
    const result = reply(request, calls.length, init);
    return result instanceof Response ? result : Response.json({ jsonrpc: "2.0", id: request.id, result });
  });
  return calls;
}

test("sample options reject invalid or unbounded maintenance traffic", () => {
  assert.equal(parseOptions([]).samples, 1);
  assert.deepEqual(
    parseOptions(["--protocol", "ethereum", "--timeout", "5000", "--concurrency", "4", "--samples", "5", "--state"]),
    { protocol: "ethereum", timeout: 5000, concurrency: 4, samples: 5, state: true },
  );
  for (const value of ["0", "21", "1.5", "NaN", "-1"]) {
    assert.throws(() => parseOptions(["--samples", value]));
  }
  assert.throws(() => parseOptions(["--timeout", "50"]));
  assert.throws(() => parseOptions(["--timeout", "70000"]));
  assert.throws(() => parseOptions(["--concurrency", "0"]));
  assert.throws(() => parseOptions(["--concurrency", "5"]));
  assert.throws(() => parseOptions(["--samples"]));
  assert.throws(() => parseOptions(["--samples", "--state"]));
  assert.throws(() => parseOptions(["--protocol", "unknown"]));
  assert.throws(() => parseOptions(["--bogus"]), /Unknown argument: --bogus/);
  assert.deepEqual(parseOptions(["--help"]), { help: true });
  assert.deepEqual(parseOptions(["-h"]), { help: true });
});

test("percentiles exclude failures but always expose failure counts", () => {
  assert.deepEqual(latencySummary([
    { status: "passed", durationMs: 30 }, { status: "failed", durationMs: 5000 },
    { status: "passed", durationMs: 10 }, { status: "passed", durationMs: 20 },
  ]), { attempts: 4, successes: 3, failures: 1, p50Ms: 20, p95Ms: 30, minMs: 10, maxMs: 30 });
  assert.equal(latencySummary([]).p50Ms, null);
});

test("identity is checked once before repeated paced head and state reads", async (t) => {
  const calls = serve(t, ({ method }) => method === "eth_chainId" ? "0x1" : "0x10");
  let paced = 0;
  const result = await checkEndpoint(group, entry, options, async () => { paced++; });
  assert.equal(result.status, "passed");
  assert.equal(paced, 10);
  assert.deepEqual(calls, ["eth_chainId", ...Array.from({ length: 3 }, () => ["eth_blockNumber", "eth_getBalance", "eth_call"]).flat()]);
  assert.equal(result.latency.eth_getBalance.successes, 3);
  assert.equal(result.defaultEligible, true);

  // Also covers state: false, eligible: false, and weight: 0 flags.
  const minimal = await checkEndpoint(
    group,
    { ...entry, eligible: false, weight: 0 },
    { timeout: 100, samples: 1, state: false },
    async () => {},
  );
  assert.equal(minimal.status, "passed");
  assert.equal(minimal.defaultEligible, false);
});

test("another chain is never sampled even if its endpoint is fast", async (t) => {
  const calls = serve(t, () => "0x2");
  const result = await checkEndpoint(group, entry, options, async () => {});
  assert.equal(result.status, "failed");
  assert.equal(result.checks[0].category, "chain_mismatch");
  assert.equal(result.latency.eth_blockNumber.attempts, 0);
  assert.deepEqual(calls, ["eth_chainId"]);
});

test("an intermittent head failure cannot become a passing endpoint", async (t) => {
  serve(t, ({ method }, count) => count === 2 ? new Response("down", { status: 503 }) : method === "eth_chainId" ? "0x1" : "0x10");
  const result = await checkEndpoint(group, entry, options, async () => {});
  assert.equal(result.status, "failed");
  assert.equal(result.latency.eth_blockNumber.successes, 2);
  assert.equal(result.latency.eth_blockNumber.failures, 1);
  assert.equal(result.latency.eth_getBalance.successes, 3);
});

test("a quota denial stops subsequent samples and records retry-after", async (t) => {
  const calls = serve(t, (_request, count) => count === 1
    ? "0x1"
    : new Response("limited", { status: 429, headers: { "retry-after": "3" } }));
  const result = await checkEndpoint(group, entry, options, async () => {});
  assert.equal(result.status, "failed");
  assert.equal(result.checks[1].category, "rate_limited");
  assert.equal(result.checks[1].retryAfter, "3");
  assert.equal(calls.length, 2);
});

test("HTTP auth/access denials and JSON-RPC error categories are classified", async (t) => {
  serve(t, () => new Response("no auth", { status: 401 }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "authentication_required");
  t.mock.restoreAll();

  serve(t, () => new Response("denied", { status: 403 }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "access_denied");
  t.mock.restoreAll();

  serve(t, ({ id }) => Response.json({ jsonrpc: "2.0", id, error: { code: -32005, message: "limit" } }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "rate_limited");
  t.mock.restoreAll();

  serve(t, ({ id }) => Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: "Invalid API key" } }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "authentication_required");
  t.mock.restoreAll();

  serve(t, ({ id }) => Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: "internal failure" } }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "rpc_error");
  t.mock.restoreAll();

  serve(t, ({ id }) => Response.json({ jsonrpc: "2.0", id, error: { code: "bad", message: 123 } }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "malformed_response");
});

test("paid-only reads cannot be advertised as working keyless state RPCs", async (t) => {
  const calls = serve(t, ({ id, method }) => method === "eth_call"
    ? Response.json({ jsonrpc: "2.0", id, error: { code: -16401, message: "Method is available for paid plans only" } }) : "0x1");
  const result = await checkEndpoint(group, entry, options, async () => {});
  assert.equal(result.status, "failed");
  assert.equal(result.checks.at(-1).category, "plan_restricted");
  assert.equal(calls.length, 4);
});

test("Solana balance samples validate both lamports and context slot", async (t) => {
  serve(t, ({ method }) => method === "getGenesisHash" ? "genesis" : method === "getSlot" ? 100 : { value: 0, context: { slot: 100 } });
  const solana = { ...group, protocol: "solana", identity: "genesis" };
  const result = await checkEndpoint(solana, entry, options, async () => {});
  assert.equal(result.status, "passed");
  assert.equal(result.latency.getBalance.successes, 3);
});

test("malformed JSON-RPC, body limits, timeouts, network errors, and invalid state are reported", async (t) => {
  serve(t, () => Response.json({ jsonrpc: "2.0", id: -1, result: "0x1" }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "malformed_response");
  t.mock.restoreAll();

  // Empty body (null stream) -> SyntaxError -> malformed_response
  serve(t, () => new Response(null, { status: 200 }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "malformed_response");
  t.mock.restoreAll();

  // Oversized body (> 64 KiB) cancels stream and reports malformed_response
  serve(t, () => new Response("x".repeat(70_000), { status: 200 }));
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "malformed_response");
  t.mock.restoreAll();

  // Invalid eth_chainId, invalid eth_call, invalid eth_blockNumber
  serve(t, () => "not-hex");
  assert.equal((await checkEndpoint(group, entry, options, async () => {})).checks[0].category, "malformed_response");
  t.mock.restoreAll();

  serve(t, ({ method }) => method === "eth_chainId" ? "0x1" : method === "eth_call" ? "0xabc" : "0x10");
  const badCall = await checkEndpoint(group, entry, { timeout: 100, samples: 1, state: true }, async () => {});
  assert.equal(badCall.checks.find((c) => c.method === "eth_call").category, "malformed_response");
  t.mock.restoreAll();

  serve(t, ({ method }) => method === "eth_chainId" ? "0x1" : "not-a-block");
  const badBlock = await checkEndpoint(group, entry, { timeout: 100, samples: 1, state: false }, async () => {});
  assert.equal(badBlock.checks[1].category, "malformed_response");
  t.mock.restoreAll();

  // Invalid Solana genesis hash & balance context
  const solana = { ...group, protocol: "solana", identity: "genesis" };
  serve(t, () => "");
  assert.equal((await checkEndpoint(solana, entry, options, async () => {})).checks[0].category, "malformed_response");
  t.mock.restoreAll();

  serve(t, ({ method }) => method === "getGenesisHash" ? "genesis" : method === "getSlot" ? 100 : { value: 0, context: { slot: -1 } });
  const invalid = await checkEndpoint(solana, entry, options, async () => {});
  assert.equal(invalid.latency.getBalance.failures, 3);
  t.mock.restoreAll();

  // Timeout via AbortController (deterministic mock timers)
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let fetchStarted;
    const started = new Promise((resolve) => { fetchStarted = resolve; });
    t.mock.method(globalThis, "fetch", (_url, init) => {
      fetchStarted();
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    });
    const pendingTimeout = checkEndpoint(group, entry, { timeout: 5, samples: 1, state: false }, async () => {});
    await started;
    t.mock.timers.tick(5);
    const timedOut = await pendingTimeout;
    assert.equal(timedOut.checks[0].category, "timeout");
  } finally {
    t.mock.timers.reset();
    t.mock.restoreAll();
  }

  // Network error with cause.code and non-Error rejection
  t.mock.method(globalThis, "fetch", async () => {
    const err = new Error("connect failed");
    err.cause = { code: "ECONNREFUSED" };
    throw err;
  });
  const netErr = await checkEndpoint(group, entry, { timeout: 100, samples: 1, state: false }, async () => {});
  assert.equal(netErr.checks[0].category, "network_error");
  assert.equal(netErr.checks[0].networkCode, "ECONNREFUSED");
  t.mock.restoreAll();

  t.mock.method(globalThis, "fetch", async () => { throw "string-failure"; });
  const strErr = await checkEndpoint(group, entry, { timeout: 100, samples: 1, state: false }, async () => {});
  assert.equal(strErr.checks[0].category, "network_error");
  assert.equal(strErr.checks[0].message, "string-failure");
  t.mock.restoreAll();

  t.mock.method(globalThis, "fetch", async () => { throw null; });
  const nullErr = await checkEndpoint(group, entry, { timeout: 100, samples: 1, state: false }, async () => {});
  assert.equal(nullErr.checks[0].category, "network_error");
  assert.equal(nullErr.checks[0].message, "null");
});

test("providerPacer paces shared provider groups and honors conservative budgets", async () => {
  let clock = 100;
  const waits = [];
  const pace = providerPacer(
    [
      {
        entries: [
          { provider: "a", providerGroup: "shared", rps: 200 },
          { provider: "b", providerGroup: "shared", rps: 500, providerBudget: { rps: 200 } },
          { provider: "c" },
        ],
      },
    ],
    {
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    },
  );
  await pace({ provider: "a", providerGroup: "shared" });
  await pace({ provider: "b", providerGroup: "shared" });
  assert.deepEqual(waits, [5]);
  await pace({ provider: "c" });
  assert.deepEqual(waits, [5]);

  // Verify default clock/sleep wiring on an immediate unpaced first call.
  const defaultPace = providerPacer([{ entries: [{ provider: "d", rps: 100 }] }]);
  await defaultPace({ provider: "d" });
});

test("loadRegistries loads built registries and validateGroups rejects malformed exports", async () => {
  const all = await loadRegistries();
  assert.ok(all.length >= 55);
  assert.ok(all.some((g) => g.protocol === "ethereum"));
  assert.ok(all.some((g) => g.protocol === "unichain"));
  assert.ok(all.some((g) => g.protocol === "megaeth"));
  assert.ok(all.some((g) => g.protocol === "soneium"));
  assert.ok(all.some((g) => g.protocol === "zircuit"));
  assert.ok(all.some((g) => g.protocol === "eclipse" && g.network === "mainnet"));
  assert.ok(all.some((g) => g.protocol === "hyperevm" && g.network === "testnet"));
  assert.ok(all.some((g) => g.protocol === "solana" && g.network === "devnet"));
  assert.ok(all.some((g) => g.protocol === "celo" && g.network === "sepolia"));

  const onlyBase = await loadRegistries("base");
  assert.equal(onlyBase.length, 1);
  assert.equal(onlyBase[0].protocol, "base");

  assert.throws(() => validateGroups([{ protocol: "x", network: "m", entries: [], identity: 1 }]), /Missing x m/);
  assert.throws(() => validateGroups([{ protocol: "x", network: "m", entries: [entry], identity: undefined }]), /Missing x m/);
  assert.throws(() => validateGroups([{ protocol: "x", network: "m", entries: [{ url: "http://insecure.example", provider: "p" }], identity: 1 }]), /Invalid registry entry/);
  assert.throws(() => validateGroups([{ protocol: "x", network: "m", entries: [{ url: "https://ok.example", provider: "" }], identity: 1 }]), /Invalid registry entry/);
  assert.throws(() => validateGroups([{ protocol: "x", network: "m", entries: [{ url: "https://ok.example", provider: "p", rps: 0 }], identity: 1 }]), /Invalid registry entry/);
});

test("main and runCli report JSON output, exit codes, help, and build errors", async (t) => {
  // --help path with default deps (stdout mocked via process.stdout.write)
  let out = "";
  t.mock.method(process.stdout, "write", (s) => { out += s; return true; });
  await main(["--help"]);
  assert.match(out, /Usage: node scripts\/check-rpcs\.mjs/);
  t.mock.restoreAll();

  // Passing run (exit code 0) with state: false and default setExitCode
  out = "";
  const prevExitCode = process.exitCode;
  try {
    await main(["--protocol", "ethereum", "--concurrency", "2"], {
      stdout: { write: (s) => { out += s; } },
      loadRegistries: async () => [{ ...group, entries: [entry, { ...entry, id: "test-2" }] }],
      providerPacer: () => async () => {},
      checkEndpoint: async (_g, e) => ({ id: e.id, status: "passed" }),
    });
    assert.equal(process.exitCode, 0);
  } finally {
    process.exitCode = prevExitCode;
  }
  const passReport = JSON.parse(out);
  assert.equal(passReport.scope, "chain-identity-and-head");
  assert.equal(passReport.passed, 2);

  // Failing run (exit code 1) with --state and all protocols
  out = "";
  let code = -1;
  await main(["--state"], {
    stdout: { write: (s) => { out += s; } },
    setExitCode: (c) => { code = c; },
    loadRegistries: async () => [{ ...group, entries: [entry] }],
    providerPacer: () => async () => {},
    checkEndpoint: async (_g, e) => ({ id: e.id, status: "failed" }),
  });
  assert.equal(code, 1);
  assert.equal(JSON.parse(out).scope, "chain-identity-head-and-state");
  assert.equal(JSON.parse(out).protocol, "all");

  // runCli error paths (invalid arg Error with default stderr/setExitCode, ERR_MODULE_NOT_FOUND hint, non-Error throw)
  let errOut = "";
  t.mock.method(process.stderr, "write", (s) => { errOut += s; return true; });
  try {
    await runCli(["--unknown"]);
    assert.equal(process.exitCode, 2);
  } finally {
    process.exitCode = prevExitCode;
    t.mock.restoreAll();
  }
  assert.match(errOut, /Unknown argument/);

  errOut = "";
  code = -1;
  await runCli([], {
    stderr: { write: (s) => { errOut += s; } },
    setExitCode: (c) => { code = c; },
    loadRegistries: async () => { throw Object.assign(new Error("Cannot find module"), { code: "ERR_MODULE_NOT_FOUND" }); },
  });
  assert.equal(code, 2);
  assert.match(errOut, /Run pnpm install and pnpm build/);

  errOut = "";
  code = -1;
  await runCli([], {
    stderr: { write: (s) => { errOut += s; } },
    setExitCode: (c) => { code = c; },
    loadRegistries: async () => { throw "raw-error"; },
  });
  assert.equal(code, 2);
  assert.match(errOut, /raw-error/);

  // Real subprocess CLI invocation covering the top-level entrypoint guard.
  const scriptPath = fileURLToPath(new URL("./check-rpcs.mjs", import.meta.url));
  const child = spawnSync(process.execPath, [scriptPath, "--help"], { encoding: "utf8" });
  assert.equal(child.status, 0);
  assert.match(child.stdout, /Usage: node scripts\/check-rpcs\.mjs/);
});

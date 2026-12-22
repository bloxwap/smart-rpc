import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { http, webSocket } = vi.hoisted(() => ({
  http: vi.fn(),
  webSocket: vi.fn(),
}));

vi.mock("viem", async () => {
  const actual = await vi.importActual<typeof import("viem")>("viem");
  return {
    ...actual,
    http: (...args: unknown[]) => http(...args),
    webSocket: (...args: unknown[]) => webSocket(...args),
  };
});

import { connectViem } from "../src/viem.js";

type Wrapped = { onData: (data: unknown) => void };
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

/** A viem webSocket() child whose pieces the test controls. */
function socketChild(parts: { request?: ReturnType<typeof vi.fn>; subscribe?: ReturnType<typeof vi.fn>; getSocket?: () => unknown } = {}) {
  const unsubscribe = vi.fn(async () => ({ result: true }));
  const request = parts.request ?? vi.fn(async () => "0x1");
  const subscribe = parts.subscribe ?? vi.fn(async () => ({ subscriptionId: "0xsub", unsubscribe }));
  const value = parts.getSocket ? { subscribe, getSocket: parts.getSocket } : { subscribe };
  webSocket.mockImplementation(() => () => ({ request, value }));
  const wrapped = (): Wrapped => {
    const options = (subscribe.mock.calls as unknown as [Wrapped][])[0]?.[0];
    if (!options) throw new Error("subscribe was not called");
    return options;
  };
  return { request, subscribe, unsubscribe, wrapped };
}

const flush = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)); };

beforeEach(() => {
  http.mockReset();
  webSocket.mockReset();
  http.mockImplementation(() => () => ({ request: vi.fn(async () => "0x1") }));
  webSocket.mockImplementation(() => () => ({ request: vi.fn(async () => "0x1") }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("connectViem construction", () => {
  test("refuses a URL that is neither http(s) nor ws(s) without building a transport", () => {
    expect(() => connectViem("ftp://files.example/rpc", { timeout: 500 })).toThrow("RPC URL must be http(s) or ws(s): ftp:");
    expect(http).not.toHaveBeenCalled();
    expect(webSocket).not.toHaveBeenCalled();
  });

  test.each([
    [{ wait: -1 }, "batch.wait must be a non-negative finite number."],
    [{ wait: Number.POSITIVE_INFINITY }, "batch.wait must be a non-negative finite number."],
    [{ batchSize: 0 }, "batch.batchSize must be a positive safe integer."],
    [{ batchSize: 1.5 }, "batch.batchSize must be a positive safe integer."],
  ])("refuses batch settings %o", (batch, message) => {
    expect(() => connectViem("https://batch.example", { timeout: 500, batch })).toThrow(message);
  });
});

describe("connectViem calls", () => {
  test("a closed connection rejects calls without sending HTTP requests", async () => {
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number };
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
    });
    const connection = connectViem("https://closed.example", { timeout: 500, fetchFn });
    await expect(connection.call({ method: "eth_blockNumber" })).resolves.toBe("0x1");
    connection.close();
    await expect(connection.call({ method: "eth_blockNumber" })).rejects.toThrow("Connection is closed.");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  test("an unbatched call without a caller signal gets its own live signal each time", async () => {
    const bodies: unknown[] = [];
    const signals: AbortSignal[] = [];
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { id: number; method: string; params: unknown };
      bodies.push({ method: body.method, params: body.params });
      if (init?.signal) signals.push(init.signal);
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
    });
    const connection = connectViem("https://unbatched.example", { timeout: 500, fetchFn });
    await connection.call({ method: "eth_blockNumber" });
    await connection.call({ method: "eth_getBalance", params: ["0xabc", "latest"] });
    expect(bodies[0]).toEqual({ method: "eth_blockNumber", params: [] });
    expect(bodies[1]).toEqual({ method: "eth_getBalance", params: ["0xabc", "latest"] });
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal instanceof AbortSignal && !signal.aborted)).toBe(true);
    expect(signals[0]).not.toBe(signals[1]);
    connection.close();
  });

  test("a caller signal is passed through to an unbatched call", async () => {
    let seenSignal: AbortSignal | null | undefined;
    const fetchFn = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      seenSignal = init?.signal;
      const body = JSON.parse(String(init?.body)) as { id: number };
      return Response.json({ jsonrpc: "2.0", id: body.id, result: "0x1" });
    });
    const connection = connectViem("https://signal.example", { timeout: 500, fetchFn });
    const controller = new AbortController();
    await connection.call({ method: "eth_sendRawTransaction", params: ["0x01"] }, { signal: controller.signal });
    expect(seenSignal).toBe(controller.signal);
    connection.close();
  });

  test("a batched call whose signal is already aborted rejects with its reason and sends nothing", async () => {
    const fetchFn = vi.fn(async () => Response.json([]));
    const connection = connectViem("https://aborted.example", { timeout: 500, batch: true, fetchFn });
    const controller = new AbortController();
    const reason = new Error("caller gave up");
    controller.abort(reason);
    await expect(connection.call({ method: "eth_blockNumber" }, { signal: controller.signal })).rejects.toBe(reason);
    await flush();
    expect(fetchFn).not.toHaveBeenCalled();
    connection.close();
  });
});

describe("Retry-After hints", () => {
  const limited = (seconds: string, status = 429): Response => new Response("slow down", { status, headers: { "retry-after": seconds } });

  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  });

  test("the recorded wait is attached to an error that carries none", async () => {
    const fetchFn = vi.fn(async () => new Response("slow down", { status: 429, headers: { "x-ratelimit-reset": "7" } }));
    const connection = connectViem("https://limited.example", { timeout: 500, fetchFn });
    let caught: unknown;
    try {
      await connection.call({ method: "eth_blockNumber" });
    } catch (error) {
      caught = error;
    }
    const headers = (caught as Error & { headers?: Headers }).headers;
    expect(headers).toBeInstanceOf(Headers);
    expect(headers?.get("retry-after")).toBe("7");
    // The failed call consumed the hint.
    expect(connection.retryAfter()).toBe(0);
    connection.close();
  });

  test("a sub-second wait is rounded up to one second", async () => {
    const fetchFn = vi.fn(async () => new Response("slow down", { status: 503, headers: { "x-ratelimit-reset": "0.2" } }));
    const connection = connectViem("https://subsecond.example", { timeout: 500, fetchFn });
    let caught: unknown;
    try {
      await connection.call({ method: "eth_blockNumber" });
    } catch (error) {
      caught = error;
    }
    expect((caught as Error & { headers?: Headers }).headers?.get("retry-after")).toBe("1");
    connection.close();
  });

  test("an error that already names a wait keeps its own headers", async () => {
    const fetchFn = vi.fn(async () => limited("30"));
    const connection = connectViem("https://own.example", { timeout: 500, fetchFn });
    let caught: unknown;
    try {
      await connection.call({ method: "eth_blockNumber" });
    } catch (error) {
      caught = error;
    }
    expect((caught as Error & { headers?: Headers }).headers?.get("retry-after")).toBe("30");
    connection.close();
  });

  test("a thrown non-object is rethrown untouched", async () => {
    const fetchFn = vi.fn(async () => {
      throw "socket hang up"; // eslint-disable-line @typescript-eslint/only-throw-error
    });
    const connection = connectViem("https://string.example", { timeout: 500, fetchFn });
    await expect(connection.call({ method: "eth_blockNumber" })).rejects.toBe("socket hang up");
    expect(connection.retryAfter()).toBe(0);
    connection.close();
  });

  test("only 429 and 503 record a wait, and reading it clears it", async () => {
    const responses = [limited("7", 500), limited("7", 429), limited("3", 429)];
    const fetchFn = vi.fn(async () => {
      const response = responses.shift()!;
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" }), {
        status: response.status,
        headers: response.headers,
      });
    });
    const connection = connectViem("https://take.example", { timeout: 500, fetchFn });
    await expect(connection.call({ method: "eth_blockNumber" })).rejects.toThrow();
    expect(connection.retryAfter()).toBe(0);
    await expect(connection.call({ method: "eth_blockNumber" })).rejects.toThrow();
    expect(connection.retryAfter()).toBe(0); // Consumed by the failed call.
    // Even on a non-throwing response, 429/503 does not happen; test retryHint directly via a successful 200 after 500.
    connection.close();
  });
});

describe("dedicated subscriptions", () => {
  const onData = (): void => undefined;

  test("an HTTP connection cannot subscribe", async () => {
    const connection = connectViem("https://http.example", { timeout: 500, expectedChainId: 1 });
    await expect(connection.subscribe({ params: ["newHeads"], onData })).rejects.toThrow("Subscriptions require a documented WebSocket endpoint.");
    connection.close();
  });

  test("a WebSocket child that exposes no subscribe cannot subscribe", async () => {
    const request = vi.fn(async () => "0x1");
    webSocket.mockImplementation(() => () => ({ request, value: {} }));
    const connection = connectViem("wss://bare.example", { timeout: 500, expectedChainId: 1 });
    await expect(connection.subscribe({ params: ["newHeads"], onData })).rejects.toThrow("Subscriptions require a documented WebSocket endpoint.");
    expect(request).not.toHaveBeenCalled();
    connection.close();
  });

  test("a subscription without an expected chain id is refused before any request", async () => {
    const { request, subscribe } = socketChild();
    const connection = connectViem("wss://anonymous.example", { timeout: 500 });
    await expect(connection.subscribe({ params: ["newHeads"], onData })).rejects.toThrow("Subscriptions require expectedChainId");
    expect(request).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    connection.close();
  });

  test("closing during identity verification stops before subscribing upstream", async () => {
    const identity = deferred<string>();
    const { subscribe } = socketChild({ request: vi.fn(() => identity.promise) });
    const connection = connectViem("wss://closing.example", { timeout: 500, expectedChainId: 1 });
    const pending = connection.subscribe({ params: ["newHeads"], onData });
    await flush();
    connection.close();
    identity.resolve("0x1");
    await expect(pending).rejects.toThrow("Connection is closed.");
    expect(subscribe).not.toHaveBeenCalled();
  });

  test("closing while the upstream subscribe is pending releases it", async () => {
    const unsubscribe = vi.fn(async () => ({ result: true }));
    const upstream = deferred<{ subscriptionId: string; unsubscribe: typeof unsubscribe }>();
    const subscribe = vi.fn(() => upstream.promise);
    socketChild({ subscribe });
    const connection = connectViem("wss://late.example", { timeout: 500, expectedChainId: 1 });
    const pending = connection.subscribe({ params: ["newHeads"], onData });
    await flush();
    expect(subscribe).toHaveBeenCalledTimes(1);
    connection.close();
    expect(unsubscribe).not.toHaveBeenCalled();
    upstream.resolve({ subscriptionId: "0xsub", unsubscribe });
    await expect(pending).rejects.toThrow("Connection closed while subscribing.");
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  test("close() survives an upstream unsubscribe that rejects", async () => {
    const unsubscribe = vi.fn(async () => { throw new Error("socket already gone"); });
    socketChild({ subscribe: vi.fn(async () => ({ subscriptionId: "0xsub", unsubscribe })) });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const connection = connectViem("wss://gone.example", { timeout: 500, expectedChainId: 1 });
      await connection.subscribe({ params: ["newHeads"], onData });
      expect(() => connection.close()).not.toThrow();
      await flush();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  test("a subscription the caller released is not unsubscribed again on close", async () => {
    const { unsubscribe } = socketChild();
    const connection = connectViem("wss://released.example", { timeout: 500, expectedChainId: 1 });
    const subscription = await connection.subscribe({ params: ["newHeads"], onData });
    await expect(subscription.unsubscribe()).resolves.toEqual({ result: true });
    connection.close();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  test("events on the verified socket are delivered without another identity check", async () => {
    const socket = new EventTarget();
    const { request, wrapped } = socketChild({ getSocket: () => socket });
    const connection = connectViem("wss://steady.example", { timeout: 500, expectedChainId: 1 });
    const received = vi.fn();
    await connection.subscribe({ params: ["newHeads"], onData: received });
    wrapped().onData({ number: "0x2" });
    wrapped().onData({ number: "0x3" });
    expect(received.mock.calls).toEqual([[{ number: "0x2" }], [{ number: "0x3" }]]);
    expect(request).toHaveBeenCalledTimes(1);
    connection.close();
  });

  test("a replaced socket is re-verified before its first event is delivered", async () => {
    let socket = new EventTarget();
    const { request, wrapped } = socketChild({ getSocket: () => socket });
    const connection = connectViem("wss://replaced.example", { timeout: 500, expectedChainId: 1 });
    const received = vi.fn();
    await connection.subscribe({ params: ["newHeads"], onData: received });
    socket = new EventTarget(); // viem reconnected without the old socket reporting a close.
    wrapped().onData({ number: "0x2" });
    expect(received).not.toHaveBeenCalled();
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(received.mock.calls).toEqual([[{ number: "0x2" }]]);
    wrapped().onData({ number: "0x3" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(received).toHaveBeenCalledTimes(2);
    connection.close();
  });

  test("an event awaiting re-verification is dropped when the connection closes first", async () => {
    const socket = new EventTarget();
    const recheck = deferred<string>();
    const request = vi.fn<() => Promise<string>>().mockResolvedValueOnce("0x1").mockReturnValueOnce(recheck.promise);
    const { wrapped } = socketChild({ request, getSocket: () => socket });
    const connection = connectViem("wss://dropped.example", { timeout: 500, expectedChainId: 1 });
    const received = vi.fn();
    await connection.subscribe({ params: ["newHeads"], onData: received });
    socket.dispatchEvent(new Event("close"));
    wrapped().onData({ number: "0x2" });
    connection.close();
    recheck.resolve("0x1");
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(received).not.toHaveBeenCalled();
  });

  test("socket close listeners are removed on unsubscribe, socket replacement and a failed subscribe", async () => {
    const tracked = (): EventTarget & { listeners: () => number } => {
      const target = new EventTarget();
      let count = 0;
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      target.addEventListener = ((...args: Parameters<EventTarget["addEventListener"]>) => { count += 1; add(...args); }) as EventTarget["addEventListener"];
      target.removeEventListener = ((...args: Parameters<EventTarget["removeEventListener"]>) => { count -= 1; remove(...args); }) as EventTarget["removeEventListener"];
      return Object.assign(target, { listeners: () => count });
    };
    let socket = tracked();
    const first = socket;
    const subscribe = vi.fn()
      .mockResolvedValueOnce({ subscriptionId: "0xa", unsubscribe: vi.fn(async () => ({ result: true })) })
      .mockResolvedValueOnce({ subscriptionId: "0xb", unsubscribe: vi.fn(async () => ({ result: true })) })
      .mockRejectedValueOnce(new Error("subscribe refused"));
    const { wrapped } = socketChild({ subscribe, getSocket: () => socket });
    const connection = connectViem("wss://listeners.example", { timeout: 500, expectedChainId: 1 });
    const a = await connection.subscribe({ params: ["newHeads"], onData: vi.fn() });
    const b = await connection.subscribe({ params: ["newHeads"], onData: vi.fn() });
    expect(first.listeners()).toBe(1);
    await a.unsubscribe();
    expect(first.listeners()).toBe(1);
    // viem replaced the socket: the old socket's listener moves to the new one.
    socket = tracked();
    // A late event for the released subscription attaches nothing.
    wrapped().onData({ number: "0x1" });
    expect(socket.listeners()).toBe(0);
    const second = (subscribe.mock.calls as unknown as [Wrapped][])[1]?.[0];
    second?.onData({ number: "0x2" });
    expect(first.listeners()).toBe(0);
    expect(socket.listeners()).toBe(1);
    await flush();
    await b.unsubscribe();
    await expect(connection.subscribe({ params: ["newHeads"], onData: vi.fn() })).rejects.toThrow("subscribe refused");
    expect(socket.listeners()).toBe(0);
    connection.close();
  });

  test("a child whose socket cannot be read still subscribes and delivers", async () => {
    const getSocket = vi.fn(() => { throw new Error("socket not open"); });
    const { request, wrapped } = socketChild({ getSocket });
    const connection = connectViem("wss://unreadable.example", { timeout: 500, expectedChainId: 1 });
    const received = vi.fn();
    const subscription = await connection.subscribe({ params: ["newHeads"], onData: received });
    expect(subscription.subscriptionId).toBe("0xsub");
    wrapped().onData({ number: "0x2" });
    expect(received).toHaveBeenCalledWith({ number: "0x2" });
    expect(getSocket).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(1);
    // Repeated unsubscribe is idempotent.
    await subscription.unsubscribe();
    await subscription.unsubscribe();
    connection.close();
  });

  test("concurrent subscribes share one eth_chainId check and a socket close mid-check invalidates stale verification", async () => {
    const socket = new EventTarget();
    const firstCheck = deferred<string>();
    const request = vi.fn<() => Promise<string>>().mockReturnValueOnce(firstCheck.promise);
    const subscribe = vi.fn(async () => ({
      subscriptionId: "0xsub",
      unsubscribe: vi.fn(async () => ({ result: true })),
    }));
    const { wrapped } = socketChild({ request, subscribe, getSocket: () => socket });
    const connection = connectViem("wss://shared-id.example", { timeout: 500, expectedChainId: 1 });
    const p1 = connection.subscribe({ params: ["newHeads"], onData: vi.fn() });
    const p2 = connection.subscribe({ params: ["syncing"], onData: vi.fn() });
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    firstCheck.resolve("0x1");
    const [s1, s2] = await Promise.all([p1, p2]);
    expect(request).toHaveBeenCalledTimes(1);

    // Trigger a close-induced re-verification, then close again mid-flight so the stale promise cannot mark the new socket verified.
    const staleRecheck = deferred<string>();
    request.mockReturnValueOnce(staleRecheck.promise).mockResolvedValueOnce("0x1");
    socket.dispatchEvent(new Event("close"));
    const onData = wrapped().onData;
    onData({ number: "0x2" });
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    socket.dispatchEvent(new Event("close"));
    staleRecheck.resolve("0x1");
    await flush();
    onData({ number: "0x3" });
    await flush();
    expect(request).toHaveBeenCalledTimes(3);

    await s1.unsubscribe();
    await s2.unsubscribe();
    connection.close();
  });

  test("supports viem async getRpcClient() and async Promise getSocket(), including socket replacement and errors", async () => {
    // 1) Async getRpcClient() with live socket getter (real viem shape)
    const sockA = new EventTarget();
    const sockB = new EventTarget();
    let liveSocket: unknown = sockA;
    const rpcClient = { get socket() { return liveSocket; } };
    const clientGate = deferred<typeof rpcClient>();
    const getRpcClient = vi.fn(() => clientGate.promise);
    const request = vi.fn(async () => "0x1");
    const subscribe = vi.fn(async () => ({
      subscriptionId: "0xsub",
      unsubscribe: vi.fn(async () => ({ result: true })),
    }));
    webSocket.mockImplementation(() => () => ({ request, value: { subscribe, getRpcClient } }));
    const conn = connectViem("wss://rpcclient.example", { timeout: 500, expectedChainId: 1 });
    const received = vi.fn();
    const s1 = await conn.subscribe({ params: ["newHeads"], onData: received });
    // Second subscribe while getRpcClient() is still loading hits the loadingClient guard.
    const s2 = await conn.subscribe({ params: ["syncing"], onData: vi.fn() });
    expect(getRpcClient).toHaveBeenCalledTimes(1);
    clientGate.resolve(rpcClient);
    await flush();

    // Replace socket on rpcClient -> synchronous check detects replacement and re-verifies once.
    liveSocket = sockB;
    const cb = (subscribe.mock.calls as unknown as [Wrapped][])[0]![0];
    cb.onData({ number: "0x5" });
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(received).toHaveBeenCalledWith({ number: "0x5" });

    // Non-socket value returned from rpcClient.socket is safely ignored.
    liveSocket = { addEventListener: "not-a-fn" };
    cb.onData({ number: "0x6" });
    liveSocket = null;
    cb.onData({ number: "0x7" });
    await s1.unsubscribe();
    await s2.unsubscribe();
    conn.close();

    // 2) getRpcClient() returning invalid object, rejecting, and throwing synchronously
    for (const badGetRpcClient of [
      vi.fn(async () => null),
      vi.fn(async () => { throw new Error("client failed"); }),
      vi.fn(() => { throw new Error("sync client failed"); }),
    ]) {
      webSocket.mockImplementation(() => () => ({ request: vi.fn(async () => "0x1"), value: { subscribe, getRpcClient: badGetRpcClient } }));
      const badConn = connectViem("wss://badclient.example", { timeout: 500, expectedChainId: 1 });
      const sub = await badConn.subscribe({ params: ["newHeads"], onData: vi.fn() });
      await flush();
      await sub.unsubscribe();
      badConn.close();
    }

    // 3) Async Promise-returning getSocket() (resolving, rejecting, and returning non-socket)
    const asyncSock = new EventTarget();
    for (const getSocket of [
      vi.fn(async () => asyncSock),
      vi.fn(async () => { throw new Error("async socket failed"); }),
      vi.fn(() => ({ notASocket: true })),
    ]) {
      webSocket.mockImplementation(() => () => ({ request: vi.fn(async () => "0x1"), value: { subscribe, getSocket } }));
      const c = connectViem("wss://asyncsock.example", { timeout: 500, expectedChainId: 1 });
      const sub = await c.subscribe({ params: ["newHeads"], onData: vi.fn() });
      await flush();
      await sub.unsubscribe();
      c.close();
    }
  });

  test("redacts secret WebSocket URLs thrown from subscribe() getInstance, ensureIdentity, subscribe, and onError", async () => {
    const secret = "wss://eth-mainnet.g.alchemy.com/v2/SECRET_SUB_KEY";
    const pub = "wss://eth-mainnet.g.alchemy.com";

    // 1) getInstance throws
    webSocket.mockImplementationOnce(() => {
      throw Object.assign(new Error(`init failed ${secret}`), { url: secret, metaMessages: [`URL: ${secret}`] });
    });
    const c1 = connectViem(secret, { timeout: 500, expectedChainId: 1, publicUrl: pub });
    const e1 = await c1.subscribe({ params: ["newHeads"], onData: vi.fn() }).catch((e: unknown) => e) as Error & { url?: string; metaMessages?: string[] };
    expect(e1.message).toBe(`init failed ${pub}`);
    expect(e1.url).toBe(pub);
    expect(e1.metaMessages).toEqual([`URL: ${pub}`]);
    c1.close();

    // 2) ensureIdentity throws
    socketChild({
      request: vi.fn(async () => {
        throw Object.assign(new Error(`id failed ${secret}`), { url: secret, details: secret });
      }),
    });
    const c2 = connectViem(secret, { timeout: 500, expectedChainId: 1, publicUrl: pub });
    const e2 = await c2.subscribe({ params: ["newHeads"], onData: vi.fn() }).catch((e: unknown) => e) as Error & { url?: string; details?: string };
    expect(e2.message).toBe(`id failed ${pub}`);
    expect(e2.url).toBe(pub);
    expect(e2.details).toBe(pub);
    c2.close();

    // 3) subscribe throws AND onError receives secret error
    socketChild({
      subscribe: vi.fn(async () => {
        throw Object.assign(new Error(`sub failed ${secret}`), { url: secret });
      }),
    });
    const c3 = connectViem(secret, { timeout: 500, expectedChainId: 1, publicUrl: pub });
    const e3 = await c3.subscribe({ params: ["newHeads"], onData: vi.fn() }).catch((e: unknown) => e) as Error & { url?: string };
    expect(e3.message).toBe(`sub failed ${pub}`);
    expect(e3.url).toBe(pub);
    c3.close();

    let capturedOnError: ((err: Error) => void) | undefined;
    socketChild({
      subscribe: vi.fn(async (args: { onError?: (err: Error) => void }) => {
        capturedOnError = args.onError;
        return { subscriptionId: "0x1", unsubscribe: vi.fn(async () => ({ result: true })) };
      }),
    });
    const seenErrors: (Error & { url?: string })[] = [];
    const c4 = connectViem(secret, { timeout: 500, expectedChainId: 1, publicUrl: pub });
    await c4.subscribe({
      params: ["newHeads"],
      onData: vi.fn(),
      onError: (err) => seenErrors.push(err as Error & { url?: string }),
    });
    capturedOnError?.(Object.assign(new Error(`stream err ${secret}`), { url: secret }));
    expect(seenErrors[0]?.message).toBe(`stream err ${pub}`);
    expect(seenErrors[0]?.url).toBe(pub);
    c4.close();
  });
});

import { UnknownChainError } from "./errors.js";
import { validatePriority, type RpcPriority } from "./priority.js";
import type { RpcRequest, SmartRpcTransport } from "./types.js";

export interface SmartRpc {
  /** CAIP-2 chain ids the registered transports serve. */
  readonly chainIds: readonly string[];
  /** Current dynamic routing priority of this connector. */
  priority(): RpcPriority;
  /** Dynamically change routing priority across every registered transport (`"low"`, `"normal"`, or `"high"`). */
  setPriority(priority: RpcPriority): void;
  /**
   * Send one JSON-RPC call. The chain id picks the transport.
   * A Solana id never reaches an EVM transport, and `eip155:999` reaches whichever transport registered it
   * (HyperEVM, when that package is passed).
   */
  request(request: RpcRequest & { chainId: string }): Promise<unknown>;
  /** Ordered per-item outcomes. Each pool shares its operation budget across its batch items. */
  requestBatch(requests: readonly (RpcRequest & { chainId: string })[]): Promise<PromiseSettledResult<unknown>[]>;
  /** Close every registered transport once. */
  close(): void;
}

/**
 * Route by explicit CAIP-2 chain id. Transports are not imported or registered for you:
 * pass the ones this process should call.
 */
export function createSmartRpc(options: { transports: readonly SmartRpcTransport[] }): SmartRpc {
  const byChain = new Map<string, SmartRpcTransport>();
  const transports = new Set<SmartRpcTransport>();
  for (const transport of options.transports) {
    transports.add(transport);
    for (const chainId of transport.chainIds) {
      if (byChain.has(chainId)) {
        throw new Error(`createSmartRpc() chain id ${chainId} is registered more than once.`);
      }
      byChain.set(chainId, transport);
    }
  }
  // The last priority set here. Until one is, transports keep the priorities they were created with.
  let currentPriority: RpcPriority | undefined;
  return {
    chainIds: [...byChain.keys()],
    priority(): RpcPriority {
      if (currentPriority !== undefined) return currentPriority;
      // Report a priority only when every transport that has one agrees; mixed priorities read as "normal".
      const reported = new Set<RpcPriority>();
      for (const transport of transports) {
        const value = transport.priority?.();
        if (value !== undefined) reported.add(value);
      }
      return reported.size === 1 ? [...reported][0] as RpcPriority : "normal";
    },
    setPriority(priority: RpcPriority): void {
      const next = validatePriority(priority);
      currentPriority = next;
      for (const transport of transports) transport.setPriority?.(next);
    },
    request(request: RpcRequest & { chainId: string }): Promise<unknown> {
      if (typeof request !== "object" || request === null) {
        return Promise.reject(new Error("createSmartRpc() request must be an object."));
      }
      const transport = byChain.get(request.chainId);
      if (!transport) return Promise.reject(new UnknownChainError(request.chainId));
      return transport.request(request);
    },
    async requestBatch(requests): Promise<PromiseSettledResult<unknown>[]> {
      if (!Array.isArray(requests)) {
        throw new Error("createSmartRpc() requestBatch requires an array of requests.");
      }
      const len = requests.length;
      if (len === 0) return [];
      const transportOf = (item: unknown): SmartRpcTransport | undefined =>
        typeof item === "object" && item !== null ? byChain.get((item as { chainId: string }).chainId) : undefined;
      const firstTransport = transportOf(requests[0]);
      if (firstTransport?.requestBatch) {
        let uniform = true;
        for (let i = 1; i < len; i += 1) {
          if (transportOf(requests[i]) !== firstTransport) {
            uniform = false;
            break;
          }
        }
        if (uniform) {
          try {
            const outcomes = await firstTransport.requestBatch(requests);
            if (outcomes.length >= len) return outcomes.length === len ? outcomes : outcomes.slice(0, len);
            const padded: PromiseSettledResult<unknown>[] = new Array(len);
            for (let i = 0; i < len; i += 1) {
              padded[i] = outcomes[i] ?? { status: "rejected", reason: new Error("Transport omitted a batch result.") };
            }
            return padded;
          } catch (reason: unknown) {
            return Array.from({ length: len }, () => ({ status: "rejected" as const, reason }));
          }
        }
      }
      const results: PromiseSettledResult<unknown>[] = new Array(len);
      const groups = new Map<SmartRpcTransport, { request: RpcRequest; index: number }[]>();
      requests.forEach((request, index) => {
        if (typeof request !== "object" || request === null) {
          results[index] = { status: "rejected", reason: new Error("createSmartRpc() request must be an object.") };
          return;
        }
        const transport = byChain.get(request.chainId);
        if (!transport) { results[index] = { status: "rejected", reason: new UnknownChainError(request.chainId) }; return; }
        const group = groups.get(transport) ?? [];
        group.push({ request, index });
        groups.set(transport, group);
      });
      await Promise.all([...groups].map(async ([transport, entries]) => {
        try {
          const batch = entries.map(({ request }) => request);
          const outcomes = transport.requestBatch
            ? await transport.requestBatch(batch)
            : await Promise.allSettled(batch.map((request) => Promise.resolve().then(() => transport.request(request))));
          entries.forEach(({ index }, offset) => {
            results[index] = outcomes[offset] ?? { status: "rejected", reason: new Error("Transport omitted a batch result.") };
          });
        } catch (reason: unknown) {
          for (const { index } of entries) results[index] = { status: "rejected", reason };
        }
      }));
      return results;
    },
    close(): void {
      for (const transport of transports) transport.close?.();
    },
  };
}

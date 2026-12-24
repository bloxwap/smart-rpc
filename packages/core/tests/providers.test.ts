import { describe, expect, test } from "vitest";

import {
  BUILTIN_PROVIDERS,
  createProviders,
  DEFAULT_KEYED_WEIGHT,
  DEFAULT_KEYED_WEIGHTING,
  type ProviderDefinition,
} from "../src/index.js";

describe("createProviders", () => {
  test("returns an empty multi-chain bundle by default and ignores undefined or blank keys", () => {
    const empty = createProviders({ alchemy: undefined, drpc: "   ", dwellir: "" });
    expect(empty.includePublicDefaults).toBe(true);
    expect(empty.configuredProviders).toEqual([]);
    expect(empty.supports("eip155:999")).toBe(false);
    expect(empty.endpointsFor("eip155:999")).toEqual([]);
  });

  test("expands built-in multi-chain keys across EVM and Solana chains with redacted public URLs", () => {
    const providers = createProviders({
      alchemy: "alc-secret-1",
      drpc: "drpc-secret-2",
      dwellir: "dw-secret-3",
      thirdweb: "tw-client-4",
      onfinality: "onf-secret-5",
    });

    expect(BUILTIN_PROVIDERS.map((p) => p.name)).toEqual(["alchemy", "drpc", "dwellir", "thirdweb", "onfinality", "trongrid"]);
    expect(providers.configuredProviders).toEqual(["alchemy", "drpc", "dwellir", "thirdweb", "onfinality"]);
    expect(providers.supports("eip155:999")).toBe(true);
    expect(providers.supports("solana:mainnet")).toBe(true);
    expect(providers.supports("solana:testnet")).toBe(false);

    const hyperevm = providers.endpointsFor("eip155:999");
    expect(hyperevm.map((e) => e.id)).toEqual([
      "alchemy:eip155:999",
      "drpc:eip155:999",
      "dwellir:eip155:999",
      "thirdweb:eip155:999",
      "onfinality:eip155:999",
    ]);
    for (const endpoint of hyperevm) {
      expect(endpoint.weight).toBe(DEFAULT_KEYED_WEIGHT);
      expect(endpoint.weighting).toBe(DEFAULT_KEYED_WEIGHTING);
      expect(endpoint.publicUrl).not.toContain("secret");
      expect(endpoint.publicUrl).not.toContain("tw-client-4");
    }
    expect(hyperevm[0]?.url).toBe("https://hyperliquid-mainnet.g.alchemy.com/v2/alc-secret-1");
    expect(hyperevm[0]?.publicUrl).toBe("https://hyperliquid-mainnet.g.alchemy.com/v2/[redacted]");
    expect(hyperevm[1]?.url).toBe("https://lb.drpc.org/ogrpc?network=hyperliquid&dkey=drpc-secret-2");
    expect(hyperevm[1]?.publicUrl).toBe("https://lb.drpc.org/ogrpc?network=hyperliquid");
    expect(hyperevm[1]?.unsupportedMethods).toContain("eth_bigBlockGasPrice");
    expect(hyperevm[2]?.url).toBe("https://api-hyperliquid-mainnet-evm.n.dwellir.com/dw-secret-3");
    expect(hyperevm[3]?.url).toBe("https://999.rpc.thirdweb.com/tw-client-4");
    expect(hyperevm[4]?.url).toBe("https://hyperliquid.api.onfinality.io/evm?apikey=onf-secret-5");
    expect(hyperevm[4]?.publicUrl).toBe("https://hyperliquid.api.onfinality.io/evm");

    // EVM non-HyperEVM chain keeps dRPC filter exclusions without HyperEVM extension exclusions.
    const ethDrpc = providers.endpointsFor("eip155:1").find((e) => e.provider === "drpc");
    expect(ethDrpc?.unsupportedMethods).toContain("eth_newFilter");
    expect(ethDrpc?.unsupportedMethods).not.toContain("eth_bigBlockGasPrice");

    // Solana resolves only Solana-capable built-ins (alchemy, drpc, dwellir) with no EVM filter exclusions.
    const sol = providers.endpointsFor("solana:mainnet");
    expect(sol.map((e) => e.provider)).toEqual(["alchemy", "drpc", "dwellir"]);
    expect(sol.find((e) => e.provider === "drpc")?.unsupportedMethods).toBeUndefined();

    // Unsupported chain returns empty cleanly for non-thirdweb providers; unknown non-EVM returns empty.
    expect(providers.endpointsFor("eip155:999999").map((e) => e.provider)).toEqual(["thirdweb"]);
    expect(providers.endpointsFor("cosmos:cosmoshub-4")).toEqual([]);
  });

  test("orders endpoints by descending weight and applies per-provider overrides, chain allowlists, and shared budgets", () => {
    const providers = createProviders({
      weight: 2,
      weighting: "fixed",
      includePublicDefaults: false,
      alchemy: {
        key: "alc-key",
        weight: 2,
        weighting: "prior",
        rps: 10,
        headers: { "x-app": "bloxwap" },
        providerBudget: { rps: 15, burst: 25 },
      },
      dwellir: {
        key: "dw-key",
        weight: 4,
        rps: 18,
        burst: 24,
        chains: ["eip155:999"],
      },
      custom: {
        "eip155:999": [
          {
            url: "https://hl.chainstack.example/secret-token-123",
            label: "chainstack:999",
            weight: 3,
            rps: 20,
            burst: 25,
          },
          {
            url: "https://backup.example/path?key=abc",
            publicUrl: "https://backup.example/[redacted]",
            weight: 2,
            weighting: "prior",
          },
        ],
        "eip155:1": [],
      },
    });

    expect(providers.includePublicDefaults).toBe(false);
    expect(providers.configuredProviders).toEqual(["alchemy", "dwellir", "custom"]);

    const hyperevm = providers.endpointsFor("eip155:999");
    expect(hyperevm.map((e) => [e.id, e.weight, e.weighting])).toEqual([
      ["dwellir:eip155:999", 4, "fixed"],
      ["chainstack:999", 3, "fixed"],
      ["alchemy:eip155:999", 2, "prior"],
      ["custom:eip155:999:2", 2, "prior"],
    ]);
    expect(hyperevm[1]?.publicUrl).toBe("https://hl.chainstack.example");
    expect(hyperevm[2]?.providerGroup).toBe("provider:alchemy");
    expect(hyperevm[2]?.providerBudget).toEqual({ rps: 15, burst: 25 });
    expect(hyperevm[2]?.burst).toBeUndefined();
    expect(hyperevm[2]?.headers).toEqual({ "x-app": "bloxwap" });
    expect(hyperevm[3]?.publicUrl).toBe("https://backup.example/[redacted]");

    // Dwellir was restricted via chains allowlist to eip155:999, so Ethereum gets only Alchemy.
    expect(providers.endpointsFor("eip155:1").map((e) => e.provider)).toEqual(["alchemy"]);

    // TronGrid expands across mainnet, shasta, and nile with TRON-PRO-API-KEY header and merges custom headers.
    const tronProviders = createProviders({
      trongrid: { key: "tg-secret", headers: { "x-extra": "1" } },
      alchemy: "alc-tron",
      dwellir: "dw-tron",
      drpc: "drpc-tron",
    });
    expect(tronProviders.endpointsFor("tron:mainnet").find((e) => e.provider === "trongrid")).toMatchObject({
      url: "https://api.trongrid.io",
      publicUrl: "https://api.trongrid.io",
      headers: { "TRON-PRO-API-KEY": "tg-secret", "x-extra": "1" },
    });
    expect(tronProviders.endpointsFor("tron:shasta").map((e) => e.provider)).toEqual(["drpc", "trongrid"]);
    expect(tronProviders.endpointsFor("tron:nile").map((e) => e.provider)).toEqual(["drpc", "trongrid"]);
    expect(tronProviders.endpointsFor("eip155:1").some((e) => e.provider === "trongrid")).toBe(false);
  });

  test("supports registering additional custom multi-chain provider definitions", () => {
    const quicknode: ProviderDefinition = {
      name: "solidrpc",
      defaultWeight: 3.5,
      defaultRps: 25,
      defaultBurst: 40,
      resolve(chainId, key) {
        if (chainId !== "eip155:999") return undefined;
        return {
          url: `https://rpc.solidrpc.io/${key}/evm/999`,
          publicUrl: "https://rpc.solidrpc.io/[redacted]/evm/999",
        };
      },
    };
    const providers = createProviders({
      definitions: [quicknode],
      keys: { solidrpc: "solid-key-99", alchemy: undefined },
    });
    expect(providers.configuredProviders).toEqual(["solidrpc"]);
    expect(providers.endpointsFor("eip155:999")).toEqual([
      expect.objectContaining({
        provider: "solidrpc",
        id: "solidrpc:eip155:999",
        url: "https://rpc.solidrpc.io/solid-key-99/evm/999",
        publicUrl: "https://rpc.solidrpc.io/[redacted]/evm/999",
        weight: 3.5,
        weighting: "fixed",
        rps: 25,
        burst: 40,
      }),
    ]);
    expect(providers.endpointsFor("eip155:1")).toEqual([]);
  });

  test("validates provider definitions, keys, weights, weighting modes, and custom URLs", () => {
    expect(() => createProviders({ weight: 0 })).toThrow(/weight/);
    expect(() => createProviders({ weighting: "bad" as "fixed" })).toThrow(/weighting/);
    expect(() => createProviders({ alchemy: { key: "k", weight: -1 } })).toThrow(/alchemy\.weight/);
    expect(() => createProviders({ alchemy: { key: "k", weighting: "bad" as "fixed" } })).toThrow(/alchemy\.weighting/);
    expect(() => createProviders({ alchemy: " padded " })).toThrow(/whitespace/);
    expect(() => createProviders({ keys: { nope: "k" } })).toThrow(/unknown provider "nope"/);
    expect(() => createProviders({ definitions: [{ name: " ", resolve: () => undefined }] })).toThrow(/must not be empty/);
    expect(() => createProviders({
      definitions: [
        { name: "dup", resolve: () => undefined },
        { name: "dup", resolve: () => undefined },
      ],
    })).toThrow(/duplicate definition "dup"/);
    expect(() => createProviders({ custom: { "eip155:999": [{ url: "not-a-url" }] } })).toThrow(/valid URL/);
    expect(() => createProviders({ custom: { "eip155:999": [{ url: "https://a.example", weight: Number.NaN }] } })).toThrow(/weight/);
    expect(() => createProviders({ custom: { "eip155:999": [{ url: "https://a.example", weighting: "bad" as "fixed" }] } })).toThrow(/weighting/);
    expect(() => createProviders({ scope: ["invalid" as "state"] })).toThrow(/unknown request category/);
    expect(() => createProviders({ alchemy: { key: "k", scope: ["invalid" as "state"] } })).toThrow(/unknown request category/);
    expect(() => createProviders({ custom: { "eip155:999": [{ url: "https://a.example", scope: ["invalid" as "state"] }] } })).toThrow(/unknown request category/);
  });

  test("applies bundle-wide and per-provider request scopes", () => {
    const providers = createProviders({
      scope: ["state", "writes"],
      alchemy: "alc-key",
      dwellir: { key: "dw-key", scope: ["state", "gas"] },
      custom: {
        "eip155:999": [
          { url: "https://a.example/k" },
          { url: "https://b.example/k", scope: ["logs"] },
        ],
      },
    });
    const endpoints = providers.endpointsFor("eip155:999");
    expect(endpoints.find((e) => e.provider === "alchemy")?.scope).toEqual(["state", "writes"]);
    expect(endpoints.find((e) => e.provider === "dwellir")?.scope).toEqual(["state", "gas"]);
    expect(endpoints.find((e) => e.id === "custom:eip155:999:1")?.scope).toEqual(["state", "writes"]);
    expect(endpoints.find((e) => e.id === "custom:eip155:999:2")?.scope).toEqual(["logs"]);
  });

  test("expands keyed providers across Unichain, World Chain, Linea, Tempo, Sonic, Berachain, Scroll, Elysium, zkSync Era, and MegaETH", () => {
    const providers = createProviders({
      alchemy: "alc-k",
      drpc: "drpc-k",
      dwellir: "dw-k",
      thirdweb: "tw-k",
      onfinality: "onf-k",
    });

    const cases: readonly { chainId: string; alchemy: string; drpc: string; dwellir: string; onfinality?: string }[] = [
      { chainId: "eip155:130", alchemy: "unichain-mainnet", drpc: "unichain", dwellir: "unichain-mainnet", onfinality: "https://unichain.api.onfinality.io/rpc" },
      { chainId: "eip155:480", alchemy: "worldchain-mainnet", drpc: "worldchain", dwellir: "worldchain-mainnet" },
      { chainId: "eip155:59144", alchemy: "linea-mainnet", drpc: "linea", dwellir: "linea-mainnet-archive" },
      { chainId: "eip155:4217", alchemy: "tempo-mainnet", drpc: "tempo", dwellir: "tempo-mainnet" },
      { chainId: "eip155:146", alchemy: "sonic-mainnet", drpc: "sonic", dwellir: "sonic-mainnet-archive", onfinality: "https://sonic.api.onfinality.io/rpc" },
      { chainId: "eip155:80094", alchemy: "berachain-mainnet", drpc: "berachain", dwellir: "berachain-mainnet" },
      { chainId: "eip155:534352", alchemy: "scroll-mainnet", drpc: "scroll", dwellir: "scroll-mainnet", onfinality: "https://scroll.api.onfinality.io/rpc" },
      { chainId: "eip155:99901", alchemy: "elysium-mainnet", drpc: "elysium", dwellir: "elysium-mainnet-archive" },
      { chainId: "eip155:324", alchemy: "zksync-mainnet", drpc: "zksync", dwellir: "zksync-era-mainnet-full", onfinality: "https://zksync.api.onfinality.io/rpc" },
      { chainId: "eip155:4326", alchemy: "megaeth-mainnet", drpc: "megaeth", dwellir: "megaeth-mainnet" },
    ];

    for (const c of cases) {
      const resolved = providers.endpointsFor(c.chainId);
      expect(resolved.find((e) => e.provider === "alchemy")?.url).toBe(`https://${c.alchemy}.g.alchemy.com/v2/alc-k`);
      expect(resolved.find((e) => e.provider === "drpc")?.url).toBe(`https://lb.drpc.org/ogrpc?network=${c.drpc}&dkey=drpc-k`);
      expect(resolved.find((e) => e.provider === "dwellir")?.url).toBe(`https://api-${c.dwellir}.n.dwellir.com/dw-k`);
      expect(resolved.find((e) => e.provider === "thirdweb")?.url).toBe(`https://${c.chainId.split(":")[1]}.rpc.thirdweb.com/tw-k`);
      if (c.onfinality) {
        expect(resolved.find((e) => e.provider === "onfinality")?.url).toBe(`${c.onfinality}?apikey=onf-k`);
      } else {
        expect(resolved.find((e) => e.provider === "onfinality")).toBeUndefined();
      }
    }
  });

  test("expands keyed providers across Tier 2b/2c EVM chains and Bitcoin, TON, and XRPL", () => {
    const providers = createProviders({
      alchemy: "alc-k",
      drpc: "drpc-k",
      dwellir: "dw-k",
      onfinality: "onf-k",
    });

    expect(providers.endpointsFor("eip155:1868").map((e) => e.provider)).toEqual(["alchemy", "drpc"]);
    expect(providers.endpointsFor("eip155:25").map((e) => e.provider)).toEqual(["alchemy", "drpc", "dwellir"]);
    expect(providers.endpointsFor("eip155:1088").map((e) => e.provider)).toEqual(["alchemy", "drpc", "onfinality"]);
    expect(providers.endpointsFor("eip155:169").map((e) => e.provider)).toEqual(["drpc", "dwellir"]);
    expect(providers.endpointsFor("eip155:747").map((e) => e.provider)).toEqual(["alchemy"]);
    expect(providers.endpointsFor("eip155:7777777").map((e) => e.provider)).toEqual(["alchemy", "drpc", "dwellir"]);

    expect(providers.endpointsFor("bitcoin:mainnet").map((e) => e.provider)).toEqual(["alchemy", "drpc", "dwellir"]);
    expect(providers.endpointsFor("bip122:000000000019d6689c085ae165831e93").map((e) => e.provider)).toEqual(["alchemy", "drpc", "dwellir"]);
    expect(providers.endpointsFor("bitcoin:testnet").map((e) => e.provider)).toEqual(["drpc"]);
    expect(providers.endpointsFor("ton:mainnet").map((e) => e.provider)).toEqual(["alchemy", "drpc"]);
    expect(providers.endpointsFor("ton:testnet").map((e) => e.provider)).toEqual(["drpc"]);
    expect(providers.endpointsFor("xrpl:0").map((e) => e.provider)).toEqual(["drpc"]);
    expect(providers.endpointsFor("xrpl:mainnet").map((e) => e.provider)).toEqual(["drpc"]);
  });

  test("ignores Object.prototype keys in chain lookup and rejects lone surrogates or non-string keys upfront", () => {
    const providers = createProviders({
      alchemy: "key",
      drpc: "key",
      dwellir: "key",
      onfinality: "key",
      trongrid: "key",
    });
    for (const key of ["__proto__", "toString", "constructor", "valueOf"]) {
      expect(providers.endpointsFor(key)).toEqual([]);
      expect(providers.supports(key)).toBe(false);
    }

    expect(() => createProviders({ alchemy: "key\uD800bad" })).toThrow(/lone surrogates/);
    expect(() => createProviders({ alchemy: null as unknown as string })).toThrow(/must be a string/);
    expect(() => createProviders({ alchemy: { key: 123 as unknown as string } })).toThrow(/must be a string/);
  });
});

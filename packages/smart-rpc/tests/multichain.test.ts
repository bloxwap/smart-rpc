import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { describe, expect, test } from "vitest";

import { createSmartRpc, type RpcPool } from "../src/index.js";

const chains = [
  ["ethereum", 1], ["bsc", 56], ["polygon", 137], ["base", 8453],
  ["arbitrum", 42161], ["monad", 143], ["xlayer", 196], ["robinhood", 4663],
  ["hyperevm", 999], ["plasma", 9745], ["ink", 57073], ["optimism", 10],
  ["opbnb", 204], ["arc", 5042], ["etherlink", 42793], ["avalanche", 43114],
  ["celo", 42220], ["gnosis", 100], ["mantle", 5000], ["flare", 14],
  ["unichain", 130], ["worldchain", 480], ["linea", 59144], ["tempo", 4217],
  ["sonic", 146], ["berachain", 80094], ["scroll", 534352], ["elysium", 99901],
  ["zksync", 324], ["megaeth", 4326],
] as const;

const directory = fileURLToPath(new URL("../", import.meta.url));
const factory = async (name: string): Promise<(options: Record<string, unknown>) => RpcPool> => {
  const module = await import(new URL(`../dist/${name}.js`, import.meta.url).href);
  expect(typeof module[name]).toBe("function");
  return module[name];
};

const canaries: Readonly<Record<string, string>> = {
  ethereum: "ethereum-rpc.publicnode.com",
  hyperevm: "rpc.hyperliquid.xyz",
  bsc: "bsc-dataseed",
  polygon: "polygon-bor-rpc.publicnode.com",
  base: "mainnet.base.org",
  arbitrum: "arb1.arbitrum.io",
  monad: "rpc.monad.xyz",
  xlayer: "xlayerrpc.okx.com",
  robinhood: "rpc.mainnet.chain.robinhood.com",
  plasma: "rpc.plasma.to",
  ink: "rpc-gel.inkonchain.com",
  optimism: "mainnet.optimism.io",
  opbnb: "opbnb-mainnet-rpc.bnbchain.org",
  arc: "rpc.mainnet.arc.io",
  etherlink: "node.mainnet.etherlink.com",
  avalanche: "api.avax.network",
  celo: "forno.celo.org",
  gnosis: "rpc.gnosischain.com",
  mantle: "rpc.mantle.xyz",
  flare: "flare-api.flare.network",
  unichain: "mainnet.unichain.org",
  worldchain: "worldchain-mainnet.g.alchemy.com",
  linea: "rpc.linea.build",
  tempo: "rpc.tempo.xyz",
  sonic: "rpc.soniclabs.com",
  berachain: "rpc.berachain.com",
  scroll: "rpc.scroll.io",
  elysium: "rpc.elysium.kinetiq.xyz",
  zksync: "mainnet.era.zksync.io",
  megaeth: "mainnet.megaeth.com",
};

const nonEvmCanaries: Readonly<Record<string, string>> = {
  solana: "api.mainnet.solana.com",
  tron: "tron-rpc.publicnode.com",
};

const pureConstantCases = [
  ["unichain", "UNICHAIN_CHAIN_ID"],
  ["worldchain", "WORLDCHAIN_CHAIN_ID"],
  ["linea", "LINEA_CHAIN_ID"],
  ["tempo", "TEMPO_CHAIN_ID"],
  ["sonic", "SONIC_CHAIN_ID"],
  ["berachain", "BERACHAIN_CHAIN_ID"],
  ["scroll", "SCROLL_CHAIN_ID"],
  ["elysium", "ELYSIUM_CHAIN_ID"],
  ["zksync", "ZKSYNC_CHAIN_ID"],
  ["megaeth", "MEGAETH_CHAIN_ID"],
] as const;

describe("all published EVM transports", () => {
  test("routes thirty registered chains without leaking a call to another chain", async () => {
    const calls: string[] = [];
    const transports = await Promise.all(chains.map(async ([name, chainId]) => {
      const create = await factory(name);
      return create({
        chainId,
        endpoints: [`https://${name}.example/rpc`],
        headLag: false, race: false, cache: false,
        fetchFn: async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
          expect(url.hostname).toBe(`${name}.example`);
          const body = JSON.parse(String(init?.body)) as { id: number; method: string };
          calls.push(`${name}:${body.method}`);
          return new Response(JSON.stringify({
            jsonrpc: "2.0", id: body.id,
            result: `0x${chainId.toString(16)}`,
          }), { headers: { "content-type": "application/json" } });
        },
      });
    }));
    const rpc = createSmartRpc({ transports });
    try {
      for (const [name, chainId] of chains) {
        expect(await rpc.request({ chainId: `eip155:${chainId}`, method: "eth_blockNumber" }))
          .toBe(`0x${chainId.toString(16)}`);
        expect(calls.filter((call) => call === `${name}:eth_blockNumber`)).toHaveLength(1);
        expect(calls.filter((call) => call === `${name}:eth_chainId`)).toHaveLength(1);
      }
      expect(rpc.chainIds).toHaveLength(chains.length);
      await expect(rpc.request({ chainId: "eip155:123456789", method: "eth_blockNumber" })).rejects.toThrow();
      expect(calls).toHaveLength(chains.length * 2);
    } finally {
      rpc.close();
    }
  });

  test("every subpath is exported with bundled declarations and no private package dependency", () => {
    const manifest = JSON.parse(readFileSync(`${directory}/package.json`, "utf8"));
    for (const [name] of chains) {
      expect(manifest.exports[`./${name}`]).toEqual({ types: `./dist/${name}.d.ts`, import: `./dist/${name}.js` });
      expect(readFileSync(`${directory}/dist/${name}.d.ts`, "utf8")).not.toMatch(/from ["']@smart-rpc\//);
    }
    for (const file of readdirSync(`${directory}/dist`).filter((name) => name.endsWith(".d.ts"))) {
      expect(readFileSync(`${directory}/dist/${file}`, "utf8")).not.toMatch(/(?:from\s*|import\s*\(?\s*)["']@smart-rpc\//);
    }
    expect(manifest.sideEffects).toBe(false);
    expect(Object.keys(manifest.dependencies)).toEqual(["viem"]);
  });

  test.concurrent.each(chains)("bundling %s excludes unrelated transport factories, RPC registries, and keyed providers", async (name) => {
    const result = await build({
      stdin: { contents: `export { ${name} } from "./dist/${name}.js";`, resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/@smart-rpc\//);
    for (const [other] of chains) {
      if (other !== name && other !== "ethereum") expect(output).not.toMatch(new RegExp(`function ${other}\\(`));
      if (other !== name) expect(output).not.toContain(canaries[other]!);
    }
    expect(output).not.toMatch(/function solana\(/);
    expect(output).not.toMatch(/function tron\(/);
    expect(output).not.toContain(nonEvmCanaries.solana!);
    expect(output).not.toContain(nonEvmCanaries.tron!);
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("n.dwellir.com");
  });

  test.concurrent.each(["solana", "tron"] as const)("bundling %s excludes all EVM transports, viem, keyed providers, and sibling non-EVM chains", async (name) => {
    const result = await build({
      stdin: { contents: `export { ${name} } from "./dist/${name}.js";`, resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/@smart-rpc\//);
    expect(output).not.toMatch(/from ["']viem/);
    for (const [evm] of chains) {
      expect(output).not.toMatch(new RegExp(`function ${evm}\\(`));
      expect(output).not.toContain(canaries[evm]!);
    }
    const sibling = name === "solana" ? "tron" : "solana";
    expect(output).not.toMatch(new RegExp(`function ${sibling}\\(`));
    expect(output).not.toContain(nonEvmCanaries[sibling]!);
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("n.dwellir.com");
  });

  test.concurrent("bundling a selective multi-chain set includes only imported chains", async () => {
    const result = await build({
      stdin: {
        contents: [
          'export { createSmartRpc } from "./dist/index.js";',
          'export { base } from "./dist/base.js";',
          'export { unichain } from "./dist/unichain.js";',
        ].join("\n"),
        resolveDir: directory,
      },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).toContain(canaries.base!);
    expect(output).toContain(canaries.unichain!);
    for (const [other] of chains) {
      if (other !== "base" && other !== "unichain") {
        expect(output).not.toContain(canaries[other]!);
        if (other !== "ethereum") expect(output).not.toMatch(new RegExp(`function ${other}\\(`));
      }
    }
    expect(output).not.toContain(nonEvmCanaries.solana!);
    expect(output).not.toContain(nonEvmCanaries.tron!);
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("n.dwellir.com");
  });

  test.concurrent.each(pureConstantCases)("bundling %s constant %s drops the registry, pool, and viem", async (name, symbol) => {
    const result = await build({
      stdin: { contents: `export { ${symbol} } from "./dist/${name}.js";`, resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, minify: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output.length).toBeLessThan(200);
    expect(output).not.toContain(canaries[name]!);
    expect(output).not.toContain("viem");
  });

  test.concurrent("bundling only createSmartRpc from root excludes all transports, providers, and viem", async () => {
    const result = await build({
      stdin: { contents: 'export { createSmartRpc } from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/from ["']viem/);
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toMatch(/function solana\(/);
    expect(output).not.toMatch(/function tron\(/);
    for (const [name] of chains) expect(output).not.toMatch(new RegExp(`function ${name}\\(`));
  });

  test.concurrent("bundling only createProviders from root excludes all transports, public registries, and viem", async () => {
    const result = await build({
      stdin: { contents: 'export { createProviders } from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).toContain("g.alchemy.com/v2");
    expect(output).not.toMatch(/from ["']viem/);
    expect(output).not.toMatch(/function solana\(/);
    expect(output).not.toMatch(/function tron\(/);
    expect(output).not.toContain(nonEvmCanaries.solana!);
    expect(output).not.toContain(nonEvmCanaries.tron!);
    for (const [name] of chains) {
      expect(output).not.toMatch(new RegExp(`function ${name}\\(`));
      expect(output).not.toContain(canaries[name]!);
    }
  });

  test.concurrent("bundling the core root loads no transport or viem", async () => {
    const result = await build({
      stdin: { contents: 'export * from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/from ["']viem/);
    expect(output).not.toMatch(/function solana\(/);
    expect(output).not.toMatch(/function tron\(/);
    for (const [name] of chains) expect(output).not.toMatch(new RegExp(`function ${name}\\(`));
  });
});

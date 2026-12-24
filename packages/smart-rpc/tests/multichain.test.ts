import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { build, type BuildOptions } from "esbuild";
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
  ["soneium", 1868], ["katana", 747474], ["plume", 98866], ["cronos", 25],
  ["ronin", 2020], ["apechain", 33139], ["flow", 747], ["metis", 1088],
  ["morph", 2818], ["mode", 34443], ["somnia", 5031], ["stable", 988],
  ["bob", 60808], ["boba", 288], ["doma", 97477], ["gensyn", 685689],
  ["manta", 169], ["shape", 360], ["zora", 7777777], ["mythos", 42018],
  ["zircuit", 48900],
] as const;

const nonEvmChains = ["solana", "tron", "eclipse", "bitcoin", "ton", "xrpl"] as const;

const directory = fileURLToPath(new URL("../", import.meta.url));
function limiter(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((resolve) => queue.push(resolve));
    active += 1;
    try {
      return await task();
    } finally {
      active -= 1;
      queue.shift()?.();
    }
  };
}
const runImport = limiter(8);
const runBuild = limiter(4);
const bundle = (options: BuildOptions & { write: false }) => runBuild(() => build(options));
const factory = async (name: string): Promise<(options: Record<string, unknown>) => RpcPool> => {
  const module = await runImport(() => import(new URL(`../dist/${name}.js`, import.meta.url).href));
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
  soneium: "rpc.soneium.org",
  katana: "rpc.katana.network",
  plume: "rpc.plume.org",
  cronos: "evm.cronos.org",
  ronin: "api.roninchain.com",
  apechain: "rpc.apechain.com",
  flow: "mainnet.evm.nodes.onflow.org",
  metis: "andromeda.metis.io",
  morph: "rpc.morph.network",
  mode: "mainnet.mode.network",
  somnia: "api.infra.mainnet.somnia.network",
  stable: "rpc.stable.xyz",
  bob: "rpc.gobob.xyz",
  boba: "mainnet.boba.network",
  doma: "rpc.doma.xyz",
  gensyn: "rpc-gensyn-mainnet.t.conduit.xyz",
  manta: "pacific-rpc.manta.network",
  shape: "mainnet.shape.network",
  zora: "rpc.zora.energy",
  mythos: "mythos-mainnet.g.alchemy.com",
  zircuit: "mainnet.zircuit.com",
};

const nonEvmCanaries: Readonly<Record<string, string>> = {
  solana: "api.mainnet.solana.com",
  tron: "tron-rpc.publicnode.com",
  eclipse: "mainnetbeta-rpc.eclipse.xyz",
  bitcoin: "bitcoin-rpc.publicnode.com",
  ton: "toncenter.com/api/v2/jsonRPC",
  xrpl: "s1.ripple.com:51234",
};

const pureConstantCases = [
  ["ethereum", "ETHEREUM_MAINNET_CAIP"],
  ["bsc", "BSC_CHAIN_ID"],
  ["polygon", "POLYGON_CHAIN_ID"],
  ["base", "BASE_CHAIN_ID"],
  ["arbitrum", "ARBITRUM_CHAIN_ID"],
  ["monad", "MONAD_CHAIN_ID"],
  ["xlayer", "XLAYER_CHAIN_ID"],
  ["robinhood", "ROBINHOOD_CHAIN_ID"],
  ["hyperevm", "HYPEREVM_CHAIN_ID"],
  ["plasma", "PLASMA_CHAIN_ID"],
  ["ink", "INK_CHAIN_ID"],
  ["optimism", "OPTIMISM_CHAIN_ID"],
  ["opbnb", "OPBNB_CHAIN_ID"],
  ["arc", "ARC_CHAIN_ID"],
  ["etherlink", "ETHERLINK_CHAIN_ID"],
  ["avalanche", "AVALANCHE_CHAIN_ID"],
  ["celo", "CELO_CHAIN_ID"],
  ["gnosis", "GNOSIS_CHAIN_ID"],
  ["mantle", "MANTLE_CHAIN_ID"],
  ["flare", "FLARE_CHAIN_ID"],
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
  ["soneium", "SONEIUM_CHAIN_ID"],
  ["katana", "KATANA_CHAIN_ID"],
  ["plume", "PLUME_CHAIN_ID"],
  ["cronos", "CRONOS_CHAIN_ID"],
  ["ronin", "RONIN_CHAIN_ID"],
  ["apechain", "APECHAIN_CHAIN_ID"],
  ["flow", "FLOW_CHAIN_ID"],
  ["metis", "METIS_CHAIN_ID"],
  ["morph", "MORPH_CHAIN_ID"],
  ["mode", "MODE_CHAIN_ID"],
  ["somnia", "SOMNIA_CHAIN_ID"],
  ["stable", "STABLE_CHAIN_ID"],
  ["bob", "BOB_CHAIN_ID"],
  ["boba", "BOBA_CHAIN_ID"],
  ["doma", "DOMA_CHAIN_ID"],
  ["gensyn", "GENSYN_CHAIN_ID"],
  ["manta", "MANTA_CHAIN_ID"],
  ["shape", "SHAPE_CHAIN_ID"],
  ["zora", "ZORA_CHAIN_ID"],
  ["mythos", "MYTHOS_CHAIN_ID"],
  ["zircuit", "ZIRCUIT_CHAIN_ID"],
  ["solana", "SOLANA_MAINNET_CAIP"],
  ["tron", "TRON_MAINNET_CHAIN_ID"],
  ["eclipse", "ECLIPSE_MAINNET_CAIP"],
  ["bitcoin", "BITCOIN_MAINNET_CAIP"],
  ["ton", "TON_MAINNET_CAIP"],
  ["xrpl", "XRPL_MAINNET_CAIP"],
] as const;

describe("all published transports", () => {
  test("routes fifty-one registered EVM chains without leaking a call to another chain", async () => {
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
    for (const name of [...chains.map(([n]) => n), ...nonEvmChains]) {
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
    const result = await bundle({
      stdin: { contents: `export { ${name} } from "./dist/${name}.js";`, resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/@smart-rpc\//);
    for (const [other] of chains) {
      if (other !== name && other !== "ethereum") expect(output).not.toMatch(new RegExp(`function ${other}\\(`));
      if (other !== name) expect(output).not.toContain(canaries[other]!);
    }
    for (const nonEvm of nonEvmChains) {
      expect(output).not.toMatch(new RegExp(`function ${nonEvm}\\(`));
      expect(output).not.toContain(nonEvmCanaries[nonEvm]!);
    }
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("n.dwellir.com");
  });

  test.concurrent.each(nonEvmChains)("bundling %s excludes all EVM transports, viem, keyed providers, and sibling non-EVM chains", async (name) => {
    const result = await bundle({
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
    for (const sibling of nonEvmChains) {
      if (sibling === name) continue;
      expect(output).not.toMatch(new RegExp(`function ${sibling}\\(`));
      expect(output).not.toContain(nonEvmCanaries[sibling]!);
    }
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("n.dwellir.com");
  });

  test.concurrent("bundling a selective multi-chain set includes only imported chains", async () => {
    const result = await bundle({
      stdin: {
        contents: [
          'export { createSmartRpc } from "./dist/index.js";',
          'export { base } from "./dist/base.js";',
          'export { bitcoin } from "./dist/bitcoin.js";',
          'export { soneium } from "./dist/soneium.js";',
        ].join("\n"),
        resolveDir: directory,
      },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).toContain(canaries.base!);
    expect(output).toContain(canaries.soneium!);
    expect(output).toContain(nonEvmCanaries.bitcoin!);
    for (const [other] of chains) {
      if (other !== "base" && other !== "soneium") {
        expect(output).not.toContain(canaries[other]!);
        if (other !== "ethereum") expect(output).not.toMatch(new RegExp(`function ${other}\\(`));
      }
    }
    for (const nonEvm of nonEvmChains) {
      if (nonEvm !== "bitcoin") expect(output).not.toContain(nonEvmCanaries[nonEvm]!);
    }
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("n.dwellir.com");
  });

  test.concurrent.each(pureConstantCases)("bundling %s constant %s drops the registry, pool, and viem", async (name, symbol) => {
    const result = await bundle({
      stdin: { contents: `export { ${symbol} } from "./dist/${name}.js";`, resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, minify: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output.length).toBeLessThan(200);
    expect(output).not.toContain(canaries[name] ?? nonEvmCanaries[name]!);
    expect(output).not.toContain("viem");
  });

  test.concurrent("bundling only createSmartRpc from root excludes all transports, providers, and viem", async () => {
    const result = await bundle({
      stdin: { contents: 'export { createSmartRpc } from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/from ["']viem/);
    expect(output).not.toContain("g.alchemy.com/v2");
    expect(output).not.toContain("v8 ignore");
    for (const nonEvm of nonEvmChains) expect(output).not.toMatch(new RegExp(`function ${nonEvm}\\(`));
    for (const [name] of chains) expect(output).not.toMatch(new RegExp(`function ${name}\\(`));
  });

  test.concurrent("bundling a root scalar constant drops pool, providers, and coverage comments", async () => {
    const result = await bundle({
      stdin: { contents: 'export { DEFAULT_IDENTITY_REFRESH_MS } from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, minify: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output.length).toBeLessThan(200);
    expect(output).not.toContain("v8 ignore");
    expect(output).not.toContain("g.alchemy.com");
  });

  test.concurrent("bundling a transport factory drops unread registry provenance metadata", async () => {
    const result = await bundle({
      stdin: {
        contents: [
          'export { ethereum } from "./dist/ethereum.js";',
          'export { base } from "./dist/base.js";',
          'export { hyperevm } from "./dist/hyperevm.js";',
          'export { solana } from "./dist/solana.js";',
          'export { tron } from "./dist/tron.js";',
        ].join("\n"),
        resolveDir: directory,
      },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, minify: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toContain("sourceUrls");
    expect(output).not.toContain("reviewedAt");
    expect(output).not.toContain("chainlist.org");
    expect(output).not.toContain("v8 ignore");
  });

  test.concurrent("bundling only createProviders from root excludes all transports, public registries, and viem", async () => {
    const result = await bundle({
      stdin: { contents: 'export { createProviders } from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).toContain("g.alchemy.com/v2");
    expect(output).not.toMatch(/from ["']viem/);
    for (const nonEvm of nonEvmChains) {
      expect(output).not.toMatch(new RegExp(`function ${nonEvm}\\(`));
      expect(output).not.toContain(nonEvmCanaries[nonEvm]!);
    }
    for (const [name] of chains) {
      expect(output).not.toMatch(new RegExp(`function ${name}\\(`));
      expect(output).not.toContain(canaries[name]!);
    }
  });

  test.concurrent("bundling the core root loads no transport or viem", async () => {
    const result = await bundle({
      stdin: { contents: 'export * from "./dist/index.js";', resolveDir: directory },
      bundle: true, write: false, format: "esm", platform: "node", external: ["viem"], treeShaking: true, logLevel: "error",
    });
    const output = result.outputFiles[0]!.text;
    expect(output).not.toMatch(/from ["']viem/);
    for (const nonEvm of nonEvmChains) expect(output).not.toMatch(new RegExp(`function ${nonEvm}\\(`));
    for (const [name] of chains) expect(output).not.toMatch(new RegExp(`function ${name}\\(`));
  });
});

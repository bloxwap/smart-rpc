import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 10_000,
  },
  resolve: {
    alias: [
      { find: /^@smart-rpc\/core\/(.+)$/, replacement: `${new URL("../core/src/", import.meta.url).pathname}$1.ts` },
      { find: /^@smart-rpc\/core$/, replacement: new URL("../core/src/index.ts", import.meta.url).pathname },
      { find: /^@smart-rpc\/ethereum\/(.+)$/, replacement: `${new URL("../ethereum/src/", import.meta.url).pathname}$1.ts` },
      { find: /^@smart-rpc\/ethereum$/, replacement: new URL("../ethereum/src/index.ts", import.meta.url).pathname },
      { find: "@smart-rpc/hyperevm", replacement: new URL("../hyperevm/src/index.ts", import.meta.url).pathname },
      { find: "@smart-rpc/solana", replacement: new URL("../solana/src/index.ts", import.meta.url).pathname },
      { find: "@smart-rpc/tron", replacement: new URL("../tron/src/index.ts", import.meta.url).pathname },
    ],
  },
});

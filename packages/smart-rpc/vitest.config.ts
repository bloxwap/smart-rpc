import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 10_000,
  },
  resolve: {
    alias: {
      "@smart-rpc/core": new URL("../core/src/index.ts", import.meta.url).pathname,
      "@smart-rpc/ethereum": new URL("../ethereum/src/index.ts", import.meta.url).pathname,
      "@smart-rpc/hyperevm": new URL("../hyperevm/src/index.ts", import.meta.url).pathname,
      "@smart-rpc/solana": new URL("../solana/src/index.ts", import.meta.url).pathname,
      "@smart-rpc/tron": new URL("../tron/src/index.ts", import.meta.url).pathname,
    },
  },
});

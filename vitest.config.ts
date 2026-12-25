import { defineConfig } from "vitest/config";

const packagesDir = new URL("./packages/", import.meta.url).pathname;

const alias = [
  { find: /^@smart-rpc\/([^/]+)\/(.+)$/, replacement: `${packagesDir}$1/src/$2.ts` },
  { find: /^@smart-rpc\/([^/]+)$/, replacement: `${packagesDir}$1/src/index.ts` },
];

/**
 * Only files that mutate module mocks (`vi.mock`/`vi.doMock`/`vi.resetModules`)
 * or stub process globals (`vi.stubGlobal`) run with module isolation enabled.
 */
const ISOLATED_TESTS = [
  "packages/ethereum/tests/viem.test.ts",
  "packages/ethereum/tests/coverage-viem.test.ts",
  "packages/ethereum/tests/coverage-perf.test.ts",
  "packages/ethereum/tests/errors.test.ts",
  "packages/ethereum/tests/ws-pool.test.ts",
  "packages/hyperevm/tests/coverage-registry-load.test.ts",
  "packages/hyperevm/tests/registry-probe.test.ts",
  "packages/core/tests/cache.test.ts",
  "packages/core/tests/pool-wins.test.ts",
  "packages/core/tests/coverage-log-index.test.ts",
  "packages/core/tests/coverage-coalesce.test.ts",
  "packages/core/tests/coverage-small-modules.test.ts",
  "packages/core/tests/coverage-pool-config.test.ts",
  "packages/core/tests/clock-consistency.test.ts",
  "packages/core/tests/coverage-warmstart.test.ts",
  "packages/core/tests/warmstart.test.ts",
  "packages/core/tests/activity.test.ts",
  "packages/core/tests/coverage-cache.test.ts",
];

/**
 * Workspace-wide 2-project Vitest config used by both `pnpm test` and `pnpm coverage`.
 * Collapsing 24 package projects into `shared` (non-isolated) + `isolated` eliminates
 * redundant Vite graph transforms while keeping 100% V8 coverage across all packages.
 */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias },
        test: {
          name: "shared",
          environment: "node",
          include: ["packages/*/tests/**/*.test.ts"],
          exclude: ISOLATED_TESTS,
          isolate: false,
          testTimeout: 30_000,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "isolated",
          environment: "node",
          include: ISOLATED_TESTS,
          isolate: true,
          testTimeout: 30_000,
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**/*.ts"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      reportOnFailure: true,
      thresholds: { statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});

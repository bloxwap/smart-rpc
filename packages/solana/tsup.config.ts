import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/svm.ts"],
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
  target: "es2022",
  external: ["@smart-rpc/core"],
});

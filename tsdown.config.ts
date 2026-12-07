import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    "playwright/index": "src/playwright/index.ts"
  },
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2022",
  platform: "neutral",
  outDir: "dist",
  deps: {
    neverBundle: ["@playwright/test"]
  }
});

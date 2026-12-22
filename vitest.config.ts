import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@malleabo/ai": fileURLToPath(new URL("./packages/ai/src/index.ts", import.meta.url)), "@malleabo/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
});

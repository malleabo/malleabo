import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string) => fileURLToPath(new URL(`./packages/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run on the source, without a build.
    alias: [
      { find: /^@malleabo\/(ai|core)$/, replacement: source("$1/src/index.ts") },
      { find: /^@malleabo\/ai\/server$/, replacement: source("ai/src/server.ts") },
      { find: /^@malleabo\/core\/(drag|http|node)$/, replacement: source("core/src/$1.ts") },
      { find: /^@malleabo\/react$/, replacement: source("react/src/index.tsx") },
    ],
  },
  esbuild: { jsx: "automatic" },
});

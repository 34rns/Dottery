import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@dottery/core/commands": fileURLToPath(
        new URL("./packages/core/src/commands/index.ts", import.meta.url),
      ),
      "@dottery/core/raster": fileURLToPath(
        new URL("./packages/core/src/raster/index.ts", import.meta.url),
      ),
      "@dottery/core/formats": fileURLToPath(
        new URL("./packages/core/src/formats/index.ts", import.meta.url),
      ),
      "@dottery/core": fileURLToPath(new URL("./packages/core/src/index.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.{ts,tsx}"],
  },
});

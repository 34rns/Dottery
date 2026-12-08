import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@dottery/core/helpers": fileURLToPath(
        new URL("./packages/core/src/helpers/index.ts", import.meta.url),
      ),
      "@dottery/core/vision": fileURLToPath(
        new URL("./packages/core/src/vision/index.ts", import.meta.url),
      ),
      "@dottery/daemon/client": fileURLToPath(
        new URL("./packages/daemon/src/client.ts", import.meta.url),
      ),
      "@dottery/daemon/protocol": fileURLToPath(
        new URL("./packages/daemon/src/protocol.ts", import.meta.url),
      ),
      "@dottery/daemon": fileURLToPath(new URL("./packages/daemon/src/index.ts", import.meta.url)),
      "@dottery/core/tilemap": fileURLToPath(
        new URL("./packages/core/src/tilemap/index.ts", import.meta.url),
      ),
      "@dottery/core/timeline": fileURLToPath(
        new URL("./packages/core/src/timeline/index.ts", import.meta.url),
      ),
      "@dottery/core/palette": fileURLToPath(
        new URL("./packages/core/src/palette/index.ts", import.meta.url),
      ),
      "@dottery/core/compositor": fileURLToPath(
        new URL("./packages/core/src/compositor/index.ts", import.meta.url),
      ),
      "@dottery/core/selection": fileURLToPath(
        new URL("./packages/core/src/selection/index.ts", import.meta.url),
      ),
      "@dottery/core/symmetry": fileURLToPath(
        new URL("./packages/core/src/symmetry/index.ts", import.meta.url),
      ),
      "@dottery/core/transform": fileURLToPath(
        new URL("./packages/core/src/transform/index.ts", import.meta.url),
      ),
      "@dottery/core/color": fileURLToPath(
        new URL("./packages/core/src/color/index.ts", import.meta.url),
      ),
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
    coverage: {
      provider: "v8",
      include: ["packages/core/src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/*.d.ts", "**/test-utils.ts"],
      reporter: ["text-summary", "html", "json-summary"],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 75 },
    },
  },
});

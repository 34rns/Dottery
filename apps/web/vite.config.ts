import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: { license: { fileName: "THIRD_PARTY_NOTICES.md" } },
  resolve: {
    alias: {
      "@dottery/daemon/protocol": fileURLToPath(
        new URL("../../packages/daemon/src/protocol.ts", import.meta.url),
      ),
      "@dottery/core/tilemap": fileURLToPath(
        new URL("../../packages/core/src/tilemap/index.ts", import.meta.url),
      ),
      "@dottery/core/timeline": fileURLToPath(
        new URL("../../packages/core/src/timeline/index.ts", import.meta.url),
      ),
      "@dottery/core/palette": fileURLToPath(
        new URL("../../packages/core/src/palette/index.ts", import.meta.url),
      ),
      "@dottery/core/compositor": fileURLToPath(
        new URL("../../packages/core/src/compositor/index.ts", import.meta.url),
      ),
      "@dottery/core/selection": fileURLToPath(
        new URL("../../packages/core/src/selection/index.ts", import.meta.url),
      ),
      "@dottery/core/symmetry": fileURLToPath(
        new URL("../../packages/core/src/symmetry/index.ts", import.meta.url),
      ),
      "@dottery/core/transform": fileURLToPath(
        new URL("../../packages/core/src/transform/index.ts", import.meta.url),
      ),
      "@dottery/core/color": fileURLToPath(
        new URL("../../packages/core/src/color/index.ts", import.meta.url),
      ),
      "@dottery/core/commands": fileURLToPath(
        new URL("../../packages/core/src/commands/index.ts", import.meta.url),
      ),
      "@dottery/core/raster": fileURLToPath(
        new URL("../../packages/core/src/raster/index.ts", import.meta.url),
      ),
      "@dottery/core/vision": fileURLToPath(
        new URL("../../packages/core/src/vision/index.ts", import.meta.url),
      ),
      "@dottery/core/formats": fileURLToPath(
        new URL("../../packages/core/src/formats/index.ts", import.meta.url),
      ),
      "@dottery/core": fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
});

import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@dottery/core/commands": fileURLToPath(
        new URL("../../packages/core/src/commands/index.ts", import.meta.url),
      ),
      "@dottery/core/raster": fileURLToPath(
        new URL("../../packages/core/src/raster/index.ts", import.meta.url),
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

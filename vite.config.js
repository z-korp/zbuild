import { defineConfig } from "vite";

export default defineConfig({
  optimizeDeps: { exclude: ["@tinypoly/gpu-renderer", "naga-wasm"] },
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
  },
});

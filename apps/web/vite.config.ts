import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte()],
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 700, // three.js fica num chunk próprio, carregado sob demanda
    rollupOptions: { output: { manualChunks: { three: ["three"] } } },
  },
  resolve: process.env.VITEST ? { conditions: ["browser"] } : undefined,
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/lib/**/*.ts", "src/viewer/layout.ts"],
      exclude: ["src/lib/calculo.worker.ts"],   // só roda em navegador real: coberto pelo E2E
      thresholds: { lines: 85, branches: 80, functions: 85, statements: 85 },
    },
  },
});

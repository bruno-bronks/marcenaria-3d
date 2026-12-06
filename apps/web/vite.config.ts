import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { paginasPublicas } from "./build/plugin-paginas.ts";

export default defineConfig({
  plugins: [svelte(), paginasPublicas()],
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 700, // three.js vai num chunk próprio pelo import() dinâmico da cena
    // Páginas públicas fora do editor (F3.4c): /cadastro (CSP própria, com Turnstile), as páginas legais geradas de docs/legal e a ajuda gerada de docs/ajuda.
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        cadastro: resolve(import.meta.dirname, "cadastro.html"),
        termos: resolve(import.meta.dirname, "termos.html"),
        privacidade: resolve(import.meta.dirname, "privacidade.html"),
        ajuda: resolve(import.meta.dirname, "ajuda.html"),   // modelo das páginas /ajuda e /ajuda/<tema> (F6.2)
      },
    },
  },
  resolve: process.env.VITEST ? { conditions: ["browser"] } : undefined,
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/lib/**/*.ts", "src/viewer/layout.ts", "build/markdown.ts", "build/legal.ts", "build/ajuda.ts"],
      exclude: ["src/lib/calculo.worker.ts", "src/lib/movel-na-foto-render.ts"],   // só rodam em navegador real (worker, WebGL): cobertos pelo E2E
      thresholds: { lines: 85, branches: 80, functions: 85, statements: 85 },
    },
  },
});

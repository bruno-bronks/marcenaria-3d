import { defineConfig } from "tsup";

// Empacota tudo (inclusive @esquadro/core e fastify) num único arquivo:
// a imagem distroless só precisa de dist/main.js, sem node_modules.
export default defineConfig({
  entry: ["src/main.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  bundle: true,
  noExternal: [/.*/],
  splitting: false,
  sourcemap: true,
  clean: true,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});

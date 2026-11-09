import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-postgres.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,   // um único Postgres compartilhado: arquivos em série, cada teste no seu tenant
  },
});

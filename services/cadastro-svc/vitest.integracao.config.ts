import { defineConfig } from "vitest/config";

// Integração real com Zitadel v4.20.0 + Postgres + Mailpit (Testcontainers). Só roda com ZITADEL_INTEGRACAO=1.
export default defineConfig({
  test: { include: ["test/**/*.integracao.test.ts"], testTimeout: 120_000, hookTimeout: 600_000 },
});

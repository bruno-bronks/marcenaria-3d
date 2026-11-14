import { defineConfig } from "vitest/config";

// Benchmark do corte (F4-plano §4.1): `pnpm --filter @esquadro/core bench`. Fora da suíte normal.
export default defineConfig({ test: { include: ["bench/**/*.test.ts"], testTimeout: 600_000 } });

// ADR-0006a: o estado é TS puro, independente de framework e de cena 3D.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = join(__dirname, "..", "src");
const arquivos = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? arquivos(join(d, f)) : [join(d, f)]));

describe("pureza do @esquadro/editor-estado", () => {
  for (const arq of arquivos(src)) {
    const bruto = readFileSync(arq, "utf8");
    it.skipIf(bruto.includes("stryMutAct_9fa48"))(arq.slice(src.length + 1), () => {
      const codigo = bruto.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      expect(codigo).not.toMatch(/from\s+["'](svelte|three)/);
      expect(codigo).not.toMatch(/\b(window|document|localStorage|indexedDB|Math\.random|Date\.now)\b/);
      for (const m of codigo.matchAll(/from\s+["']([^."'][^"']*)["']/g)) expect(m[1]).toBe("@esquadro/core");
    });
  }
});

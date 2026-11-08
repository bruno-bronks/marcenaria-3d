// ADR-0005: o core é puro — sem DOM, sem I/O, sem relógio, sem aleatoriedade, sem dependências.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import fc from "fast-check";
import { hashCanonico, jsonCanonico, sha256Hex } from "../src/index";

const src = join(__dirname, "..", "src");
const arquivos = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? arquivos(join(d, f)) : [join(d, f)]));

const proibidos: [RegExp, string][] = [
  [/\bMath\.random\b/, "Math.random"],
  [/\bDate\b/, "Date"],
  [/\b(window|document|localStorage|sessionStorage|navigator)\b/, "API de navegador"],
  [/\bfetch\s*\(/, "fetch"],
  [/\bprocess\./, "process"],
  [/from\s+["'](?!\.)/, "import de pacote externo"],
  [/\brequire\s*\(/, "require"],
];

describe("pureza do @esquadro/core", () => {
  for (const arq of arquivos(src)) {
    const bruto = readFileSync(arq, "utf8");
    // Durante o mutation testing o Stryker instrumenta o código (globalThis/process); a pureza
    // é verificada na execução normal da suíte, não sobre o código instrumentado.
    const instrumentado = bruto.includes("stryMutAct_9fa48");
    it.skipIf(instrumentado)(arq.slice(src.length + 1), () => {
      const codigo = bruto.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "");
      for (const [re, nome] of proibidos) expect(re.test(codigo), `${nome} em ${arq}`).toBe(false);
    });
  }
});

describe("hash canônico", () => {
  it("SHA-256 puro coincide com node:crypto", () => {
    fc.assert(fc.property(fc.string({ unit: "binary" }), (s) => {
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
    }), { numRuns: 300 });
  });

  it("JSON canônico independe da ordem das chaves", () => {
    expect(jsonCanonico({ b: 1, a: [3, { d: 1, c: 2 }] })).toBe('{"a":[3,{"c":2,"d":1}],"b":1}');
    expect(hashCanonico({ x: 1, y: 2 })).toBe(hashCanonico({ y: 2, x: 1 }));
  });
});

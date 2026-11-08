// Testes de caracterização (Fase F0): o core precisa reproduzir o protótipo esquadro.html.
// Golden files gerados por tools/caracterizacao/extrair.mjs — NÃO editar à mão.
import { describe, expect, it } from "vitest";
import projetos from "./caracterizacao/projetos.golden.json";
import furacao from "./caracterizacao/furacao.golden.json";
import precos from "./caracterizacao/precos.golden.json";
import padroes from "./caracterizacao/padroes.golden.json";
import {
  CATALOGO_BASE, CONFIG_PADRAO, TIPOS_MODULO, canecos, consolidar, gerarPecas, maxRectsBSSF, maxRectsBSSFLegado,
  precoChapa, validarPlano, type Projeto, type ResultadoProjeto,
} from "../src/index";

/** Mesmo formato de serialização usado pelo extrator sobre o computeAll do protótipo. */
function serializar(R: ResultadoProjeto) {
  return {
    parts: R.parts,
    hw: R.hw,
    hwLines: R.hwLines.map(({ ref, q, unit, cost }) => ({ ref, q, unit, cost })),
    lines: R.lines.map(({ item: _item, ...resto }) => resto),
    cut: R.cut.map((c) => ({
      mat: c.mat, t: c.t, area: c.area, wood: c.wood,
      sheets: c.resultado.sheets.map((s) => ({
        area: s.area,
        used: s.used.map((u) => ({ x: u.x, y: u.y, w: u.w, h: u.h, rot: u.rot, code: u.p.part.code })),
        free: s.free,
      })),
      over: c.resultado.over.map((p) => p.part.code),
    })),
    matCost: R.matCost, fitaCost: R.fitaCost, hwCost: R.hwCost, mo: R.mo, custo: R.custo,
    comMargem: R.comMargem, total: R.total, vista: R.vista,
    perMod: R.perMod.map(({ moduloId, value }) => ({ id: moduloId, value })),
    areaPecas: R.areaPecas, frontArea: R.frontArea,
  };
}

/** Remove chaves com valor undefined (o JSON do golden não as contém). */
const semUndefined = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("caracterização — padrões do protótipo", () => {
  it("TYPES, DEF_SETTINGS e CATALOG_BASE idênticos", () => {
    expect(semUndefined(TIPOS_MODULO)).toEqual(padroes.TYPES);
    expect(semUndefined(CONFIG_PADRAO)).toEqual(padroes.DEF_SETTINGS);
    expect(semUndefined(CATALOGO_BASE)).toEqual(padroes.CATALOG_BASE);
  });
});

describe("caracterização — hingeHoles → canecos", () => {
  it.each(furacao.map((c) => [c.L, c.left, c] as const))("L=%i left=%s", (_L, _left, c) => {
    expect(canecos(c.L, c.W, c.left)).toEqual(c.saida);
  });
});

describe("caracterização — chapaPreco → precoChapa", () => {
  it.each(precos.map((c) => [c.ref ?? "null", c.t, c] as const))("%s t=%i", (_r, _t, c) => {
    const item = c.ref ? CATALOGO_BASE.find((i) => i.ref === c.ref) ?? null : null;
    expect(precoChapa(item, c.t)).toBe(c.saida);
  });
});

describe("caracterização — buildParts → gerarPecas (por módulo)", () => {
  for (const caso of projetos) {
    it(caso.nome, () => {
      const esperadas = caso.saida.parts.map(({ code: _c, modName: _n, ...p }) => p);
      const obtidas = (caso.entrada as unknown as Projeto).modules.flatMap((m) => gerarPecas(m));
      expect(semUndefined(obtidas)).toEqual(esperadas);
    });
  }
});

describe("caracterização — computeAll → consolidar com a estratégia legada (bit a bit)", () => {
  for (const caso of projetos) {
    it(caso.nome, () => {
      const R = consolidar(caso.entrada as unknown as Projeto, { estrategia: maxRectsBSSFLegado });
      expect(semUndefined(serializar(R))).toEqual(caso.saida);
    });
  }
});

/** Violações do invariante de corte em todos os grupos de um resultado. */
const violacoes = (R: ResultadoProjeto) => {
  const S = R.config;
  return R.cut.flatMap((g) => {
    const pecas = [...g.resultado.sheets.flatMap((s) => s.used.map((u) => u.p)), ...g.resultado.over];
    return validarPlano(pecas, g.resultado, S.sheetL - 2 * S.trim, S.sheetW - 2 * S.trim, S.kerf);
  });
};

describe("correção do kerf entre peças (SPEC-002 R13) — achado da Fase F0", () => {
  const comBug = new Set(["Cozinha — exemplo", "aleatorio-03", "aleatorio-05", "aleatorio-08", "aleatorio-16"]);

  it("o protótipo viola Z11 exatamente nos projetos registrados", () => {
    const afetados = projetos
      .filter((c) => violacoes(consolidar(c.entrada as unknown as Projeto, { estrategia: maxRectsBSSFLegado })).length > 0)
      .map((c) => c.nome);
    expect(new Set(afetados)).toEqual(comBug);
  });

  for (const caso of projetos) {
    it(`${caso.nome}: estratégia corrigida sem violações${comBug.has(caso.nome) ? "" : " e idêntica ao protótipo"}`, () => {
      const R = consolidar(caso.entrada as unknown as Projeto, { estrategia: maxRectsBSSF });
      expect(violacoes(R)).toEqual([]);
      if (!comBug.has(caso.nome)) expect(semUndefined(serializar(R))).toEqual(caso.saida);
    });
  }
});

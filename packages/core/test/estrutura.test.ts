// SPEC-001 R20–R25 (RF-014): flecha de prateleira. Exemplos T-SPEC-001-20…23 e regras de apoio.
import { describe, expect, it } from "vitest";
import {
  CARGA_USO, CATALOGO_BASE, E_SUBSTRATO, K_DEF, USO_PADRAO, consolidar, criarModulo, flechaPrateleira, nivelFlecha,
  normalizarProjeto, rigidezDaChapa, validarEstrutura, type ItemCatalogo, type Modulo,
} from "../src/index";

let n = 0;
const id = () => `e${++n}`;
const projeto = (...mods: Modulo[]) => normalizarProjeto({ id: "p", name: "Teste", modules: mods }, id);
const estante15 = (over: Partial<Modulo> = {}) =>
  criarModulo("estante", { w: 800, h: 2000, d: 560, t: 15, div: 0, shelves: 1, mat: "DTX-BRD", ...over }, id);

describe("fórmula e limites (R22, R23)", () => {
  it("viga biapoiada com carga distribuída", () => {
    // 5 q L⁴ / (384 E W t³/12), q = 50 kg/m × 9,81 / 1000 N/mm
    expect(flechaPrateleira({ L: 770, W: 534, t: 15, E: 2200, cargaKgM: 50 })).toBeCloseTo(6.79, 2);
  });
  it("nível: até L/300 nenhum; até L/150 atenção; acima, crítico", () => {
    expect(nivelFlecha(3, 900)).toBe("nenhum");          // L/300 = 3
    expect(nivelFlecha(3.0001, 900)).toBe("atencao");
    expect(nivelFlecha(6, 900)).toBe("atencao");         // L/150 = 6
    expect(nivelFlecha(6.0001, 900)).toBe("critico");
  });
  it("cargas e usos padrão da SPEC", () => {
    expect(CARGA_USO).toEqual({ livros: 50, louca: 40, roupas: 20, decoracao: 10 });
    expect(USO_PADRAO).toEqual({ estante: "livros", nicho: "livros", aereo: "louca", balcao: "louca", gaveteiro: "louca", torre: "roupas", painel: null, tampo: null });
    expect(K_DEF).toBe(2.25);
  });
});

describe("rigidez da chapa (R21)", () => {
  const item = (o: Partial<ItemCatalogo>): ItemCatalogo => ({ ref: "X", fab: "F", nome: "Chapa", tipo: "chapa", cor: "#ffffff", ...o });
  it("prioridade: campo do catálogo > substrato no nome > desconhecido (como MDP)", () => {
    expect(rigidezDaChapa(item({ nome: "MDF Branco", moduloElasticidade: 3100 }))).toEqual({ E: 3100, origem: "catalogo" });
    expect(rigidezDaChapa(item({ nome: "MDF Branco Diamante" }))).toEqual({ E: E_SUBSTRATO.MDF, origem: "MDF" });
    expect(rigidezDaChapa(item({ nome: "Chapa mdp carvalho" }))).toEqual({ E: E_SUBSTRATO.MDP, origem: "MDP" });
    expect(rigidezDaChapa(item({ nome: "Aglomerado BP" }))).toEqual({ E: E_SUBSTRATO.MDP, origem: "MDP" });
    expect(rigidezDaChapa(item({ nome: "Chapa especial" }))).toEqual({ E: E_SUBSTRATO.MDP, origem: "desconhecido" });
    expect(rigidezDaChapa(undefined)).toEqual({ E: E_SUBSTRATO.MDP, origem: "desconhecido" });
    expect(rigidezDaChapa(item({ nome: "MDF", moduloElasticidade: -5 }))).toEqual({ E: E_SUBSTRATO.MDF, origem: "MDF" });   // valor inválido é ignorado
  });
});

describe("exemplos da SPEC", () => {
  it("T-SPEC-001-20: estante 800, MDF 15, livros → crítico, com números e sugestão", () => {
    const m = estante15();
    const [a, ...resto] = validarEstrutura(projeto(m), CATALOGO_BASE);
    expect(resto).toEqual([]);
    expect(a).toMatchObject({
      codigo: "ESTR_FLECHA_PRATELEIRA", nivel: "critico", moduloId: m.id, uso: "livros", usoPadrao: true,
      vao: 770, profundidade: 534, espessura: 15, material: "DTX-BRD", E: 2200, origemE: "MDF", cargaKgM: 50,
      limiteAtencao: 770 / 300, limiteCritico: 770 / 150,
    });
    expect(a!.flecha).toBeCloseTo(6.79, 2);
    expect(a!.flechaLongoPrazo).toBeCloseTo(6.79 * 3.25, 1);
    expect(a!.peca).toMatch(/^pr-/);
  });

  it("T-SPEC-001-21: torre 900 em MDF 18 com roupas → sem aviso", () => {
    const m = criarModulo("torre", { mat: "DTX-BRD" }, id);
    expect(validarEstrutura(projeto(m), CATALOGO_BASE)).toEqual([]);
  });

  it("T-SPEC-001-22: o mesmo da 20 com uso decoração → sem aviso", () => {
    expect(validarEstrutura(projeto(estante15({ uso: "decoracao" })), CATALOGO_BASE)).toEqual([]);
  });

  it("T-SPEC-001-23: chapa sem substrato reconhecível usa o E do MDP e informa a origem", () => {
    const cat: ItemCatalogo[] = [...CATALOGO_BASE, { ref: "ESP-1", fab: "X", nome: "Chapa especial", tipo: "chapa", cor: "#777777", precos: { 15: 100, 18: 120 } }];
    const [a] = validarEstrutura(projeto(estante15({ mat: "ESP-1" })), cat);
    expect(a).toMatchObject({ E: 1600, origemE: "desconhecido", nivel: "critico" });
  });
});

describe("sugestão (R24)", () => {
  it("menor espessura com preço que atende, ou o maior vão na espessura atual", () => {
    const [a] = validarEstrutura(projeto(estante15()), CATALOGO_BASE);
    // DTX-BRD tem 15, 18 e 25 mm: 25 mm atende (δ ≈ 1,47 ≤ 2,57)
    expect(a!.sugestao.espessura).toBe(25);
    expect(flechaPrateleira({ L: 770, W: 534, t: 25, E: 2200, cargaKgM: 50 })).toBeLessThanOrEqual(770 / 300);
    const vao = a!.sugestao.vaoMaximo;
    expect(Number.isInteger(vao)).toBe(true);
    expect(flechaPrateleira({ L: vao, W: 534, t: 15, E: 2200, cargaKgM: 50 })).toBeLessThanOrEqual(vao / 300);
    expect(flechaPrateleira({ L: vao + 1, W: 534, t: 15, E: 2200, cargaKgM: 50 })).toBeGreaterThan((vao + 1) / 300);
  });

  it("sem espessura com preço que atenda: espessura null, vão máximo continua", () => {
    const [a] = validarEstrutura(projeto(estante15({ mat: "DTX-FRP", uso: "livros", w: 1400 })), CATALOGO_BASE);   // só 15 e 18
    expect(a!.sugestao.espessura).toBeNull();
    expect(a!.sugestao.vaoMaximo).toBeGreaterThan(0);
  });
});

describe("integração e escopo (R25)", () => {
  it("consolidar devolve os avisos; peças e preço não mudam", () => {
    const P = projeto(estante15());
    const r = consolidar(P);
    expect(r.estrutura).toEqual(validarEstrutura(P, CATALOGO_BASE));
    const { estrutura: _e, ...semAviso } = r;
    const { estrutura: _d, ...decor } = consolidar(projeto({ ...P.modules[0]!, uso: "decoracao" }));
    expect(decor.total).toBe(semAviso.total);
    expect(decor.parts.map((p) => [p.L, p.W, p.t])).toEqual(semAviso.parts.map((p) => [p.L, p.W, p.t]));
  });

  it("só prateleiras: base, topo, laterais e tampo não geram aviso; painel e tampo não têm uso", () => {
    expect(validarEstrutura(projeto(criarModulo("tampo", { w: 3000 }, id), criarModulo("painel", { w: 2400 }, id)), CATALOGO_BASE)).toEqual([]);
    const avisos = validarEstrutura(projeto(estante15({ shelves: 3 })), CATALOGO_BASE);
    expect(avisos).toHaveLength(3);
    expect(avisos.every((a) => a.peca.startsWith("pr-"))).toBe(true);
  });

  it("ordem estável: módulos na ordem do projeto, peças na ordem de geração", () => {
    const a = estante15(), b = estante15({ shelves: 2 });
    const r = validarEstrutura(projeto(a, b), CATALOGO_BASE).map((x) => x.moduloId);
    expect(r).toEqual([a.id, b.id, b.id]);
  });
});

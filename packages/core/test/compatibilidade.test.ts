// SPEC-006 v1.4 R8 e R23 (F5.4; ADR-0025): validação das arestas, camada derivada, referências efetivas e substitutos.
// Os casos da revisão com o mapa (T-SPEC-006-18…22) ficam em revisao.test.ts.
import { describe, expect, it } from "vitest";
import {
  CATALOGO_BASE, DIAMETRO_CANECO, FERRAGENS_AUTOMATICAS, MINIFIX, S32, arestasValidas, chaveAresta, criarModulo, grafoDerivado,
  refsDoModulo, substitutos, usoEfetivo, validarAresta,
  type ItemCatalogo, type Modulo, type NovaAresta, type TipoModulo,
} from "../src/index";

let n = 0;
const mod = (tipo: TipoModulo, over: Partial<Modulo> = {}) => criarModulo(tipo, over, () => `c${++n}`);
const ok = (a: unknown, cat: readonly ItemCatalogo[] = CATALOGO_BASE) => {
  const r = validarAresta(a, cat);
  if (!r.ok) throw new Error(r.motivo);
  return r.aresta;
};
const motivo = (a: unknown, cat: readonly ItemCatalogo[] = CATALOGO_BASE) => {
  const r = validarAresta(a, cat);
  if (r.ok) throw new Error("devia recusar");
  return r.motivo;
};

describe("validarAresta (Z41a)", () => {
  it("substitui: mesmo tipo, de ≠ para, refs no catálogo; nota aparada", () => {
    expect(ok({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: "  mesma cor  " }))
      .toEqual({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: "mesma cor" });
    expect(ok({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: "   " })).toEqual({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP" });
    expect(ok({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: null, requisito: null })).not.toHaveProperty("nota");
    expect(motivo({ tipo: "substitui", de: "DTX-BRD", para: "DTX-BRD" })).toContain("ele mesmo");
    expect(motivo({ tipo: "substitui", de: "DTX-BRD", para: "BLM-71B3550" })).toContain("mesmo tipo");
    expect(motivo({ tipo: "substitui", de: "DTX-BRD" })).toContain("destino");
    expect(motivo({ tipo: "substitui", de: "DTX-BRD", para: "NAO-EXISTE" })).toContain("«NAO-EXISTE» não está no catálogo");
    expect(motivo({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", requisito: { tipo: "espessura_porta", min: 3, max: 4 } })).toContain("não tem requisito");
  });

  it("incompativel_com: qualquer tipo, normaliza para de < para", () => {
    expect(ok({ tipo: "incompativel_com", de: "HAF-PERF-160", para: "DTX-HAN" })).toEqual({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160" });
    expect(ok({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160" })).toEqual({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160" });
    expect(motivo({ tipo: "incompativel_com", de: "DTX-HAN", para: "DTX-HAN" })).toContain("ele mesmo");
  });

  it("exige: só dobradiça (espessura) e corrediça (comprimentos), sem para, requisito coerente", () => {
    expect(ok({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 3, max: 60, extra: 1 } }))
      .toEqual({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 3, max: 60 } });
    expect(ok({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [1200, 100, 450] } }))
      .toEqual({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [100, 450, 1200] } });
    expect(motivo({ tipo: "exige", de: "BLM-71B3550", para: "HTT-8645I", requisito: { tipo: "espessura_porta", min: 16, max: 19 } })).toContain("não tem destino");
    expect(motivo({ tipo: "exige", de: "DTX-BRD", requisito: { tipo: "espessura_porta", min: 16, max: 19 } })).toContain("Só dobradiças e corrediças");
    expect(motivo({ tipo: "exige", de: "BLM-71B3550" })).toContain("precisa do requisito");
    expect(motivo({ tipo: "exige", de: "BLM-71B3550", requisito: [1] })).toContain("precisa do requisito");
    expect(motivo({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "outro" } })).toContain("espessura_porta ou comprimentos_corredica");
    expect(motivo({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "espessura_porta", min: 16, max: 19 } })).toContain("só vale para dobradiça");
    expect(motivo({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "comprimentos_corredica", valores: [300] } })).toContain("só valem para corrediça");
    for (const [min, max] of [[2, 19], [16, 61], [16.5, 19], ["16", 19]] as const) {
      expect(motivo({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min, max } })).toContain("inteiros de 3 a 60");
    }
    expect(motivo({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 20, max: 19 } })).toContain("não pode passar");
    const corr = (valores: unknown) => motivo({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores } });
    expect(corr([])).toContain("de 1 a 20");
    expect(corr(Array.from({ length: 21 }, (_, i) => 100 + i))).toContain("de 1 a 20");
    expect(corr("300")).toContain("de 1 a 20");
    expect(corr([99])).toContain("100 a 1200");
    expect(corr([300.5])).toContain("100 a 1200");
    expect(corr([300, 300])).toContain("não podem se repetir");
  });

  it("entrada malformada ou maliciosa é recusada com motivo em pt-BR, sem lançar", () => {
    for (const x of [null, undefined, 5, "x", [], { tipo: "substitui" }, { tipo: "OUTRO", de: "DTX-BRD" }, { tipo: "substitui", de: "" }, { tipo: "substitui", de: 1 }]) {
      expect(validarAresta(x, CATALOGO_BASE).ok).toBe(false);
    }
    expect(motivo({ tipo: "substitui", de: "<script>" + "A".repeat(200), para: "DTX-BRD" })).toMatch(/«<script>A+…» não está no catálogo/);
    expect(motivo({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: 5 })).toContain("texto");
    expect(motivo({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: "x".repeat(301) })).toContain("301 caracteres");
    expect(ok({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", nota: ` ${"x".repeat(300)} ` }).nota).toHaveLength(300);
    expect(ok({ tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP", __proto__: { tipo: "exige" } } as unknown).tipo).toBe("substitui");
  });

  it("chaveAresta: mesma chave para a mesma aresta normalizada; arestasValidas descarta duplicata e a que não vale mais", () => {
    const a = ok({ tipo: "incompativel_com", de: "HAF-PERF-160", para: "DTX-HAN" });
    const b = ok({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160", nota: "outra nota" });
    expect(chaveAresta(a)).toBe(chaveAresta(b));
    expect(chaveAresta({ tipo: "exige", de: "X", requisito: { tipo: "espessura_porta", min: 3, max: 4 } }))
      .not.toBe(chaveAresta({ tipo: "exige", de: "X", requisito: { tipo: "comprimentos_corredica", valores: [100] } }));
    const lista = arestasValidas([a, b, { tipo: "substitui", de: "DTX-BRD", para: "SAIU" }, { tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP" }], CATALOGO_BASE);
    expect(lista).toEqual([a, { tipo: "substitui", de: "DTX-BRD", para: "ARC-BSP" }]);
    expect(arestasValidas(undefined, CATALOGO_BASE)).toEqual([]);
  });
});

describe("grafoDerivado (R8.1)", () => {
  it("tem_fita das chapas com fita > 0 e exige_furação das ferragens que o gerador fura", () => {
    const cat: ItemCatalogo[] = [
      { ref: "DTX-BRD", fab: "X", nome: "Sobrescrita sem fita", tipo: "chapa", cor: "#fff" },
      ...CATALOGO_BASE,
    ];
    const g = grafoDerivado(cat);
    expect(g.temFita.map((f) => f.chapa)).not.toContain("DTX-BRD");   // a primeira ocorrência vence
    expect(g.temFita).toContainEqual({ chapa: "DTX-HAN", fita: 2.6 });
    expect(g.temFita.every((f) => cat.find((i) => i.ref === f.chapa)!.tipo === "chapa")).toBe(true);   // fundos de fita 0 ficam de fora
    const furos = Object.fromEntries(g.exigeFuracao.map((e) => [e.ferragem, e.furos.map((f) => f.diametro)]));
    expect(furos["BLM-71B3550"]).toEqual([DIAMETRO_CANECO]);
    expect(furos["FGV-DOB35-AMT"]).toEqual([35]);
    expect(furos[FERRAGENS_AUTOMATICAS.minifix]).toEqual([MINIFIX.dTambor, MINIFIX.dTopo]);
    expect(furos[FERRAGENS_AUTOMATICAS.minifix]).toEqual([15, 8]);
    expect(furos[FERRAGENS_AUTOMATICAS.suportePrateleira]).toEqual([S32.d]);
    expect(g.exigeFuracao.find((e) => e.ferragem === "GEN-SUP-PRAT")!.furos[0]!.descricao).toBe("sistema 32 Ø5");
    expect(furos["FGV-TEL-45"]).toBeUndefined();
  });
});

describe("refsDoModulo / usoEfetivo (referências efetivas, R22)", () => {
  it("balcão: chapas, dobradiça, corrediça, puxador e as ferragens automáticas", () => {
    const refs = refsDoModulo(mod("balcao"));
    expect(refs).toEqual(["DTX-BRD", "DTX-HAN", "GEN-MDF6-BR", "BLM-71B3550", "FGV-TEL-45", "HAF-PERF-160", "GEN-PE-100", "GEN-SUP-PRAT", "HAF-MINIFIX"]);
  });
  it("só conta o campo que gera peça ou ferragem; ajuste de peça entra como material", () => {
    expect(refsDoModulo(mod("nicho"))).not.toContain("BLM-71B3550");
    expect(refsDoModulo(mod("gaveteiro"))).not.toContain("BLM-71B3550");
    const painel = usoEfetivo(mod("painel"));
    expect(painel.campos.map((c) => c.campo)).toEqual(["matF"]);
    expect(painel.temPortas || painel.temGavetas).toBe(false);
    const ajustado = usoEfetivo(mod("balcao", { ov: { "lat-e": { mat: "ARC-NOG" } } }));
    expect(ajustado.ajustes).toEqual(["ARC-NOG"]);
  });
  it("módulo malformado: vale cada campo preenchido", () => {
    const quebrado = mod("balcao", { ov: { "lat-e": { ops: 5 } } as unknown as Modulo["ov"], handle: "" });
    expect(refsDoModulo(quebrado)).toEqual(["DTX-BRD", "DTX-HAN", "GEN-MDF6-BR", "BLM-71B3550", "FGV-TEL-45"]);
  });
});

describe("substitutos (R23, Z41b)", () => {
  const ctx = (arestas: NovaAresta[] = [], catalogo: readonly ItemCatalogo[] = CATALOGO_BASE) => ({ catalogo, arestas });

  it("mesmo tipo do mais barato ao mais caro, sem o próprio, no máximo 5", () => {
    const s = substitutos("BLM-MOV-40", mod("balcao"), "slide", ctx());
    expect(s.map((x) => x.ref)).toEqual(["FGV-TEL-45", "HTT-ATIRA", "BLM-TBX-ANT"]);
    expect(s.every((x) => x.motivo === "mesmo-tipo")).toBe(true);
    const chapas = substitutos("DTX-BRD", mod("balcao"), "mat", ctx());
    expect(chapas).toHaveLength(5);
    expect(chapas.map((x) => x.ref)).toEqual(["GUA-BNV", "ARC-BSP", "DTX-CSG", "DTX-PTX", "GUA-LOU"]);
  });

  it("cadastrados primeiro, na ordem de cadastro, depois os do mesmo tipo; desempate pela referência", () => {
    const s = substitutos("DTX-BRD", mod("balcao"), "mat", ctx([
      { tipo: "substitui", de: "DTX-BRD", para: "BER-VSL" }, { tipo: "substitui", de: "DTX-BRD", para: "BER-AZP" },
    ]));
    expect(s.slice(0, 2)).toEqual([
      { ref: "BER-VSL", nome: "MDF Verde Sálvia", motivo: "cadastrado" }, { ref: "BER-AZP", nome: "MDF Azul Petróleo", motivo: "cadastrado" },
    ]);
    expect(s[2]).toMatchObject({ ref: "GUA-BNV", motivo: "mesmo-tipo" });
    // BER-AZP e BER-VSL custam o mesmo (375 em 18 mm): sem cadastro, a referência desempata.
    const iguais: ItemCatalogo[] = CATALOGO_BASE.filter((i) => i.ref === "BER-VSL" || i.ref === "BER-AZP" || i.ref === "DTX-BRD");
    expect(substitutos("DTX-BRD", mod("balcao"), "mat", ctx([], iguais)).map((x) => x.ref)).toEqual(["BER-AZP", "BER-VSL"]);
  });

  it("exclui chapa sem preço na espessura do módulo, item incompatível com outra referência e quem não cumpre a exigência", () => {
    const m = mod("balcao", { t: 25 });
    expect(substitutos("DTX-BRD", m, "mat", ctx()).map((x) => x.ref)).toEqual(["DTX-HAN"]);   // só ela tem 25 mm além da própria
    const s = substitutos("HAF-PERF-160", mod("balcao", { matF: "DTX-HAN" }), "handle", ctx([{ tipo: "incompativel_com", de: "HAF-BOT-ESC", para: "DTX-HAN" }]));
    expect(s.map((x) => x.ref)).toEqual(["GEN-CAVA"]);
    const d = substitutos("BLM-71B3550", m, "hinge", ctx([{ tipo: "exige", de: "FGV-DOB35-AMT", requisito: { tipo: "espessura_porta", min: 16, max: 19 } }]));
    expect(d.map((x) => x.ref)).toEqual(["HTT-8645I"]);
    // A incompatibilidade com a própria referência trocada não exclui (ela sai do módulo).
    const p = substitutos("HAF-PERF-160", mod("balcao"), "handle", ctx([{ tipo: "incompativel_com", de: "HAF-BOT-ESC", para: "HAF-PERF-160" }]));
    expect(p.map((x) => x.ref)).toEqual(["GEN-CAVA", "HAF-BOT-ESC"]);
  });

  it("cadastrado inválido para o módulo também sai; ref fora do catálogo não tem substituto", () => {
    const s = substitutos("DTX-BRD", mod("balcao", { t: 25 }), "mat", ctx([{ tipo: "substitui", de: "DTX-BRD", para: "BER-VSL" }]));
    expect(s.map((x) => x.ref)).toEqual(["DTX-HAN"]);   // BER-VSL não tem 25 mm
    expect(substitutos("SAIU", mod("balcao"), "mat", ctx())).toEqual([]);
  });

  it("fundo (matB) usa a espessura do fundo e não exige preço exato; corrediça exige o comprimento do gerador", () => {
    expect(substitutos("GEN-MDF6-BR", mod("balcao"), "matB", ctx()).map((x) => x.ref)).toEqual(["GEN-HDF3-BR"]);
    const s = substitutos("FGV-TEL-45", mod("balcao", { d: 600 }), "slide", ctx([
      { tipo: "exige", de: "HTT-ATIRA", requisito: { tipo: "comprimentos_corredica", valores: [500] } },
      { tipo: "exige", de: "BLM-MOV-40", requisito: { tipo: "comprimentos_corredica", valores: [550] } },
    ]));
    expect(s.map((x) => x.ref)).toEqual(["BLM-MOV-40", "BLM-TBX-ANT"]);
  });

  it("aceita as peças já geradas e preço inválido vai para o fim", () => {
    const m = mod("balcao");
    const cat: ItemCatalogo[] = [...CATALOGO_BASE, { ref: "PUX-NAN", fab: "F", nome: "Puxador sem preço", tipo: "puxador", cor: "#000", preco: Number.NaN }];
    const s = substitutos("HAF-PERF-160", m, "handle", { catalogo: cat, pecas: [] });
    expect(s.map((x) => x.ref)).toEqual(["GEN-CAVA", "PUX-NAN", "HAF-BOT-ESC"]);
    const chapas: ItemCatalogo[] = [
      { ref: "CH-A", fab: "F", nome: "A", tipo: "chapa", cor: "#000", precos: { 18: Number.NaN } },
      { ref: "CH-B", fab: "F", nome: "B", tipo: "chapa", cor: "#000", precos: { 18: 999 } },
      { ref: "CH-C", fab: "F", nome: "C", tipo: "chapa", cor: "#000", precos: { 18: 1 } },
    ];
    expect(substitutos("CH-C", mod("balcao"), "mat", { catalogo: chapas }).map((x) => x.ref)).toEqual(["CH-B", "CH-A"]);
    const semOv = { ...mod("balcao"), ov: undefined } as unknown as Modulo;
    expect(refsDoModulo(semOv)).toContain("DTX-BRD");
  });
});

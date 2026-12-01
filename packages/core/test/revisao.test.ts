// SPEC-006 v1.2 R18 (revisão técnica determinística): uma regra por bloco, com o caso positivo, o negativo e os limites
// exatos da tabela. Exemplos T-SPEC-006-11 e T-SPEC-006-12.
import { describe, expect, it } from "vitest";
import {
  LIMITES_REVISAO, caixaDoModulo, consolidar, criarModulo, normalizarProjeto, revisarProjeto,
  type AchadoRevisao, type Modulo, type ResultadoProjeto, type TipoModulo,
} from "../src/index";

let n = 0;
const gerarId = () => `r${++n}`;
const mod = (tipo: TipoModulo, over: Partial<Modulo> = {}) => criarModulo(tipo, over, gerarId);
const projeto = (mods: Modulo[], room = { w: 6000, d: 4000, h: 2650 }) =>
  normalizarProjeto({ id: "p", name: "Revisão", room, modules: mods }, gerarId);
const revisar = (mods: Modulo[], room?: { w: number; d: number; h: number }) => revisarProjeto(projeto(mods, room));
const codigos = (a: AchadoRevisao[]) => a.map((x) => x.codigo);
const de = (a: AchadoRevisao[], codigo: string) => a.filter((x) => x.codigo === codigo);

describe("formato do achado (contrato AchadoRevisao)", () => {
  it("origem regra, id = código:id do módulo, índice e id do módulo, textos em pt-BR com as medidas", () => {
    const b = mod("balcao", { id: "b1", nome: "Balcão pia", h: 700 });   // 800 + 30 de tampo assumido = 830
    const [a] = de(revisar([b]), "REV_ALTURA_BANCADA");
    expect(a).toMatchObject({
      id: "REV_ALTURA_BANCADA:b1", origem: "regra", severidade: "media", categoria: "ergonomia",
      modulo: 0, moduloId: "b1", codigo: "REV_ALTURA_BANCADA",
    });
    expect(a!.mensagem).toContain("830 mm");
    expect(a!.mensagem).toContain("«Balcão pia»");
    expect(a!.sugestao).toContain("suba 20 mm");
    expect(a!.mensagem.length).toBeLessThanOrEqual(500);
  });

  it("ids repetidos de módulo não repetem o id do achado", () => {
    const a = revisar([mod("balcao", { id: "x", h: 700 }), mod("balcao", { id: "x", x: 1000, h: 700 })]);
    const ids = de(a, "REV_ALTURA_BANCADA").map((x) => x.id);
    expect(ids).toEqual(["REV_ALTURA_BANCADA:x", "REV_ALTURA_BANCADA:x@1"]);
  });

  it("nome longo é cortado e o texto nunca passa de 500 caracteres", () => {
    const longo = "N".repeat(400);
    const mods = [0, 1, 2, 3, 4].map((i) => mod("balcao", { nome: longo, x: i * 10 }));
    for (const a of revisar(mods)) {
      expect(a.mensagem.length).toBeLessThanOrEqual(500);
      expect((a.sugestao ?? "").length).toBeLessThanOrEqual(500);
    }
    const sob = de(revisar(mods), "REV_SOBREPOSICAO").at(-1)!;
    expect(sob.mensagem).toContain("e mais 1");
  });
});

describe("REV_SOBREPOSICAO (geometria, alta)", () => {
  it("dois módulos no mesmo volume: achado no de maior índice, citando o outro", () => {
    const a = revisar([mod("balcao", { nome: "A" }), mod("balcao", { nome: "B", x: 400 })]);
    const s = de(a, "REV_SOBREPOSICAO");
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ modulo: 1, severidade: "alta", categoria: "geometria" });
    expect(s[0]!.mensagem).toContain("«A»");
  });

  it("encostar não é sobrepor (lado a lado, tampo sobre o balcão, aéreo acima)", () => {
    const a = revisar([
      mod("balcao", { x: 0 }), mod("balcao", { x: 800 }),
      mod("tampo", { x: 0, w: 1600, y: 820 }), mod("aereo", { x: 0, y: 1500 }),
    ]);
    expect(codigos(a)).not.toContain("REV_SOBREPOSICAO");
  });

  it("até 1 mm de interpenetração é tolerado; acima disso, sobrepõe", () => {
    expect(codigos(revisar([mod("balcao", { x: 0 }), mod("balcao", { x: 799 })]))).not.toContain("REV_SOBREPOSICAO");
    expect(codigos(revisar([mod("balcao", { x: 0 }), mod("balcao", { x: 798 })]))).toContain("REV_SOBREPOSICAO");
  });

  it("módulos em alturas diferentes na mesma pegada não se sobrepõem", () => {
    expect(codigos(revisar([mod("balcao"), mod("nicho", { y: 1400 })]))).not.toContain("REV_SOBREPOSICAO");
  });

  it("rotação: girado 90°/270° a pegada troca largura por profundidade (giro em torno do centro)", () => {
    // A ocupa x 0..800, z 0..560. B tem o canto em (700, 120): sem giro, x 700..1500 (encosta em A); girado, x 820..1380.
    const A = () => mod("balcao", { x: 0, z: 0 });
    for (const rot of [0, 180]) expect(codigos(revisar([A(), mod("balcao", { x: 700, z: 120, rot })]))).toContain("REV_SOBREPOSICAO");
    for (const rot of [90, 270]) expect(codigos(revisar([A(), mod("balcao", { x: 700, z: 120, rot })]))).not.toContain("REV_SOBREPOSICAO");
  });
});

describe("REV_FORA_DO_AMBIENTE (geometria, alta)", () => {
  const sala = { w: 3000, d: 2000, h: 2500 };
  it("passa da largura, da profundidade ou do pé-direito", () => {
    const a = revisar([
      mod("balcao", { x: 2201 }),                      // x1 = 3001
      mod("balcao", { x: 0, z: 1441 }),                // z1 = 2001
      mod("torre", { x: 1000, h: 2400, y: 101 }),      // y1 = 2501
    ], sala);
    expect(de(a, "REV_FORA_DO_AMBIENTE").map((x) => x.modulo)).toEqual([0, 1, 2]);
    expect(de(a, "REV_FORA_DO_AMBIENTE")[2]!.mensagem).toContain("2501 mm");
  });
  it("encostado nas paredes e no teto, fica dentro", () => {
    const a = revisar([mod("balcao", { x: 2200, z: 1440 }), mod("torre", { x: 0, h: 2400, y: 100 })], sala);
    expect(codigos(a)).not.toContain("REV_FORA_DO_AMBIENTE");
  });
  it("rotação: girado 90° no canto (0, 0), a pegada sai 120 mm pela parede do fundo", () => {
    expect(codigos(revisar([mod("balcao", { x: 0, z: 0, rot: 90 })], sala))).toContain("REV_FORA_DO_AMBIENTE");
    // encostado na parede esquerda como o editor deixa (canto em x = −120): pegada x 0..560, dentro
    expect(codigos(revisar([mod("balcao", { x: -120, z: 500, rot: 90 })], sala))).not.toContain("REV_FORA_DO_AMBIENTE");
  });
  it("sem room no projeto, vale o ambiente padrão (3400 × 2600 × 2650)", () => {
    const p = { id: "p", name: "x", modules: [criarModulo("balcao", { x: 2601 }, gerarId)] };
    expect(codigos(revisarProjeto(p))).toContain("REV_FORA_DO_AMBIENTE");
    const q = { id: "p", name: "x", modules: [criarModulo("balcao", { x: 2600 }, gerarId)] };
    expect(codigos(revisarProjeto(q))).not.toContain("REV_FORA_DO_AMBIENTE");
  });
});

describe("REV_ALTURA_BANCADA (ergonomia, média)", () => {
  it("T-SPEC-006-11: balcão com a caixa a 800 mm, sem tampo no projeto (830 com o tampo de pedra assumido)", () => {
    const [a] = de(revisar([mod("balcao", { h: 700 })]), "REV_ALTURA_BANCADA");
    expect(a).toMatchObject({ severidade: "media", modulo: 0 });
    expect(a!.mensagem).toContain("830 mm");
    expect(a!.mensagem).toContain("tampo de pedra de 30 mm");
  });
  it("balcão padrão (720 sobre pés de 100) não gera alerta: 820 + 30 de tampo = 850", () => {
    expect(codigos(revisar([mod("balcao")]))).not.toContain("REV_ALTURA_BANCADA");
  });
  it("limites exatos: 850 e 950 passam; 849 e 951 não", () => {
    const topo = (h: number) => codigos(revisar([mod("balcao", { y: 100, h })])).includes("REV_ALTURA_BANCADA");
    // sem tampo no projeto, soma 30 mm: caixa de 720 a 820 mm sobre pés de 100 fica entre 850 e 950
    expect(topo(720)).toBe(false);
    expect(topo(820)).toBe(false);
    expect(topo(719)).toBe(true);
    expect(topo(821)).toBe(true);
    expect(de(revisar([mod("balcao", { y: 100, h: 821 })]), "REV_ALTURA_BANCADA")[0]!.sugestao).toContain("baixe 1 mm");
  });
  it("com tampo apoiado sobre ele, vale o topo do tampo", () => {
    const a = revisar([mod("balcao", { x: 0 }), mod("tampo", { x: 0, w: 800, y: 820, h: 36, nome: "Bancada" })]);
    expect(codigos(a)).not.toContain("REV_ALTURA_BANCADA");   // 856
    const b = revisar([mod("balcao", { x: 0 }), mod("tampo", { x: 0, w: 800, y: 820, h: 150 })]);
    expect(de(b, "REV_ALTURA_BANCADA")[0]!.mensagem).toContain("970 mm");
    expect(de(b, "REV_ALTURA_BANCADA")[0]!.mensagem).toContain("com o tampo");
  });
  it("tampo longe (outra pegada ou muito acima) não conta", () => {
    // balcão com a caixa a 800 mm: sem tampo que conte, 800 + 30 assumidos = 830 (alerta); com tampo apoiado, vale o tampo
    expect(codigos(revisar([mod("balcao", { x: 0, h: 700 }), mod("tampo", { x: 900, w: 800, y: 800 })]))).toContain("REV_ALTURA_BANCADA");
    expect(codigos(revisar([mod("balcao", { x: 0, h: 700 }), mod("tampo", { x: 0, w: 800, y: 851 })]))).toContain("REV_ALTURA_BANCADA");
    expect(codigos(revisar([mod("balcao", { x: 0, h: 700 }), mod("tampo", { x: 0, w: 800, y: 850 })]))).not.toContain("REV_ALTURA_BANCADA");
  });
  it("só vale para balcão", () => {
    expect(codigos(revisar([mod("gaveteiro"), mod("estante", { x: 1000 })]))).not.toContain("REV_ALTURA_BANCADA");
  });
});

describe("REV_AEREO_BAIXO (ergonomia, média)", () => {
  it("T-SPEC-006-12: aéreo 300 mm acima do balcão", () => {
    const [a] = de(revisar([mod("balcao", { x: 0, nome: "Balcão" }), mod("aereo", { x: 0, y: 1120 })]), "REV_AEREO_BAIXO");
    expect(a).toMatchObject({ severidade: "media", modulo: 1, categoria: "ergonomia" });
    expect(a!.mensagem).toContain("300 mm");
    expect(a!.sugestao).toContain("1270 mm");
  });
  it("limite exato: 450 passa, 449 não", () => {
    expect(codigos(revisar([mod("balcao", { x: 0 }), mod("aereo", { x: 0, y: 1270 })]))).not.toContain("REV_AEREO_BAIXO");
    expect(codigos(revisar([mod("balcao", { x: 0 }), mod("aereo", { x: 0, y: 1269 })]))).toContain("REV_AEREO_BAIXO");
  });
  it("mede a partir da superfície mais alta logo abaixo (o tampo, se houver)", () => {
    const a = revisar([mod("balcao", { x: 0 }), mod("tampo", { x: 0, w: 800, y: 820 }), mod("aereo", { x: 0, y: 1300 })]);
    expect(de(a, "REV_AEREO_BAIXO")[0]!.mensagem).toContain("444 mm");   // 1300 − 856
  });
  it("balcão em outra faixa da parede (sem sobreposição no piso) não conta", () => {
    expect(codigos(revisar([mod("balcao", { x: 0 }), mod("aereo", { x: 800, y: 1120 })]))).not.toContain("REV_AEREO_BAIXO");
    // mesma faixa em x, mas o balcão é uma ilha longe da parede
    expect(codigos(revisar([mod("balcao", { x: 0, z: 2000 }), mod("aereo", { x: 0, y: 1120 })]))).not.toContain("REV_AEREO_BAIXO");
  });
  it("rotação: aéreo e balcão girados na parede esquerda", () => {
    const balcao = mod("balcao", { x: -120, z: 1000, rot: 90 });   // pegada x 0..560, z 880..1680
    const aereo = (z: number) => mod("aereo", { x: -225, z, rot: 90, y: 1120 });   // pegada x 0..350
    expect(codigos(revisar([balcao, aereo(1000)]))).toContain("REV_AEREO_BAIXO");
    expect(codigos(revisar([balcao, aereo(2000)]))).not.toContain("REV_AEREO_BAIXO");
  });
  it("sem nada embaixo, não há achado", () => {
    expect(codigos(revisar([mod("aereo", { y: 900 })]))).not.toContain("REV_AEREO_BAIXO");
  });
});

describe("REV_AEREO_ALTO (ergonomia, baixa)", () => {
  it("limite exato: topo a 2300 passa, 2301 não", () => {
    expect(codigos(revisar([mod("aereo", { y: 1600 })]))).not.toContain("REV_AEREO_ALTO");
    const [a] = de(revisar([mod("aereo", { y: 1601 })]), "REV_AEREO_ALTO");
    expect(a).toMatchObject({ severidade: "baixa", categoria: "ergonomia" });
    expect(a!.mensagem).toContain("2301 mm");
  });
  it("só vale para aéreo", () => {
    expect(codigos(revisar([mod("torre", { h: 2500 })]))).not.toContain("REV_AEREO_ALTO");
  });
});

describe("REV_PROFUNDIDADE (ergonomia, baixa)", () => {
  it("balcão: 500 passa, 499 não", () => {
    expect(codigos(revisar([mod("balcao", { d: 500 })]))).not.toContain("REV_PROFUNDIDADE");
    expect(de(revisar([mod("balcao", { d: 499 })]), "REV_PROFUNDIDADE")[0]).toMatchObject({ severidade: "baixa" });
  });
  it("aéreo: 400 passa, 401 não", () => {
    expect(codigos(revisar([mod("aereo", { d: 400 })]))).not.toContain("REV_PROFUNDIDADE");
    expect(de(revisar([mod("aereo", { d: 401 })]), "REV_PROFUNDIDADE")[0]!.mensagem).toContain("401 mm");
  });
  it("outros tipos não entram", () => {
    expect(codigos(revisar([mod("estante", { d: 300 }), mod("gaveteiro", { x: 1200, d: 300 })]))).not.toContain("REV_PROFUNDIDADE");
  });
});

describe("REV_FLECHA (estrutura; crítico = alta, atenção = baixa)", () => {
  const estante = (over: Partial<Modulo> = {}) => mod("estante", { w: 800, h: 2000, d: 560, t: 15, div: 0, shelves: 1, mat: "DTX-BRD", ...over });
  it("crítico vira alta, com a sugestão de espessura e de vão", () => {
    const [a] = de(revisar([estante()]), "REV_FLECHA");
    expect(a).toMatchObject({ severidade: "alta", categoria: "estrutura", modulo: 0 });
    expect(a!.mensagem).toContain("vão de 770 mm");
    expect(a!.mensagem).toContain("crítico");
    expect(a!.sugestao).toMatch(/divisória/);
  });
  it("atenção vira baixa; várias prateleiras viram um achado só", () => {
    const [a] = de(revisar([mod("balcao", { shelves: 2 })]), "REV_FLECHA");
    expect(a).toMatchObject({ severidade: "baixa" });
    expect(a!.mensagem).toMatch(/^2 prateleiras/);
  });
  it("crítico e atenção no mesmo módulo: alta", () => {
    // vãos diferentes com uma divisória fora do centro não existem; duas prateleiras iguais, então força pelo resultado
    const p = projeto([estante()]);
    const r = consolidar(p);
    const pior = r.estrutura[0]!;
    const comAtencao: ResultadoProjeto = { ...r, estrutura: [{ ...pior, nivel: "atencao", flecha: pior.limiteAtencao + 0.1 }, pior] };
    expect(de(revisarProjeto(p, comAtencao), "REV_FLECHA")[0]!.severidade).toBe("alta");
  });
  it("sem aviso, sem achado (vão estreito)", () => {
    expect(codigos(revisar([estante({ w: 400 })]))).not.toContain("REV_FLECHA");
  });
  it("aviso de módulo que não existe no projeto é ignorado", () => {
    const p = projeto([estante({ w: 400 })]);
    const r = consolidar(projeto([estante({ id: "outro" })]));
    expect(codigos(revisarProjeto(p, r))).not.toContain("REV_FLECHA");
  });
});

describe("REV_GAVETA_LARGA (ferragens, média)", () => {
  // largura interna = w − 2t (caixa) − 26 (corrediças) − 2t (laterais da gaveta) = w − 98 com t = 18
  it("limite exato: 1000 passa, 1001 não", () => {
    expect(codigos(revisar([mod("gaveteiro", { w: 1098 })]))).not.toContain("REV_GAVETA_LARGA");
    const [a] = de(revisar([mod("gaveteiro", { w: 1099 })]), "REV_GAVETA_LARGA");
    expect(a).toMatchObject({ severidade: "media", categoria: "ferragens" });
    expect(a!.mensagem).toContain("1001 mm");
  });
  it("sem gaveta, sem achado", () => {
    expect(codigos(revisar([mod("estante", { w: 2000, drawers: 0 })]))).not.toContain("REV_GAVETA_LARGA");
  });
});

describe("REV_PORTA_LARGA (ferragens, média)", () => {
  it("largura: 600 passa, 601 não (porta = w/portas − 3 mm de folga)", () => {
    expect(codigos(revisar([mod("aereo", { w: 603, doors: 1 })]))).not.toContain("REV_PORTA_LARGA");
    const [a] = de(revisar([mod("aereo", { w: 604, doors: 1 })]), "REV_PORTA_LARGA");
    expect(a).toMatchObject({ severidade: "media", categoria: "ferragens" });
    expect(a!.mensagem).toContain("601 mm de largura");
    expect(a!.sugestao).toContain("número de portas");
  });
  it("altura: 2200 passa, 2201 não", () => {
    expect(codigos(revisar([mod("torre", { h: 2203, drawers: 0 })]))).not.toContain("REV_PORTA_LARGA");
    const [a] = de(revisar([mod("torre", { h: 2204, drawers: 0 })]), "REV_PORTA_LARGA");
    expect(a!.mensagem).toContain("2201 mm de altura");
    expect(a!.mensagem).toMatch(/^Cada porta/);
    expect(a!.sugestao).toContain("Divida a altura");
  });
  it("painel, tampo e módulo sem porta não entram", () => {
    expect(codigos(revisar([mod("painel", { w: 1800 }), mod("tampo", { w: 2000, y: 0, z: 1000 }), mod("estante", { x: 2000, w: 1500 })]))).not.toContain("REV_PORTA_LARGA");
  });
});

describe("REV_CHAPA_OCIOSA (aproveitamento, baixa)", () => {
  it("um nicho sozinho: grupos com uma chapa só e pouca ocupação viram um achado do projeto", () => {
    const [a] = de(revisar([mod("nicho")]), "REV_CHAPA_OCIOSA");
    expect(a).toMatchObject({ id: "REV_CHAPA_OCIOSA:projeto", modulo: null, severidade: "baixa", categoria: "aproveitamento" });
    expect(a!.moduloId).toBeUndefined();
    expect(a!.mensagem).toMatch(/% ocupada/);
  });
  it("limite exato: 25 % da área útil passa; abaixo disso, não", () => {
    const p = projeto([mod("nicho")]);
    const r = consolidar(p);
    const util = (r.config.sheetL - 2 * r.config.trim) * (r.config.sheetW - 2 * r.config.trim);
    const comArea = (fracao: number): ResultadoProjeto => ({
      ...r, cut: r.cut.map((g) => ({ ...g, resultado: { ...g.resultado, sheets: g.resultado.sheets.map((s) => ({ ...s, area: util * fracao })) } })),
    });
    expect(codigos(revisarProjeto(p, comArea(LIMITES_REVISAO.chapaOcupacaoMin)))).not.toContain("REV_CHAPA_OCIOSA");
    expect(codigos(revisarProjeto(p, comArea(0.2499)))).toContain("REV_CHAPA_OCIOSA");
  });
  it("grupo com mais de uma chapa não é ocioso, mesmo com pouca ocupação", () => {
    const p = projeto([mod("nicho")]);
    const r = consolidar(p);
    const duas: ResultadoProjeto = { ...r, cut: r.cut.map((g) => ({ ...g, resultado: { ...g.resultado, sheets: [g.resultado.sheets[0]!, g.resultado.sheets[0]!] } })) };
    expect(codigos(revisarProjeto(p, duas))).not.toContain("REV_CHAPA_OCIOSA");
  });
  it("área útil nula não divide por zero", () => {
    const p = projeto([mod("nicho")]);
    const r = consolidar(p);
    expect(codigos(revisarProjeto(p, { ...r, config: { ...r.config, sheetL: 20, sheetW: 20, trim: 10 } }))).not.toContain("REV_CHAPA_OCIOSA");
  });
});

describe("consolidação e catálogo", () => {
  it("sem resultado, consolida com o catálogo informado", () => {
    const catalogo = [{ ref: "DTX-BRD", fab: "X", nome: "Chapa da empresa", tipo: "chapa", cor: "#ffffff", precos: { 18: 100 } }];
    const a = revisarProjeto(projeto([mod("nicho")]), undefined, { catalogo });
    expect(de(a, "REV_CHAPA_OCIOSA")[0]!.mensagem).toContain("Chapa da empresa");
  });
  it("se a consolidação falha, as regras de geometria seguem", () => {
    const quebrado = mod("balcao", { ov: { "lat-e": { ops: 5 } } as unknown as Modulo["ov"] });   // ops não iterável: gerarPecas lança
    const sala = { id: "p", name: "x", modules: [quebrado, mod("balcao", { x: 400 })] };
    const a = revisarProjeto(sala);
    expect(codigos(a)).toContain("REV_SOBREPOSICAO");
    expect(codigos(a)).not.toContain("REV_CHAPA_OCIOSA");
  });
  it("projeto vazio ou sem lista de módulos: nenhum achado", () => {
    expect(revisarProjeto(projeto([]))).toEqual([]);
    expect(revisarProjeto({ id: "p", name: "x" } as unknown as Parameters<typeof revisarProjeto>[0])).toEqual([]);
  });
});

describe("ordem", () => {
  it("severidade (alta → baixa), depois o índice do módulo, achados do projeto por último", () => {
    const a = revisar([
      mod("aereo", { y: 1700, d: 401 }),                 // 0: alto (baixa), profundidade (baixa)
      mod("balcao", { x: 1000 }),                        // 1: bancada (média) + flecha (baixa)
      mod("balcao", { x: 1400 }),                        // 2: sobreposição (alta), bancada (média)
    ]);
    const sev = { alta: 0, media: 1, baixa: 2 } as const;
    for (let i = 1; i < a.length; i++) {
      const [p, q] = [a[i - 1]!, a[i]!];
      expect(sev[p.severidade] <= sev[q.severidade]).toBe(true);
      if (p.severidade === q.severidade) expect((p.modulo ?? 1e9) <= (q.modulo ?? 1e9)).toBe(true);
    }
    expect(a[0]!.codigo).toBe("REV_SOBREPOSICAO");
    expect(de(a, "REV_AEREO_ALTO")[0]!.modulo).toBe(0);
  });
  it("achado do projeto vem depois dos achados de módulo da mesma severidade", () => {
    const a = revisar([mod("aereo", { d: 401 })]);
    expect(codigos(a)).toEqual(["REV_PROFUNDIDADE", "REV_FLECHA", "REV_CHAPA_OCIOSA"]);
  });
  it("mesma severidade e módulo: ordem da tabela da R18", () => {
    const a = revisar([mod("aereo", { y: 1700, d: 401 })]).filter((x) => x.modulo === 0);
    expect(codigos(a)).toEqual(["REV_AEREO_ALTO", "REV_PROFUNDIDADE", "REV_FLECHA"]);
  });
});

describe("caixaDoModulo (mesma convenção do editor 3D)", () => {
  it("gira em torno do centro e troca w por d a 90° e 270°", () => {
    const m = { x: 100, y: 50, z: 200, w: 800, h: 700, d: 400 };
    expect(caixaDoModulo({ ...m, rot: 0 })).toEqual({ x0: 100, x1: 900, y0: 50, y1: 750, z0: 200, z1: 600 });
    expect(caixaDoModulo({ ...m, rot: 180 })).toEqual(caixaDoModulo({ ...m, rot: 0 }));
    expect(caixaDoModulo({ ...m, rot: 90 })).toEqual({ x0: 300, x1: 700, y0: 50, y1: 750, z0: 0, z1: 800 });
    expect(caixaDoModulo({ ...m, rot: 270 })).toEqual(caixaDoModulo({ ...m, rot: 90 }));
    expect(caixaDoModulo({ ...m, rot: -90 })).toEqual(caixaDoModulo({ ...m, rot: 90 }));
  });
});

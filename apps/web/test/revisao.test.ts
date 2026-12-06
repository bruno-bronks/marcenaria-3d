// F5.2 — revisão do projeto no editor: cálculo determinístico no Worker (SPEC-006 R18), apresentação (agrupamento, ordem, selo),
// cliente de /v1/ia/revisar (R19) e os painéis (revisão grátis e "Revisar com IA").
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { criarModulo, normalizarProjeto, type AchadoRevisao } from "@esquadro/core";
import { calcularResumo } from "../src/lib/calculo";
import { projetoExemplo } from "../src/lib/exemplo";
import { criarEditor } from "../src/lib/editor.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import type { ServicoSessao } from "../src/lib/sessao";
import { achadoValido, configParaRevisao, mensagemDeErro, revisarProjetoIa, revisaoValida, type RevisaoIa } from "../src/lib/ia";
import { agruparPorSeveridade, contarPorSeveridade, mesclarAchados, moduloDoAchado, resumoContagem, ROTULO_ORIGEM } from "../src/lib/revisao";
import PainelIa from "../src/ui/PainelIa.svelte";
import PainelModulos from "../src/ui/PainelModulos.svelte";

const AMBIENTE = { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" };
const achado = (o: Partial<AchadoRevisao> = {}): AchadoRevisao => ({
  id: "REV_X:m1", origem: "regra", severidade: "media", categoria: "ergonomia", modulo: 0, moduloId: "m1", codigo: "REV_X", mensagem: "Mensagem.", sugestao: "Sugestão.", ...o,
});
const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
function fluxo(pedacos: string[], opts: { sinal?: AbortSignal; aberto?: boolean } = {}) {
  const enc = new TextEncoder();
  const corpo = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pedacos) c.enqueue(enc.encode(p));
      if (!opts.aberto) c.close();
      opts.sinal?.addEventListener("abort", () => c.error(new DOMException("abortado", "AbortError")));
    },
  });
  return new Response(corpo, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/problem+json" } });
const revisaoIa = (achados: AchadoRevisao[], extra: Partial<RevisaoIa> = {}): RevisaoIa => ({
  execucaoId: "22222222-2222-4222-8222-222222222222", achados, resumo: "Projeto bem resolvido; atenção à bancada.", modelo: "claude-opus-5-5", ...extra,
});

// ---------- cálculo (o que o Worker devolve) ----------
describe("calcularResumo(): revisão técnica determinística (R18)", () => {
  const projeto = (sobre: Parameters<typeof criarModulo>[1] = {}) => {
    let n = 0; const g = () => `m${++n}`;
    return normalizarProjeto({ id: "p", name: "P", modules: [criarModulo("balcao", sobre, g)] }, g);
  };

  it("balcão com a caixa a 800 mm (700 sobre pés de 100), sem tampo: 830 com o tampo assumido → REV_ALTURA_BANCADA (média, no módulo, com sugestão)", () => {
    const r = calcularResumo(projeto({ h: 700 }));
    const a = r.revisao.find((x) => x.codigo === "REV_ALTURA_BANCADA");
    expect(a).toMatchObject({ origem: "regra", severidade: "media", categoria: "ergonomia", modulo: 0, moduloId: "m1" });
    expect(a!.mensagem).toContain("830 mm");
    expect(a!.sugestao).toBeTruthy();
  });

  it("balcão padrão (720 sobre pés de 100 + 30 de tampo = 850) e balcão dentro da faixa: nenhum alerta de bancada", () => {
    expect(calcularResumo(projeto()).revisao.some((x) => x.codigo === "REV_ALTURA_BANCADA")).toBe(false);
    expect(calcularResumo(projeto({ h: 800 })).revisao.some((x) => x.codigo === "REV_ALTURA_BANCADA")).toBe(false);
  });

  it("o resultado atravessa o postMessage (serializável) e vem do mesmo consolidar do orçamento", () => {
    const r = calcularResumo(projeto());
    expect(() => structuredClone(r)).not.toThrow();
    expect(JSON.parse(JSON.stringify(r)).revisao).toEqual(r.revisao);
  });

  it("projeto de exemplo: alertas só de flecha (baixa), todos de regra", () => {
    let n = 0;
    const r = calcularResumo(projetoExemplo(() => `x${++n}`));
    expect(r.revisao.length).toBeGreaterThan(0);
    expect(r.revisao.every((a) => a.origem === "regra" && a.codigo === "REV_FLECHA" && a.severidade === "baixa")).toBe(true);
  });
});

// ---------- apresentação ----------
describe("agrupamento e ordem", () => {
  const todos = [
    achado({ id: "a", severidade: "baixa", modulo: 0 }),
    achado({ id: "b", severidade: "alta", modulo: 3, origem: "ia" }),
    achado({ id: "c", severidade: "media", modulo: null, moduloId: undefined }),
    achado({ id: "d", severidade: "alta", modulo: 3, origem: "regra" }),
    achado({ id: "e", severidade: "alta", modulo: 1 }),
    achado({ id: "f", severidade: "media", modulo: 2 }),
  ];

  it("grupos alta → média → baixa; dentro: módulo (projeto inteiro por último), regra antes de IA", () => {
    const g = agruparPorSeveridade(todos);
    expect(g.map((x) => x.severidade)).toEqual(["alta", "media", "baixa"]);
    expect(g[0]!.achados.map((a) => a.id)).toEqual(["e", "d", "b"]);
    expect(g[1]!.achados.map((a) => a.id)).toEqual(["f", "c"]);
    expect(g[2]!.achados.map((a) => a.id)).toEqual(["a"]);
  });

  it("grupos vazios ficam de fora e a lista de entrada não é alterada", () => {
    const entrada = [achado({ id: "z", severidade: "baixa" }), achado({ id: "y", severidade: "baixa", modulo: null })];
    const copia = [...entrada];
    expect(agruparPorSeveridade(entrada).map((x) => x.severidade)).toEqual(["baixa"]);
    expect(entrada).toEqual(copia);
    expect(agruparPorSeveridade([])).toEqual([]);
  });

  it("contagem e resumo em português", () => {
    expect(contarPorSeveridade(todos)).toEqual({ alta: 3, media: 2, baixa: 1 });
    expect(resumoContagem(todos)).toBe("6 alertas (3 altas, 2 médias, 1 baixa)");
    expect(resumoContagem([achado()])).toBe("1 alerta (1 média)");
    expect(resumoContagem([])).toBe("nenhum alerta");
  });

  it("selo de origem", () => {
    expect(ROTULO_ORIGEM).toEqual({ regra: "Regra", ia: "IA" });
  });
});

describe("mesclarAchados() — Z39", () => {
  const regra = achado({ id: "REV_ALTURA_BANCADA:m1", severidade: "media" });

  it("achados de regra ficam sempre, com a severidade original, mesmo que a resposta os omita ou os rebaixe", () => {
    const rebaixado = { ...regra, severidade: "baixa" as const };
    expect(mesclarAchados([regra], [])).toEqual([regra]);
    expect(mesclarAchados([regra], [rebaixado])).toEqual([regra]);
  });

  it("a IA só acrescenta; id repetido da IA contra uma regra é descartado", () => {
    const ia = achado({ id: "ia-1", origem: "ia", severidade: "alta" });
    const colide = achado({ id: regra.id, origem: "ia", severidade: "alta" });
    expect(mesclarAchados([regra], [ia, colide, ia]).map((a) => a.id)).toEqual([regra.id, "ia-1"]);
  });

  it("regra que só o servidor calculou é mantida", () => {
    const so = achado({ id: "REV_CHAPA_OCIOSA:projeto", modulo: null, moduloId: undefined });
    expect(mesclarAchados([regra], [so])).toEqual([regra, so]);
  });
});

describe("moduloDoAchado()", () => {
  const atuais = [{ id: "m1" }, { id: "m2" }];
  it("usa o moduloId; senão o índice (nos ids enviados); módulo removido ou projeto inteiro dão null", () => {
    expect(moduloDoAchado(achado({ moduloId: "m2", modulo: 1 }), atuais)).toBe("m2");
    expect(moduloDoAchado(achado({ moduloId: undefined, modulo: 1 }), atuais)).toBe("m2");
    expect(moduloDoAchado(achado({ moduloId: undefined, modulo: 0 }), atuais, ["m2", "m9"])).toBe("m2");
    expect(moduloDoAchado(achado({ moduloId: undefined, modulo: 1 }), atuais, ["m1", "removido"])).toBeNull();
    expect(moduloDoAchado(achado({ moduloId: "removido", modulo: 0 }), atuais)).toBeNull();
    expect(moduloDoAchado(achado({ moduloId: undefined, modulo: null }), atuais)).toBeNull();
  });
});

// ---------- cliente ----------
describe("validação da revisão recebida", () => {
  it("aceita o formato do contrato", () => {
    expect(achadoValido(achado(), 1)).toBe(true);
    expect(achadoValido(achado({ modulo: null, moduloId: undefined, sugestao: undefined }), 1)).toBe(true);
    expect(revisaoValida(revisaoIa([achado(), achado({ id: "ia", origem: "ia", modulo: null })]), 1)).toBe(true);
  });

  it.each([
    ["severidade fora da lista", { severidade: "critica" }],
    ["origem fora da lista", { origem: "humano" }],
    ["categoria fora da lista", { categoria: "estetica" }],
    ["índice do módulo além dos enviados", { modulo: 5 }],
    ["índice negativo ou fracionário", { modulo: -1 }],
    ["mensagem vazia", { mensagem: "" }],
    ["mensagem acima de 500", { mensagem: "x".repeat(501) }],
    ["sugestão que não é texto", { sugestao: 3 }],
    ["código ausente", { codigo: "" }],
    ["id acima de 120", { id: "i".repeat(121) }],
  ])("recusa achado com %s", (_n, sobre) => {
    expect(achadoValido({ ...achado(), ...sobre }, 2)).toBe(false);
  });

  it("recusa revisão sem resumo, com mais de 80 achados ou que não é objeto", () => {
    expect(revisaoValida({ ...revisaoIa([]), resumo: undefined }, 1)).toBe(false);
    expect(revisaoValida(revisaoIa([], { resumo: "r".repeat(1501) }), 1)).toBe(false);
    expect(revisaoValida(revisaoIa(Array.from({ length: 81 }, (_, i) => achado({ id: `i${i}` }))), 1)).toBe(false);
    expect(revisaoValida(null, 1)).toBe(false);
    expect(revisaoValida("x", 1)).toBe(false);
  });
});

describe("revisarProjetoIa()", () => {
  const modulos = [criarModulo("balcao", { nome: "Balcão" }, () => "m1")];
  const entrada = { ambiente: AMBIENTE, modulos, settings: { sheetL: 2750, sheetW: 1840, kerf: 4, trim: 10, corte: "otimizada-v1", margem: 40, frete: 300 } };
  const via = (f: unknown) => ({ f: f as typeof fetch });

  it("progresso → revisão; corpo do contrato sem preços nas settings", async () => {
    const etapas: string[] = [];
    const f = vi.fn(async () => fluxo([sse("progresso", { etapa: "analisando", tentativa: 1 }), sse("progresso", { etapa: "revisando", tentativa: 2 }), sse("revisao", revisaoIa([achado({ origem: "ia", id: "ia-1" })]))]));
    const r = await revisarProjetoIa(entrada, { ...via(f), onProgresso: (p) => etapas.push(`${p.etapa}/${p.tentativa}`) });
    expect(r).toMatchObject({ ok: true, revisao: { modelo: "claude-opus-5-5", achados: [{ id: "ia-1" }] } });
    expect(etapas).toEqual(["analisando/1", "revisando/2"]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/ia/revisar");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    const corpo = JSON.parse(init.body as string);
    expect(Object.keys(corpo).sort()).toEqual(["ambiente", "modulos", "settings"]);
    expect(corpo.modulos[0]).toMatchObject({ id: "m1", type: "balcao", nome: "Balcão" });
    expect(corpo.settings).toEqual({ sheetL: 2750, sheetW: 1840, kerf: 4, trim: 10, corte: "otimizada-v1" });
  });

  it("sem settings técnicas, o corpo não leva o campo", async () => {
    const f = vi.fn(async () => fluxo([sse("revisao", revisaoIa([]))]));
    await revisarProjetoIa({ ambiente: AMBIENTE, modulos }, via(f));
    expect(Object.keys(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string))).toEqual(["ambiente", "modulos"]);
    expect(configParaRevisao({ margem: 40 })).toEqual({});
    expect(configParaRevisao(undefined)).toBeUndefined();
  });

  it("revisão fora do formato nunca é mostrada", async () => {
    const f = async () => fluxo([sse("revisao", revisaoIa([achado({ severidade: "critica" as never })]))]);
    expect(await revisarProjetoIa(entrada, via(f))).toMatchObject({ ok: false, codigo: "IA_REVISAO_INVALIDA", mensagem: expect.stringContaining("formato inesperado") });
    const g = async () => fluxo([sse("revisao", revisaoIa([achado({ modulo: 7 })]))]);   // só 1 módulo foi enviado
    expect(await revisarProjetoIa(entrada, via(g))).toMatchObject({ ok: false, codigo: "IA_REVISAO_INVALIDA" });
  });

  it("evento erro: mensagens de revisão, sem falar em proposta", async () => {
    const f = async () => fluxo([sse("progresso", { etapa: "revisando", tentativa: 1 }), sse("erro", { codigo: "IA_SAIDA_INVALIDA", status: 422 })]);
    const r = await revisarProjetoIa(entrada, via(f));
    expect(r).toMatchObject({ ok: false, codigo: "IA_SAIDA_INVALIDA", mensagem: expect.stringContaining("concluir a revisão") });
    expect(r.ok ? "" : r.mensagem).not.toContain("proposta");
  });

  it("fluxo que termina sem revisão nem erro", async () => {
    const f = async () => fluxo([sse("progresso", { etapa: "analisando", tentativa: 1 })]);
    expect(await revisarProjetoIa(entrada, via(f))).toMatchObject({ ok: false, mensagem: expect.stringContaining("terminou antes da revisão") });
  });

  it.each([[401, "sessão expirou"], [403, "revisar projetos"], [422, "de 1 a 40 módulos"], [503, "indisponível"]])("HTTP %i antes do fluxo", async (status, trecho) => {
    expect(await revisarProjetoIa(entrada, via(async () => json(status, { codigo: "X" })))).toMatchObject({ ok: false, mensagem: expect.stringContaining(trecho) });
  });

  it("429: diz quando as consultas renovam", async () => {
    const r = await revisarProjetoIa(entrada, { renovaEm: "2026-12-01T03:00:00Z", ...via(async () => json(429, { codigo: "IA_LIMITE_PLANO" })) });
    expect(r).toMatchObject({ ok: false, codigo: "IA_LIMITE_PLANO", mensagem: expect.stringContaining("renovam em 1 de dezembro") });
  });

  it("sem rede e erro HTTP desconhecido", async () => {
    expect(await revisarProjetoIa(entrada, via(async () => { throw new TypeError("Failed to fetch"); }))).toMatchObject({ ok: false, mensagem: expect.stringContaining("Sem conexão") });
    expect(await revisarProjetoIa(entrada, via(async () => json(500, {})))).toMatchObject({ ok: false, mensagem: expect.stringContaining("revisar o projeto agora") });
  });

  it("cancelar no meio do fluxo e antes de começar", async () => {
    const c = new AbortController();
    const f = async (_u: string, init: RequestInit) => fluxo([sse("progresso", { etapa: "analisando", tentativa: 1 })], { aberto: true, sinal: init.signal as AbortSignal });
    const r = await revisarProjetoIa(entrada, { signal: c.signal, ...via(f), onProgresso: () => c.abort() });
    expect(r).toMatchObject({ ok: false, cancelado: true, mensagem: expect.stringContaining("Revisão cancelada") });
    const antes = new AbortController(); antes.abort();
    const g = async (_u: string, init: RequestInit) => { if (init.signal?.aborted) throw new DOMException("x", "AbortError"); return fluxo([]); };
    expect(await revisarProjetoIa(entrada, { signal: antes.signal, ...via(g) })).toMatchObject({ ok: false, cancelado: true });
  });

  it("mensagemDeErro() de gerar continua igual", () => {
    expect(mensagemDeErro(422, null).mensagem).toContain("descrição");
    expect(mensagemDeErro(403, null).mensagem).toContain("gerar projetos");
  });
});

// ---------- painéis ----------
let k = 0;
async function criar() {
  let n = 0;
  const ed = criarEditor({ armazem: await abrirArmazem(`rev-${++k}`), calcular: async (p) => calcularResumo(p), gerarId: () => `r${++n}`, agora: () => ++n, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  await new Promise((r) => setTimeout(r, 15));
  return ed;
}
const contaCom = async (papeis: string[] | null | "offline") => {
  const servico: ServicoSessao = {
    obter: async () => (papeis === "offline" ? null : papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }),
    entrar: vi.fn(), sair: vi.fn(async () => {}),
  };
  const c = criarConta(servico);
  await c.carregar();
  return c;
};
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "prata", limite: 60, usados: 12.5, restantes: 47.5, renovaEm: "2026-12-01T03:00:00Z" } };
function api(revisar: (init?: RequestInit) => Response | Promise<Response>, estado: unknown = estadoOk) {
  return vi.fn(async (u: string, init?: RequestInit) => (u === "/v1/ia/estado" ? json(200, estado) : revisar(init))) as unknown as typeof fetch;
}

describe("PainelModulos: revisão técnica grátis (R18)", () => {
  it("com alertas: selo com a contagem; a lista abre sob demanda, agrupada, e o módulo citado é clicável", async () => {
    const ed = await criar();
    render(PainelModulos, { editor: ed });
    const selo = await screen.findByTestId("revisao-selo");
    expect(selo.textContent).toBe("4 alertas (4 baixas)");
    expect(screen.queryByTestId("achado")).toBeNull();
    await fireEvent.click(selo);
    const itens = await screen.findAllByTestId("achado");
    expect(itens).toHaveLength(4);
    expect(screen.getByTestId("achados-baixa").textContent).toContain("Severidade baixa (4)");
    expect(within(itens[0]!).getByText(/Sugestão:/)).toBeTruthy();
    expect(screen.queryByTestId("achado-origem")).toBeNull();   // só regras: sem selo de origem
    await fireEvent.click(within(itens[0]!).getByRole("button", { name: /Selecionar o módulo/ }));
    expect(ed.selecao.moduloId).toBe(ed.projeto.modules.find((m) => m.nome === "Balcão pia")!.id);
  });

  /** O exemplo só tem alertas de flecha nas prateleiras: sem elas, o projeto fica limpo. */
  const limpar = async (ed: Awaited<ReturnType<typeof criar>>) => {
    for (const m of [...ed.projeto.modules]) if (m.shelves) ed.alterarModulo(m.id, { shelves: 0 });
    await vi.waitFor(() => expect(ed.resultado?.revisao).toEqual([]));
  };

  it("sem alertas: estado vazio positivo", async () => {
    const ed = await criar();
    await limpar(ed);
    render(PainelModulos, { editor: ed });
    expect((await screen.findByTestId("revisao-vazia")).textContent).toContain("Nenhum alerta");
    expect(screen.queryByTestId("revisao-selo")).toBeNull();
  });

  it("acompanha o projeto: balcão alto demais gera o alerta de bancada, e o alerta some ao corrigir", async () => {
    const ed = await criar();
    await limpar(ed);
    const balcao = ed.projeto.modules.find((m) => m.type === "balcao")!;
    const hOriginal = balcao.h;
    render(PainelModulos, { editor: ed });
    expect(screen.getByTestId("revisao-vazia")).toBeTruthy();
    ed.alterarModulo(balcao.id, { h: 1000 });
    await vi.waitFor(() => expect(ed.resultado?.revisao.some((a) => a.codigo === "REV_ALTURA_BANCADA")).toBe(true));
    expect((await screen.findByTestId("revisao-selo")).textContent).toMatch(/^\d+ alertas? \(/);   // a caixa mais alta também encosta no aéreo
    ed.alterarModulo(balcao.id, { h: hOriginal });
    await vi.waitFor(() => expect(screen.queryByTestId("revisao-vazia")).toBeTruthy());
  });
});

describe("PainelIa: Revisar com IA (R19)", () => {
  const ia = (o: Partial<AchadoRevisao> = {}) => achado({ id: "ia-1", origem: "ia", severidade: "alta", categoria: "outros", modulo: 1, moduloId: undefined, codigo: "IA_OBS", mensagem: "A torre fica longe da pia.", sugestao: "Aproxime a torre.", ...o });

  it("papel sem permissão, demonstração, offline e IA indisponível: sem botão", async () => {
    const ed = await criar();
    const a = render(PainelIa, { editor: ed, conta: await contaCom(["producao"]), f: api(() => fluxo([])) });
    expect(screen.queryByRole("button", { name: /Revisar com IA/ })).toBeNull();
    a.unmount();
    const b = render(PainelIa, { editor: ed, conta: await contaCom(null) });
    expect(screen.queryByRole("button", { name: /Revisar com IA/ })).toBeNull();
    b.unmount();
    const c = render(PainelIa, { editor: ed, conta: await contaCom("offline") });
    expect(screen.queryByRole("button", { name: /Revisar com IA/ })).toBeNull();
    c.unmount();
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([]), { disponivel: false, motivo: "provedor-indisponivel", creditos: null }) });
    await screen.findByTestId("ia-dica");
    expect(screen.queryByRole("button", { name: /Revisar com IA/ })).toBeNull();
  });

  it("botão com o custo e os consultas restantes", async () => {
    const ed = await criar();
    render(PainelIa, { editor: ed, conta: await contaCom(["projetista"]), f: api(() => fluxo([])) });
    const botao = await screen.findByRole("button", { name: "Revisar com IA (1 consulta)" });
    expect((botao as HTMLButtonElement).disabled).toBe(false);
    const creditos = (await screen.findByTestId("rev-creditos")).textContent!;
    expect(creditos).toContain("1 consulta");
    expect(creditos).toContain("47,5");
  });

  it("fluxo feliz: resumo da IA e lista mesclada com selo regra/IA; a IA não altera o projeto", async () => {
    const ed = await criar();
    const antes = JSON.stringify(ed.projeto);
    const log = ed.historico.log.length;
    const resp = revisaoIa([ia()]);   // a IA não repete as regras: elas entram do cálculo local
    const f = api(() => fluxo([sse("progresso", { etapa: "analisando", tentativa: 1 }), sse("progresso", { etapa: "revisando", tentativa: 1 }), sse("revisao", resp)]));
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f });
    await fireEvent.click(await screen.findByRole("button", { name: "Revisar com IA (1 consulta)" }));
    const painel = await screen.findByTestId("rev-resultado");
    expect(screen.getByTestId("rev-resumo").textContent).toBe("Projeto bem resolvido; atenção à bancada.");
    const itens = within(painel).getAllByTestId("achado");
    expect(itens).toHaveLength(5);   // 4 regras (flecha, baixa) + 1 da IA (alta)
    expect(itens[0]!.getAttribute("data-origem")).toBe("ia");   // alta primeiro
    expect(within(itens[0]!).getByTestId("achado-origem").textContent).toBe("IA");
    expect(within(itens[1]!).getByTestId("achado-origem").textContent).toBe("Regra");
    expect(screen.getByTestId("achados-alta").textContent).toContain("Severidade alta (1)");
    expect(screen.getByTestId("achados-baixa").textContent).toContain("Severidade baixa (4)");
    expect(screen.getByTestId("rev-contagem").textContent).toContain("5 alertas (1 alta, 4 baixas)");
    // módulo clicável (índice 1 = segundo módulo enviado)
    await fireEvent.click(within(itens[0]!).getByRole("button", { name: /Selecionar o módulo/ }));
    expect(ed.selecao.moduloId).toBe(ed.projeto.modules[1]!.id);
    // R19: nada mudou no projeto
    expect(JSON.stringify(ed.projeto)).toBe(antes);
    expect(ed.historico.log).toHaveLength(log);
  });

  it("Z39: a resposta sem as regras (ou com severidade rebaixada) não esconde nem rebaixa os alertas das regras", async () => {
    const ed = await criar();
    const regras = ed.resultado!.revisao;
    const rebaixada = { ...regras[0]!, severidade: "alta" as const };   // igual id, severidade diferente
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([sse("revisao", revisaoIa([rebaixada]))])) });
    await fireEvent.click(await screen.findByRole("button", { name: /Revisar com IA/ }));
    await screen.findByTestId("rev-resultado");
    expect(screen.queryByTestId("achados-alta")).toBeNull();   // a regra continua "baixa"
    expect(screen.getAllByTestId("achado")).toHaveLength(regras.length);
  });

  it("projeto que mudou depois da revisão: aviso discreto", async () => {
    const ed = await criar();
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([sse("revisao", revisaoIa([]))])) });
    await fireEvent.click(await screen.findByRole("button", { name: /Revisar com IA/ }));
    await screen.findByTestId("rev-resultado");
    expect(screen.queryByTestId("rev-desatualizada")).toBeNull();
    ed.adicionarModulo("nicho");
    expect((await screen.findByTestId("rev-desatualizada")).textContent).toContain("projeto mudou");
  });

  it("429: mensagem diz quando renova e o botão continua", async () => {
    const ed = await criar();
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => json(429, { codigo: "IA_LIMITE_PLANO" })) });
    await fireEvent.click(await screen.findByRole("button", { name: /Revisar com IA/ }));
    expect((await screen.findByTestId("rev-erro")).textContent).toContain("renovam em 1 de dezembro");
    expect(screen.queryByTestId("rev-resultado")).toBeNull();
    expect(screen.getByRole("button", { name: /Revisar com IA/ })).toBeTruthy();
  });

  it("Cancelar interrompe a revisão e não altera o projeto; o gerar fica bloqueado enquanto revisa", async () => {
    const ed = await criar();
    const f = api((init) => fluxo([sse("progresso", { etapa: "revisando", tentativa: 1 })], { aberto: true, sinal: init?.signal as AbortSignal }));
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f });
    await fireEvent.click(await screen.findByRole("button", { name: /Revisar com IA/ }));
    await vi.waitFor(() => expect(screen.getByTestId("rev-progresso").textContent).toContain("A IA está revisando"));
    expect(screen.getByTestId("rev-progresso").getAttribute("aria-live")).toBe("polite");
    await fireEvent.input(screen.getByLabelText("Descrição do ambiente"), { target: { value: "cozinha em L com pia de 1,20 m" } });
    expect((screen.getByRole("button", { name: "Gerar proposta" }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar revisão" }));
    expect((await screen.findByTestId("rev-info")).textContent).toContain("Revisão cancelada");
    expect(screen.queryByTestId("rev-resultado")).toBeNull();
    expect((screen.getByRole("button", { name: "Gerar proposta" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("sem consultas no saldo ou sem módulos: botão desativado com a razão", async () => {
    const ed = await criar();
    const zerado = { ...estadoOk, creditos: { ...estadoOk.creditos, usados: 60, restantes: 0 } };
    const a = render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([]), zerado) });
    expect((await screen.findByRole("button", { name: /Revisar com IA/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("rev-dica").textContent).toContain("Sem consultas");
    a.unmount();
    for (const m of [...ed.projeto.modules]) ed.removerModulo(m.id);
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([])) });
    expect((await screen.findByRole("button", { name: /Revisar com IA/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("rev-dica").textContent).toContain("ao menos um módulo");
  });
});

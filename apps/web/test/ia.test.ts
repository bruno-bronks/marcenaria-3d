// F5.1 — Gerar com IA: parser SSE, erros em pt-BR, conversão da proposta, aplicação atômica e o painel (SPEC-006 R4, R11, R12).
import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { criarModulo } from "@esquadro/core";
import { consultas,
  criarParserSse, dataRenovacao, dicaIndisponivel, estadoIa, gerarLayout, mensagemDeErro, moduloPropostoParaEditor, paraModuloProposto,
  podeGerarComIa, sobreposicoes, type EventoSse, type ModuloProposto, type PropostaLayout,
} from "../src/lib/ia";
import { criarEditor } from "../src/lib/editor.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { ServicoSessao } from "../src/lib/sessao";
import PainelIa from "../src/ui/PainelIa.svelte";
import Documentos from "../src/ui/Documentos.svelte";

const AMBIENTE = { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" };
const balcao: ModuloProposto = { type: "balcao", nome: "Balcão da pia", x: 0, z: 0, rot: 0, w: 1200, h: 720, d: 560, doors: 2, drawers: 1 };
const aereo: ModuloProposto = { type: "aereo", nome: "Aéreo da pia", x: 0, z: 0, rot: 0, w: 1200, h: 700, d: 330, doors: 2 };
const proposta = (modulos: ModuloProposto[] = [balcao, aereo], extra: Partial<PropostaLayout> = {}): PropostaLayout => ({
  execucaoId: "11111111-1111-4111-8111-111111111111", ambiente: AMBIENTE, modulos, observacoes: "Pia no centro.", avisos: ["Confira a janela."],
  validacao: { valido: true, violacoes: [], resumo: { modulos: modulos.length, pecas: 24, chapas: 3, totalCentavos: 1234567 } }, modelo: "claude-opus-5-5", ...extra,
});
const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;

function fluxo(pedacos: string[], opts: { status?: number; sinal?: AbortSignal; aberto?: boolean } = {}) {
  const enc = new TextEncoder();
  const corpo = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pedacos) c.enqueue(enc.encode(p));
      if (!opts.aberto) c.close();
      opts.sinal?.addEventListener("abort", () => c.error(new DOMException("abortado", "AbortError")));
    },
  });
  return new Response(corpo, { status: opts.status ?? 200, headers: { "content-type": "text/event-stream" } });
}
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/problem+json" } });

function coletar(texto: string[] | string) {
  const eventos: EventoSse[] = [];
  const p = criarParserSse((e) => eventos.push(e));
  for (const t of Array.isArray(texto) ? texto : [texto]) p.empurrar(t);
  p.fim();
  return eventos;
}

describe("parser SSE", () => {
  const completo = sse("progresso", { etapa: "gerando", tentativa: 1 }) + sse("proposta", { ok: true });

  it("eventos inteiros", () => {
    expect(coletar(sse("progresso", { etapa: "gerando", tentativa: 1 }))).toEqual([{ evento: "progresso", dados: '{"etapa":"gerando","tentativa":1}' }]);
  });

  it("vários eventos num pedaço só", () => {
    expect(coletar(completo).map((e) => e.evento)).toEqual(["progresso", "proposta"]);
  });

  it("quebrado em qualquer ponto, até um caractere por vez", () => {
    expect(coletar(completo.split(""))).toEqual(coletar(completo));
    for (let i = 1; i < completo.length; i++) expect(coletar([completo.slice(0, i), completo.slice(i)])).toEqual(coletar(completo));
  });

  it("aceita \\r\\n (inclusive partido entre o \\r e o \\n), comentários, campos desconhecidos e data em várias linhas", () => {
    const bruto = ": keep-alive\r\nid: 7\r\nevent: erro\r\ndata: a\r\ndata: b\r\n\r\n";
    expect(coletar(bruto)).toEqual([{ evento: "erro", dados: "a\nb" }]);
    expect(coletar([bruto.slice(0, bruto.indexOf("\r\n") + 1), bruto.slice(bruto.indexOf("\r\n") + 1)])).toEqual([{ evento: "erro", dados: "a\nb" }]);
  });

  it("sem linha `event:` o evento é `message`; sem `data:` não há evento; evento final sem linha em branco sai no fim", () => {
    expect(coletar("data: x\n\n")).toEqual([{ evento: "message", dados: "x" }]);
    expect(coletar("event: progresso\n\n")).toEqual([]);
    expect(coletar('event: erro\ndata: {"codigo":"IA_RECUSADA"}')).toEqual([{ evento: "erro", dados: '{"codigo":"IA_RECUSADA"}' }]);
  });
});

describe("mensagens de erro", () => {
  it.each([
    [401, "sessão expirou"],
    [403, "papel não permite"],
    [422, "descrição não foi aceita"],
    [503, "indisponível"],
    [500, "Não foi possível gerar"],
  ])("HTTP %i", (status, trecho) => {
    expect(mensagemDeErro(status, null).mensagem).toContain(trecho);
  });

  it("429: diz quando as consultas renovam (do problema ou do estado)", () => {
    expect(mensagemDeErro(429, { codigo: "IA_LIMITE_PLANO" }, "2026-12-01T03:00:00Z").mensagem).toBe("As consultas de IA deste mês acabaram. Elas renovam em 1 de dezembro.");
    expect(mensagemDeErro(429, { codigo: "IA_LIMITE_PLANO", renovaEm: "2027-01-01T03:00:00Z" }, "2026-12-01T03:00:00Z").mensagem).toContain("1 de janeiro");
    expect(mensagemDeErro(429, null).mensagem).toContain("início do próximo mês");
    expect(dataRenovacao("lixo")).toBeNull();
  });

  it.each([
    ["IA_SAIDA_INVALIDA", "proposta válida"],
    ["IA_RECUSADA", "recusou"],
    ["IA_INDISPONIVEL", "indisponível"],
    ["IA_PROPOSTA_INVALIDA", "validação de engenharia"],
  ])("evento erro %s", (codigo, trecho) => {
    const r = mensagemDeErro(null, { codigo });
    expect(r.mensagem).toContain(trecho);
    expect(r.mensagem).toContain("consulta foi devolvida");
    expect(r.codigo).toBe(codigo);
  });

  it("402 PLANO_EXPIRADO (SPEC-007 R9c v1.5): o texto do servidor, ou um texto fixo sem ele", () => {
    expect(mensagemDeErro(402, { codigo: "PLANO_EXPIRADO", detail: "Seu teste acabou. Assine um plano para continuar usando a IA." }))
      .toEqual({ mensagem: "Seu teste acabou. Assine um plano para continuar usando a IA.", codigo: "PLANO_EXPIRADO" });
    expect(mensagemDeErro(402, null, null, "perguntar")).toEqual({ mensagem: "Sem plano ativo. Assine um plano para continuar usando a IA.", codigo: "PLANO_EXPIRADO" });
    expect(dicaIndisponivel({ disponivel: false, motivo: "plano-expirado", creditos: { plano: null, limite: 0, usados: 0, restantes: 0, renovaEm: "2026-12-01T03:00:00Z" } }))
      .toBe("Sem plano ativo. Assine um plano para continuar usando a IA.");
  });

  it("consultas: singular e plural em português", () => {
    expect([consultas(1), consultas(2), consultas(0), consultas(0.8)]).toEqual(["1 consulta", "2 consultas", "0 consultas", "0,8 consulta"]);
  });

  it("dica de indisponibilidade", () => {
    expect(dicaIndisponivel({ disponivel: false, motivo: "provedor-indisponivel", creditos: null })).toContain("Assistente indisponível no momento");
    expect(dicaIndisponivel({ disponivel: false, motivo: "sem-creditos", creditos: { plano: "bronze", limite: 5, usados: 5, restantes: 0, renovaEm: "2026-12-01T03:00:00Z" } })).toContain("renovam em 1 de dezembro");
  });

  it("permissão: só dono e projetista", () => {
    expect(podeGerarComIa(["dono"])).toBe(true);
    expect(podeGerarComIa(["producao", "projetista"])).toBe(true);
    expect(podeGerarComIa(["producao"])).toBe(false);
    expect(podeGerarComIa([])).toBe(false);
  });
});

describe("estadoIa()", () => {
  it("lê o estado; erro, offline ou corpo estranho viram null", async () => {
    const ok = vi.fn(async () => json(200, { disponivel: true, motivo: null, creditos: null }));
    expect(await estadoIa(ok as unknown as typeof fetch)).toEqual({ disponivel: true, motivo: null, creditos: null });
    expect(ok).toHaveBeenCalledWith("/v1/ia/estado", expect.objectContaining({ credentials: "same-origin" }));
    expect(await estadoIa((async () => json(503, {})) as unknown as typeof fetch)).toBeNull();
    expect(await estadoIa((async () => { throw new TypeError("offline"); }) as unknown as typeof fetch)).toBeNull();
    expect(await estadoIa((async () => json(200, { x: 1 })) as unknown as typeof fetch)).toBeNull();
  });
});

describe("gerarLayout()", () => {
  const entrada = { descricao: "  cozinha em L com pia de 1,20 m  ", ambiente: AMBIENTE };

  it("progresso → proposta, com o corpo do contrato", async () => {
    const etapas: string[] = [];
    const f = vi.fn(async () => fluxo([sse("progresso", { etapa: "interpretando", tentativa: 1 }), sse("progresso", { etapa: "gerando", tentativa: 1 }), sse("proposta", proposta())]));
    const atual = criarModulo("balcao", { nome: "Existente" }, () => "x1");
    const r = await gerarLayout({ ...entrada, modulosAtuais: [atual] }, { f: f as unknown as typeof fetch, onProgresso: (p) => etapas.push(p.etapa) });
    expect(r).toMatchObject({ ok: true, proposta: { modelo: "claude-opus-5-5" } });
    expect(etapas).toEqual(["interpretando", "gerando"]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/ia/gerar");
    expect(init).toMatchObject({ method: "POST", credentials: "same-origin" });
    const corpo = JSON.parse(init.body as string);
    expect(corpo.descricao).toBe("cozinha em L com pia de 1,20 m");
    expect(corpo.ambiente).toEqual(AMBIENTE);
    expect(corpo.modulosAtuais).toEqual([paraModuloProposto(atual)]);
    expect(Object.keys(corpo.modulosAtuais[0])).not.toContain("id");
  });

  it("pedaços quebrados no meio da linha e de um caractere acentuado (UTF-8)", async () => {
    const bruto = new TextEncoder().encode(sse("progresso", { etapa: "gerando", tentativa: 1 }) + sse("proposta", proposta([{ ...balcao, nome: "Balcão ção" }])));
    const corte = bruto.indexOf(0xc3) + 1;   // no meio do primeiro caractere acentuado
    const corpo = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bruto.slice(0, 20)); c.enqueue(bruto.slice(20, corte)); c.enqueue(bruto.slice(corte)); c.close(); } });
    const r = await gerarLayout(entrada, { f: (async () => new Response(corpo)) as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true });
    if (r.ok) expect(r.proposta.modulos[0]!.nome).toBe("Balcão ção");
  });

  it("evento erro final vira mensagem clara e sem proposta", async () => {
    const f = async () => fluxo([sse("progresso", { etapa: "validando", tentativa: 2 }), sse("erro", { codigo: "IA_RECUSADA", status: 422 })]);
    expect(await gerarLayout(entrada, { f: f as unknown as typeof fetch })).toMatchObject({ ok: false, codigo: "IA_RECUSADA", mensagem: expect.stringContaining("recusou") });
  });

  it("proposta fora do formato é recusada (nunca chega ao editor)", async () => {
    const f = async () => fluxo([sse("proposta", { modulos: [{ type: "geladeira", nome: "x", x: 0, z: 0, w: 1, h: 1, d: 1 }] })]);
    expect(await gerarLayout(entrada, { f: f as unknown as typeof fetch })).toMatchObject({ ok: false, codigo: "IA_PROPOSTA_INVALIDA" });
  });

  it("fluxo que termina sem proposta nem erro", async () => {
    const f = async () => fluxo([sse("progresso", { etapa: "gerando", tentativa: 1 })]);
    expect(await gerarLayout(entrada, { f: f as unknown as typeof fetch })).toMatchObject({ ok: false, mensagem: expect.stringContaining("terminou antes da proposta") });
  });

  it.each([[401, "sessão expirou"], [403, "papel"], [422, "descrição"], [503, "indisponível"]])("HTTP %i antes do fluxo", async (status, trecho) => {
    const r = await gerarLayout(entrada, { f: (async () => json(status, { codigo: "X" })) as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining(trecho) });
  });

  it("429 sem consultas: diz quando renova", async () => {
    const r = await gerarLayout(entrada, { renovaEm: "2026-12-01T03:00:00Z", f: (async () => json(429, { codigo: "IA_LIMITE_PLANO" })) as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, codigo: "IA_LIMITE_PLANO", mensagem: expect.stringContaining("renovam em 1 de dezembro") });
  });

  it("sem rede", async () => {
    const r = await gerarLayout(entrada, { f: (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining("Sem conexão") });
  });

  it("cancelar no meio do fluxo (e antes de começar)", async () => {
    const c = new AbortController();
    const f = async (_u: string, init: RequestInit) => fluxo([sse("progresso", { etapa: "gerando", tentativa: 1 })], { aberto: true, sinal: init.signal as AbortSignal });
    const p = gerarLayout(entrada, { signal: c.signal, f: f as unknown as typeof fetch, onProgresso: () => c.abort() });
    expect(await p).toMatchObject({ ok: false, cancelado: true });
    const antes = new AbortController(); antes.abort();
    const g = async (_u: string, init: RequestInit) => { if (init.signal?.aborted) throw new DOMException("x", "AbortError"); return fluxo([]); };
    expect(await gerarLayout(entrada, { signal: antes.signal, f: g as unknown as typeof fetch })).toMatchObject({ ok: false, cancelado: true });
  });
});

describe("conversão ModuloProposto → módulo do editor", () => {
  let k = 0;
  const id = () => `n${++k}`;

  it("usa os padrões do core (materiais e ferragens), ids novos, Sistema 32 e minifix", () => {
    const m = moduloPropostoParaEditor({ ...balcao, y: 100, drawerPos: "base", shelves: 2, div: 1, rot: 90 }, id);
    const padrao = criarModulo("balcao", {}, () => "p");
    expect(m).toMatchObject({ type: "balcao", nome: "Balcão da pia", x: 0, z: 0, y: 100, rot: 90, w: 1200, h: 720, d: 560, doors: 2, drawers: 1, drawerPos: "base", shelves: 2, div: 1, s32: true, minifix: true });
    expect([m.mat, m.matF, m.matB, m.hinge, m.slide, m.handle]).toEqual([padrao.mat, padrao.matF, padrao.matB, padrao.hinge, padrao.slide, padrao.handle]);
    expect(m.id).toMatch(/^n\d+$/);
    expect(m.ov).toEqual({});
  });

  it("sem y/portas/gavetas usa os padrões do tipo; nome repetido ganha número", () => {
    const m = moduloPropostoParaEditor({ type: "aereo", nome: "Aéreo", x: 10, z: 5, rot: 0, w: 600, h: 700, d: 330 }, id, new Set(["Aéreo"]));
    const padrao = criarModulo("aereo", {}, () => "p");
    expect(m.y).toBe(padrao.y);
    expect(m.doors).toBe(padrao.doors);
    expect(m.nome).toBe("Aéreo 2");
  });

  it("sobreposição: planta e altura, entre propostos e existentes", () => {
    const existente = criarModulo("balcao", { nome: "Balcão 1", x: 0, z: 0 }, () => "e1");
    const s = sobreposicoes([balcao, { ...aereo, y: 1400 }, { ...balcao, nome: "Longe", x: 2000 }], [existente]);
    expect(s).toEqual([{ proposto: "Balcão da pia", com: "Balcão 1", existente: true }]);   // aéreo em y 1400 está acima do balcão
    expect(sobreposicoes([balcao, { ...balcao, nome: "Outro", x: 600 }], [])).toEqual([{ proposto: "Balcão da pia", com: "Outro", existente: false }]);
    // rot 90 troca largura e profundidade
    expect(sobreposicoes([{ ...balcao, rot: 90 }], [criarModulo("balcao", { nome: "B", x: 600, z: 0 }, () => "e2")])).toEqual([]);
    expect(sobreposicoes([{ ...balcao, rot: 90 }], [criarModulo("balcao", { nome: "B", x: 400, z: 0 }, () => "e3")])).toHaveLength(1);
  });
});

let n = 0;
async function criar() {
  let k = 0;
  const ed = criarEditor({ armazem: await abrirArmazem(`ia-${++n}`), calcular: async (p) => calcularResumo(p), gerarId: () => `i${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  await new Promise((r) => setTimeout(r, 10));
  return ed;
}

describe("editor.aplicarPropostos()", () => {
  it("adiciona todos pelo caminho de comandos; desfazerUltimos devolve o projeto", async () => {
    const ed = await criar();
    const antes = ed.projeto.modules.length;
    const r = ed.aplicarPropostos([{ ...balcao, x: 3000 }, { ...aereo, x: 3000 }]);
    expect(r).toEqual({ ok: true, adicionados: 2 });
    expect(ed.projeto.modules).toHaveLength(antes + 2);
    expect(ed.historico.log.at(-1)!.comando).toMatchObject({ t: "modulo.adicionar" });
    ed.desfazerUltimos(2);
    expect(ed.projeto.modules).toHaveLength(antes);
  });

  it("tudo ou nada: um módulo inválido não deixa rastro no projeto nem no histórico", async () => {
    const ed = await criar();
    const antes = ed.projeto.modules.length, log = ed.historico.log.length;
    const r = ed.aplicarPropostos([balcao, { ...aereo, w: -5 }]);
    expect(r.ok).toBe(false);
    expect(ed.projeto.modules).toHaveLength(antes);
    expect(ed.historico.log).toHaveLength(log);
    expect(ed.ultimoErro).toContain("Nada foi alterado");
  });
});

// ---------- painel ----------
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
function api(gerar: () => Response | Promise<Response>, estado: unknown = estadoOk) {
  return vi.fn(async (u: string) => (u === "/v1/ia/estado" ? json(200, estado) : gerar())) as unknown as typeof fetch;
}
const pronto = () => new Promise((r) => setTimeout(r, 20));
const descrever = async (texto = "cozinha em L com pia de 1,20 m e torre quente") => fireEvent.input(await screen.findByLabelText("Descrição do ambiente"), { target: { value: texto } });

describe("PainelIa", () => {
  it("papel sem permissão, demonstração e offline: sem formulário; só dica quando faz sentido", async () => {
    const ed = await criar();
    const a = render(PainelIa, { editor: ed, conta: await contaCom(["producao"]), f: api(() => fluxo([])) });
    expect(screen.getByText(/do dono e dos projetistas/)).toBeTruthy();
    expect(screen.queryByLabelText("Descrição do ambiente")).toBeNull();
    a.unmount();
    const b = render(PainelIa, { editor: ed, conta: await contaCom(null) });
    expect(screen.getByTestId("ia-dica").textContent).toContain("Entre na sua conta");
    b.unmount();
    render(PainelIa, { editor: ed, conta: await contaCom("offline") });
    expect(screen.getByTestId("ia-dica").textContent).toContain("sem conexão");
    expect(screen.queryByRole("button", { name: "Gerar proposta" })).toBeNull();
  });

  it("IA indisponível: some o formulário e mostra a mensagem do UC-02", async () => {
    const ed = await criar();
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([]), { disponivel: false, motivo: "provedor-indisponivel", creditos: null }) });
    expect((await screen.findByTestId("ia-dica")).textContent).toContain("Assistente indisponível no momento");
    expect(screen.queryByRole("button", { name: "Gerar proposta" })).toBeNull();
  });

  it("consultas, contador e botão só com 10+ caracteres", async () => {
    const ed = await criar();
    render(PainelIa, { editor: ed, conta: await contaCom(["projetista"]), f: api(() => fluxo([])) });
    expect((await screen.findByTestId("ia-creditos")).textContent).toContain("47,5");
    expect((screen.getByRole("button", { name: "Gerar proposta" }) as HTMLButtonElement).disabled).toBe(true);
    await descrever("curto");
    expect(screen.getByText(/5 \/ 8\.000/)).toBeTruthy();
    await descrever();
    expect((screen.getByRole("button", { name: "Gerar proposta" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("fluxo: proposta com diff e resumo; só aplica no clique; Desfazer tudo", async () => {
    const ed = await criar();
    const antes = ed.projeto.modules.length;
    const p = proposta([{ ...balcao, x: 3000 }, { ...aereo, x: 3000 }]);
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([sse("progresso", { etapa: "gerando", tentativa: 1 }), sse("proposta", p)])) });
    await descrever();
    await fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));
    await screen.findByTestId("ia-proposta");
    expect(screen.getAllByTestId("ia-modulo")).toHaveLength(2);
    expect(screen.getByTestId("ia-valor").textContent).toMatch(/12\.345,67/);
    expect(screen.getByText("Pia no centro.")).toBeTruthy();
    expect(screen.getByText("Confira a janela.")).toBeTruthy();
    expect(screen.queryByTestId("ia-sobreposicao")).toBeNull();
    expect(ed.projeto.modules).toHaveLength(antes);   // nada muda antes do clique (R4)
    await fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(ed.projeto.modules).toHaveLength(antes + 2);
    await fireEvent.click(screen.getByRole("button", { name: "Desfazer tudo" }));
    expect(ed.projeto.modules).toHaveLength(antes);
  });

  it("avisa sobreposição com módulo existente e Descartar não altera nada", async () => {
    const ed = await criar();
    const antes = ed.projeto.modules.length;
    const p = proposta([{ ...balcao, x: 0, z: 0 }]);   // o gaveteiro e o balcão do exemplo ocupam esse canto
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([sse("proposta", p)])) });
    await descrever();
    await fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));
    expect((await screen.findByTestId("ia-sobreposicao")).textContent).toContain("sobreposição");
    await fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(ed.projeto.modules).toHaveLength(antes);
    expect(ed.historico.podeDesfazer).toBe(false);
    expect(screen.getByLabelText("Descrição do ambiente")).toBeTruthy();
  });

  it("proposta inválida pelo core não pode ser aplicada", async () => {
    const ed = await criar();
    const p = proposta([balcao], { validacao: { valido: false, violacoes: [{ modulo: 0, codigo: "X", mensagem: "Peça maior que a chapa." }], resumo: { modulos: 1, pecas: 1, chapas: 1, totalCentavos: 0 } } });
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => fluxo([sse("proposta", p)])) });
    await descrever();
    await fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));
    await screen.findByTestId("ia-proposta");
    expect((screen.getByRole("button", { name: "Aplicar" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Peça maior que a chapa.")).toBeTruthy();
  });

  it("429: mensagem com a data de renovação e o formulário continua", async () => {
    const ed = await criar();
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f: api(() => json(429, { codigo: "IA_LIMITE_PLANO" })) });
    await descrever();
    await fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));
    expect((await screen.findByTestId("ia-erro")).textContent).toContain("renovam em 1 de dezembro");
  });

  it("Cancelar interrompe a geração e não altera o projeto", async () => {
    const ed = await criar();
    const antes = ed.projeto.modules.length;
    const f = vi.fn(async (u: string, init?: RequestInit) => (u === "/v1/ia/estado" ? json(200, estadoOk) : fluxo([sse("progresso", { etapa: "gerando", tentativa: 1 })], { aberto: true, sinal: init?.signal as AbortSignal }))) as unknown as typeof fetch;
    render(PainelIa, { editor: ed, conta: await contaCom(["dono"]), f });
    await descrever();
    await fireEvent.click(screen.getByRole("button", { name: "Gerar proposta" }));
    await vi.waitFor(() => expect(screen.getByTestId("ia-progresso").textContent).toContain("Gerando o layout"));
    expect(screen.getByTestId("ia-progresso").getAttribute("aria-live")).toBe("polite");
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect((await screen.findByTestId("ia-info")).textContent).toContain("cancelada");
    await pronto();
    expect(ed.projeto.modules).toHaveLength(antes);
    expect(screen.getByRole("button", { name: "Gerar proposta" })).toBeTruthy();
  });

  it("aba Assistente IA: aparece para todos os papéis (F5.3: perguntar e a lista de fichas); sem permissão de gerar, o painel só mostra o que cabe ao papel", async () => {
    const ed = await criar();
    const a = render(Documentos, { editor: ed, conta: await contaCom(["producao"]) });
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toContain("Assistente IA");
    a.unmount();
    render(Documentos, { editor: ed, conta: await contaCom(["projetista"]) });
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toContain("Assistente IA");
  });
});

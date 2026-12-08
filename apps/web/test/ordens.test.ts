// F3.3 (ADR-0019) — fila de ordens de produção no editor: lib (transições, URL, erros) e painel (papéis, ações, estados).
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  ROTULO_AVANCO, ROTULO_STATUS, STATUS_ORDEM, contarPorStatus, criarOrdens, podeMudarStatus, podeVerOrdens, proximoAvanco, proximosStatus, urlArquivo,
  type ResumoOrdem, type StatusOrdem,
} from "../src/lib/ordens";
import PainelProducao from "../src/ui/PainelProducao.svelte";
import BarraTopo from "../src/ui/BarraTopo.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { EstadoSessao, ServicoSessao } from "../src/lib/sessao";

const resp = (status: number, corpo: unknown = {}, cab: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json", ...cab } });
const ordem = (n: number, status: StatusOrdem = "a_fazer"): ResumoOrdem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, numero: n, codigo: `OP-000${n}`, status, projetoId: "p1", projeto: `Cozinha ${n}`, versao: 2, projetoRev: 5,
  criadaEm: "2026-11-09T15:00:00Z", atualizadaEm: "2026-11-09T15:00:00Z",
});
const conta = (papeis: string[] | null) => {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
};

describe("lib/ordens", () => {
  it("rótulos em português com acento", () => {
    expect(STATUS_ORDEM.map((s) => ROTULO_STATUS[s])).toEqual(["A fazer", "Em produção", "Pronta", "Entregue", "Cancelada"]);
    expect(ROTULO_AVANCO).toEqual({ em_producao: "Iniciar produção", pronta: "Marcar pronta", entregue: "Marcar entregue" });
  });

  it("proximosStatus: a_fazer → em_producao → pronta → entregue; cancelar de qualquer um, menos entregue", () => {
    expect(proximosStatus("a_fazer")).toEqual(["em_producao", "cancelada"]);
    expect(proximosStatus("em_producao")).toEqual(["pronta", "cancelada"]);
    expect(proximosStatus("pronta")).toEqual(["entregue", "cancelada"]);
    expect(proximosStatus("entregue")).toEqual([]);
    expect(proximosStatus("cancelada")).toEqual([]);
    expect(proximoAvanco("a_fazer")).toBe("em_producao");
    expect(proximoAvanco("pronta")).toBe("entregue");
    expect(proximoAvanco("entregue")).toBeNull();
    expect(proximoAvanco("cancelada")).toBeNull();
  });

  it("proximosStatus devolve cópia: alterar o resultado não muda as regras", () => {
    proximosStatus("a_fazer").push("entregue");
    expect(proximosStatus("a_fazer")).toEqual(["em_producao", "cancelada"]);
  });

  it("papéis: ver = dono, projetista, produção; mudar = dono, produção", () => {
    expect(["dono", "projetista", "producao", "visitante"].map((p) => podeVerOrdens([p]))).toEqual([true, true, true, false]);
    expect(["dono", "projetista", "producao"].map((p) => podeMudarStatus([p]))).toEqual([true, false, true]);
    expect(podeVerOrdens(undefined)).toBe(false);
  });

  it("urlArquivo usa ordemId (e codifica); etiquetas aceita formato", () => {
    expect(urlArquivo("csv", "abc")).toBe("/v1/exportacoes/csv?ordemId=abc");
    expect(urlArquivo("dxf", "a b")).toBe("/v1/exportacoes/dxf?ordemId=a+b");
    expect(urlArquivo("etiquetas", "abc", { formato: "termica" })).toBe("/v1/exportacoes/etiquetas?ordemId=abc&formato=termica");
    expect(urlArquivo("book", "abc", { formato: "termica" })).toBe("/v1/exportacoes/book?ordemId=abc");
    expect(urlArquivo("csv", "abc", { formato: "termica" })).not.toContain("formato");
  });

  it("contarPorStatus", () => {
    expect(contarPorStatus([ordem(1), ordem(2), ordem(3, "pronta")])).toEqual({ a_fazer: 2, em_producao: 0, pronta: 1, entregue: 0, cancelada: 0 });
  });

  it("listar: com e sem filtro de status; mudarStatus faz POST com o corpo certo", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" ? resp(200, ordem(1, "em_producao")) : resp(200, { itens: [ordem(1)] })));
    const o = criarOrdens(f as unknown as typeof fetch);
    expect(await o.listar()).toEqual({ ok: true, itens: [ordem(1)] });
    await o.listar("em_producao");
    expect(f.mock.calls[0]![0]).toBe("/v1/ordens");
    expect(f.mock.calls[1]![0]).toBe("/v1/ordens?status=em_producao");
    const r = await o.mudarStatus("id-1", "em_producao");
    expect(r).toMatchObject({ ok: true, ordem: { status: "em_producao" } });
    const [url, init] = f.mock.calls[2] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/ordens/id-1/status");
    expect(JSON.parse(init.body as string)).toEqual({ status: "em_producao" });
  });

  it("409 ORDEM_TRANSICAO_INVALIDA: mostra o título e o detalhe do servidor", async () => {
    const f = async () => resp(409, { codigo: "ORDEM_TRANSICAO_INVALIDA", title: "Uma ordem pronta não pode passar para a fazer.", detail: "Próximos passos possíveis: entregue, cancelada." });
    expect(await criarOrdens(f as unknown as typeof fetch).mudarStatus("i", "a_fazer")).toEqual({
      ok: false, mensagem: "Uma ordem pronta não pode passar para a fazer. Próximos passos possíveis: entregue, cancelada.",
    });
  });

  it.each([
    [401, {}, "sessão expirou"],
    [403, { title: "Só o dono e a produção mudam o status da ordem" }, "Só o dono e a produção"],
    [404, { title: "Ordem de produção não encontrada" }, "não encontrada"],
    [500, {}, "Tente de novo"],
  ])("HTTP %i: mensagem clara", async (status, corpo, texto) => {
    const r = await criarOrdens((async () => resp(status, corpo)) as unknown as typeof fetch).mudarStatus("i", "pronta");
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining(texto) });
  });

  it("sem conexão: mensagem, sem exceção", async () => {
    const o = criarOrdens((async () => { throw new TypeError("offline"); }) as unknown as typeof fetch);
    expect(await o.listar()).toEqual({ ok: false, mensagem: "Sem conexão com o servidor agora." });
    expect(await o.obter("x")).toMatchObject({ ok: false });
    expect(await o.baixar("csv", ordem(1))).toMatchObject({ ok: false });
  });

  it("baixar: pede ordemId e usa o nome do cabeçalho; erro vira mensagem", async () => {
    const f = vi.fn(async (_url: string) => new Response("a;b", { status: 200, headers: { "content-disposition": 'attachment; filename="OP-0001-corte.csv"' } }));
    const r = await criarOrdens(f as unknown as typeof fetch).baixar("csv", ordem(1));
    expect(r).toMatchObject({ ok: true, nome: "OP-0001-corte.csv" });
    expect(f.mock.calls[0]![0]).toBe(`/v1/exportacoes/csv?ordemId=${ordem(1).id}`);
    const sem = await criarOrdens((async () => new Response("x", { status: 200 })) as unknown as typeof fetch).baixar("dxf", ordem(2));
    expect(sem).toMatchObject({ ok: true, nome: "OP-0002.dxf" });
    // DXF por peça (SPEC-005 v1.4): ZIP; sem cabeçalho, o nome padrão termina em .zip
    const zip = vi.fn(async (_url: string) => new Response(new Uint8Array([0x50, 0x4b, 3, 4]), { status: 200 }));
    expect(await criarOrdens(zip as unknown as typeof fetch).baixar("dxf-pecas", ordem(2))).toMatchObject({ ok: true, nome: "OP-0002-pecas.zip" });
    expect(zip.mock.calls[0]![0]).toBe(`/v1/exportacoes/dxf-pecas?ordemId=${ordem(2).id}`);
    expect(await criarOrdens((async () => new Response("1;2", { status: 200 })) as unknown as typeof fetch).baixar("cortecloud", ordem(2))).toMatchObject({ ok: true, nome: "OP-0002-cortecloud.txt" });
    const erro = await criarOrdens((async () => resp(500)) as unknown as typeof fetch).baixar("dxf", ordem(1));
    expect(erro).toMatchObject({ ok: false, mensagem: expect.stringContaining("gerar o arquivo") });
  });
});

describe("painel Produção", () => {
  const montar = async (papeis: string[], f: unknown, extra: Record<string, unknown> = {}) => {
    const c = conta(papeis); await c.carregar();
    render(PainelProducao, { conta: c, ordens: criarOrdens(f as typeof fetch), ...extra });
  };
  const lista = (itens: ResumoOrdem[]) => vi.fn(async (url: string, init?: RequestInit) => (init?.method === "POST" ? resp(200, ordem(1, "em_producao")) : resp(200, { itens })));

  it("abas com contagem; mostra cartões da aba escolhida", async () => {
    await montar(["producao"], lista([ordem(1), ordem(2), ordem(3, "pronta")]));
    await vi.waitFor(() => expect(screen.getByText("OP-0001")).toBeTruthy());
    expect(screen.getByRole("tab", { name: /A fazer\s*2/ }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /Pronta\s*1/ })).toBeTruthy();
    expect(screen.queryByText("OP-0003")).toBeNull();
    await fireEvent.click(screen.getByRole("tab", { name: /Pronta/ }));
    expect(screen.getByText("OP-0003")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Marcar entregue" })).toBeTruthy();
  });

  it("produção: Iniciar produção faz POST, move o cartão e avisa", async () => {
    const f = lista([ordem(1)]);
    const avisar = vi.fn();
    await montar(["producao"], f, { avisar });
    await vi.waitFor(() => screen.getByText("OP-0001"));
    await fireEvent.click(screen.getByRole("button", { name: "Iniciar produção" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith("OP-0001: em produção."));
    const post = f.mock.calls.find(([, i]) => i?.method === "POST")!;
    expect(post[0]).toBe(`/v1/ordens/${ordem(1).id}/status`);
    expect(screen.queryByText("OP-0001")).toBeNull();    // saiu de "A fazer"
    expect(screen.getByRole("tab", { name: /Em produção\s*1/ })).toBeTruthy();
  });

  it("cancelar pede confirmação: recusando, nada é enviado", async () => {
    const f = lista([ordem(1)]);
    await montar(["dono"], f);
    await vi.waitFor(() => screen.getByText("OP-0001"));
    const conf = vi.spyOn(window, "confirm").mockReturnValue(false);
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(f.mock.calls.some(([, i]) => i?.method === "POST")).toBe(false);
    conf.mockReturnValue(true);
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    await vi.waitFor(() => expect(JSON.parse(String(f.mock.calls.find(([, i]) => i?.method === "POST")![1]!.body))).toEqual({ status: "cancelada" }));
    conf.mockRestore();
  });

  it("projetista vê a fila sem botões de mudança de status", async () => {
    await montar(["projetista"], lista([ordem(1)]));
    await vi.waitFor(() => screen.getByText("OP-0001"));
    expect(screen.queryByRole("button", { name: "Iniciar produção" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Plano de corte (CSV)" })).toBeTruthy();
  });

  it("papel sem acesso: explica e não chama a API", async () => {
    const f = vi.fn();
    await montar(["visitante"], f);
    expect(screen.getByText(/ficam com o dono, os projetistas e a produção/)).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });

  it("409: mostra a mensagem do servidor e atualiza a fila", async () => {
    let n = 0;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return resp(409, { codigo: "ORDEM_TRANSICAO_INVALIDA", title: "Uma ordem pronta não pode passar para em produção.", detail: "Próximos passos possíveis: entregue." });
      return resp(200, { itens: [ordem(1, ++n === 1 ? "a_fazer" : "pronta")] });
    });
    await montar(["producao"], f);
    await vi.waitFor(() => screen.getByText("OP-0001"));
    await fireEvent.click(screen.getByRole("button", { name: "Iniciar produção" }));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Uma ordem pronta não pode passar para em produção. Próximos passos possíveis: entregue."));
    await vi.waitFor(() => expect(screen.getByRole("tab", { name: /Pronta\s*1/ })).toBeTruthy());
  });

  it("estados: vazio, erro de listagem e Atualizar recarrega", async () => {
    let falha = true;
    const f = vi.fn(async () => (falha ? resp(500) : resp(200, { itens: [] })));
    await montar(["producao"], f);
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Tente de novo"));
    falha = false;
    await fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
    await vi.waitFor(() => expect(screen.getByText(/Nenhuma ordem em “A fazer”/)).toBeTruthy());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("atualiza ao focar a janela", async () => {
    const f = lista([ordem(1)]);
    await montar(["producao"], f);
    await vi.waitFor(() => screen.getByText("OP-0001"));
    const antes = f.mock.calls.length;
    await fireEvent.focus(window);
    await vi.waitFor(() => expect(f.mock.calls.length).toBe(antes + 1));
  });

  it("Etiquetas é link para outra aba com ordemId; CSV baixa pelo servidor", async () => {
    const f = vi.fn(async (url: string) => (url.startsWith("/v1/exportacoes/csv") ? new Response("x", { status: 200 }) : resp(200, { itens: [ordem(1)] })));
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = () => {};
    const avisar = vi.fn();
    await montar(["producao"], f, { avisar });
    await vi.waitFor(() => screen.getByText("OP-0001"));
    const grupo = screen.getByRole("group", { name: "Arquivos de OP-0001" });
    const link = within(grupo).getByRole("link", { name: "Etiquetas" });
    expect(link.getAttribute("href")).toBe(`/v1/exportacoes/etiquetas?ordemId=${ordem(1).id}`);
    expect(link.getAttribute("target")).toBe("_blank");
    await fireEvent.click(within(grupo).getByRole("button", { name: "Plano de corte (CSV)" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith(expect.stringContaining("baixado")));
  });

  it("ordem cancelada não oferece arquivos nem ações", async () => {
    await montar(["dono"], lista([ordem(1, "cancelada")]));
    await vi.waitFor(() => screen.getByRole("tab", { name: /Cancelada\s*1/ }));
    await fireEvent.click(screen.getByRole("tab", { name: /Cancelada/ }));
    expect(screen.getByText("OP-0001")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancelar" })).toBeNull();
    expect(screen.queryByRole("group", { name: /Arquivos/ })).toBeNull();
  });
});

describe("botão Produção na barra", () => {
  async function barra(estado: EstadoSessao | null, aoAbrirProducao = vi.fn()) {
    const s: ServicoSessao = { obter: async () => estado, entrar: vi.fn(), sair: vi.fn(async () => {}) };
    const c = criarConta(s); await c.carregar();
    const ed = criarEditor({ armazem: await abrirArmazem(`ordens-${Math.random()}`), calcular: async (p) => calcularResumo(p), gerarId: () => `c${Math.random()}`, agora: () => Date.now(), atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    render(BarraTopo, { editor: ed, tema: "light", aoTrocarTema: () => {}, avisar: () => {}, conta: c, aoAbrirProducao });
    return aoAbrirProducao;
  }

  it("aparece com login e papel que vê ordens; abre o painel ao clicar", async () => {
    const abrir = await barra({ autenticado: true, papeis: ["producao"] });
    await fireEvent.click(screen.getByRole("button", { name: "Empresa" }));
    await fireEvent.click(screen.getByRole("button", { name: "Produção" }));
    expect(abrir).toHaveBeenCalled();
  });

  it.each([
    ["demonstração", { autenticado: false }],
    ["offline", null],
    ["papel sem acesso", { autenticado: true, papeis: ["visitante"] }],
    ["sem papéis", { autenticado: true }],
  ] as const)("não aparece: %s", async (_n, estado) => {
    await barra(estado as EstadoSessao | null);
    expect(screen.queryByRole("button", { name: "Empresa" })).toBeNull();   // sem nenhum item, o menu Empresa nem aparece
    expect(screen.queryByRole("button", { name: "Produção" })).toBeNull();
  });
});

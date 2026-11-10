// F3.1 — versões de orçamento no editor: emitir sincroniza antes e congela a revisão da tela; erros explicados.
import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { criarOrcamentos, type ResumoOrcamento } from "../src/lib/orcamentos";
import VersoesOrcamento from "../src/ui/VersoesOrcamento.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import type { ServicoSessao } from "../src/lib/sessao";
import type { Sincronizador } from "../src/lib/sincronizador.svelte";

const resp = (status: number, corpo: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(corpo), { status });
const versao = (v: number, status: ResumoOrcamento["status"] = "emitido"): ResumoOrcamento =>
  ({ id: `00000000-0000-4000-8000-00000000000${v}`, projetoId: "p1", versao: v, projetoRev: 3, status, total: 1234567, emitidoEm: "2026-11-09T15:00:00Z", validoAte: "2026-11-24T15:00:00Z" });
const pronto = async () => ({ projetoId: "p1", rev: 3 });

describe("criarOrcamentos", () => {
  it("emitir: POST com projeto e revisão sincronizados", async () => {
    const f = vi.fn(async () => resp(201, versao(1)));
    const r = await criarOrcamentos(f as unknown as typeof fetch).emitir(pronto);
    expect(r).toMatchObject({ ok: true, orcamento: { versao: 1 } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/orcamentos");
    expect(JSON.parse(init.body as string)).toEqual({ projetoId: "p1", rev: 3 });
  });

  it("409 (o projeto mudou no meio): sincroniza de novo e tenta mais uma vez", async () => {
    const preparar = vi.fn(pronto);
    let n = 0;
    const f = vi.fn(async () => (++n === 1 ? resp(409) : resp(201, versao(2))));
    expect(await criarOrcamentos(f as unknown as typeof fetch).emitir(preparar)).toMatchObject({ ok: true, orcamento: { versao: 2 } });
    expect(preparar).toHaveBeenCalledTimes(2);
  });

  it.each([
    [422, { codigo: "ORC_ITEM_SEM_PRECO", refs: ["X-1"] }, "sem preço", ["X-1"]],
    [422, { codigo: "ORC_PLANO_COM_SOBRA", pecas: ["P3"] }, "maiores que a chapa", ["P3"]],
    [403, {}, "papel", undefined],
    [401, {}, "sessão expirou", undefined],
  ])("HTTP %i: mensagem clara", async (status, corpo, texto, refs) => {
    const r = await criarOrcamentos((async () => resp(status, corpo)) as unknown as typeof fetch).emitir(pronto);
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining(texto) });
    if (refs) expect(r).toMatchObject({ refs });
  });

  it("sem sincronização possível (demonstração/offline): explica e não chama o servidor", async () => {
    const f = vi.fn();
    const r = await criarOrcamentos(f as unknown as typeof fetch).emitir(async () => ({ erro: "desligado" as const }));
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining("Entre na sua conta") });
    expect(f).not.toHaveBeenCalled();
  });

  it("listar: projeto que ainda não está na nuvem (404) = nenhuma versão; proposta pela versão emitida", async () => {
    const o = criarOrcamentos((async () => resp(404)) as unknown as typeof fetch);
    expect(await o.listar("p1")).toEqual({ ok: true, itens: [] });
    expect(o.urlProposta("abc")).toBe("/v1/exportacoes/proposta?orcamentoId=abc");
  });
});

function conta(papeis: string[] | null) {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
}
const sync = { prepararExportacao: vi.fn(pronto) } as unknown as Sincronizador;

describe("gerarLink", () => {
  it("201: URL completa com a origem do app; 409: mensagem do servidor", async () => {
    const ok = criarOrcamentos((async () => resp(201, { token: "t", caminho: "/p/o/abc" })) as unknown as typeof fetch);
    expect(await ok.gerarLink("id1", "https://app.exemplo.com")).toEqual({ ok: true, url: "https://app.exemplo.com/p/o/abc" });
    const nao = criarOrcamentos((async () => resp(409, { title: "Há uma versão mais nova desta proposta." })) as unknown as typeof fetch);
    expect(await nao.gerarLink("id1", "x")).toEqual({ ok: false, mensagem: "Há uma versão mais nova desta proposta." });
  });
});

describe("painel Orçamentos emitidos", () => {
  it("Enviar ao cliente: gera o link, mostra para copiar e oferece o WhatsApp com a mensagem pronta", async () => {
    const c = conta(["dono"]); await c.carregar();
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/link") && init?.method === "POST") return resp(201, { token: "t", caminho: "/p/o/" + "A".repeat(43) });
      return resp(200, { itens: [versao(1)] });
    });
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, orcamentos: criarOrcamentos(f as unknown as typeof fetch) });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Enviar ao cliente" })).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "Enviar ao cliente" }));
    const link = (await screen.findByLabelText(/Link da proposta v1/)) as HTMLInputElement;
    expect(link.value).toMatch(/\/p\/o\/A{43}$/);
    const whats = screen.getByRole("link", { name: "Enviar pelo WhatsApp" }) as HTMLAnchorElement;
    expect(decodeURIComponent(whats.href)).toContain(link.value);
    expect(whats.rel).toContain("noopener");
  });

  it("WhatsApp de versão aprovável: resumo + link de aprovação na mensagem", async () => {
    const c = conta(["dono"]); await c.carregar();
    const caminho = "/p/o/" + "B".repeat(43);
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/link") && init?.method === "POST") return resp(201, { token: "t", caminho });
      if (url.startsWith("/v1/exportacoes/whatsapp")) return new Response("*Cozinha* · Orçamento v1\n*Total: R$ 10,00*", { status: 200 });
      return resp(200, { itens: [versao(1)] });
    });
    const aba = { opener: {}, location: { href: "" }, close: vi.fn() };
    const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, orcamentos: criarOrcamentos(f as unknown as typeof fetch) });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "WhatsApp" })).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    await vi.waitFor(() => expect(aba.location.href).toContain("wa.me"));
    const texto = decodeURIComponent(aba.location.href.split("text=")[1]!);
    expect(texto).toContain("*Total: R$ 10,00*");
    expect(texto).toContain("aprove por aqui: " + location.origin + caminho);
    expect(aba.opener).toBeNull();
    abrir.mockRestore();
  });

  it("WhatsApp de versão já aprovada: só o resumo, sem gerar link", async () => {
    const c = conta(["dono"]); await c.carregar();
    const f = vi.fn(async (url: string) => (url.startsWith("/v1/exportacoes/whatsapp") ? new Response("resumo", { status: 200 }) : resp(200, { itens: [versao(1, "aprovado")] })));
    const aba = { opener: {}, location: { href: "" }, close: vi.fn() };
    const abrir = vi.spyOn(window, "open").mockReturnValue(aba as unknown as Window);
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, orcamentos: criarOrcamentos(f as unknown as typeof fetch) });
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "WhatsApp" })).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "WhatsApp" }));
    await vi.waitFor(() => expect(aba.location.href).toContain("wa.me"));
    expect(decodeURIComponent(aba.location.href.split("text=")[1]!)).toBe("resumo");
    expect(f.mock.calls.some(([u]) => String(u).endsWith("/link"))).toBe(false);
    abrir.mockRestore();
  });

  it("versão aprovada ou substituída não mostra 'Enviar ao cliente'", async () => {
    const c = conta(["dono"]); await c.carregar();
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, orcamentos: criarOrcamentos((async () => resp(200, { itens: [versao(2, "aprovado"), versao(1, "substituido")] })) as unknown as typeof fetch) });
    await vi.waitFor(() => expect(screen.getByText("Aprovado")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Enviar ao cliente" })).toBeNull();
  });

  it("lista versões com status; emitir avisa a versão e recarrega a lista", async () => {
    const c = conta(["dono"]); await c.carregar();
    let lista = [versao(1)];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/v1/orcamentos" && init?.method === "POST") { lista = [versao(2), versao(1, "substituido")]; return resp(201, versao(2)); }
      return resp(200, { itens: lista });
    });
    const avisar = vi.fn();
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, avisar, orcamentos: criarOrcamentos(f as unknown as typeof fetch) });
    await vi.waitFor(() => expect(screen.getByText("v1")).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "Emitir orçamento" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith(expect.stringContaining("v2 emitido")));
    await vi.waitFor(() => expect(screen.getByText("Substituído")).toBeTruthy());
  });

  it("plano com peça maior que a chapa: botão desabilitado (o servidor recusaria)", async () => {
    const c = conta(["projetista"]); await c.carregar();
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, bloqueado: true, orcamentos: criarOrcamentos((async () => resp(200, { itens: [] })) as unknown as typeof fetch) });
    await vi.waitFor(() => expect((screen.getByRole("button", { name: "Emitir orçamento" }) as HTMLButtonElement).disabled).toBe(true));
  });

  it("papel produção: não vê orçamentos (dados do cliente e preços)", async () => {
    const c = conta(["producao"]); await c.carregar();
    const f = vi.fn();
    render(VersoesOrcamento, { projetoId: "p1", conta: c, sync, orcamentos: criarOrcamentos(f as unknown as typeof fetch) });
    expect(screen.queryByRole("button", { name: "Emitir orçamento" })).toBeNull();
    expect(screen.getByText(/ficam com o dono e os projetistas/)).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });
});

// F2.3 — login no editor pelo BFF: o front só pergunta "quem sou eu", navega para entrar/sair e nunca vê tokens.
import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import Conta from "../src/ui/Conta.svelte";
import { criarServicoSessao, type ServicoSessao } from "../src/lib/sessao";

const tick = () => new Promise((r) => setTimeout(r, 10));
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

describe("serviço de sessão", () => {
  it("lê a sessão do BFF com o cookie da própria origem", async () => {
    const f = vi.fn(async () => resposta({ autenticado: true, usuario: { nome: "Bruno" }, papeis: ["dono"] }));
    expect(await criarServicoSessao(f as typeof fetch).obter()).toEqual({ autenticado: true, usuario: { nome: "Bruno" }, papeis: ["dono"] });
    expect(f).toHaveBeenCalledWith("/auth/sessao", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("servidor fora, 404 ou resposta estranha: null (editor segue local)", async () => {
    for (const f of [async () => { throw new TypeError("offline"); }, async () => resposta({}, 404), async () => resposta({ ok: 1 })]) {
      expect(await criarServicoSessao(f as typeof fetch).obter()).toBeNull();
    }
  });

  it("entrar navega para o BFF com o retorno codificado", () => {
    const navegar = vi.fn();
    criarServicoSessao(fetch, navegar).entrar("/projetos/a b");
    expect(navegar).toHaveBeenCalledWith("/auth/login?retorno=%2Fprojetos%2Fa%20b");
  });

  it("sair faz POST e segue para a saída do provedor (só https)", async () => {
    const navegar = vi.fn();
    const f = vi.fn(async () => resposta({ redirecionar: "https://auth.exemplo.com/oidc/v1/end_session?x=1" }));
    await criarServicoSessao(f as typeof fetch, navegar).sair();
    expect(f).toHaveBeenCalledWith("/auth/logout", expect.objectContaining({ method: "POST" }));
    expect(navegar).toHaveBeenCalledWith("https://auth.exemplo.com/oidc/v1/end_session?x=1");
  });

  it("sair ignora destino não https (javascript:, http:) e volta ao editor", async () => {
    for (const destino of ["javascript:alert(1)", "http://malicioso.com"]) {
      const navegar = vi.fn();
      await criarServicoSessao((async () => resposta({ redirecionar: destino })) as typeof fetch, navegar).sair();
      expect(navegar).toHaveBeenCalledWith("/");
    }
  });
});

function servicoFalso(estado: Awaited<ReturnType<ServicoSessao["obter"]>>) {
  return { obter: vi.fn(async () => estado), entrar: vi.fn(), sair: vi.fn(async () => {}) } satisfies ServicoSessao;
}

describe("Conta (barra do topo)", () => {
  it("sem sessão: botão Entrar leva ao login", async () => {
    const s = servicoFalso({ autenticado: false });
    render(Conta, { avisar: () => {}, servico: s });
    await tick();
    await fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(s.entrar).toHaveBeenCalled();
  });

  it("com sessão: nome, papéis e Sair", async () => {
    const s = servicoFalso({ autenticado: true, usuario: { nome: "Bruno Bronks", email: "b@exemplo.com" }, papeis: ["dono", "producao"] });
    render(Conta, { avisar: () => {}, servico: s });
    await tick();
    expect(screen.getByLabelText("Conta de Bruno Bronks")).toBeTruthy();
    expect(screen.getByText("BB")).toBeTruthy();
    expect(screen.getByText("Dono · Produção")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(s.sair).toHaveBeenCalled();
  });

  it("servidor inacessível: indica Offline, sem botão de login", async () => {
    render(Conta, { avisar: () => {}, servico: servicoFalso(null) });
    await tick();
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Entrar" })).toBeNull();
  });

  it("?login=recusado: avisa e limpa a URL", async () => {
    history.replaceState(null, "", "/?login=recusado&x=1");
    const avisar = vi.fn();
    render(Conta, { avisar, servico: servicoFalso({ autenticado: false }) });
    await tick();
    expect(avisar).toHaveBeenCalledWith(expect.stringContaining("não tem acesso"));
    expect(location.search).toBe("?x=1");
    history.replaceState(null, "", "/");
  });
});

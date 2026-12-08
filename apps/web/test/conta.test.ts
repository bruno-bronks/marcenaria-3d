// F2.3 — login no editor pelo BFF: o front só pergunta "quem sou eu", navega para entrar/sair e nunca vê tokens.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Conta from "../src/ui/Conta.svelte";
import AvisoDemonstracao from "../src/ui/AvisoDemonstracao.svelte";
import BarraTopo from "../src/ui/BarraTopo.svelte";
import { criarServicoSessao, type ServicoSessao } from "../src/lib/sessao";
import { criarConta } from "../src/lib/conta.svelte";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";

const tick = () => new Promise((r) => setTimeout(r, 10));
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

describe("conta: volta sozinha depois de uma falha passageira do servidor", () => {
  const servico = (respostas: (Awaited<ReturnType<ServicoSessao["obter"]>>)[]) => {
    const obter = vi.fn(async () => (respostas.length > 1 ? respostas.shift()! : respostas[0]!));
    return { obter, entrar: vi.fn(), sair: vi.fn() } as unknown as ServicoSessao & { obter: typeof obter };
  };

  it("offline: tenta de novo em 5 s, 10 s, 20 s… (até 60 s) e para quando o servidor responde", async () => {
    vi.useFakeTimers();
    try {
      const s = servico([null, null, { autenticado: false }]);
      const c = criarConta(s);
      await c.carregar();
      expect(c.estado).toBeNull();
      const parar = c.vigiar();
      await vi.advanceTimersByTimeAsync(4_999);
      expect(s.obter).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(s.obter).toHaveBeenCalledTimes(2);                 // 5 s: ainda fora
      await vi.advanceTimersByTimeAsync(10_000);
      expect(s.obter).toHaveBeenCalledTimes(3);                 // +10 s: respondeu
      expect(c.estado).toEqual({ autenticado: false });
      await vi.advanceTimersByTimeAsync(120_000);
      expect(s.obter).toHaveBeenCalledTimes(3);                 // respondeu: não insiste mais
      parar();
    } finally { vi.useRealTimers(); }
  });

  it("offline: a rede voltar ou a aba voltar a ficar visível tenta na hora; parar() desliga tudo", async () => {
    vi.useFakeTimers();
    try {
      const s = servico([null, { autenticado: true, usuario: { nome: "B" }, papeis: [] }]);
      const c = criarConta(s);
      await c.carregar();
      const parar = c.vigiar();
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(c.autenticado).toBe(true);
      parar();
      const s2 = servico([null]);
      const c2 = criarConta(s2);
      await c2.carregar();
      c2.vigiar()();                                             // parada imediata
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(s2.obter).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});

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
function contaCom(estado: Awaited<ReturnType<ServicoSessao["obter"]>>) {
  const servico = servicoFalso(estado);
  return { servico, conta: criarConta(servico) };
}

describe("Conta (barra do topo)", () => {
  it("sem sessão: botão Entrar leva ao login", async () => {
    const { servico, conta } = contaCom({ autenticado: false });
    render(Conta, { conta, avisar: () => {} });
    await tick();
    await fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(servico.entrar).toHaveBeenCalled();
  });

  it("com sessão: nome, papéis e Sair", async () => {
    const { servico, conta } = contaCom({ autenticado: true, usuario: { nome: "Bruno Bronks", email: "b@exemplo.com" }, papeis: ["dono", "producao"] });
    render(Conta, { conta, avisar: () => {} });
    await tick();
    expect(screen.getByRole("button", { name: "Conta de Bruno Bronks" })).toBeTruthy();
    expect(screen.getByText("BB")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Conta de Bruno Bronks" }));
    expect(screen.getByText("Dono · Produção")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Sair" }));
    expect(servico.sair).toHaveBeenCalled();
  });

  it("servidor inacessível: indica Offline, sem botão de login", async () => {
    render(Conta, { conta: contaCom(null).conta, avisar: () => {} });
    await tick();
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Entrar" })).toBeNull();
  });

  it("?login=recusado: avisa e limpa a URL", async () => {
    history.replaceState(null, "", "/?login=recusado&x=1");
    const avisar = vi.fn();
    render(Conta, { conta: contaCom({ autenticado: false }).conta, avisar });
    await tick();
    expect(avisar).toHaveBeenCalledWith(expect.stringContaining("não tem acesso"));
    expect(location.search).toBe("?x=1");
    history.replaceState(null, "", "/");
  });
});

describe("modo demonstração (meio-termo)", () => {
  beforeEach(() => sessionStorage.clear());

  it("faixa aparece só quando o servidor confirma que não há sessão", async () => {
    for (const [estado, aparece] of [[{ autenticado: false }, true], [{ autenticado: true }, false], [null, false]] as const) {
      const { conta } = contaCom(estado);
      await conta.carregar();
      const { unmount } = render(AvisoDemonstracao, { conta });
      expect(!!screen.queryByRole("region", { name: "Modo demonstração" })).toBe(aparece);
      unmount();
    }
  });

  it("faixa: Entrar leva ao login; ✕ fecha e não volta nesta aba", async () => {
    const { servico, conta } = contaCom({ autenticado: false });
    await conta.carregar();
    const r = render(AvisoDemonstracao, { conta });
    await fireEvent.click(within(screen.getByRole("region", { name: "Modo demonstração" })).getByRole("button", { name: "Entrar" }));
    expect(servico.entrar).toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "Fechar aviso de demonstração" }));
    expect(screen.queryByRole("region", { name: "Modo demonstração" })).toBeNull();
    r.unmount();
    render(AvisoDemonstracao, { conta });
    expect(screen.queryByRole("region", { name: "Modo demonstração" })).toBeNull();
  });

  async function barra(estado: Awaited<ReturnType<ServicoSessao["obter"]>>) {
    const { conta } = contaCom(estado);
    const ed = criarEditor({ armazem: await abrirArmazem(`conta-${Math.random()}`), calcular: async (p) => calcularResumo(p), gerarId: () => `c${Math.random()}`, agora: () => Date.now(), atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    const criarUrl = vi.fn(() => "blob:x");
    URL.createObjectURL = criarUrl;
    URL.revokeObjectURL = () => {};
    render(BarraTopo, { editor: ed, tema: "light", aoTrocarTema: () => {}, avisar: () => {}, conta });
    await tick();
    await fireEvent.click(screen.getByRole("button", { name: "Projeto" }));
    await fireEvent.click(screen.getByRole("button", { name: "Exportar projeto" }));
    return { criarUrl };
  }

  it("F6.2: a barra do topo tem o link Ajuda, que abre /ajuda em nova aba sem dar acesso à janela de origem (com e sem login)", async () => {
    for (const estado of [{ autenticado: true, usuario: { nome: "B" } }, { autenticado: false }] as const) {
      await barra(estado);
      await fireEvent.click(screen.getByRole("button", { name: /^(Conta de |Ajuda e tema)/ }));
      const link = screen.getByRole("link", { name: /^Ajuda/ }) as HTMLAnchorElement;
      expect(link.getAttribute("href")).toBe("/ajuda");
      expect(link.target).toBe("_blank");
      expect(link.rel).toContain("noopener");
      expect(link.textContent).toContain("(abre em nova aba)");
      cleanup();
    }
  });

  it("botão Documentos rola até a seção e põe o foco nela", async () => {
    const secao = document.createElement("section");
    secao.id = "documentos"; secao.tabIndex = -1;
    const rolar = vi.fn();
    secao.scrollIntoView = rolar;
    document.body.append(secao);
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q })) as unknown as typeof window.matchMedia;
    await barra({ autenticado: true, usuario: { nome: "B" } });
    await fireEvent.click(screen.getByRole("button", { name: "Documentos" }));
    expect(rolar).toHaveBeenCalledWith(expect.objectContaining({ block: "start" }));
    expect(document.activeElement).toBe(secao);
    secao.remove();
  });

  it("exportar em demonstração: pede login e não gera o arquivo", async () => {
    const { criarUrl } = await barra({ autenticado: false });
    expect(screen.getByRole("heading", { name: "Entre para exportar" })).toBeTruthy();
    expect(criarUrl).not.toHaveBeenCalled();
  });

  it("exportar logado ou offline (local-first): gera o arquivo", async () => {
    for (const estado of [{ autenticado: true, usuario: { nome: "B" } }, null]) {
      const { criarUrl } = await barra(estado);
      expect(criarUrl).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});

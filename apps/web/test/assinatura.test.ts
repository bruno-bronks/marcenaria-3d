// F3.5a — plano, limites e avisos na web (SPEC-007 R9–R11).
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  criarAssinaturaApi, diasAte, limite, preco, resumoDaSituacao, textoDoAviso, type Assinatura,
} from "../src/lib/assinatura";
import PainelPlano from "../src/ui/PainelPlano.svelte";
import BarraTopo from "../src/ui/BarraTopo.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { ServicoSessao } from "../src/lib/sessao";

const resp = (status: number, corpo: unknown = {}) =>
  new Response(status === 204 ? null : JSON.stringify(corpo), { status, headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json" } });
const conta = (papeis: string[] | null) => {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
};
const AGORA = Date.UTC(2026, 10, 12, 15);
const PLANOS = [
  { id: "inicial", nome: "Inicial", mensal: 0, anual: null, usuarios: 1, projetosAtivos: 3 },
  { id: "oficina", nome: "Oficina", mensal: 14_900, anual: 149_000, usuarios: 5, projetosAtivos: 50 },
  { id: "industria", nome: "Indústria", mensal: 39_900, anual: 399_000, usuarios: 20, projetosAtivos: null },
] as const;
const base = (extra: Partial<Assinatura> = {}): Assinatura => ({
  plano: "oficina", situacao: "teste", planoPago: null, fimTeste: "2026-11-26T15:00:00.000Z", fimPago: null, fimCarencia: null,
  limites: { usuarios: 5, projetosAtivos: 50 }, uso: { projetosAtivos: 2 }, aviso: null, planos: [...PLANOS], cobrancaHabilitada: false, ...extra,
});

describe("lib/assinatura", () => {
  it("preços, limites e datas em português", () => {
    expect(preco(0)).toBe("Grátis");
    expect(preco(14_900).replace(/\s/g, " ")).toBe("R$ 149,00");
    expect(preco(399_000).replace(/\s/g, " ")).toBe("R$ 3.990,00");
    expect([limite(1, "pessoa", "pessoas"), limite(5, "pessoa", "pessoas"), limite(null, "pessoa", "pessoas")]).toEqual(["1 pessoa", "5 pessoas", "pessoas sem limite"]);
    expect(diasAte("2026-11-14T15:00:00.000Z", AGORA)).toBe(2);
    expect(diasAte("2026-11-01T00:00:00.000Z", AGORA)).toBe(0);
  });

  it("textos de aviso (R11) e resumo da situação", () => {
    expect(textoDoAviso(base(), AGORA)).toBeNull();
    expect(textoDoAviso(base({ aviso: { tipo: "teste_acabando", ate: "2026-11-13T15:00:00.000Z" } }), AGORA)).toMatch(/^O período de teste termina amanhã \(13\/11\/2026\)\. .*nada é apagado/);
    expect(textoDoAviso(base({ plano: "industria", situacao: "ativa", aviso: { tipo: "vencimento_proximo", ate: "2026-11-17T15:00:00.000Z" } }), AGORA)).toBe("O plano Indústria vence em 5 dias (17/11/2026).");
    expect(textoDoAviso(base({ situacao: "carencia", aviso: { tipo: "carencia", ate: "2026-11-12T20:00:00.000Z" } }), AGORA)).toMatch(/atrasado.*Inicial hoje/);
    expect(resumoDaSituacao(base())).toBe("Teste do plano Oficina até 26/11/2026.");
    expect(resumoDaSituacao(base({ plano: "industria", situacao: "cortesia" }))).toBe("Plano Indústria sem vencimento.");
    expect(resumoDaSituacao(base({ plano: "inicial", situacao: "gratuita" }))).toBe("Plano Inicial, gratuito.");
  });

  it("api: 402 vira a mensagem do servidor; arquivar e desarquivar usam POST", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/desarquivar")) return resp(402, { codigo: "PLANO_LIMITE_PROJETOS", title: "O plano atual não permite mais projetos ativos", detail: "Arquive um projeto ou mude de plano." });
      if (url.endsWith("/arquivar")) { expect(init?.method).toBe("POST"); return resp(204); }
      if (url.startsWith("/v1/projetos?arquivados=true")) return resp(200, { itens: [{ id: "p1", nome: "Antigo", qtdModulos: 2, atualizadoEm: "2026-10-01T00:00:00Z" }] });
      return resp(200, base());
    });
    const api = criarAssinaturaApi(f as unknown as typeof fetch);
    expect(await api.arquivar("p 1")).toEqual({ ok: true });
    expect(f.mock.calls[0]![0]).toBe("/v1/projetos/p%201/arquivar");
    expect(await api.desarquivar("p1")).toEqual({ ok: false, codigo: "PLANO_LIMITE_PROJETOS", mensagem: "O plano atual não permite mais projetos ativos. Arquive um projeto ou mude de plano." });
    expect(await api.arquivados()).toMatchObject({ ok: true, itens: [{ id: "p1" }] });
    expect(await api.obter()).toMatchObject({ ok: true, assinatura: { plano: "oficina" } });
    const off = criarAssinaturaApi((async () => { throw new TypeError("rede"); }) as unknown as typeof fetch);
    expect(await off.obter()).toMatchObject({ ok: false, mensagem: "Sem conexão com o servidor agora." });
  });
});

describe("painel Plano", () => {
  const montar = async (papeis: string[], a: Assinatura, aoCarregar = vi.fn()) => {
    const c = conta(papeis); await c.carregar();
    render(PainelPlano, { conta: c, api: criarAssinaturaApi((async () => resp(200, a)) as unknown as typeof fetch), aoCarregar });
    return aoCarregar;
  };

  it("dono: plano, situação, uso, tabela de planos e aviso de que a cobrança abre em breve", async () => {
    const ao = await montar(["dono"], base({ aviso: { tipo: "teste_acabando", ate: "2026-11-26T15:00:00.000Z" } }));
    await vi.waitFor(() => expect(screen.getByText("Período de teste")).toBeTruthy());
    expect(screen.getByText("2 de 50 ativos")).toBeTruthy();
    expect(screen.getByText("5 pessoas")).toBeTruthy();
    const tabela = screen.getByRole("table");
    expect(within(tabela).getAllByRole("row")).toHaveLength(4);
    expect(within(tabela).getByRole("rowheader", { name: /Oficina/ })).toBeTruthy();
    expect(screen.getByText(/A assinatura pelo app abre em breve/)).toBeTruthy();
    expect(screen.getByText(/O período de teste termina/)).toBeTruthy();
    expect(ao).toHaveBeenCalled();
  });

  it("outros papéis: sem tabela de preços; limite atingido explica como arquivar", async () => {
    const { planos: _p, ...semPlanos } = base({ plano: "inicial", situacao: "gratuita", limites: { usuarios: 1, projetosAtivos: 3 }, uso: { projetosAtivos: 3 } });
    await montar(["projetista"], semPlanos as Assinatura);
    await vi.waitFor(() => expect(screen.getByText("3 de 3 ativos")).toBeTruthy());
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/O limite de projetos ativos foi atingido/)).toBeTruthy();
  });
});

describe("Projetos: arquivar e desarquivar (R9c)", () => {
  async function barra(papeis: string[], f: unknown, sync?: { agendar: (ms?: number) => void; listarSoNaNuvem: () => Promise<never[]>; situacao: string }) {
    const s: ServicoSessao = { obter: async () => ({ autenticado: true, usuario: { id: "u" }, papeis }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
    const c = criarConta(s); await c.carregar();
    const armazem = await abrirArmazem(`arq-${Math.random()}`);
    const ed = criarEditor({ armazem, calcular: async (p) => calcularResumo(p), gerarId: () => `c${Math.random()}`, agora: () => Date.now(), atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    await armazem.atualizarSync(ed.projeto.id, { naNuvem: true, rev: 1, dono: "u" });
    const avisar = vi.fn();
    render(BarraTopo, { editor: ed, tema: "light", aoTrocarTema: () => {}, avisar, conta: c, sync: sync as never, assinaturaApi: criarAssinaturaApi(f as typeof fetch), aoAbrirPlano: () => {} });
    return { avisar, ed };
  }
  const servidor = () => {
    let arquivados = [{ id: "velho", nome: "Cozinha antiga", qtdModulos: 3, atualizadoEm: "2026-10-01T12:00:00Z" }];
    return vi.fn(async (url: string) => {
      if (url.startsWith("/v1/projetos?arquivados=true")) return resp(200, { itens: arquivados });
      if (url.endsWith("/arquivar")) { arquivados = [...arquivados, { id: decodeURIComponent(url.split("/")[3]!), nome: "Projeto 1", qtdModulos: 0, atualizadoEm: "2026-11-12T12:00:00Z" }]; return resp(204); }
      if (url.endsWith("/desarquivar")) return resp(204);
      return resp(404);
    });
  };

  it("projetista arquiva um projeto da nuvem (com confirmação) e desarquiva outro; a sincronização é chamada", async () => {
    const f = servidor();
    const agendar = vi.fn();
    const { avisar } = await barra(["projetista"], f, { agendar, listarSoNaNuvem: async () => [], situacao: "sincronizado" });
    await fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
    const arquivadosLista = await vi.waitFor(() => screen.getByRole("list", { name: "Projetos arquivados" }));
    expect(within(arquivadosLista).getByText("Cozinha antiga")).toBeTruthy();

    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    await fireEvent.click(within(screen.getByRole("list", { name: "Projetos neste navegador" })).getByRole("button", { name: "Arquivar" }));
    await vi.waitFor(() => expect(agendar).toHaveBeenCalledWith(0));
    expect(avisar).toHaveBeenCalledWith(expect.stringContaining("arquivado"));

    await fireEvent.click(within(screen.getByRole("list", { name: "Projetos arquivados" })).getAllByRole("button", { name: "Desarquivar" })[0]!);
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith('"Cozinha antiga" voltou para os projetos ativos.'));
  });

  it("papel leitura vê os arquivados, mas sem os botões", async () => {
    await barra(["leitura"], servidor(), { agendar: vi.fn(), listarSoNaNuvem: async () => [], situacao: "somente-leitura" });
    await fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
    const lista = await vi.waitFor(() => screen.getByRole("list", { name: "Projetos arquivados" }));
    expect(within(lista).queryByRole("button", { name: "Desarquivar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Arquivar" })).toBeNull();
  });
});

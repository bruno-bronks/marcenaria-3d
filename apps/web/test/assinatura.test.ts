// Plano, limites e avisos na web (SPEC-007 R9–R11 v1.5: Bronze, Prata e Ouro; situação expirada; projetos novos no mês).
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  MENSAGEM_CONFIRMACAO, criarAssinaturaApi, dataHoraBrasilia, diasAte, textoDaExclusao, lerRetornoPagamento, limite, nomePlano, preco, resumoDaSituacao, textoDaExpirada, textoDoAviso, urlSemRetorno, usoDe,
  type Assinatura,
} from "../src/lib/assinatura";
import PainelPlano from "../src/ui/PainelPlano.svelte";
import BarraTopo from "../src/ui/BarraTopo.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { DIA_MS, avisoDaAssinatura, exclusaoPrevista, novaAssinatura, planoEfetivo } from "@esquadro/core";
import type { ServicoSessao } from "../src/lib/sessao";

const resp = (status: number, corpo: unknown = {}) =>
  new Response(status === 204 ? null : JSON.stringify(corpo), { status, headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json" } });
const conta = (papeis: string[] | null) => {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
};
const AGORA = Date.UTC(2026, 10, 12, 15);
const PLANOS = [
  { id: "bronze", nome: "Bronze", mensal: 29_700, anual: 297_000, usuarios: 1, projetosNoMes: 3, creditosIa: 1 },
  { id: "prata", nome: "Prata", mensal: 39_700, anual: 397_000, usuarios: 2, projetosNoMes: 5, creditosIa: 3 },
  { id: "ouro", nome: "Ouro", mensal: 54_900, anual: 549_000, usuarios: 3, projetosNoMes: 10, creditosIa: 5 },
] as const;
const base = (extra: Partial<Assinatura> = {}): Assinatura => ({
  plano: "bronze", situacao: "teste", planoPago: null, fimTeste: "2026-11-19T15:00:00.000Z", fimPago: null, fimCarencia: null,
  limites: { usuarios: 1, projetosNoMes: 3, consultasIa: 1 }, uso: { projetosNoMes: 2, consultasIa: 0, renovaEm: "2026-12-01T03:00:00.000Z" },
  aviso: null, planos: [...PLANOS], cobrancaHabilitada: false, ...extra,
});

describe("lib/assinatura", () => {
  it("preços, limites e datas em português", () => {
    expect(preco(29_700).replace(/\s/g, " ")).toBe("R$ 297,00");
    expect(preco(549_000).replace(/\s/g, " ")).toBe("R$ 5.490,00");
    expect([usoDe(2, 3), usoDe(4, null)]).toEqual(["2 de 3", "4 (sem limite)"]);
    expect([nomePlano("prata"), nomePlano(null), nomePlano("oficina")]).toEqual(["Prata", "—", "—"]);
    expect([limite(1, "pessoa", "pessoas"), limite(5, "pessoa", "pessoas"), limite(null, "pessoa", "pessoas")]).toEqual(["1 pessoa", "5 pessoas", "pessoas sem limite"]);
    expect(diasAte("2026-11-14T15:00:00.000Z", AGORA)).toBe(2);
    expect(diasAte("2026-11-01T00:00:00.000Z", AGORA)).toBe(0);
  });

  it("textos de aviso (R11) e resumo da situação", () => {
    expect(textoDoAviso(base(), AGORA)).toBeNull();
    expect(textoDoAviso(base({ aviso: { tipo: "teste_acabando", ate: "2026-11-13T15:00:00.000Z" } }), AGORA)).toMatch(/^O período de teste termina amanhã \(13\/11\/2026\)\. Depois, a conta fica só para leitura: nada é apagado/);
    expect(textoDoAviso(base({ plano: "ouro", situacao: "ativa", aviso: { tipo: "vencimento_proximo", ate: "2026-11-17T15:00:00.000Z" } }), AGORA)).toBe("O plano Ouro vence em 5 dias (17/11/2026).");
    expect(textoDoAviso(base({ plano: "prata", situacao: "carencia", aviso: { tipo: "carencia", ate: "2026-11-12T20:00:00.000Z" } }), AGORA)).toMatch(/^O pagamento do plano Prata está atrasado\. A carência termina hoje .*só para leitura/);
    expect(resumoDaSituacao(base())).toBe("Teste do plano Bronze até 19/11/2026.");
    expect(resumoDaSituacao(base({ plano: "ouro", situacao: "cortesia" }))).toBe("Plano Ouro sem vencimento.");
    expect(resumoDaSituacao(base({ plano: null, situacao: "expirada" }))).toMatch(/^Sem plano ativo/);
  });

  it("faixa da situação expirada: teste acabou ou carência vencida; dono assina, os outros pedem ao dono", () => {
    expect(textoDaExpirada(base(), true)).toBeNull();
    const teste = base({ plano: null, situacao: "expirada" });
    expect(textoDaExpirada(teste, true)).toBe("Seu teste acabou. Assine um plano para continuar criando projetos.");
    expect(textoDaExpirada(teste, false)).toBe("Seu teste acabou. Peça ao dono da empresa para assinar um plano e continuar criando projetos.");
    expect(textoDaExpirada(base({ plano: null, situacao: "expirada", planoPago: "prata" }), true))
      .toBe("O plano Prata venceu e a carência de 7 dias acabou. Assine um plano para continuar criando projetos.");
  });

  it("data e hora da exclusão sempre no fuso de Brasília (UTC−3), qualquer que seja o fuso do navegador", () => {
    expect(dataHoraBrasilia("2026-12-13T17:30:00.000Z")).toBe("13/12/2026 às 14:30");
    expect(dataHoraBrasilia("2026-12-14T02:05:00.000Z")).toBe("13/12/2026 às 23:05");
    expect(dataHoraBrasilia("2027-01-01T03:00:00.000Z")).toBe("01/01/2027 às 00:00");
  });

  describe("conta de teste que será apagada (R11a, F8.2): avisos por dia e por papel", () => {
    // Resposta do servidor em cada instante, calculada com o MESMO core (aviso só para o dono; exclusaoEm para todos).
    const T0 = Date.UTC(2026, 11, 15, 17, 30);   // 15/12/2026 14:30 em Brasília
    const marcada = novaAssinatura(T0, false, true);
    const resposta = (t: number, dono: boolean): Assinatura => {
      const e = planoEfetivo(marcada, t);
      const aviso = avisoDaAssinatura(marcada, t);
      const em = exclusaoPrevista(marcada);
      return base({
        plano: e.plano as Assinatura["plano"], situacao: e.situacao, fimTeste: new Date(marcada.fimTeste).toISOString(),
        aviso: dono && aviso ? { tipo: aviso.tipo, ate: new Date(aviso.ate).toISOString() } : null, exclusaoEm: em === null ? null : new Date(em).toISOString(),
      });
    };
    const faixa = (t: number, dono: boolean) => { const a = resposta(t, dono); return textoDaExclusao(a, dono, t) ?? textoDaExpirada(a, dono) ?? textoDoAviso(a, t); };

    it("dias 1 a 4: nada; do 5º dia até o fim do teste: o dono vê o fim do teste e o pedido para assinar", () => {
      for (const d of [0, 1, 2, 3, 3.99]) expect([d, faixa(T0 + d * DIA_MS, true)]).toEqual([d, null]);
      for (const d of [4, 5, 6, 6.99]) {
        expect([d, faixa(T0 + d * DIA_MS, true)]).toEqual([d, "Seu teste termina em 22/12/2026 às 14:30 (horário de Brasília). Assine um plano para manter seus projetos."]);
        expect([d, faixa(T0 + d * DIA_MS, false)]).toEqual([d, null]);   // aviso de cobrança é para quem paga (R11)
      }
    });

    it("últimas 24 h (teste acabou): faixa da exclusão com data e hora de Brasília — dono assina; os outros falam com o dono", () => {
      for (const d of [7, 7.5, 7.99]) {
        expect([d, faixa(T0 + d * DIA_MS, true)]).toEqual([d, "Sua conta e todos os dados serão apagados em 23/12/2026 às 14:30 (horário de Brasília). Assine agora para mantê-los."]);
        expect([d, faixa(T0 + d * DIA_MS, false)]).toEqual([d,
          "A conta da empresa e todos os dados serão apagados em 23/12/2026 às 14:30 (horário de Brasília). Fale com o dono da empresa para assinar um plano e mantê-los."]);
      }
      // Passou da hora (a rotina roda a cada 15 min): sem data no passado.
      expect(faixa(T0 + 8.01 * DIA_MS, true)).toBe("Sua conta e todos os dados serão apagados a qualquer momento. Assine agora para mantê-los.");
    });

    it("sem a marca (conta antiga) ou já paga: os textos de sempre, sem falar em apagar", () => {
      const antiga = base({ aviso: { tipo: "teste_acabando", ate: "2026-11-13T15:00:00.000Z" }, exclusaoEm: null });
      expect(textoDoAviso(antiga, AGORA)).toMatch(/nada é apagado/);
      expect(textoDaExclusao(base({ plano: null, situacao: "expirada", exclusaoEm: null }), true)).toBeNull();
      expect(textoDaExclusao(base({ plano: null, situacao: "expirada" }), true)).toBeNull();   // resposta antiga, sem o campo
      expect(textoDaExclusao(base({ exclusaoEm: "2026-11-20T15:00:00.000Z" }), true, AGORA)).toBeNull();   // ainda em teste: só o aviso do 5º dia
    });
  });

  it("api: 402 vira a mensagem do servidor; arquivar e desarquivar usam POST", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/desarquivar")) return resp(402, { codigo: "PLANO_EXPIRADO", title: "Sem plano ativo", detail: "Seu teste acabou. Assine um plano para continuar criando projetos." });
      if (url.endsWith("/arquivar")) { expect(init?.method).toBe("POST"); return resp(204); }
      if (url.startsWith("/v1/projetos?arquivados=true")) return resp(200, { itens: [{ id: "p1", nome: "Antigo", qtdModulos: 2, atualizadoEm: "2026-10-01T00:00:00Z" }] });
      return resp(200, base());
    });
    const api = criarAssinaturaApi(f as unknown as typeof fetch);
    expect(await api.arquivar("p 1")).toEqual({ ok: true });
    expect(f.mock.calls[0]![0]).toBe("/v1/projetos/p%201/arquivar");
    expect(await api.desarquivar("p1")).toEqual({ ok: false, codigo: "PLANO_EXPIRADO", mensagem: "Seu teste acabou. Assine um plano para continuar criando projetos." });
    expect(await api.arquivados()).toMatchObject({ ok: true, itens: [{ id: "p1" }] });
    expect(await api.obter()).toMatchObject({ ok: true, assinatura: { plano: "bronze" } });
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
    const ao = await montar(["dono"], base({ aviso: { tipo: "teste_acabando", ate: "2026-11-19T15:00:00.000Z" } }));
    await vi.waitFor(() => expect(screen.getByText("Período de teste")).toBeTruthy());
    expect(screen.getByText("2 de 3")).toBeTruthy();   // projetos novos no mês
    expect(screen.getByText("0 de 1")).toBeTruthy();   // consultas de IA no mês
    expect(screen.getByText("1 pessoa")).toBeTruthy();
    expect(screen.getByText(/zeram em 01\/12\/2026\. Arquivar um projeto não devolve a vaga do mês/)).toBeTruthy();
    const tabela = screen.getByRole("table");
    expect(within(tabela).getAllByRole("row")).toHaveLength(4);
    expect(within(tabela).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(["Plano", "Mensal", "Anual", "Pessoas", "Consultas de IA por mês", "Projetos novos por mês"]);
    const ouro = within(tabela).getByRole("rowheader", { name: /Ouro/ }).closest("tr")!;
    expect(within(ouro).getAllByRole("cell").map((c) => c.textContent!.replace(/\s/g, " "))).toEqual(["R$ 549,00", "R$ 5.490,00", "3", "5", "10"]);
    expect(screen.getByText(/A assinatura pelo app abre em breve/)).toBeTruthy();
    expect(screen.getByText(/O período de teste termina/)).toBeTruthy();
    expect(ao).toHaveBeenCalled();
  });

  it("outros papéis: sem tabela de preços; projetos do mês esgotados explicam o que continua liberado", async () => {
    const { planos: _p, ...semPlanos } = base({ uso: { projetosNoMes: 3, consultasIa: 1, renovaEm: "2026-12-01T03:00:00.000Z" } });
    await montar(["projetista"], semPlanos as Assinatura);
    await vi.waitFor(() => expect(screen.getByText("3 de 3")).toBeTruthy());
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/Os projetos novos deste mês no plano Bronze já foram usados/)).toBeTruthy();
  });

  it("situação expirada: sem plano, limites zerados e a faixa do teste acabado", async () => {
    await montar(["dono"], base({ plano: null, situacao: "expirada", limites: { usuarios: 0, projetosNoMes: 0, consultasIa: 0 } }));
    await vi.waitFor(() => expect(screen.getByText("Sem plano ativo")).toBeTruthy());
    expect(screen.getByText(/^Sem plano/, { selector: ".nome" })).toBeTruthy();
    expect(screen.getByText("Seu teste acabou. Assine um plano para continuar criando projetos.")).toBeTruthy();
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
    await fireEvent.click(screen.getByRole("button", { name: "Projeto" }));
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
    await fireEvent.click(screen.getByRole("button", { name: "Projeto" }));
    await fireEvent.click(screen.getByRole("button", { name: "Projetos" }));
    const lista = await vi.waitFor(() => screen.getByRole("list", { name: "Projetos arquivados" }));
    expect(within(lista).queryByRole("button", { name: "Desarquivar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Arquivar" })).toBeNull();
  });
});

describe("cobrança pela InfinitePay (R10, F3.5b)", () => {
  const ID = "3f1c2a9e-7b4d-4c2a-9e1f-0a1b2c3d4e5f";
  it("lê o retorno da InfinitePay e limpa a barra de endereço", () => {
    const busca = `?retorno=pagamento&cobranca=${ID}&receipt_url=https%3A%2F%2Fx&order_nsu=${ID}&slug=abc&capture_method=pix&transaction_nsu=T123`;
    expect(lerRetornoPagamento(busca)).toEqual({ cobranca: ID, slug: "abc", transacao: "T123" });
    expect(lerRetornoPagamento("?slug=abc&transaction_nsu=T")).toBeNull();
    expect(lerRetornoPagamento(`?retorno=pagamento&cobranca=${ID}&slug=abc`)).toBeNull();
    expect(lerRetornoPagamento("?retorno=pagamento&cobranca=../../x&slug=a&transaction_nsu=b")).toBeNull();
    expect(urlSemRetorno(`https://app.exemplo.com/${busca}&outro=1#x`)).toBe("/?outro=1#x");
    expect(urlSemRetorno(`https://app.exemplo.com/${busca}`)).toBe("/");
    expect(MENSAGEM_CONFIRMACAO.creditada).toMatch(/Pagamento confirmado/);
  });

  it("api: pedir cobrança e confirmar o retorno", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/v1/assinatura/cobrancas") return JSON.parse(String(init!.body)).plano === "ouro" ? resp(409, { codigo: "COBRANCA_DESABILITADA" })
        : resp(201, { id: ID, plano: "prata", ciclo: "anual", valor: 397_000, url: "https://checkout.infinitepay.io/x", criadaEm: "2026-11-12T00:00:00Z" });
      if (url.endsWith("/confirmar")) return resp(200, { resultado: "creditada" });
      return resp(404);
    });
    const api = criarAssinaturaApi(f as unknown as typeof fetch);
    expect(await api.pedirCobranca("prata", "anual")).toMatchObject({ ok: true, cobranca: { url: "https://checkout.infinitepay.io/x" } });
    expect(JSON.parse(String(f.mock.calls[0]![1]!.body))).toEqual({ plano: "prata", ciclo: "anual" });
    expect(await api.pedirCobranca("ouro", "mensal")).toMatchObject({ ok: false, codigo: "COBRANCA_DESABILITADA" });
    expect(await api.confirmar({ cobranca: ID, slug: "abc", transacao: "T123" })).toEqual({ ok: true, resultado: "creditada" });
    expect(f.mock.calls[2]![0]).toBe(`/v1/assinatura/cobrancas/${ID}/confirmar`);
    expect(JSON.parse(String(f.mock.calls[2]![1]!.body))).toEqual({ slug: "abc", transactionNsu: "T123" });
  });

  it("painel: com a cobrança ligada, o dono escolhe plano e ciclo e vai para o link; link aberto aparece", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    try {
      const a = base({
        cobrancaHabilitada: true,
        cobrancaPendente: { id: ID, plano: "prata", ciclo: "mensal", valor: 39_700, url: "https://checkout.infinitepay.io/aberto", criadaEm: "2026-11-12T00:00:00Z" },
      });
      const f = vi.fn(async (url: string) => (url === "/v1/assinatura" ? resp(200, a)
        : resp(201, { id: ID, plano: "ouro", ciclo: "anual", valor: 549_000, url: "https://checkout.infinitepay.io/novo", criadaEm: "x" })));
      const c = conta(["dono"]); await c.carregar();
      render(PainelPlano, { conta: c, api: criarAssinaturaApi(f as unknown as typeof fetch) });
      const grupo = await vi.waitFor(() => screen.getByRole("group", { name: "Assinar um plano" }));
      expect(within(grupo).getAllByRole("button").map((b) => b.textContent!.replace(/\s/g, " "))).toEqual([
        "Bronze mensal · R$ 297,00", "Bronze anual · R$ 2.970,00", "Prata mensal · R$ 397,00", "Prata anual · R$ 3.970,00",
        "Ouro mensal · R$ 549,00", "Ouro anual · R$ 5.490,00",
      ]);
      expect((screen.getByRole("link", { name: "Continuar o pagamento" }) as HTMLAnchorElement).href).toBe("https://checkout.infinitepay.io/aberto");
      await fireEvent.click(within(grupo).getByRole("button", { name: /Ouro anual/ }));
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.infinitepay.io/novo"));
    } finally { vi.unstubAllGlobals(); }
  });
});


describe("404 da assinatura (SPEC-009 F9.3)", () => {
  const com404 = () => criarAssinaturaApi((async () => new Response("{}", { status: 404 })) as typeof fetch);
  it("no plano, não fala de projeto; ao arquivar, fala", async () => {
    expect(await com404().obter()).toMatchObject({ ok: false, mensagem: expect.stringContaining("plano da sua empresa") });
    expect(await com404().arquivar("p1")).toMatchObject({ ok: false, mensagem: "Projeto não encontrado na nuvem." });
  });
});

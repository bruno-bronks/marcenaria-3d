// F3.2 (ADR-0018): página pública da proposta — cliente HTTP e componente, com fetch simulado e a Cena falsa (jsdom não tem WebGL).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { Modulo, VisaoCliente } from "@esquadro/core";
import PaginaProposta from "../src/ui/PaginaProposta.svelte";
import { criarApiPropostaPublica, ErroProposta, linkEmail, linkTelefone, tokenDaRota } from "../src/lib/proposta-publica";
import { brl } from "../src/lib/formato";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde"; // 43
const URL_PROPOSTA = `/v1/publico/propostas/${TOKEN}`;

function visao(over: Partial<VisaoCliente> = {}): VisaoCliente {
  return {
    empresa: { nome: "Marcenaria Silva", telefone: null, email: null, documento: null, cor: null, logo: false },
    projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 2, status: "enviado",
    emitidoEmMs: Date.UTC(2026, 10, 1, 12), validoAteMs: Date.UTC(2026, 10, 16, 12),
    modulos: [
      { id: "m1", nome: "Balcão pia", tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 },
      { id: "m2", nome: "Aéreo 2 portas", tipo: "aereo", w: 800, h: 700, d: 350, valor: 98_000 },
    ],
    total: 1_234_567, vista: 1_172_839, parcela: 123_457, parcelas: 10,
    descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
    cena: {
      ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
      modulos: [{ id: "m1", type: "balcao", nome: "Balcão pia", w: 800, h: 720, d: 560 } as unknown as Modulo],
      materiais: { "MDF-BR": { cor: "#ffffff", tex: "liso" }, "MDF-CARV": { cor: "#a07040", tex: "madeira" } },
    },
    ...over,
  };
}

/** O getByText normaliza espaços (o NBSP do Intl vira espaço comum); o texto esperado também. */
const t = (s: string) => s.replace(/\s+/g, " ");
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

/** fetch simulado: GET devolve a visão; POST registra o corpo e devolve a resposta configurada. */
function servidor(opts: { visao?: VisaoCliente; get?: () => Response | Promise<Response>; post?: (corpo: Record<string, unknown>) => Response } = {}) {
  let atual = opts.visao ?? visao();
  const chamadas: { url: string; metodo: string; corpo?: Record<string, unknown>; init?: RequestInit }[] = [];
  const f = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    const corpo = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    chamadas.push({ url: String(url), metodo, corpo, init });
    if (metodo === "GET") return opts.get ? opts.get() : json(200, atual);
    const r = opts.post ? opts.post(corpo!) : json(200, { status: corpo!.decisao === "aprovar" ? "aprovado" : "ajuste_pedido" });
    if (r.ok) atual = { ...atual, status: corpo!.decisao === "aprovar" ? "aprovado" : "ajuste_pedido" };
    return r;
  }) as unknown as typeof fetch;
  return { f, chamadas };
}

/** Cena falsa: registra o que recebeu. `falhar` simula navegador sem WebGL. */
function cenaFalsa(falhar = false) {
  const registro: { opts?: Record<string, unknown>; projeto?: Record<string, unknown>; catalogo?: unknown[]; destruida: boolean } = { destruida: false };
  class Cena {
    constructor(_c: HTMLCanvasElement, opts: Record<string, unknown>) {
      if (falhar) throw new Error("Error creating WebGL context.");
      registro.opts = opts;
    }
    atualizar(p: Record<string, unknown>, c: unknown[]) { registro.projeto = p; registro.catalogo = c; }
    selecionar() {}
    destruir() { registro.destruida = true; }
  }
  return { carregar: async () => ({ Cena: Cena as never }), registro };
}

function abrir(s = servidor(), cena = cenaFalsa(true)) {
  render(PaginaProposta, { token: TOKEN, api: criarApiPropostaPublica(s.f), carregarCena: cena.carregar });
  return s;
}

describe("rota da página pública", () => {
  it("reconhece só /p/o/<token de 43 caracteres base64url>", () => {
    expect(tokenDaRota(`/p/o/${TOKEN}`)).toBe(TOKEN);
    expect(tokenDaRota(`/p/o/${TOKEN}x`)).toBeNull();
    expect(tokenDaRota(`/p/o/${TOKEN.slice(1)}`)).toBeNull();
    expect(tokenDaRota(`/p/o/${TOKEN.slice(1)}/`)).toBeNull();
    expect(tokenDaRota(`/p/o/${TOKEN.slice(0, 42)}%`)).toBeNull();
    expect(tokenDaRota("/")).toBeNull();
    expect(tokenDaRota(`/x/p/o/${TOKEN}`)).toBeNull();
  });
});

describe("cliente HTTP da proposta pública", () => {
  it("GET sem credenciais de sessão; POST com o corpo limpo (aparado e sem campos vazios)", async () => {
    const s = servidor();
    const api = criarApiPropostaPublica(s.f);
    await api.obter(TOKEN);
    expect(await api.decidir(TOKEN, "aprovar", { nome: "  Maria  ", comentario: "   " })).toBe("aprovado");
    expect(s.chamadas[0]).toMatchObject({ url: URL_PROPOSTA, metodo: "GET" });
    expect(s.chamadas[0]!.init?.credentials).toBe("omit");
    expect(s.chamadas[1]).toMatchObject({ url: `${URL_PROPOSTA}/decisao`, metodo: "POST", corpo: { decisao: "aprovar", nome: "Maria" } });
    expect(s.chamadas[1]!.init?.credentials).toBe("omit");
  });

  it("limita nome (80) e comentário (1000) ao que o contrato aceita", async () => {
    const s = servidor();
    await criarApiPropostaPublica(s.f).decidir(TOKEN, "ajuste", { nome: "n".repeat(200), comentario: "c".repeat(5000) });
    expect((s.chamadas[0]!.corpo!.nome as string).length).toBe(80);
    expect((s.chamadas[0]!.corpo!.comentario as string).length).toBe(1000);
  });

  it("token fora do formato (tentativa de caminho) não chega a sair do navegador", async () => {
    const s = servidor();
    await expect(criarApiPropostaPublica(s.f).obter("../../v1/projetos")).rejects.toMatchObject({ motivo: "nao-encontrada" });
    expect(s.chamadas).toHaveLength(0);
  });

  it("traduz 404, 409 (com o title do servidor), 5xx e erro de rede", async () => {
    const api = (r: () => Response) => criarApiPropostaPublica((async () => r()) as unknown as typeof fetch);
    await expect(api(() => json(404, { codigo: "PROPOSTA_NAO_ENCONTRADA" })).obter(TOKEN)).rejects.toThrow("Proposta não encontrada. Confira o link recebido.");
    const e409 = await api(() => json(409, { codigo: "PROPOSTA_JA_DECIDIDA", title: "Esta proposta já foi aprovada." })).decidir(TOKEN, "ajuste").catch((e: unknown) => e);
    expect(e409).toBeInstanceOf(ErroProposta);
    expect(e409).toMatchObject({ motivo: "ja-decidida", status: 409, message: "Esta proposta já foi aprovada." });
    await expect(api(() => json(409, { codigo: "PROPOSTA_INDISPONIVEL" })).decidir(TOKEN, "aprovar")).rejects.toMatchObject({ motivo: "indisponivel" });
    await expect(api(() => json(502, {})).obter(TOKEN)).rejects.toThrow(/Tente novamente/);
    const semRede = criarApiPropostaPublica((async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch);
    await expect(semRede.obter(TOKEN)).rejects.toThrow("Não foi possível conectar. Verifique sua internet e tente novamente.");
  });
});

describe("PaginaProposta", () => {
  it("mostra cabeçalho, módulos e valores em BRL (centavos → reais), com os botões de decisão", async () => {
    abrir();
    expect(await screen.findByRole("heading", { level: 1, name: "Cozinha Silva" })).toBeTruthy();
    expect(screen.getByText("Proposta v2")).toBeTruthy();
    expect(screen.getByText("Para Maria Silva")).toBeTruthy();
    expect(screen.getByText(/Válida até \d{2}\/11\/2026/)).toBeTruthy();
    expect(screen.getByTestId("total-proposta").textContent).toBe(brl(12_345.67));
    expect(screen.getByText(t(`ou 10× de ${brl(1_234.57)}`))).toBeTruthy();
    expect(screen.getByText(t(`à vista ${brl(11_728.39)} (5% de desconto)`))).toBeTruthy();
    expect(screen.getByText("30 dias")).toBeTruthy();
    expect(screen.getByText("12 meses")).toBeTruthy();
    const itens = within(screen.getByRole("list", { name: "Módulos da proposta" })).getAllByRole("listitem");
    expect(itens).toHaveLength(2);
    expect(itens[0]!.textContent).toContain("Balcão pia");
    expect(itens[0]!.textContent).toContain("800×720×560 mm");
    expect(itens[0]!.textContent).toContain(brl(1_850.5));
    expect(screen.getByRole("button", { name: "Aprovar proposta" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pedir ajuste" })).toBeTruthy();
  });

  it("monta a cena 3D em modo leitura (sem arrastar) com o ambiente, os módulos e os materiais da proposta", async () => {
    const cena = cenaFalsa();
    abrir(servidor(), cena);
    await waitFor(() => expect(cena.registro.projeto).toBeTruthy());
    expect(cena.registro.opts).not.toHaveProperty("aoMover");
    expect(cena.registro.projeto).toMatchObject({ room: { w: 3400, d: 2600 }, modules: [{ id: "m1" }], client: {}, settings: {} });
    expect(cena.registro.catalogo).toContainEqual({ ref: "MDF-CARV", nome: "", fab: "", tipo: "chapa", cor: "#a07040", tex: "madeira" });
    expect(screen.queryByText(/Não foi possível mostrar o 3D/)).toBeNull();
  });

  it("sem WebGL: avisa e segue com valores e botões", async () => {
    abrir(servidor(), cenaFalsa(true));
    expect(await screen.findByText(/Não foi possível mostrar o 3D neste aparelho/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Aprovar proposta" })).toBeTruthy();
  });

  it("aprovar: confirma no diálogo, envia o POST certo e mostra “Proposta aprovada” sem os botões", async () => {
    const s = abrir();
    await fireEvent.click(await screen.findByRole("button", { name: "Aprovar proposta" }));
    const dlg = screen.getByRole("dialog");
    expect((dlg as HTMLDialogElement).open).toBe(true);
    expect(document.activeElement).toBe(within(dlg).getByLabelText(/Seu nome/));
    expect(within(dlg).queryByLabelText(/O que você quer mudar/)).toBeNull();
    await fireEvent.input(within(dlg).getByLabelText(/Seu nome/), { target: { value: "Maria" } });
    await fireEvent.click(within(dlg).getByRole("button", { name: "Confirmar aprovação" }));
    expect(await screen.findByRole("heading", { name: "Proposta aprovada" })).toBeTruthy();
    expect(s.chamadas.filter((c) => c.metodo === "POST")).toEqual([
      expect.objectContaining({ url: `${URL_PROPOSTA}/decisao`, corpo: { decisao: "aprovar", nome: "Maria" } }),
    ]);
    expect((dlg as HTMLDialogElement).open).toBe(false);
    expect(screen.queryByRole("button", { name: "Aprovar proposta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pedir ajuste" })).toBeNull();
  });

  it("pedir ajuste: envia o comentário e mostra “Ajuste solicitado”", async () => {
    const s = abrir();
    await fireEvent.click(await screen.findByRole("button", { name: "Pedir ajuste" }));
    const dlg = screen.getByRole("dialog");
    await fireEvent.input(within(dlg).getByLabelText(/O que você quer mudar/), { target: { value: "Trocar a cor do aéreo para branco." } });
    await fireEvent.click(within(dlg).getByRole("button", { name: "Enviar pedido de ajuste" }));
    expect(await screen.findByRole("heading", { name: "Ajuste solicitado" })).toBeTruthy();
    expect(s.chamadas.find((c) => c.metodo === "POST")!.corpo).toEqual({ decisao: "ajuste", comentario: "Trocar a cor do aéreo para branco." });
    expect(screen.queryByRole("button", { name: "Aprovar proposta" })).toBeNull();
  });

  it("cancelar o diálogo não envia nada", async () => {
    const s = abrir();
    await fireEvent.click(await screen.findByRole("button", { name: "Aprovar proposta" }));
    await fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    expect(s.chamadas.some((c) => c.metodo === "POST")).toBe(false);
    expect(screen.getByRole("button", { name: "Aprovar proposta" })).toBeTruthy();
  });

  it("409 na decisão: mostra a mensagem do servidor e passa ao estado atual, sem botões", async () => {
    const s = servidor({ post: () => json(409, { codigo: "PROPOSTA_JA_DECIDIDA", title: "Esta proposta já foi respondida." }) });
    let n = 0;
    const f = s.f;
    const fComMudanca = (async (u: RequestInfo | URL, i?: RequestInit) => {
      if ((i?.method ?? "GET") === "GET" && n++ > 0) return json(200, visao({ status: "aprovado" }));
      return f(u, i);
    }) as typeof fetch;
    abrir({ ...s, f: fComMudanca });
    await fireEvent.click(await screen.findByRole("button", { name: "Pedir ajuste" }));
    await fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Enviar pedido de ajuste" }));
    expect(await screen.findByText("Esta proposta já foi respondida.")).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "Proposta aprovada" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pedir ajuste" })).toBeNull();
  });

  it("erro de rede na decisão: mantém o diálogo aberto com a mensagem para tentar de novo", async () => {
    abrir(servidor({ post: () => { throw new TypeError("Failed to fetch"); } }));
    await fireEvent.click(await screen.findByRole("button", { name: "Aprovar proposta" }));
    const dlg = screen.getByRole("dialog");
    await fireEvent.click(within(dlg).getByRole("button", { name: "Confirmar aprovação" }));
    expect(await within(dlg).findByText("Não foi possível conectar. Verifique sua internet e tente novamente.")).toBeTruthy();
    expect((dlg as HTMLDialogElement).open).toBe(true);
  });

  it.each([
    ["aprovado", "Proposta aprovada"],
    ["ajuste_pedido", "Ajuste solicitado"],
  ])("status %s: mostra o estado já decidido, sem botões", async (status, titulo) => {
    abrir(servidor({ visao: visao({ status }) }));
    expect(await screen.findByRole("heading", { name: titulo })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aprovar proposta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pedir ajuste" })).toBeNull();
  });

  it.each([
    ["substituido", "Proposta substituída", /substituída por uma mais recente/],
    ["expirado", "Proposta vencida", /passou da validade/],
    ["cancelado", "Proposta cancelada", /foi cancelada/],
  ])("status %s: aviso correspondente, sem botões", async (status, titulo, texto) => {
    abrir(servidor({ visao: visao({ status }) }));
    expect(await screen.findByRole("heading", { name: titulo })).toBeTruthy();
    expect(screen.getByText(texto)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aprovar proposta" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pedir ajuste" })).toBeNull();
  });

  it("404: página limpa com a mensagem, sem nenhum dado da proposta", async () => {
    abrir(servidor({ get: () => json(404, { codigo: "PROPOSTA_NAO_ENCONTRADA", title: "Proposta não encontrada" }) }));
    expect(await screen.findByText("Proposta não encontrada. Confira o link recebido.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/R\$/)).toBeNull();
  });

  it("erro de rede ao abrir: mensagem em português", async () => {
    abrir(servidor({ get: () => { throw new TypeError("Failed to fetch"); } }));
    expect(await screen.findByText("Não foi possível conectar. Verifique sua internet e tente novamente.")).toBeTruthy();
  });
});

describe("links de contato da proposta (o texto da marcenaria não é confiável)", () => {
  it("telefone: só dígitos e pontuação de telefone viram tel:", () => {
    expect(linkTelefone("(11) 99999-0000")).toBe("tel:11999990000");
    expect(linkTelefone("+55 11 99999-0000")).toBe("tel:+5511999990000");
    for (const ruim of [null, undefined, "", "123", "javascript:alert(12345678)", "11 99999-0000;ext=1", "<b>11999990000</b>"]) expect(linkTelefone(ruim), String(ruim)).toBeNull();
  });
  it("e-mail: só um endereço simples vira mailto:", () => {
    expect(linkEmail(" contato@silva.com.br ")).toBe("mailto:contato@silva.com.br");
    for (const ruim of [null, undefined, "", "silva", "a@b", "a@b.com?bcc=x@y.com", "a@b.com,c@d.com", "javascript:a@b.com"]) expect(linkEmail(ruim), String(ruim)).toBeNull();
  });
});

// F3.4d — tela de equipe (SPEC-007 R23–R23d).
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  PAPEIS_EQUIPE, ROTULO_PAPEL, alternarPapel, criarEquipeApi, donosAtivos, ordenarPapeis, podeGerirEquipe, tiraUltimoDono, validarConvite, type Membro,
} from "../src/lib/equipe";
import PainelEquipe from "../src/ui/PainelEquipe.svelte";
import BarraTopo from "../src/ui/BarraTopo.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { EstadoSessao, ServicoSessao } from "../src/lib/sessao";

const resp = (status: number, corpo: unknown = {}) =>
  new Response(status === 204 ? null : JSON.stringify(corpo), { status, headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json" } });
const conta = (papeis: string[] | null) => {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
};
const m = (id: string, nome: string, papeis: Membro["papeis"], situacao: Membro["situacao"] = "ativo", voce = false): Membro =>
  ({ id, nome, email: `${nome.toLowerCase().split(" ")[0]}@a.com.br`, papeis, situacao, voce });
const ANA = m("1001", "Ana Lima", ["dono"], "ativo", true);
const BETO = m("1002", "Beto Reis", ["projetista"]);
const CAIO = m("1003", "Caio Melo", ["leitura"], "pendente");

describe("lib/equipe", () => {
  it("rótulos em português, papéis em ordem canônica", () => {
    expect(PAPEIS_EQUIPE.map((p) => ROTULO_PAPEL[p])).toEqual(["Dono", "Projetista", "Produção", "Leitura"]);
    expect(ordenarPapeis(["leitura", "dono", "leitura", "x"])).toEqual(["dono", "leitura"]);
    expect(alternarPapel(["leitura"], "dono")).toEqual(["dono", "leitura"]);
    expect(alternarPapel(["dono", "leitura"], "dono")).toEqual(["leitura"]);
    expect([podeGerirEquipe(["dono"]), podeGerirEquipe(["projetista"]), podeGerirEquipe(null)]).toEqual([true, false, false]);
  });

  it("valida o convite", () => {
    expect(validarConvite({ nome: "Davi", email: "davi@a.com", papeis: ["leitura"] })).toEqual({});
    expect(Object.keys(validarConvite({ nome: " x ", email: "sem-arroba", papeis: [] })).sort()).toEqual(["email", "nome", "papeis"]);
  });

  it("último dono (aviso antes de enviar; o servidor confere de novo)", () => {
    const pendenteDono = m("9", "Zé", ["dono"], "pendente");
    expect(donosAtivos([ANA, BETO, pendenteDono])).toBe(1);
    expect(tiraUltimoDono([ANA, BETO, pendenteDono], ANA, ["projetista"])).toBe(true);
    expect(tiraUltimoDono([ANA, BETO], ANA, ["dono", "leitura"])).toBe(false);
    expect(tiraUltimoDono([ANA, BETO], BETO, null)).toBe(false);
    expect(tiraUltimoDono([ANA, { ...BETO, papeis: ["dono"] }], ANA, null)).toBe(false);
  });

  it("api: corpos, métodos e mensagens de erro", async () => {
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/v1/equipe/convites") return resp(409, { codigo: "EQUIPE_EMAIL_EM_USO", title: "Este e-mail já tem conta no Esquadro", detail: "Use outro e-mail." });
      if (url.endsWith("/papeis")) return resp(200, { ...BETO, papeis: JSON.parse(String(init!.body)).papeis });
      if (init?.method === "DELETE") return resp(204);
      return resp(503, { codigo: "SERVICO_INDISPONIVEL" });
    });
    const api = criarEquipeApi(f as unknown as typeof fetch);
    expect(await api.convidar({ nome: "  Davi  Nunes ", email: " DAVI@a.com ", papeis: ["leitura", "dono"] }))
      .toEqual({ ok: false, codigo: "EQUIPE_EMAIL_EM_USO", mensagem: "Este e-mail já tem conta no Esquadro. Use outro e-mail." });
    expect(JSON.parse(String(f.mock.calls[0]![1]!.body))).toEqual({ nome: "Davi Nunes", email: "davi@a.com", papeis: ["dono", "leitura"] });
    expect(await api.alterarPapeis("1002", ["leitura", "producao"])).toMatchObject({ ok: true, membro: { papeis: ["producao", "leitura"] } });
    expect(await api.remover("1002")).toEqual({ ok: true });
    expect(f.mock.calls[2]![0]).toBe("/v1/equipe/1002");
    expect(await api.reenviar("1003")).toMatchObject({ ok: false, mensagem: expect.stringContaining("Tente de novo") });
    const off = criarEquipeApi((async () => { throw new TypeError("rede"); }) as unknown as typeof fetch);
    expect(await off.listar()).toMatchObject({ ok: false, mensagem: "Sem conexão com o servidor agora." });
  });
});

describe("painel Equipe", () => {
  const montar = async (papeis: string[], f: unknown, avisar = vi.fn()) => {
    const c = conta(papeis); await c.carregar();
    render(PainelEquipe, { conta: c, api: criarEquipeApi(f as typeof fetch), avisar });
    return avisar;
  };
  const servidor = (membros: Membro[]) => vi.fn(async (url: string, init?: RequestInit) => {
    const metodo = init?.method ?? "GET";
    if (url === "/v1/equipe" && metodo === "GET") return resp(200, { membros });
    if (url === "/v1/equipe/convites") { const b = JSON.parse(String(init!.body)); return resp(201, { convite: "enviado", membro: { id: "1009", nome: b.nome, email: b.email, papeis: b.papeis, situacao: "pendente", voce: false } }); }
    if (url.endsWith("/papeis")) { const id = url.split("/")[3]; return resp(200, { ...membros.find((x) => x.id === id), papeis: JSON.parse(String(init!.body)).papeis }); }
    if (url.endsWith("/convite")) return resp(202, { mensagem: "Convite reenviado." });
    if (metodo === "DELETE") return resp(204);
    return resp(404);
  });

  it("quem não é dono não vê nada nem chama a API", async () => {
    const f = servidor([ANA]);
    await montar(["projetista"], f);
    expect(screen.getByText("Só o dono da empresa gerencia a equipe.")).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });

  it("lista membros com situação e 'você'; reenviar só aparece para pendente", async () => {
    await montar(["dono"], servidor([ANA, BETO, CAIO]));
    await vi.waitFor(() => expect(screen.getAllByTestId("membro")).toHaveLength(3));
    const [ana, beto, caio] = screen.getAllByTestId("membro");
    expect(within(ana!).getByText("você")).toBeTruthy();
    expect(within(caio!).getByText("Convite pendente")).toBeTruthy();
    expect(within(beto!).queryByRole("button", { name: "Reenviar convite" })).toBeNull();
    expect(within(caio!).getByRole("button", { name: "Reenviar convite" })).toBeTruthy();
  });

  it("convida, valida antes de enviar e mostra o e-mail em uso no campo", async () => {
    const f = servidor([ANA]);
    const avisar = await montar(["dono"], f);
    await vi.waitFor(() => screen.getAllByTestId("membro"));
    await fireEvent.click(screen.getByRole("button", { name: "Enviar convite" }));
    expect(screen.getByText("Informe o nome, com 2 a 80 caracteres.")).toBeTruthy();
    expect(f.mock.calls.filter((c) => c[0] === "/v1/equipe/convites")).toHaveLength(0);

    await fireEvent.input(screen.getByLabelText("Nome"), { target: { value: "Davi Nunes" } });
    await fireEvent.input(screen.getByLabelText("E-mail"), { target: { value: "davi@a.com.br" } });
    await fireEvent.click(screen.getByRole("button", { name: "Enviar convite" }));
    await vi.waitFor(() => expect(screen.getAllByTestId("membro")).toHaveLength(2));
    expect(avisar).toHaveBeenCalledWith("Convite enviado para davi@a.com.br.");

    f.mockImplementationOnce(async () => resp(409, { codigo: "EQUIPE_EMAIL_EM_USO", title: "Este e-mail já tem conta no Esquadro" }));
    await fireEvent.input(screen.getByLabelText("Nome"), { target: { value: "Bia" } });
    await fireEvent.input(screen.getByLabelText("E-mail"), { target: { value: "bia@b.com.br" } });
    await fireEvent.click(screen.getByRole("button", { name: "Enviar convite" }));
    await vi.waitFor(() => expect(screen.getByText("Este e-mail já tem conta no Esquadro")).toBeTruthy());
  });

  it("muda papéis com Salvar; o único dono ativo é avisado sem chamar o servidor", async () => {
    const f = servidor([ANA, BETO]);
    await montar(["dono"], f);
    await vi.waitFor(() => screen.getAllByTestId("membro"));
    const [ana, beto] = screen.getAllByTestId("membro");
    await fireEvent.click(within(beto!).getByRole("checkbox", { name: /Produção/ }));
    await fireEvent.click(within(beto!).getByRole("button", { name: "Salvar papéis" }));
    await vi.waitFor(() => expect(within(screen.getAllByTestId("membro")[1]!).queryByRole("button", { name: "Salvar papéis" })).toBeNull());
    expect(JSON.parse(String(f.mock.calls.find((c) => String(c[0]).endsWith("/papeis"))![1]!.body))).toEqual({ papeis: ["projetista", "producao"] });

    // Ana (única dona ativa) tenta virar projetista
    await fireEvent.click(within(ana!).getByRole("checkbox", { name: /Projetista/ }));
    await fireEvent.click(within(ana!).getByRole("checkbox", { name: /Dono/ }));
    await fireEvent.click(within(ana!).getByRole("button", { name: "Salvar papéis" }));
    expect(screen.getByRole("alert").textContent).toContain("pelo menos um dono ativo");
    expect(f.mock.calls.filter((c) => String(c[0]).endsWith("/1001/papeis"))).toHaveLength(0);
  });

  it("não deixa ficar sem nenhum papel (para isso existe Remover)", async () => {
    await montar(["dono"], servidor([ANA, BETO]));
    await vi.waitFor(() => screen.getAllByTestId("membro"));
    const beto = screen.getAllByTestId("membro")[1]!;
    await fireEvent.click(within(beto).getByRole("checkbox", { name: /Projetista/ }));
    expect((within(beto).getByRole("checkbox", { name: /Projetista/ }) as HTMLInputElement).checked).toBe(true);
  });

  it("remove depois de confirmar; 409 do servidor aparece como alerta", async () => {
    const f = servidor([ANA, BETO, CAIO]);
    await montar(["dono"], f);
    await vi.waitFor(() => screen.getAllByTestId("membro"));
    const confirmar = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true).mockReturnValueOnce(true);
    await fireEvent.click(within(screen.getAllByTestId("membro")[1]!).getByRole("button", { name: "Remover" }));
    expect(f.mock.calls.some((c) => c[1]?.method === "DELETE")).toBe(false);
    await fireEvent.click(within(screen.getAllByTestId("membro")[1]!).getByRole("button", { name: "Remover" }));
    await vi.waitFor(() => expect(screen.getAllByTestId("membro")).toHaveLength(2));

    f.mockImplementationOnce(async () => resp(409, { codigo: "EQUIPE_ULTIMO_DONO", title: "A empresa precisa de pelo menos um dono ativo" }));
    await fireEvent.click(within(screen.getAllByTestId("membro")[1]!).getByRole("button", { name: "Remover" }));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("pelo menos um dono ativo"));
    confirmar.mockRestore();
  });
});

describe("botão Equipe na barra", () => {
  async function barra(estado: EstadoSessao | null) {
    const s: ServicoSessao = { obter: async () => estado, entrar: vi.fn(), sair: vi.fn(async () => {}) };
    const c = criarConta(s); await c.carregar();
    const ed = criarEditor({ armazem: await abrirArmazem(`equipe-${Math.random()}`), calcular: async (p) => calcularResumo(p), gerarId: () => `c${Math.random()}`, agora: () => Date.now(), atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    const aoAbrirEquipe = vi.fn();
    render(BarraTopo, { editor: ed, tema: "light", aoTrocarTema: () => {}, avisar: () => {}, conta: c, aoAbrirEquipe });
    return aoAbrirEquipe;
  }

  it("só o dono vê; abre o painel", async () => {
    const abrir = await barra({ autenticado: true, papeis: ["dono"] });
    await fireEvent.click(screen.getByRole("button", { name: "Empresa" }));
    await fireEvent.click(screen.getByRole("button", { name: "Equipe" }));
    expect(abrir).toHaveBeenCalled();
  });

  it.each([["demonstração", { autenticado: false }], ["projetista", { autenticado: true, papeis: ["projetista"] }], ["offline", null]] as const)("%s não vê", async (_n, estado) => {
    await barra(estado as EstadoSessao | null);
    expect(screen.queryByRole("button", { name: "Empresa" })).toBeNull();   // sem nenhum item, o menu Empresa nem aparece
    expect(screen.queryByRole("button", { name: "Equipe" })).toBeNull();
  });
});

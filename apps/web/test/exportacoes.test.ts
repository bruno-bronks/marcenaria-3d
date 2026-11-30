// F2.5 — exportações pelo editor: sempre da revisão da nuvem igual à tela; erros explicados em pt-BR.
import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { exportar, url } from "../src/lib/exportacoes";
import Arquivos from "../src/ui/Arquivos.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import type { ServicoSessao } from "../src/lib/sessao";
import type { Sincronizador } from "../src/lib/sincronizador.svelte";

const pronto = (rev = 7) => async () => ({ projetoId: "p1", rev });
const resp = (status: number, corpo: BodyInit | null = "", h: Record<string, string> = {}) => new Response(corpo, { status, headers: h });
const cd = (nome: string) => ({ "content-disposition": `attachment; filename="${nome}"` });

describe("exportar()", () => {
  it("monta a URL com projeto e revisão; opções só onde valem", () => {
    expect(url("csv", "p 1", 3, { agrupar: true, formato: "termica" })).toBe("/v1/exportacoes/csv?projetoId=p+1&rev=3&agrupar=true");
    expect(url("etiquetas", "p1", 3, { agrupar: true, formato: "termica" })).toBe("/v1/exportacoes/etiquetas?projetoId=p1&rev=3&formato=termica");
  });

  it("arquivo: nome vem do Content-Disposition", async () => {
    const f = vi.fn(async () => resp(200, "a;b", cd("cozinha-lista-de-corte-r7.csv")));
    const r = await exportar("csv", {}, { preparar: pronto(), f: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true, tipo: "arquivo", nome: "cozinha-lista-de-corte-r7.csv" });
    expect(f).toHaveBeenCalledWith("/v1/exportacoes/csv?projetoId=p1&rev=7", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("etiquetas e proposta: página para abrir; WhatsApp: texto", async () => {
    const f = (async () => resp(200, "*Cozinha*")) as unknown as typeof fetch;
    expect(await exportar("etiquetas", { formato: "a4" }, { preparar: pronto(), f })).toEqual({ ok: true, tipo: "pagina", url: "/v1/exportacoes/etiquetas?projetoId=p1&rev=7&formato=a4" });
    expect(await exportar("book", {}, { preparar: pronto(), f })).toEqual({ ok: true, tipo: "pagina", url: "/v1/exportacoes/book?projetoId=p1&rev=7" });
    expect(await exportar("whatsapp", {}, { preparar: pronto(), f })).toEqual({ ok: true, tipo: "texto", texto: "*Cozinha*" });
    expect(await exportar("cortecloud", {}, { preparar: pronto(), f })).toEqual({ ok: true, tipo: "texto", texto: "*Cozinha*" });
  });

  it("409 (mudou no meio): sincroniza de novo e tenta mais uma vez com a revisão nova", async () => {
    let rev = 7;
    const preparar = vi.fn(async () => ({ projetoId: "p1", rev: rev++ }));
    const f = vi.fn(async (u: string) => (u.includes("rev=7") ? resp(409, "{}") : resp(200, "x", cd("a-r8.dxf"))));
    const r = await exportar("dxf", {}, { preparar, f: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true, nome: "a-r8.dxf" });
    expect(preparar).toHaveBeenCalledTimes(2);
  });

  it("422 com sobra: mensagem e lista de peças", async () => {
    const f = (async () => resp(422, JSON.stringify({ codigo: "PRODUCAO_PLANO_COM_SOBRA", pecas: ["P3", "P9"] }))) as unknown as typeof fetch;
    expect(await exportar("csv", {}, { preparar: pronto(), f })).toMatchObject({ ok: false, pecas: ["P3", "P9"], mensagem: expect.stringContaining("maiores que a chapa") });
  });

  it.each([
    [{ erro: "desligado" as const }, "Entre na sua conta"],
    [{ erro: "pendente" as const }, "Sem conexão"],
    [{ erro: "sessao-expirada" as const }, "sessão expirou"],
  ])("projeto não sincronizado (%j): explica e não chama o servidor", async (ref, texto) => {
    const f = vi.fn();
    const r = await exportar("csv", {}, { preparar: async () => ref, f: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining(texto) });
    expect(f).not.toHaveBeenCalled();
  });

  it("403: papel sem permissão", async () => {
    const f = (async () => resp(403, "{}")) as unknown as typeof fetch;
    expect(await exportar("proposta", {}, { preparar: pronto(), f })).toMatchObject({ ok: false, mensagem: expect.stringContaining("papel") });
  });
});

function contaCom(papeis: string[] | null) {
  const servico: ServicoSessao = {
    obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }),
    entrar: vi.fn(), sair: vi.fn(async () => {}),
  };
  return criarConta(servico);
}
const syncFalso = (r: Awaited<ReturnType<Sincronizador["prepararExportacao"]>>) => ({ prepararExportacao: vi.fn(async () => r) }) as unknown as Sincronizador;

describe("aba Arquivos", () => {
  it("sem login: convida a entrar, sem botões de arquivo", async () => {
    const conta = contaCom(null); await conta.carregar();
    render(Arquivos, { conta, sync: syncFalso({ erro: "desligado" }) });
    expect(screen.getByRole("button", { name: "Entrar para gerar arquivos" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Baixar CSV" })).toBeNull();
  });

  it("papel produção: vê arquivos de produção, não a proposta", async () => {
    const conta = contaCom(["producao"]); await conta.carregar();
    render(Arquivos, { conta, sync: syncFalso({ projetoId: "p1", rev: 1 }) });
    expect(screen.getByRole("button", { name: "Baixar DXF" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Abrir proposta" })).toBeNull();
  });

  it("baixar CSV: usa a revisão sincronizada e avisa o nome do arquivo", async () => {
    const conta = contaCom(["dono"]); await conta.carregar();
    URL.createObjectURL = vi.fn(() => "blob:x"); URL.revokeObjectURL = () => {};
    const f = vi.fn(async () => resp(200, "x", cd("c-lista-de-corte-r5.csv")));
    render(Arquivos, { conta, sync: syncFalso({ projetoId: "p1", rev: 5 }), f: f as unknown as typeof fetch });
    await fireEvent.click(screen.getByRole("button", { name: "Baixar CSV" }));
    await vi.waitFor(() => expect(screen.getByRole("status").textContent).toContain("c-lista-de-corte-r5.csv"));
    expect(f).toHaveBeenCalledWith("/v1/exportacoes/csv?projetoId=p1&rev=5", expect.anything());
  });

  it("erro com sobra: alerta com as peças", async () => {
    const conta = contaCom(["dono"]); await conta.carregar();
    const f = async () => resp(422, JSON.stringify({ codigo: "PRODUCAO_PLANO_COM_SOBRA", pecas: ["P2"] }));
    render(Arquivos, { conta, sync: syncFalso({ projetoId: "p1", rev: 5 }), f: f as unknown as typeof fetch });
    await fireEvent.click(screen.getByRole("button", { name: "Baixar DXF" }));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toContain("P2"));
  });
});

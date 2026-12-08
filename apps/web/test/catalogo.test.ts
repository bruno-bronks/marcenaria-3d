// F2.4 — catálogo da empresa no editor: o cálculo usa o catálogo EFETIVO (antes ignorava itens próprios),
// cliente da nuvem com ETag/cópia local, e o painel com prévia antes de gravar.
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { CATALOGO_BASE, itemParaCentavos, type ItemCatalogo } from "@esquadro/core";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { criarCatalogoNuvem } from "../src/lib/catalogo-nuvem";
import { criarConta } from "../src/lib/conta.svelte";
import type { ServicoSessao } from "../src/lib/sessao";
import PainelCatalogo from "../src/ui/PainelCatalogo.svelte";

let n = 0;
async function editor() {
  let k = 0;
  const ed = criarEditor({ armazem: await abrirArmazem(`cat-${++n}`), calcular: async (p, c) => calcularResumo(p, c), gerarId: () => `c${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  await vi.waitFor(() => expect(ed.resultado).not.toBeNull());
  return ed;
}
const chapaUsada = (ed: Awaited<ReturnType<typeof editor>>) => CATALOGO_BASE.find((i) => i.ref === ed.projeto.modules[0]!.mat)!;
const resp = (status: number, corpo: unknown = {}, h: Record<string, string> = {}) => new Response(status === 304 || status === 204 ? null : JSON.stringify(corpo), { status, headers: h });

describe("cálculo com o catálogo efetivo (defeito da F2.1 corrigido)", () => {
  it("preço da empresa para a chapa usada muda o total do orçamento", async () => {
    const ed = await editor();
    const antes = ed.resultado!.total;
    const base = chapaUsada(ed);
    ed.definirCatalogoEmpresa([{ ...base, precos: Object.fromEntries(Object.keys(base.precos!).map((k) => [k, base.precos![+k]! * 3])) }]);
    await vi.waitFor(() => expect(ed.resultado!.total).toBeGreaterThan(antes));
  });

  it("item próprio deste navegador (protótipo/JSON) também entra no cálculo", async () => {
    const ed = await editor();
    const base = chapaUsada(ed);
    const proprio: ItemCatalogo = { ...base, ref: "MINHA-CHAPA", nome: "Minha chapa", precos: { 15: 9000, 18: 9000, 25: 9000 } };
    await ed.importarArquivo(JSON.stringify({ app: "esquadro", v: 1, project: { ...ed.projeto, modules: ed.projeto.modules.map((m) => ({ ...m, mat: "MINHA-CHAPA" })) }, catalogo: [proprio] }));
    await vi.waitFor(() => expect(ed.resultado!.linhas.some((l) => l.ref === "MINHA-CHAPA" && l.nome === "Minha chapa" && l.unit > 1000)).toBe(true));
  });

  it("catálogo efetivo: empresa → navegador → base, sem repetir referência", async () => {
    const ed = await editor();
    const base = chapaUsada(ed);
    ed.definirCatalogoEmpresa([{ ...base, nome: "Da empresa" }]);
    const refs = ed.catalogo.map((i) => i.ref);
    expect(new Set(refs).size).toBe(refs.length);
    expect(ed.catalogo.find((i) => i.ref === base.ref)!.nome).toBe("Da empresa");
  });
});

describe("cliente do catálogo na nuvem", () => {
  it("guarda cópia por empresa; If-None-Match → 304 usa a cópia; cópia de outra empresa não vale", async () => {
    const armazem = await abrirArmazem(`catn-${++n}`);
    const item = itemParaCentavos({ ...CATALOGO_BASE[0]!, nome: "X" });
    const f = vi.fn(async (_u: string, init?: RequestInit) =>
      (init?.headers as Record<string, string>)["if-none-match"] === '"cat-7"' ? resp(304) : resp(200, { itens: [item], versao: "7" }, { etag: '"cat-7"' }));
    const c = criarCatalogoNuvem(armazem, f as unknown as typeof fetch);
    expect(await c.carregar("org1")).toMatchObject([{ nome: "X" }]);
    expect(await c.carregar("org1")).toMatchObject([{ nome: "X" }]);
    expect((f.mock.calls[1]![1]!.headers as Record<string, string>)["if-none-match"]).toBe('"cat-7"');
    expect(await c.emCache("org1")).toHaveLength(1);
    expect(await c.emCache("org2")).toBeNull();
  });

  it("valores chegam em centavos e viram reais para o editor", async () => {
    const c = criarCatalogoNuvem(await abrirArmazem(`catn-${++n}`), (async () => resp(200, { itens: [{ ref: "A", fab: "f", nome: "n", tipo: "puxador", cor: "#000000", tex: "liso", source: "tabela", preco: 1999 }] }, { etag: '"x"' })) as unknown as typeof fetch);
    expect(await c.carregar("o")).toMatchObject([{ preco: 19.99 }]);
  });

  it("erros viram motivos (sem rede, sessão, papel, arquivo inválido com detalhe)", async () => {
    const com = (r: () => Promise<Response>) => criarCatalogoNuvem({ lerPreferencia: async () => null, gravarPreferencia: async () => {} } as never, r as unknown as typeof fetch);
    expect(await com(async () => { throw new TypeError("x"); }).previa("a")).toEqual({ erro: "sem-rede" });
    expect(await com(async () => resp(401)).aplicar("a")).toEqual({ erro: "nao-autenticado" });
    expect(await com(async () => resp(403)).remover("A")).toEqual({ erro: "sem-permissao" });
    expect(await com(async () => resp(422, { detail: "a planilha precisa de uma coluna de preço" })).previa("a")).toEqual({ erro: "invalido", detalhe: "a planilha precisa de uma coluna de preço" });
  });
});

function contaCom(papeis: string[] | null) {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, organizacao: "org1", papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
}

describe("painel Catálogo", () => {
  it("mostra a origem de cada item e só o dono/projetista vê a importação", async () => {
    const ed = await editor();
    ed.definirCatalogoEmpresa([{ ...CATALOGO_BASE[0]!, nome: "Chapa da empresa" }]);
    const conta = contaCom(["producao"]); await conta.carregar();
    render(PainelCatalogo, { editor: ed, conta, nuvem: criarCatalogoNuvem(await abrirArmazem(`p-${++n}`), vi.fn() as unknown as typeof fetch) });
    const lista = within(screen.getByRole("list", { name: "Itens do catálogo" }));
    expect(lista.getByText("Chapa da empresa").parentElement!.textContent).toContain("da empresa");
    expect(lista.getAllByText("referência").length).toBe(CATALOGO_BASE.length - 1);
    expect(screen.queryByText("Importar planilha de preços")).toBeNull();
  });

  it("importar: prévia mostra novos/atualizados/recusadas; só grava ao confirmar", async () => {
    const ed = await editor();
    const conta = contaCom(["dono"]); await conta.carregar();
    const item = itemParaCentavos({ ref: "PUX-1", fab: "F", nome: "Puxador gola", tipo: "puxador", cor: "#000000", tex: "liso", source: "tabela", preco: 30 });
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/v1/catalogo/importacoes") {
        const { confirmar } = JSON.parse(init!.body as string);
        return confirmar ? resp(200, { aplicada: true, novos: ["PUX-1"], atualizados: [], rejeitadas: [], inalterados: 0 })
          : resp(200, { aplicada: false, novos: ["PUX-1"], atualizados: [], rejeitadas: [{ linha: 3, motivo: "preço ausente, zero ou inválido" }], itens: [item] });
      }
      return resp(200, { itens: [item], versao: "1" }, { etag: '"cat-1"' });
    });
    const avisar = vi.fn();
    render(PainelCatalogo, { editor: ed, conta, nuvem: criarCatalogoNuvem(await abrirArmazem(`p-${++n}`), f as unknown as typeof fetch), avisar });
    const arquivo = new File(["ref;nome;preco\nPUX-1;Puxador gola;30\nX;y;\n"], "tabela.csv", { type: "text/csv" });
    Object.defineProperty(arquivo, "text", { value: async () => "ref;nome;preco\nPUX-1;Puxador gola;30\nX;y;\n" });
    await fireEvent.change(screen.getByLabelText("Importar planilha de preços"), { target: { files: [arquivo] } });
    await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Conferir importação" })).toBeTruthy());
    expect(screen.getByText(/Linha 3: preço ausente/)).toBeTruthy();
    expect(f.mock.calls.filter(([u, i]) => u === "/v1/catalogo/importacoes" && JSON.parse((i as RequestInit).body as string).confirmar)).toHaveLength(0);
    await fireEvent.click(screen.getByRole("button", { name: "Importar 1 item(ns)" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith(expect.stringContaining("1 novo")));
    expect(ed.catalogoEmpresa.map((i) => i.ref)).toEqual(["PUX-1"]);
  });

  it("itens antigos deste navegador: enviados pelo mesmo caminho validado e deixam de ser locais", async () => {
    const ed = await editor();
    const base = CATALOGO_BASE.find((i) => i.precos)!;
    await ed.importarArquivo(JSON.stringify({ app: "esquadro", v: 1, project: ed.projeto, catalogo: [{ ...base, ref: "LOCAL-1" }] }));
    const conta = contaCom(["projetista"]); await conta.carregar();
    const enviados: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/v1/catalogo/importacoes") {
        const b = JSON.parse(init!.body as string);
        enviados.push(b.conteudo);
        return b.confirmar ? resp(200, { aplicada: true, novos: ["LOCAL-1"], atualizados: [], rejeitadas: [], inalterados: 0 })
          : resp(200, { aplicada: false, novos: ["LOCAL-1"], atualizados: [], rejeitadas: [], itens: [itemParaCentavos({ ...base, ref: "LOCAL-1" })] });
      }
      return resp(200, { itens: [itemParaCentavos({ ...base, ref: "LOCAL-1" })], versao: "2" }, { etag: '"cat-2"' });
    });
    render(PainelCatalogo, { editor: ed, conta, nuvem: criarCatalogoNuvem(await abrirArmazem(`p-${++n}`), f as unknown as typeof fetch) });
    await fireEvent.click(screen.getByRole("button", { name: "Enviar para o catálogo da empresa" }));
    await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Conferir importação" })).toBeTruthy(), { timeout: 5000 });
    await fireEvent.click(screen.getByRole("button", { name: /Importar 1 item/ }));
    await vi.waitFor(() => expect(ed.catalogoProprio).toEqual([]), { timeout: 5000 });
    expect(JSON.parse(enviados[0]!)[0]).toMatchObject({ ref: "LOCAL-1", esp: expect.any(String), preco: expect.any(Number) });
    expect(ed.catalogoEmpresa.map((i) => i.ref)).toEqual(["LOCAL-1"]);
  });

  it("itens antigos: enviados, mas o catálogo da nuvem não voltou — continuam neste navegador", async () => {
    const ed = await editor();
    const base = CATALOGO_BASE.find((i) => i.precos)!;
    await ed.importarArquivo(JSON.stringify({ app: "esquadro", v: 1, project: ed.projeto, catalogo: [{ ...base, ref: "LOCAL-1" }] }));
    const conta = contaCom(["projetista"]); await conta.carregar();
    const avisar = vi.fn();
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== "/v1/catalogo/importacoes") throw new TypeError("sem rede");
      return JSON.parse(init!.body as string).confirmar ? resp(200, { aplicada: true, novos: ["LOCAL-1"], atualizados: [], rejeitadas: [], inalterados: 0 })
        : resp(200, { aplicada: false, novos: ["LOCAL-1"], atualizados: [], rejeitadas: [], itens: [itemParaCentavos({ ...base, ref: "LOCAL-1" })] });
    });
    render(PainelCatalogo, { editor: ed, conta, avisar, nuvem: criarCatalogoNuvem(await abrirArmazem(`p-${++n}`), f as unknown as typeof fetch) });
    await fireEvent.click(screen.getByRole("button", { name: "Enviar para o catálogo da empresa" }));
    await vi.waitFor(() => expect(screen.getByRole("heading", { name: "Conferir importação" })).toBeTruthy(), { timeout: 5000 });
    await fireEvent.click(screen.getByRole("button", { name: /Importar 1 item/ }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalled(), { timeout: 5000 });
    expect(ed.catalogoProprio.map((i) => i.ref)).toEqual(["LOCAL-1"]);
  });
});

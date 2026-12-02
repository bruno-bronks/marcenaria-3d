// F5.6 — sugerir item de catálogo pela IA (SPEC-006 R26; SPEC-004 R11; ADR-0027; Z43): cliente SSE, validação da sugestão, lógica
// do formulário de conferência (preço obrigatório, marcas da IA), gravação do item avulso em centavos e o painel Catálogo.
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { CATALOGO_BASE } from "@esquadro/core";
import {
  campoDaIa, formularioDaSugestao, formularioVazio, lerPreco, normalizarRef, precoDaIa, reaisDeCentavos, refValida, sugerirItem, sugestaoValida,
  validarFormulario, type SugestaoItem,
} from "../src/lib/sugerir-item";
import { mensagemDeErro } from "../src/lib/ia";
import { criarCatalogoNuvem, mensagemErroItem } from "../src/lib/catalogo-nuvem";
import { criarEditor } from "../src/lib/editor.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { ServicoSessao } from "../src/lib/sessao";
import PainelCatalogo from "../src/ui/PainelCatalogo.svelte";

const EXEC = "66666666-6666-4666-8666-666666666666";
const citacao = { n: 1, tipo: "ficha-tecnica" as const, titulo: "Tabela FGV 2026", documentoId: "44444444-4444-4444-8444-444444444444", pagina: 2, trecho: "FGV-TEL-50 corrediça telescópica 450 mm ... R$ 38,90 o par" };
const sugestao = (o: Partial<SugestaoItem> = {}, item: Record<string, unknown> = {}): SugestaoItem => ({
  execucaoId: EXEC, identificado: true, confianca: "media", justificativa: "A tabela da FGV traz a referência e o preço.", precosDescartados: 0,
  camposDaIa: ["fab", "nome", "tipo", "preco"], citacoes: [citacao],
  item: { ref: "FGV-TEL-50", fab: "FGV", nome: "Corrediça telescópica 450", tipo: "corredica", cor: "#B9BDB8", tex: "liso", preco: 3890, fontesDosPrecos: { preco: 1 }, source: "ia-nao-verificado", ...item } as SugestaoItem["item"],
  ...o,
});
const chapaSugerida = () => sugestao({ camposDaIa: ["fab", "nome", "tipo", "cor", "tex", "espessuras", "precos", "fita"] }, {
  ref: "ARA-LOURO", fab: "Arauco", nome: "MDF Louro Freijó", tipo: "chapa", cor: "#8A6A4A", tex: "madeira", preco: undefined,
  espessuras: [15, 18], precos: { 18: 32990 }, fita: 250, fontesDosPrecos: { "precos.18": 1, fita: 1 },
});

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
function fluxo(pedacos: string[], opts: { sinal?: AbortSignal; aberto?: boolean } = {}) {
  const enc = new TextEncoder();
  const corpo = new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pedacos) c.enqueue(enc.encode(p));
      if (!opts.aberto) c.close();
      opts.sinal?.addEventListener("abort", () => c.error(new DOMException("abortado", "AbortError")));
    },
  });
  return new Response(corpo, { status: 200, headers: { "content-type": "text/event-stream" } });
}
const problema = (status: number, corpo: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ type: "about:blank", title: "x", status, ...corpo }), { status, headers: { "content-type": "application/problem+json" } });
const resp = (status: number, corpo: unknown = {}, h: Record<string, string> = {}) => new Response(status === 204 ? null : JSON.stringify(corpo), { status, headers: h });

describe("sugerirItem (cliente SSE)", () => {
  it("envia a referência normalizada e a descrição aparada; repassa o progresso e devolve a sugestão validada", async () => {
    const corpos: unknown[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("/v1/ia/sugerir-item");
      corpos.push(JSON.parse(init!.body as string));
      return fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 }), sse("progresso", { etapa: "sugerindo", tentativa: 1 }), sse("sugestao", sugestao())]);
    });
    const etapas: string[] = [];
    const r = await sugerirItem("  fgv-tel-50 ", "  corrediça 450 da FGV  ", { f: f as unknown as typeof fetch, onProgresso: (p) => etapas.push(p.etapa) });
    expect(r.ok && r.sugestao.item?.preco).toBe(3890);
    expect(corpos[0]).toEqual({ ref: "FGV-TEL-50", descricao: "corrediça 450 da FGV" });
    expect(etapas).toEqual(["buscando", "sugerindo"]);
  });

  it("sem descrição, o corpo leva só a referência", async () => {
    let corpo: unknown;
    const f = vi.fn(async (_u: string, init?: RequestInit) => { corpo = JSON.parse(init!.body as string); return fluxo([sse("sugestao", sugestao())]); });
    await sugerirItem("FGV-TEL-50", "   ", { f: f as unknown as typeof fetch });
    expect(corpo).toEqual({ ref: "FGV-TEL-50" });
  });

  it.each([
    [problema(409, { codigo: "CATALOGO_REF_EXISTENTE" }), "já está no catálogo", "CATALOGO_REF_EXISTENTE"],
    [problema(409), "Nenhum crédito foi usado", "CATALOGO_REF_EXISTENTE"],
    [problema(403), "Seu papel não permite sugerir itens", undefined],
    [problema(429, { codigo: "IA_LIMITE_PLANO", renovaEm: "2027-01-01T03:00:00Z" }), "Eles renovam em 1 de janeiro", "IA_LIMITE_PLANO"],
    [problema(503), "indisponível no momento", undefined],
    [problema(422), "A referência não foi aceita", undefined],
  ])("erro HTTP antes do fluxo vira mensagem em pt-BR (%#)", async (resposta, trecho, codigo) => {
    const r = await sugerirItem("FGV-TEL-50", "", { f: (async () => resposta) as unknown as typeof fetch });
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.mensagem).toContain(trecho); expect(r.codigo).toBe(codigo); }
  });

  it("evento erro do fluxo (IA_SAIDA_INVALIDA) diz que o crédito voltou", async () => {
    const r = await sugerirItem("FGV-TEL-50", "", { f: (async () => fluxo([sse("progresso", { etapa: "sugerindo", tentativa: 1 }), sse("erro", { status: 422, codigo: "IA_SAIDA_INVALIDA" })])) as unknown as typeof fetch });
    expect(!r.ok && r.mensagem).toContain("crédito foi devolvido");
  });

  it("sugestão fora do formato não é mostrada", async () => {
    const ruim = sugestao({}, { preco: 3890, fontesDosPrecos: {} });   // preço sem fonte (Z43)
    const r = await sugerirItem("FGV-TEL-50", "", { f: (async () => fluxo([sse("sugestao", ruim)])) as unknown as typeof fetch });
    expect(!r.ok && r.codigo).toBe("IA_SUGESTAO_INVALIDA");
  });

  it("cancelar resolve com cancelado e nada gravado", async () => {
    const c = new AbortController();
    const f = vi.fn(async (_u: string, init?: RequestInit) => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 })], { sinal: init!.signal!, aberto: true }));
    const p = sugerirItem("FGV-TEL-50", "", { f: f as unknown as typeof fetch, signal: c.signal, onProgresso: () => c.abort() });
    const r = await p;
    expect(!r.ok && r.cancelado).toBe(true);
    expect(!r.ok && r.mensagem).toContain("Nada foi gravado");
  });

  it("sem rede", async () => {
    const r = await sugerirItem("FGV-TEL-50", "", { f: (async () => { throw new TypeError("rede"); }) as unknown as typeof fetch });
    expect(!r.ok && r.mensagem).toContain("Sem conexão");
  });

  it("mensagemDeErro de outras ações não muda com a ação nova", () => {
    expect(mensagemDeErro(403, null, null, "perguntar").mensagem).toContain("perguntar ao assistente");
    expect(mensagemDeErro(409, null, null, "gerar").mensagem).not.toContain("catálogo");
  });
});

describe("sugestaoValida (contrato SugestaoItem + Z43 no editor)", () => {
  it("aceita a sugestão do exemplo e a de chapa", () => {
    expect(sugestaoValida(sugestao(), "FGV-TEL-50")).toBe(true);
    expect(sugestaoValida(chapaSugerida(), "ara-louro")).toBe(true);
  });
  it("não identificada: sem item", () => {
    expect(sugestaoValida(sugestao({ identificado: false, item: undefined, camposDaIa: [] }), "X-1")).toBe(true);
    expect(sugestaoValida(sugestao({ identificado: false }), "FGV-TEL-50")).toBe(false);
    expect(sugestaoValida(sugestao({ item: undefined }), "FGV-TEL-50")).toBe(false);
  });
  it.each([
    ["referência diferente da pedida", sugestao({}, { ref: "OUTRA" })],
    ["source diferente", sugestao({}, { source: "base" })],
    ["preço sem fonte", sugestao({}, { fontesDosPrecos: {} })],
    ["fonte que não foi entregue", sugestao({}, { fontesDosPrecos: { preco: 7 } })],
    ["preço de chapa sem fonte", sugestao({}, { tipo: "chapa", preco: undefined, precos: { 18: 100 }, fontesDosPrecos: {} })],
    ["preço fracionário", sugestao({}, { preco: 38.9 })],
    ["tipo fora do contrato", sugestao({}, { tipo: "geladeira" })],
    ["cor fora do formato", sugestao({}, { cor: "red" })],
    ["espessura fora de 3–60", sugestao({}, { espessuras: [2] })],
    ["confiança fora do enum", sugestao({ confianca: "total" as never })],
    ["citações repetidas", sugestao({ citacoes: [citacao, citacao] })],
    ["campo da IA desconhecido", sugestao({ camposDaIa: ["ref" as never] })],
    ["descartados negativo", sugestao({ precosDescartados: -1 })],
  ])("recusa: %s", (_, s) => expect(sugestaoValida(s, "FGV-TEL-50")).toBe(false));
});

describe("formulário de conferência", () => {
  it("centavos → reais com vírgula; fonte e marca da IA só enquanto o valor é o da IA", () => {
    const f = formularioDaSugestao(sugestao(), "FGV-TEL-50");
    expect(f).toMatchObject({ ref: "FGV-TEL-50", source: "ia-nao-verificado", fab: "FGV", tipo: "corredica", preco: { valor: "38,90", fonte: 1 } });
    expect(campoDaIa(f, "fab")).toBe(true);
    expect(campoDaIa(f, "cor")).toBe(false);   // cor não está em camposDaIa
    expect(precoDaIa(f.preco)).toBe(true);
    f.preco.valor = "41,00"; f.fab = "FGV Brasil";
    expect(precoDaIa(f.preco)).toBe(false);
    expect(campoDaIa(f, "fab")).toBe(false);
  });

  it("chapa: espessuras da IA e dos preços viram linhas; a espessura sem preço vem vazia", () => {
    const f = formularioDaSugestao(chapaSugerida(), "ARA-LOURO");
    expect(f.linhas.map((l) => [l.esp, l.preco.valor, l.preco.fonte])).toEqual([["15", "", undefined], ["18", "329,90", 1]]);
    expect(f.fita).toMatchObject({ valor: "2,50", fonte: 1 });
    const v = validarFormulario(f);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.erros).toEqual({ "preco-0": "Preencha o preço." });
    f.linhas[0]!.preco.valor = "289,90";
    const ok = validarFormulario(f);
    expect(ok.ok && ok.item).toEqual({ ref: "ARA-LOURO", fab: "Arauco", nome: "MDF Louro Freijó", tipo: "chapa", cor: "#8A6A4A", tex: "madeira", source: "ia-nao-verificado", precos: { 15: 289.9, 18: 329.9 }, fita: 2.5 });
  });

  it("não identificada → formulário vazio de cadastro manual (origem tabela)", () => {
    const f = formularioDaSugestao(sugestao({ identificado: false, item: undefined }), "x-1");
    expect(f).toMatchObject({ ref: "X-1", source: "tabela", fab: "", nome: "", daIa: {} });
    expect(f).toEqual(formularioVazio("X-1"));
  });

  it("preço é obrigatório; campos obrigatórios e espessuras inválidas ou repetidas", () => {
    const f = formularioVazio("X-1");
    let v = validarFormulario(f);
    expect(!v.ok && v.erros).toMatchObject({ fab: "Informe o fabricante.", nome: "Informe o nome do item.", preco: "Preencha o preço." });
    f.tipo = "fundo"; f.fab = "F"; f.nome = "HDF"; f.linhas = [{ esp: "6", preco: { valor: "abc" } }, { esp: "6", preco: { valor: "50" } }, { esp: "80", preco: { valor: "1" } }];
    v = validarFormulario(f);
    expect(!v.ok && v.erros).toEqual({ "preco-0": "Preço inválido.", "esp-1": "Espessura repetida.", "esp-2": "Espessura de 3 a 60 mm." });
    f.linhas = [];
    v = validarFormulario(f);
    expect(!v.ok && v.erros.linhas).toBeTruthy();
  });

  it("fita só vale para chapa e, se preenchida, precisa ser válida", () => {
    const f = formularioVazio("CH-1");
    Object.assign(f, { tipo: "chapa", fab: "F", nome: "Chapa" });
    f.linhas[0]!.preco.valor = "300";
    f.fita.valor = "-1";
    expect(validarFormulario(f).ok).toBe(false);
    f.fita.valor = "";
    const v = validarFormulario(f);
    expect(v.ok && v.item).toMatchObject({ precos: { 18: 300 }, source: "tabela" });
    expect(v.ok && "fita" in v.item).toBe(false);
  });

  it("lerPreco aceita formato brasileiro e decimal; recusa zero, negativo e acima do limite", () => {
    expect(lerPreco("38,90")).toBe(38.9);
    expect(lerPreco("R$ 1.234,56")).toBe(1234.56);
    expect(lerPreco("38.9")).toBe(38.9);
    expect(lerPreco("0")).toBeNull();
    expect(lerPreco("0,001")).toBeNull();
    expect(lerPreco("-5")).toBeNull();
    expect(lerPreco("2000000")).toBeNull();
    expect(lerPreco("")).toBeNull();
    expect(reaisDeCentavos(123456)).toBe("1234,56");
  });

  it("referência: normalizada e no padrão Ref do contrato", () => {
    expect(normalizarRef(" fgv-tel-50 ")).toBe("FGV-TEL-50");
    expect(refValida("fgv-tel-50")).toBe(true);
    expect(refValida("Freijó escuro")).toBe(false);
    expect(refValida("a")).toBe(false);
  });
});

describe("gravarItem (PUT /v1/catalogo/itens/{ref})", () => {
  const item = { ref: "FGV-TEL-50", fab: "FGV", nome: "Corrediça", tipo: "corredica", cor: "#B9BDB8", tex: "liso", source: "ia-nao-verificado", preco: 38.9 };
  it("envia em centavos; 201 = criado e devolve o item do servidor em reais", async () => {
    const chamadas: [string, RequestInit][] = [];
    const f = vi.fn(async (u: string, i: RequestInit) => { chamadas.push([u, i]); return resp(201, { ...JSON.parse(i.body as string), nome: "Corrediça telescópica" }); });
    const c = criarCatalogoNuvem(await abrirArmazem("gi-1"), f as unknown as typeof fetch);
    const r = await c.gravarItem(item);
    expect(chamadas[0]![0]).toBe("/v1/catalogo/itens/FGV-TEL-50");
    expect(chamadas[0]![1].method).toBe("PUT");
    expect(JSON.parse(chamadas[0]![1].body as string)).toEqual({ ...item, preco: 3890 });
    expect(r).toEqual({ criado: true, item: { ...item, nome: "Corrediça telescópica" } });
  });
  it("200 = atualizado; chapa com preços por espessura e fita em centavos", async () => {
    let corpo: Record<string, unknown> = {};
    const f = vi.fn(async (_u: string, i: RequestInit) => { corpo = JSON.parse(i.body as string); return resp(200, corpo); });
    const c = criarCatalogoNuvem(await abrirArmazem("gi-2"), f as unknown as typeof fetch);
    const r = await c.gravarItem({ ...item, tipo: "chapa", preco: undefined, precos: { 18: 329.9, 15: 289.9 }, fita: 2.5 });
    expect(corpo).toMatchObject({ precos: { 15: 28990, 18: 32990 }, fita: 250 });
    expect("criado" in r && r.criado).toBe(false);
  });
  it("422 traz o motivo; 403 é falta de papel", async () => {
    const c422 = criarCatalogoNuvem(await abrirArmazem("gi-3"), (async () => problema(422, { codigo: "CATALOGO_ITEM_INVALIDO", detail: "preço ausente, zero ou inválido" })) as unknown as typeof fetch);
    const r = await c422.gravarItem(item);
    expect(r).toEqual({ erro: "invalido", detalhe: "preço ausente, zero ou inválido" });
    expect(mensagemErroItem(r as never)).toBe("O item não foi aceito pelo servidor: preço ausente, zero ou inválido. Confira os campos e tente de novo.");
    const c403 = criarCatalogoNuvem(await abrirArmazem("gi-4"), (async () => problema(403)) as unknown as typeof fetch);
    const r403 = await c403.gravarItem(item);
    expect(r403).toEqual({ erro: "sem-permissao" });
    expect(mensagemErroItem(r403 as never)).toContain("dono e dos projetistas");
  });
  it("referência com caractere especial vai codificada no caminho", async () => {
    const urls: string[] = [];
    const c = criarCatalogoNuvem(await abrirArmazem("gi-5"), (async (u: string) => { urls.push(u); return resp(201, {}); }) as unknown as typeof fetch);
    await c.gravarItem({ ...item, ref: "A.B_C-1" });
    expect(urls[0]).toBe("/v1/catalogo/itens/A.B_C-1");
  });
});

// ---------- painel ----------

let n = 0;
async function editor() {
  let k = 0;
  const ed = criarEditor({ armazem: await abrirArmazem(`sug-${++n}`), calcular: async (p, c) => calcularResumo(p, c), gerarId: () => `s${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  await vi.waitFor(() => expect(ed.resultado).not.toBeNull());
  return ed;
}
async function contaCom(papeis: string[]) {
  const s: ServicoSessao = { obter: async () => ({ autenticado: true, usuario: { id: "u" }, organizacao: "org1", papeis }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  const c = criarConta(s); await c.carregar(); return c;
}
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "oficina", limite: 60, usados: 1, restantes: 59, renovaEm: "2027-01-01T03:00:00Z" } };
const ia = (estado: unknown, extra?: (u: string, i?: RequestInit) => Response | undefined) =>
  vi.fn(async (u: string, i?: RequestInit) => extra?.(u, i) ?? (u === "/v1/ia/estado" ? resp(200, estado) : resp(404)));

async function buscar(texto: string) {
  await fireEvent.input(screen.getByLabelText("Referência, nome ou fabricante"), { target: { value: texto } });
}

describe("painel Catálogo: sugerir com IA", () => {
  it("busca sem resultado mostra 'Sugerir com IA (0,2 crédito)' ao dono, com a IA disponível", async () => {
    const f = ia(estadoOk);
    render(PainelCatalogo, { editor: await editor(), conta: await contaCom(["dono"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), vi.fn() as unknown as typeof fetch), f: f as unknown as typeof fetch });
    await buscar("x");
    expect(screen.queryByTestId("sugerir")).toBeNull();   // 1 caractere: ainda não
    await buscar("fgv-tel-50");
    const botao = await screen.findByRole("button", { name: "Sugerir com IA (0,2 crédito)" });
    await vi.waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByText("FGV-TEL-50")).toBeTruthy();
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("IA indisponível (R12): botão desabilitado com a mensagem; o cadastro à mão continua", async () => {
    const f = ia({ disponivel: false, motivo: "sem-chave", creditos: null });
    render(PainelCatalogo, { editor: await editor(), conta: await contaCom(["projetista"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), vi.fn() as unknown as typeof fetch), f: f as unknown as typeof fetch });
    await buscar("FGV-TEL-50");
    await vi.waitFor(() => expect(screen.getByTestId("sugerir-dica").textContent).toContain("Assistente indisponível no momento"));
    expect((screen.getByRole("button", { name: "Sugerir com IA (0,2 crédito)" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cadastrar à mão" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("produção e leitura não veem a sugestão; referência que já existe também não", async () => {
    const f = ia(estadoOk);
    render(PainelCatalogo, { editor: await editor(), conta: await contaCom(["producao"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), vi.fn() as unknown as typeof fetch), f: f as unknown as typeof fetch });
    await buscar("FGV-TEL-50");
    expect(screen.getByText("Nada encontrado.")).toBeTruthy();
    expect(screen.queryByTestId("sugerir")).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("texto que não é referência explica o formato em vez de oferecer a IA", async () => {
    render(PainelCatalogo, { editor: await editor(), conta: await contaCom(["dono"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), vi.fn() as unknown as typeof fetch), f: ia(estadoOk) as unknown as typeof fetch });
    await buscar("Freijó escurão");
    expect(screen.getByTestId("sugerir-dica").textContent).toContain("referência exata");
    expect(screen.queryByRole("button", { name: /Sugerir com IA/ })).toBeNull();
  });

  it("sugestão → formulário marcado → preço editado → gravar com source ia-nao-verificado; item ganha o selo", async () => {
    const ed = await editor();
    const gravados: Record<string, unknown>[] = [];
    let itens: unknown[] = [];
    const fCat = vi.fn(async (u: string, i?: RequestInit) => {
      if (i?.method === "PUT") { const c = JSON.parse(i.body as string); gravados.push(c); itens = [c]; return resp(201, c); }
      return resp(200, { itens, versao: String(itens.length) }, { etag: `"v${itens.length}"` });
    });
    const f = ia(estadoOk, (u) => (u === "/v1/ia/sugerir-item" ? fluxo([sse("sugestao", sugestao())]) : undefined));
    const avisar = vi.fn();
    render(PainelCatalogo, { editor: ed, conta: await contaCom(["dono"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), fCat as unknown as typeof fetch), f: f as unknown as typeof fetch, avisar });
    await buscar("fgv-tel-50");
    const botao = await screen.findByRole("button", { name: "Sugerir com IA (0,2 crédito)" });
    await vi.waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(botao);
    await vi.waitFor(() => expect(screen.getByRole("heading", { name: /Conferir item sugerido FGV-TEL-50/ })).toBeTruthy());
    const dlg = within(screen.getByTestId("sug-form"));
    expect(dlg.getAllByTestId("marca-ia").length).toBe(4);   // fab, nome, tipo, preço
    expect(dlg.getByTestId("sug-fonte-preco").textContent).toContain("da fonte [1]: Tabela FGV 2026");
    expect(dlg.getByTestId("sug-confianca").textContent).toBe("média");
    const preco = dlg.getByLabelText(/Preço unitário/) as HTMLInputElement;
    expect(preco.value).toBe("38,90");
    await fireEvent.input(preco, { target: { value: "41,50" } });
    expect(dlg.queryByTestId("sug-fonte-preco")).toBeNull();   // editado: deixa de ser "da fonte"
    expect(gravados).toHaveLength(0);                           // nada gravado antes do clique
    await fireEvent.click(screen.getByRole("button", { name: "Gravar no catálogo" }));
    await vi.waitFor(() => expect(avisar).toHaveBeenCalledWith(expect.stringContaining("sugerido pela IA")));
    expect(gravados[0]).toMatchObject({ ref: "FGV-TEL-50", source: "ia-nao-verificado", preco: 4150, tipo: "corredica" });
    expect(screen.getByTestId("selo-ia").getAttribute("title")).toContain("Importe a tabela do fornecedor");
  });

  it("não identificada: aviso e cadastro manual com source tabela; preço vazio bloqueia a gravação", async () => {
    const ed = await editor();
    const gravados: Record<string, unknown>[] = [];
    const fCat = vi.fn(async (_u: string, i?: RequestInit) => {
      if (i?.method === "PUT") { const c = JSON.parse(i.body as string); gravados.push(c); return resp(201, c); }
      return resp(200, { itens: gravados, versao: "1" }, { etag: '"v1"' });
    });
    const f = ia(estadoOk, (u) => (u === "/v1/ia/sugerir-item" ? fluxo([sse("sugestao", sugestao({ identificado: false, item: undefined, camposDaIa: [], justificativa: "Não achei a referência." }))]) : undefined));
    render(PainelCatalogo, { editor: ed, conta: await contaCom(["dono"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), fCat as unknown as typeof fetch), f: f as unknown as typeof fetch });
    await buscar("ZZ-999");
    const botao = await screen.findByRole("button", { name: "Sugerir com IA (0,2 crédito)" });
    await vi.waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(botao);
    await vi.waitFor(() => expect(screen.getByTestId("sug-nao-identificado").textContent).toContain("A IA não reconheceu essa referência."));
    await fireEvent.click(screen.getByRole("button", { name: "Cadastrar manualmente" }));
    expect(screen.getByRole("heading", { name: /Cadastrar item ZZ-999/ })).toBeTruthy();
    await fireEvent.input(screen.getByLabelText(/Fabricante/), { target: { value: "Hafele" } });
    await fireEvent.input(screen.getByLabelText(/^Nome/), { target: { value: "Pistão a gás" } });
    expect(screen.getByTestId("sug-preencha").textContent).toBe("preencha o preço");
    await fireEvent.click(screen.getByRole("button", { name: "Gravar no catálogo" }));
    expect(screen.getByRole("alert").textContent).toContain("Corrija os campos");
    expect(gravados).toHaveLength(0);
    await fireEvent.input(screen.getByLabelText(/Preço unitário/), { target: { value: "25" } });
    await fireEvent.click(screen.getByRole("button", { name: "Gravar no catálogo" }));
    await vi.waitFor(() => expect(gravados).toHaveLength(1));
    expect(gravados[0]).toEqual({ ref: "ZZ-999", fab: "Hafele", nome: "Pistão a gás", tipo: "acessorio", cor: "#B9BDB8", tex: "liso", source: "tabela", preco: 2500 });
  });

  it("409: referência já conhecida mostra o erro em role=alert, sem abrir o diálogo", async () => {
    const f = ia(estadoOk, (u) => (u === "/v1/ia/sugerir-item" ? problema(409, { codigo: "CATALOGO_REF_EXISTENTE" }) : undefined));
    render(PainelCatalogo, { editor: await editor(), conta: await contaCom(["dono"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), vi.fn() as unknown as typeof fetch), f: f as unknown as typeof fetch });
    await buscar("EMP-1");
    const botao = await screen.findByRole("button", { name: "Sugerir com IA (0,2 crédito)" });
    await vi.waitFor(() => expect((botao as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(botao);
    await vi.waitFor(() => expect(screen.getByTestId("sugerir-erro").textContent).toContain("Nenhum crédito foi usado"));
    expect(screen.queryByTestId("sug-form")).toBeNull();
  });

  it("a referência do catálogo de exemplo não oferece sugestão", async () => {
    render(PainelCatalogo, { editor: await editor(), conta: await contaCom(["dono"]), nuvem: criarCatalogoNuvem(await abrirArmazem(`sp-${++n}`), vi.fn() as unknown as typeof fetch), f: ia(estadoOk) as unknown as typeof fetch });
    await buscar(CATALOGO_BASE[0]!.ref);
    expect(screen.queryByTestId("sugerir")).toBeNull();
  });
});

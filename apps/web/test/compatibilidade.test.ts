// F5.4 — mapa de compatibilidade no editor (SPEC-006 R8, R22, R23; ADR-0025): cliente REST, revisão com as arestas no
// cálculo, troca sugerida (aplicada e desfeita pela via normal de edição) e a seção Compatibilidade do painel Catálogo.
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { CATALOGO_BASE, type AchadoRevisao, type Aresta, type ItemCatalogo, type NovaAresta } from "@esquadro/core";
import { calcularResumo } from "../src/lib/calculo";
import { criarConta } from "../src/lib/conta.svelte";
import {
  LIMITE_ARESTAS, arestaDoServidor, criarCompatibilidadeApi, lerComprimentos, mensagemCompatibilidade, textoRequisito,
} from "../src/lib/compatibilidade";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import type { ServicoSessao } from "../src/lib/sessao";
import ListaAchados from "../src/ui/ListaAchados.svelte";
import PainelCatalogo from "../src/ui/PainelCatalogo.svelte";
import RevisaoTecnica from "../src/ui/RevisaoTecnica.svelte";

let n = 0;
async function criar(calcular?: (p: never, c?: never, a?: never) => never) {
  let k = 0;
  const calc = vi.fn(calcular ?? (async (p: Parameters<typeof calcularResumo>[0], c?: Parameters<typeof calcularResumo>[1], a?: Parameters<typeof calcularResumo>[2]) => calcularResumo(p, c, a)));
  const ed = criarEditor({
    armazem: await abrirArmazem(`compat-${++n}`), calcular: calc as never, gerarId: () => `c${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0,
  });
  await ed.iniciar();
  await vi.waitFor(() => expect(ed.resultado).not.toBeNull());
  return Object.assign(ed, { calc });
}
const resp = (status: number, corpo: unknown = {}) => new Response(status === 204 ? null : JSON.stringify(corpo), { status, headers: { "content-type": status >= 400 ? "application/problem+json" : "application/json" } });
const gravada = (a: NovaAresta, id = `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, "0")}`): Aresta => ({ ...a, id, criadoEm: "2026-12-02T10:00:00Z", criadoPor: "u1" });
const EXIGE_16_19: NovaAresta = { tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 16, max: 19 } };
const nomeItem = (ref: string) => CATALOGO_BASE.find((i) => i.ref === ref)!.nome;

describe("cliente do mapa de compatibilidade", () => {
  it("listar: arestas e limite; limite ausente usa 2000; formato errado vira mensagem", async () => {
    const a = gravada(EXIGE_16_19);
    const f = vi.fn(async () => resp(200, { arestas: [a], limite: 2000 }));
    const api = criarCompatibilidadeApi(f as unknown as typeof fetch);
    expect(await api.listar()).toEqual({ ok: true, arestas: [a], limite: 2000 });
    expect(f).toHaveBeenCalledWith("/v1/catalogo/compatibilidade", expect.objectContaining({ credentials: "same-origin" }));
    expect(await criarCompatibilidadeApi((async () => resp(200, { arestas: [] })) as unknown as typeof fetch).listar()).toEqual({ ok: true, arestas: [], limite: LIMITE_ARESTAS });
    expect(await criarCompatibilidadeApi((async () => resp(200, { arestas: [{ id: "x" }], limite: 2000 })) as unknown as typeof fetch).listar())
      .toMatchObject({ ok: false, mensagem: expect.stringContaining("formato inesperado") });
    expect(await criarCompatibilidadeApi((async () => { throw new TypeError("rede"); }) as unknown as typeof fetch).listar())
      .toMatchObject({ ok: false, mensagem: expect.stringContaining("Sem conexão") });
  });

  it("criar: POST com a aresta; devolve a gravada; erros viram mensagens em português", async () => {
    const a = gravada(EXIGE_16_19);
    const f = vi.fn(async (_u: string, _i?: RequestInit) => resp(201, a));
    expect(await criarCompatibilidadeApi(f as unknown as typeof fetch).criar(EXIGE_16_19)).toEqual({ ok: true, aresta: a });
    expect(f.mock.calls[0]![1]).toMatchObject({ method: "POST", body: JSON.stringify(EXIGE_16_19) });

    const com = (status: number, corpo: unknown) => criarCompatibilidadeApi((async () => resp(status, corpo)) as unknown as typeof fetch).criar(EXIGE_16_19);
    expect(await com(422, { codigo: "COMPAT_INVALIDA", detail: "A espessura mínima da porta não pode passar da máxima." }))
      .toMatchObject({ ok: false, status: 422, codigo: "COMPAT_INVALIDA", mensagem: "O servidor não aceitou esta regra: A espessura mínima da porta não pode passar da máxima." });
    expect(await com(409, { codigo: "COMPAT_DUPLICADA" })).toMatchObject({ ok: false, mensagem: "Essa regra de compatibilidade já está cadastrada." });
    expect(await com(409, { codigo: "COMPAT_LIMITE" })).toMatchObject({ ok: false, mensagem: expect.stringContaining("2000 regras") });
    expect(await com(403, {})).toMatchObject({ ok: false, mensagem: "Só o dono e os projetistas cadastram e removem regras de compatibilidade." });
    expect(await com(401, {})).toMatchObject({ mensagem: expect.stringContaining("sessão expirou") });
    expect(await com(500, {})).toMatchObject({ mensagem: expect.stringContaining("Não foi possível guardar") });
    expect(await com(201, { id: "sem-forma" })).toMatchObject({ ok: false, mensagem: expect.stringContaining("formato inesperado") });
  });

  it("remover: 204 ok; 404 e 403 viram mensagens", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => resp(204));
    expect(await criarCompatibilidadeApi(f as unknown as typeof fetch).remover("a/b")).toEqual({ ok: true });
    expect(f.mock.calls[0]![0]).toBe("/v1/catalogo/compatibilidade/a%2Fb");
    expect(f.mock.calls[0]![1]).toMatchObject({ method: "DELETE" });
    expect(await criarCompatibilidadeApi((async () => resp(404, {})) as unknown as typeof fetch).remover("x")).toMatchObject({ ok: false, status: 404, mensagem: expect.stringContaining("não existe mais") });
    expect(await criarCompatibilidadeApi((async () => resp(403, {})) as unknown as typeof fetch).remover("x")).toMatchObject({ ok: false, mensagem: expect.stringContaining("Só o dono") });
  });

  it("mensagens: listar 403, 422 sem detalhe, 409 sem código, 503", () => {
    expect(mensagemCompatibilidade(403, undefined, "listar")).toContain("não permite ver");
    expect(mensagemCompatibilidade(422, undefined, "criar")).toBe("O servidor não aceitou esta regra.");
    expect(mensagemCompatibilidade(409, undefined, "criar")).toContain("já está cadastrada ou");
    expect(mensagemCompatibilidade(503, undefined, "listar")).toContain("indisponível");
  });

  it("textos: requisito e comprimentos digitados", () => {
    expect(textoRequisito({ tipo: "espessura_porta", min: 15, max: 19 })).toBe("porta de 15 a 19 mm");
    expect(textoRequisito({ tipo: "espessura_porta", min: 18, max: 18 })).toBe("porta de 18 mm");
    expect(textoRequisito({ tipo: "comprimentos_corredica", valores: [300, 400, 500] })).toBe("comprimentos 300, 400, 500 mm");
    expect(lerComprimentos("300, 400;500 ,")).toEqual([300, 400, 500]);
    expect(lerComprimentos("30x")).toEqual([Number.NaN]);
    expect(arestaDoServidor(gravada({ tipo: "substitui", de: "A", para: "B" }))).toBe(true);
    expect(arestaDoServidor(gravada({ tipo: "exige", de: "A" }))).toBe(false);
  });
});

describe("revisão com as arestas (R22) no cálculo do editor", () => {
  const projetoCom = async (t: number) => {
    const ed = await criar();
    const balcao = ed.projeto.modules.find((m) => m.type === "balcao")!;
    ed.alterarModulo(balcao.id, { t });
    await vi.waitFor(() => expect(ed.calc).toHaveBeenCalled());
    return { ed, balcao };
  };
  const requisito = (ed: Awaited<ReturnType<typeof criar>>) => ed.resultado!.revisao.filter((a) => a.codigo === "REV_REQUISITO_FERRAGEM");

  it("calcularResumo: sem arestas não há alerta de ferragem; com a aresta e porta de 25 mm vem o alerta com troca no hinge", async () => {
    const ed = await criar();
    const projeto = structuredClone(ed.projeto) as Parameters<typeof calcularResumo>[0];
    projeto.modules.forEach((m) => { if (m.type === "balcao") m.t = 25; });
    expect(calcularResumo(projeto, CATALOGO_BASE).revisao.some((a) => a.codigo === "REV_REQUISITO_FERRAGEM")).toBe(false);
    const r = calcularResumo(projeto, CATALOGO_BASE, [EXIGE_16_19]);
    const a = r.revisao.find((x) => x.codigo === "REV_REQUISITO_FERRAGEM")!;
    expect(a).toMatchObject({ origem: "regra", severidade: "alta", troca: { campo: "hinge", atual: "BLM-71B3550" } });
    expect(a.troca!.substitutos.length).toBeGreaterThan(0);
    expect(() => structuredClone(r)).not.toThrow();   // atravessa o postMessage com o `troca`
    // O orçamento não muda por causa do mapa.
    expect(r.total).toBe(calcularResumo(projeto, CATALOGO_BASE).total);
  });

  it("o editor passa as arestas (só os campos da regra) e o catálogo efetivo ao cálculo; mudar o mapa recalcula a revisão", async () => {
    const { ed } = await projetoCom(25);
    expect(requisito(ed)).toHaveLength(0);
    const chamadas = ed.calc.mock.calls.length;
    ed.definirCompatibilidade([gravada(EXIGE_16_19)], 2000);
    await vi.waitFor(() => expect(requisito(ed).length).toBeGreaterThan(0));
    const ultima = ed.calc.mock.calls.at(-1)! as unknown as [unknown, ItemCatalogo[], NovaAresta[]];
    expect(ultima[1].length).toBe(ed.catalogo.length);
    expect(Object.keys(ultima[2][0]!).filter((k) => ultima[2][0]![k as keyof NovaAresta] !== undefined).sort()).toEqual(["de", "requisito", "tipo"]);
    expect(ed.limiteCompatibilidade).toBe(2000);
    expect(ed.calc.mock.calls.length).toBeGreaterThan(chamadas);
    // vazio → vazio não recalcula (revisão a cada edição: não piorar o desempenho de quem não usa o mapa)
    const ed2 = await criar();
    const antes = ed2.calc.mock.calls.length;
    ed2.definirCompatibilidade([]);
    await new Promise((r) => setTimeout(r, 10));
    expect(ed2.calc.mock.calls.length).toBe(antes);
    // e sai ao zerar
    ed.definirCompatibilidade([]);
    await vi.waitFor(() => expect(requisito(ed)).toHaveLength(0));
  });

  it("trocarReferencia: edição normal (muda o campo, desfaz e refaz); o alerta some; sugestão velha ou módulo inexistente não alteram", async () => {
    const { ed, balcao } = await projetoCom(25);
    ed.definirCompatibilidade([gravada(EXIGE_16_19)]);
    await vi.waitFor(() => expect(requisito(ed).length).toBeGreaterThan(0));
    const a = requisito(ed).find((x) => x.moduloId === balcao.id)!;
    const novo = a.troca!.substitutos[0]!.ref;
    const passos = ed.historico.log.length;

    expect(ed.trocarReferencia(balcao.id, "hinge", "OUTRA", novo)).toMatchObject({ ok: false, erro: expect.stringContaining("mudou desde a revisão") });
    expect(ed.trocarReferencia("nao-existe", "hinge", a.troca!.atual, novo)).toMatchObject({ ok: false, erro: expect.stringContaining("não existe mais") });
    expect(ed.historico.log.length).toBe(passos);

    expect(ed.trocarReferencia(balcao.id, "hinge", a.troca!.atual, novo)).toEqual({ ok: true });
    expect(ed.projeto.modules.find((m) => m.id === balcao.id)!.hinge).toBe(novo);
    expect(ed.historico.log.length).toBe(passos + 1);
    await vi.waitFor(() => expect(requisito(ed).some((x) => x.moduloId === balcao.id)).toBe(false));
    // clique repetido antes da revisão atualizar: sem erro e sem novo passo
    expect(ed.trocarReferencia(balcao.id, "hinge", a.troca!.atual, novo)).toEqual({ ok: true });
    expect(ed.historico.log.length).toBe(passos + 1);

    ed.desfazer();
    expect(ed.projeto.modules.find((m) => m.id === balcao.id)!.hinge).toBe(a.troca!.atual);
    await vi.waitFor(() => expect(requisito(ed).some((x) => x.moduloId === balcao.id)).toBe(true));
    ed.refazer();
    expect(ed.projeto.modules.find((m) => m.id === balcao.id)!.hinge).toBe(novo);
  });
});

describe("RevisaoTecnica: Substitutos e \"Trocar por\"", () => {
  it("mostra nome e motivo; trocar muda o módulo, o alerta some e desfazer o traz de volta", async () => {
    const ed = await criar();
    const balcao = ed.projeto.modules.find((m) => m.type === "balcao")!;
    const avisos: string[] = [];
    const ouvir = (e: Event) => avisos.push((e as CustomEvent<string>).detail);
    addEventListener("esquadro:aviso", ouvir);
    ed.alterarModulo(balcao.id, { t: 25 });
    ed.definirCompatibilidade([
      gravada(EXIGE_16_19),
      gravada({ tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I" }),
    ]);
    render(RevisaoTecnica, { editor: ed });
    await vi.waitFor(() => expect(ed.resultado!.revisao.some((a) => a.codigo === "REV_REQUISITO_FERRAGEM")).toBe(true));
    await fireEvent.click(await screen.findByTestId("revisao-selo"));

    const achado = (await screen.findAllByTestId("achado")).find((li) => li.getAttribute("data-codigo") === "REV_REQUISITO_FERRAGEM")!;
    const subs = within(achado).getAllByTestId("substituto");
    expect(within(achado).getByText("Substitutos")).toBeTruthy();
    expect(subs[0]!.textContent).toContain(nomeItem("HTT-8645I"));
    expect(subs[0]!.textContent).toContain("cadastrado pela empresa");
    expect(subs[1]!.textContent).toContain("mesmo tipo");

    await fireEvent.click(within(achado).getByRole("button", { name: `Trocar por ${nomeItem("HTT-8645I")}` }));
    expect(ed.projeto.modules.find((m) => m.id === balcao.id)!.hinge).toBe("HTT-8645I");
    expect(avisos.at(-1)).toContain(`«${nomeItem("HTT-8645I")}»`);
    expect(avisos.at(-1)).toContain("Ctrl+Z");
    await vi.waitFor(() => expect(ed.resultado!.revisao.some((a) => a.codigo === "REV_REQUISITO_FERRAGEM")).toBe(false));

    ed.desfazer();
    await vi.waitFor(() => expect(ed.resultado!.revisao.some((a) => a.codigo === "REV_REQUISITO_FERRAGEM")).toBe(true));
    expect(ed.projeto.modules.find((m) => m.id === balcao.id)!.hinge).toBe("BLM-71B3550");
    removeEventListener("esquadro:aviso", ouvir);
  });

  it("achado de origem ia nunca mostra troca, e a lista sem aoTrocar só informa", () => {
    const base: AchadoRevisao = {
      id: "x", origem: "regra", severidade: "alta", categoria: "ferragens", modulo: 0, moduloId: "m1", codigo: "REV_REQUISITO_FERRAGEM", mensagem: "Msg.",
      troca: { campo: "hinge", atual: "A", substitutos: [{ ref: "B", nome: "Dobradiça B", motivo: "mesmo-tipo" }] },
    };
    const modulos = [{ id: "m1", nome: "Balcão" }];
    const a = render(ListaAchados, { achados: [{ ...base, id: "ia", origem: "ia" }], modulos, aoSelecionar: () => {}, aoTrocar: () => {}, rotulo: "x" });
    expect(screen.queryByTestId("achado-troca")).toBeNull();
    a.unmount();
    const b = render(ListaAchados, { achados: [base], modulos, aoSelecionar: () => {}, rotulo: "x" });
    expect(screen.queryByTestId("achado-troca")).toBeNull();
    b.unmount();
    render(ListaAchados, { achados: [base], modulos, aoSelecionar: () => {}, aoTrocar: () => {}, rotulo: "x" });
    expect(screen.getByRole("button", { name: "Trocar por Dobradiça B" })).toBeTruthy();
  });
});

// ---------- painel Catálogo: seção Compatibilidade ----------
function contaCom(papeis: string[] | null) {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, organizacao: "org1", papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  return criarConta(s);
}
const abrirItem = async (ref: string) => fireEvent.click(screen.getByRole("button", { name: `Compatibilidade de ${nomeItem(ref)}` }));

describe("PainelCatalogo: seção Compatibilidade do item", () => {
  it("camada derivada: chapa com e sem fita, dobradiça com a furação do caneco; item sem derivado só mostra as regras", async () => {
    const ed = await criar();
    const semFita: ItemCatalogo = { ref: "EMP-MDF", fab: "Empresa", nome: "MDF da casa", tipo: "chapa", cor: "#ffffff", precos: { 18: 200 } };
    ed.definirCatalogoEmpresa([semFita]);
    const conta = contaCom(["producao"]); await conta.carregar();
    render(PainelCatalogo, { editor: ed, conta, compatibilidade: criarCompatibilidadeApi(vi.fn() as unknown as typeof fetch) });
    await fireEvent.click(screen.getByRole("button", { name: "Compatibilidade de MDF da casa" }));
    expect(screen.getByTestId("compat-fita").textContent).toContain("Sem fita de borda");
    await fireEvent.click(screen.getByRole("button", { name: "Compatibilidade de MDF da casa" }));   // fecha
    expect(screen.queryByTestId("compat")).toBeNull();
    const comFita = CATALOGO_BASE.find((i) => i.tipo === "chapa" && (i.fita ?? 0) > 0)!;
    await fireEvent.click(screen.getByRole("button", { name: `Compatibilidade de ${comFita.nome}` }));
    expect(screen.getByTestId("compat-fita").textContent).toMatch(/Tem fita de borda \(R\$\s*[\d,]+ \/ m\)/);
    await fireEvent.click(screen.getByRole("button", { name: `Compatibilidade de ${comFita.nome}` }));
    await abrirItem("BLM-71B3550");
    expect(screen.getByTestId("compat-furacao").textContent).toContain("caneco Ø35");
    expect(screen.getByTestId("compat-vazio")).toBeTruthy();
    expect(screen.getByTestId("compat-contador").textContent).toBe("0 de 2000 regras da empresa");
    expect(screen.queryByTestId("compat-form")).toBeNull();   // produção só consulta
    expect(screen.getByTestId("compat-leitura").textContent).toContain("Só o dono e os projetistas");
  });

  it("arestas do item nos dois sentidos, requisitos e nota; item fora do catálogo marcado; contador", async () => {
    const ed = await criar();
    ed.definirCompatibilidade([
      gravada({ tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I", nota: "Mesma altura de caneco." }),
      gravada({ tipo: "substitui", de: "FGV-DOB35-AMT", para: "BLM-71B3550" }),
      gravada({ tipo: "incompativel_com", de: "BLM-71B3550", para: "SAIU-DO-CATALOGO" }),
      gravada(EXIGE_16_19),
      gravada({ tipo: "incompativel_com", de: "SAIU-A", para: "SAIU-B" }),
    ], 2000);
    const conta = contaCom(["producao"]); await conta.carregar();
    render(PainelCatalogo, { editor: ed, conta, compatibilidade: criarCompatibilidadeApi(vi.fn() as unknown as typeof fetch) });
    expect(screen.getByRole("button", { name: `Compatibilidade de ${nomeItem("BLM-71B3550")}` }).textContent).toBe("Compatibilidade (4)");
    await abrirItem("BLM-71B3550");
    const linhas = screen.getAllByTestId("compat-aresta").map((l) => l.textContent!.replace(/\s+/g, " "));
    expect(linhas[0]).toContain(`→ Substituído por ${nomeItem("HTT-8645I")}`);
    expect(linhas[0]).toContain("Mesma altura de caneco.");
    expect(linhas[1]).toContain(`← Substitui ${nomeItem("FGV-DOB35-AMT")}`);
    expect(linhas[2]).toContain("Incompatível com SAIU-DO-CATALOGO");
    expect(linhas[2]).toContain("item fora do catálogo");
    expect(linhas[3]).toContain("Exige porta de 16 a 19 mm");
    expect(screen.getByTestId("compat-contador").textContent).toBe("5 de 2000 regras da empresa");
    // regra com os dois itens fora do catálogo: aparece num bloco à parte
    const orfas = screen.getByTestId("compat-orfas");
    expect(orfas.textContent).toContain("SAIU-A · SAIU-B");
    expect(orfas.textContent).toContain("item fora do catálogo");
  });

  it("formulário: valida no navegador com o motivo, sem chamar o servidor; grava a aresta normalizada e atualiza o mapa", async () => {
    const ed = await criar();
    const conta = contaCom(["dono"]); await conta.carregar();
    const f = vi.fn(async (_u: string, init?: RequestInit) => resp(201, gravada(JSON.parse(init!.body as string) as NovaAresta)));
    const avisar = vi.fn();
    render(PainelCatalogo, { editor: ed, conta, compatibilidade: criarCompatibilidadeApi(f as unknown as typeof fetch), avisar });
    await abrirItem("BLM-71B3550");
    const enviar = () => fireEvent.click(screen.getByRole("button", { name: "Adicionar regra" }));

    // "exige" só existe para dobradiça e corrediça
    const tipo = screen.getByLabelText("Tipo da regra") as HTMLSelectElement;
    expect([...tipo.options].map((o) => o.value)).toEqual(["substitui", "incompativel_com", "exige"]);

    // sem destino: motivo do core
    await enviar();
    expect((await screen.findByTestId("compat-erro")).textContent).toContain("Informe a referência de destino");
    expect(f).not.toHaveBeenCalled();

    // substitui: só itens do mesmo tipo (dobradiças), sem o próprio item
    const destino = screen.getByLabelText(/Item substituto/) as HTMLSelectElement;
    const opcoes = [...destino.options].map((o) => o.value).filter(Boolean);
    expect(opcoes).toEqual(CATALOGO_BASE.filter((i) => i.tipo === "dobradica" && i.ref !== "BLM-71B3550").map((i) => i.ref));
    // incompatível: qualquer tipo
    await fireEvent.change(tipo, { target: { value: "incompativel_com" } });
    const qualquer = [...(screen.getByLabelText("Item incompatível") as HTMLSelectElement).options].map((o) => o.value).filter(Boolean);
    expect(qualquer.length).toBe(CATALOGO_BASE.length - 1);

    // exige: espessura mínima maior que a máxima → motivo do core
    await fireEvent.change(tipo, { target: { value: "exige" } });
    await fireEvent.input(screen.getByLabelText("Espessura mínima da porta (mm)"), { target: { value: "20" } });
    await fireEvent.input(screen.getByLabelText("Espessura máxima da porta (mm)"), { target: { value: "19" } });
    await enviar();
    expect((await screen.findByTestId("compat-erro")).textContent).toContain("não pode passar da máxima");
    await fireEvent.input(screen.getByLabelText("Espessura mínima da porta (mm)"), { target: { value: "" } });
    await enviar();
    expect((await screen.findByTestId("compat-erro")).textContent).toContain("inteiros de 3 a 60");
    expect(f).not.toHaveBeenCalled();

    // válido
    await fireEvent.input(screen.getByLabelText("Espessura mínima da porta (mm)"), { target: { value: "16" } });
    await fireEvent.input(screen.getByLabelText(/^Nota/), { target: { value: "  Só portas finas.  " } });
    await enviar();
    await vi.waitFor(() => expect(ed.compatibilidade).toHaveLength(1));
    expect(JSON.parse(f.mock.calls[0]![1]!.body as string)).toEqual({ tipo: "exige", de: "BLM-71B3550", requisito: { tipo: "espessura_porta", min: 16, max: 19 }, nota: "Só portas finas." });
    expect(avisar).toHaveBeenCalledWith("Regra de compatibilidade cadastrada.");
    expect((await screen.findAllByTestId("compat-aresta"))[0]!.textContent).toContain("Exige porta de 16 a 19 mm");
    expect(screen.getByTestId("compat-contador").textContent).toBe("1 de 2000 regras da empresa");
    expect((screen.getByLabelText(/^Nota/) as HTMLInputElement).value).toBe("");

    // a mesma exigência outra vez: recusada no navegador
    await fireEvent.input(screen.getByLabelText("Espessura mínima da porta (mm)"), { target: { value: "15" } });
    await fireEvent.input(screen.getByLabelText("Espessura máxima da porta (mm)"), { target: { value: "20" } });
    await enviar();
    expect((await screen.findByTestId("compat-erro")).textContent).toContain("já tem uma exigência desse tipo");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("incompatível com: grava na forma normalizada (de < para); corrediça aceita comprimentos separados por vírgula; erro do servidor aparece", async () => {
    const ed = await criar();
    const conta = contaCom(["projetista"]); await conta.carregar();
    const corpos: NovaAresta[] = [];
    let falhar = false;
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      const c = JSON.parse(init!.body as string) as NovaAresta; corpos.push(c);
      return falhar ? resp(409, { codigo: "COMPAT_DUPLICADA" }) : resp(201, gravada(c));
    });
    render(PainelCatalogo, { editor: ed, conta, compatibilidade: criarCompatibilidadeApi(f as unknown as typeof fetch) });
    await abrirItem("HAF-PERF-160");
    await fireEvent.change(screen.getByLabelText("Tipo da regra"), { target: { value: "incompativel_com" } });
    await fireEvent.change(screen.getByLabelText("Item incompatível"), { target: { value: "DTX-HAN" } });
    await fireEvent.click(screen.getByRole("button", { name: "Adicionar regra" }));
    await vi.waitFor(() => expect(ed.compatibilidade).toHaveLength(1));
    expect(corpos[0]).toEqual({ tipo: "incompativel_com", de: "DTX-HAN", para: "HAF-PERF-160" });   // de < para
    expect(screen.getAllByTestId("compat-aresta")[0]!.textContent).toContain("Incompatível com");
    await fireEvent.click(screen.getByRole("button", { name: `Compatibilidade de ${nomeItem("HAF-PERF-160")}` }));

    await abrirItem("FGV-TEL-45");
    const tipo = screen.getByLabelText("Tipo da regra") as HTMLSelectElement;
    await fireEvent.change(tipo, { target: { value: "exige" } });
    await fireEvent.input(screen.getByLabelText(/Comprimentos disponíveis/), { target: { value: "500, 300 ,400" } });
    falhar = true;
    await fireEvent.click(screen.getByRole("button", { name: "Adicionar regra" }));
    expect((await screen.findByTestId("compat-erro")).textContent).toBe("Essa regra de compatibilidade já está cadastrada.");
    expect(corpos[1]).toEqual({ tipo: "exige", de: "FGV-TEL-45", requisito: { tipo: "comprimentos_corredica", valores: [300, 400, 500] } });
    expect(ed.compatibilidade).toHaveLength(1);
    await fireEvent.input(screen.getByLabelText(/Comprimentos disponíveis/), { target: { value: "30x" } });
    await fireEvent.click(screen.getByRole("button", { name: "Adicionar regra" }));
    expect((await screen.findByTestId("compat-erro")).textContent).toContain("inteiro de 100 a 1200 mm");
  });

  it("remover pede confirmação; confirmar remove do servidor e do mapa; 404 também limpa; limite cheio trava o formulário", async () => {
    const ed = await criar();
    const a1 = gravada({ tipo: "substitui", de: "BLM-71B3550", para: "HTT-8645I" });
    const a2 = gravada(EXIGE_16_19);
    ed.definirCompatibilidade([a1, a2], 2);
    const conta = contaCom(["dono"]); await conta.carregar();
    const f = vi.fn(async (u: string) => (u.endsWith(a2.id) ? resp(404, {}) : resp(204)));
    const avisar = vi.fn();
    render(PainelCatalogo, { editor: ed, conta, compatibilidade: criarCompatibilidadeApi(f as unknown as typeof fetch), avisar });
    await abrirItem("BLM-71B3550");
    expect((screen.getByRole("button", { name: "Adicionar regra" }) as HTMLButtonElement).disabled).toBe(true);   // 2 de 2
    expect(screen.getByTestId("compat-cheio").textContent).toContain("limite de 2 regras");

    await fireEvent.click(screen.getByRole("button", { name: `Remover a regra: → Substituído por ${nomeItem("HTT-8645I")}` }));
    expect(f).not.toHaveBeenCalled();   // só pediu a confirmação
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.getAllByTestId("compat-aresta")).toHaveLength(2);
    await fireEvent.click(screen.getByRole("button", { name: `Remover a regra: → Substituído por ${nomeItem("HTT-8645I")}` }));
    await fireEvent.click(screen.getByRole("button", { name: "Sim, remover" }));
    await vi.waitFor(() => expect(ed.compatibilidade.map((x) => x.id)).toEqual([a2.id]));
    expect(f).toHaveBeenCalledWith(`/v1/catalogo/compatibilidade/${a1.id}`, expect.objectContaining({ method: "DELETE" }));
    expect(avisar).toHaveBeenCalledWith("Regra de compatibilidade removida.");

    await fireEvent.click(screen.getByRole("button", { name: /^Remover a regra: Exige/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Sim, remover" }));
    await vi.waitFor(() => expect(ed.compatibilidade).toHaveLength(0));
    expect(avisar).toHaveBeenLastCalledWith(expect.stringContaining("não existe mais"));
  });

  it("sem login (sem cliente): só o derivado e a dica; nada de formulário", async () => {
    const ed = await criar();
    const conta = contaCom(null); await conta.carregar();
    render(PainelCatalogo, { editor: ed, conta });
    await abrirItem("BLM-71B3550");
    expect(screen.getByTestId("compat-furacao")).toBeTruthy();
    expect(screen.queryByTestId("compat-form")).toBeNull();
    expect(screen.getByTestId("compat-leitura").textContent).toContain("Entre na sua conta");
  });
});

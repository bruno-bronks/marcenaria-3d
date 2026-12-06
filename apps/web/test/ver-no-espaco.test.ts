// F7.2 (SPEC-008 R11–R16, T-SPEC-008-06; ADR-0029): "Ver no meu espaço" — geração dos arquivos, diálogo e botões do editor e da proposta.
// O <model-viewer> real não entra aqui (jsdom não tem WebGL nem WebXR): o carregador é falso e registra um elemento mínimo.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarModulo, type ItemCatalogo, type Modulo, type VisaoCliente } from "@esquadro/core";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { criarApiPropostaPublica } from "../src/lib/proposta-publica";
import {
  AVISO_MEDIDAS_ESTIMADAS_AR, MENSAGEM_FALHA_GERAR, MENSAGEM_PROJETO_VAZIO, MENSAGEM_SEM_AR, TIPO_GLB, TIPO_USDZ,
  corDoCatalogo, corDosMateriais, gerarArquivosAr,
} from "../src/lib/ver-no-espaco";
import Palco from "../src/ui/Palco.svelte";
import PaginaProposta from "../src/ui/PaginaProposta.svelte";
import VerNoEspaco from "../src/ui/VerNoEspaco.svelte";

const FRASE_SEM_AR = "Este aparelho não abre a realidade aumentada pelo navegador. No celular, use o Chrome no Android ou o Safari no iPhone.";

let seq = 0;
const novoId = () => `m${++seq}`;
const balcao = (over: Partial<Modulo> = {}) => criarModulo("balcao", { x: 0, ...over }, novoId);
const cor = corDosMateriais({ "DTX-BRD": { cor: "#f2f2f0", tex: "liso" }, "DTX-HAN": { cor: "#a07040", tex: "madeira" } });
/** O Blob do jsdom não tem arrayBuffer()/stream(): lê pelo FileReader. */
const bytes = (b: Blob) => new Promise<Uint8Array>((ok, falha) => {
  const l = new FileReader();
  l.onload = () => ok(new Uint8Array(l.result as ArrayBuffer));
  l.onerror = () => falha(l.error);
  l.readAsArrayBuffer(b);
});
const texto = (u: Uint8Array, de: number, ate: number) => String.fromCharCode(...u.slice(de, ate));

/** URLs blob: simuladas (o jsdom não as implementa); guardam o Blob de cada uma para conferir o conteúdo. */
function urlsFalsas() {
  const criadas = new Map<string, Blob>();
  const revogadas: string[] = [];
  let n = 0;
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => { const u = `blob:http://localhost/${++n}`; criadas.set(u, b as Blob); return u; });
  URL.revokeObjectURL = vi.fn((u: string) => { revogadas.push(u); });
  return { criadas, revogadas };
}

/** Carregador falso: registra um <model-viewer> mínimo, uma vez, e deixa o teste decidir o `canActivateAR`. */
let suporteAr = false;
function elementoFalso() {
  if (customElements.get("model-viewer")) return;
  customElements.define("model-viewer", class extends HTMLElement { get canActivateAR() { return suporteAr; } });
}
const carregadorFalso = () => vi.fn(async () => { elementoFalso(); });

beforeEach(() => { suporteAr = false; });
afterEach(() => { vi.restoreAllMocks(); });

describe("gerarArquivosAr", () => {
  it("devolve o GLB (glTF binário) e o USDZ (zip) como Blobs com o tipo certo", async () => {
    const r = gerarArquivosAr({ modulos: [balcao()], cor });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.glb.type).toBe(TIPO_GLB);
    expect(r.usdz.type).toBe(TIPO_USDZ);
    expect(texto(await bytes(r.glb), 0, 4)).toBe("glTF");
    expect(texto(await bytes(r.usdz), 0, 2)).toBe("PK");
  });

  it("com moduloId gera só aquele módulo (arquivo menor); sem ele, o projeto inteiro", async () => {
    const a = balcao({ id: "a" }), b = balcao({ id: "b", x: 900 });
    const todos = gerarArquivosAr({ modulos: [a, b], cor });
    const um = gerarArquivosAr({ modulos: [a, b], cor }, "b");
    expect(todos.ok && um.ok).toBe(true);
    if (!todos.ok || !um.ok) return;
    expect(um.glb.size).toBeLessThan(todos.glb.size);
  });

  it("é determinístico: o mesmo projeto gera os mesmos bytes", async () => {
    const m = [balcao({ id: "a" })];
    const x = gerarArquivosAr({ modulos: m, cor }), y = gerarArquivosAr({ modulos: m, cor });
    if (!x.ok || !y.ok) throw new Error("falhou");
    expect(await bytes(x.glb)).toEqual(await bytes(y.glb));
    expect(await bytes(x.usdz)).toEqual(await bytes(y.usdz));
  });

  it("erros viram mensagem em português: projeto vazio, módulo inexistente e dados quebrados", () => {
    expect(gerarArquivosAr({ modulos: [], cor })).toEqual({ ok: false, mensagem: MENSAGEM_PROJETO_VAZIO });
    const inexistente = gerarArquivosAr({ modulos: [balcao()], cor }, "nao-existe");
    expect(inexistente).toMatchObject({ ok: false });
    expect(!inexistente.ok && inexistente.mensagem).toMatch(/não existe/);
    const quebrado = gerarArquivosAr({ modulos: [null as unknown as Modulo], cor });
    expect(quebrado).toEqual({ ok: false, mensagem: MENSAGEM_FALHA_GERAR });
  });
});

describe("cores", () => {
  const catalogo = [{ ref: "MDF-BR", nome: "Branco", fab: "X", tipo: "chapa", cor: "#ffffff", tex: "liso" }] as unknown as ItemCatalogo[];

  it("do catálogo efetivo do editor: item conhecido dá a cor; referência desconhecida dá undefined", () => {
    const c = corDoCatalogo(catalogo);
    expect(c("MDF-BR")).toEqual({ cor: "#ffffff", tex: "liso" });
    expect(c("NAO-EXISTE")).toBeUndefined();
  });

  it("de cena.materiais da proposta: só chaves próprias (nada herdado do protótipo do objeto)", () => {
    expect(cor("DTX-HAN")).toEqual({ cor: "#a07040", tex: "madeira" });
    expect(cor("nao-existe")).toBeUndefined();
    expect(cor("toString")).toBeUndefined();
    expect(cor("__proto__")).toBeUndefined();
  });
});

describe("VerNoEspaco (diálogo)", () => {
  const montar = (extra: Partial<Parameters<typeof render<typeof VerNoEspaco>>[1]> = {}) => {
    const aoFechar = vi.fn();
    const carregar = carregadorFalso();
    const r = render(VerNoEspaco, { modulos: [balcao({ id: "a" }), balcao({ id: "b", x: 900 })], cor, aoFechar, carregarVisualizador: carregar, esperaSuporteMs: 100, ...extra });
    return { ...r, aoFechar, carregar };
  };

  it("abre em tela cheia acessível, com o foco no botão Fechar, e carrega o visualizador uma vez", async () => {
    urlsFalsas();
    const { carregar } = montar();
    const dlg = screen.getByRole("dialog") as HTMLDialogElement;
    expect(dlg.open).toBe(true);
    expect(dlg.getAttribute("aria-labelledby")).toBe("vne-titulo");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Fechar" }));
    await waitFor(() => expect(dlg.querySelector("model-viewer")).not.toBeNull());
    expect(carregar).toHaveBeenCalledTimes(1);
  });

  it("monta o <model-viewer> com GLB em src, USDZ em ios-src (blob:), modos de AR e controles de câmera", async () => {
    const urls = urlsFalsas();
    montar();
    const mv = await waitFor(() => { const e = document.querySelector("model-viewer"); expect(e).not.toBeNull(); return e!; });
    expect(mv.getAttribute("src")).toMatch(/^blob:/);
    expect(mv.getAttribute("ios-src")).toMatch(/^blob:/);
    expect(urls.criadas.get(mv.getAttribute("src")!)?.type).toBe(TIPO_GLB);
    expect(urls.criadas.get(mv.getAttribute("ios-src")!)?.type).toBe(TIPO_USDZ);
    expect(mv.hasAttribute("ar")).toBe(true);
    expect(mv.getAttribute("ar-modes")).toBe("webxr quick-look");
    expect(mv.getAttribute("ar-placement")).toBe("floor");
    expect(mv.hasAttribute("camera-controls")).toBe(true);
    expect(mv.getAttribute("alt")).toMatch(/Modelo 3D/);
    const botaoAr = within(mv as HTMLElement).getByRole("button", { name: "Ver no meu espaço" });
    expect(botaoAr.getAttribute("slot")).toBe("ar-button");
  });

  it("só o módulo escolhido: o arquivo gerado é menor que o do projeto inteiro", async () => {
    const urls = urlsFalsas();
    montar();
    await waitFor(() => expect(document.querySelector("model-viewer")).not.toBeNull());
    const inteiro = [...urls.criadas.values()].find((b) => b.type === TIPO_GLB)!.size;
    cleanup();
    const urls2 = urlsFalsas();
    montar({ moduloId: "a" });
    await waitFor(() => expect(document.querySelector("model-viewer")).not.toBeNull());
    expect([...urls2.criadas.values()].find((b) => b.type === TIPO_GLB)!.size).toBeLessThan(inteiro);
    expect(screen.getByText(/Só o módulo escolhido/)).toBeTruthy();
  });

  it("R14: sem suporte a AR depois do modelo carregado, mostra a frase exata", async () => {
    urlsFalsas();
    suporteAr = false;
    montar();
    const mv = await waitFor(() => { const e = document.querySelector("model-viewer"); expect(e).not.toBeNull(); return e!; });
    expect(screen.queryByText(FRASE_SEM_AR)).toBeNull();   // antes de o modelo carregar, ainda não se sabe
    mv.dispatchEvent(new Event("load"));
    expect(await screen.findByText(FRASE_SEM_AR)).toBeTruthy();
    expect(MENSAGEM_SEM_AR).toBe(FRASE_SEM_AR);
    expect(document.querySelector("model-viewer")).not.toBeNull();   // o 3D interativo continua na tela
  });

  it("com suporte a AR não mostra a frase de aparelho sem suporte", async () => {
    urlsFalsas();
    suporteAr = true;
    montar();
    const mv = await waitFor(() => { const e = document.querySelector("model-viewer"); expect(e).not.toBeNull(); return e!; });
    mv.dispatchEvent(new Event("load"));
    await new Promise((r) => setTimeout(r, 350));
    expect(screen.queryByText(FRASE_SEM_AR)).toBeNull();
  });

  it("R15: medidas estimadas mostram o aviso; sem a marca, não", async () => {
    urlsFalsas();
    const a = montar({ medidasEstimadas: true });
    expect(screen.getByText(AVISO_MEDIDAS_ESTIMADAS_AR)).toBeTruthy();
    expect(AVISO_MEDIDAS_ESTIMADAS_AR).toBe("As medidas deste projeto ainda são estimadas por fotos.");
    a.unmount();
    montar();
    expect(screen.queryByText(AVISO_MEDIDAS_ESTIMADAS_AR)).toBeNull();
  });

  it("R13: revoga as duas URLs ao fechar pelo botão e avisa quem abriu", async () => {
    const urls = urlsFalsas();
    const { aoFechar } = montar();
    await waitFor(() => expect(document.querySelector("model-viewer")).not.toBeNull());
    expect(urls.criadas.size).toBe(2);
    await fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(aoFechar).toHaveBeenCalledTimes(1);
    expect(urls.revogadas.sort()).toEqual([...urls.criadas.keys()].sort());
    expect((screen.getByTestId("dialogo-ver-no-espaco") as HTMLDialogElement).open).toBe(false);
  });

  it("Esc (evento cancel) fecha o diálogo e revoga as URLs, sem deixar o navegador fechar sozinho", async () => {
    const urls = urlsFalsas();
    const { aoFechar } = montar();
    await waitFor(() => expect(document.querySelector("model-viewer")).not.toBeNull());
    const cancelar = new Event("cancel", { cancelable: true });
    screen.getByTestId("dialogo-ver-no-espaco").dispatchEvent(cancelar);
    expect(cancelar.defaultPrevented).toBe(true);
    expect(aoFechar).toHaveBeenCalledTimes(1);
    expect(urls.revogadas).toHaveLength(2);
  });

  it("ao desmontar (por exemplo, trocar de página) as URLs também são revogadas, uma vez cada", async () => {
    const urls = urlsFalsas();
    const { unmount } = montar();
    await waitFor(() => expect(document.querySelector("model-viewer")).not.toBeNull());
    unmount();
    expect(urls.revogadas.sort()).toEqual([...urls.criadas.keys()].sort());
    expect(urls.revogadas).toHaveLength(2);
  });

  it("falha ao carregar o visualizador: mensagem em português e nenhum <model-viewer>", async () => {
    urlsFalsas();
    montar({ carregarVisualizador: async () => { throw new Error("chunk ausente"); } });
    expect(await screen.findByText(/Não foi possível carregar o visualizador agora/)).toBeTruthy();
    expect(document.querySelector("model-viewer")).toBeNull();
  });

  it("projeto sem módulos: mensagem amigável, sem criar URL e sem carregar o visualizador", async () => {
    const urls = urlsFalsas();
    const { carregar } = montar({ modulos: [] });
    expect(screen.getByRole("alert").textContent).toBe(MENSAGEM_PROJETO_VAZIO);
    expect(urls.criadas.size).toBe(0);
    expect(carregar).not.toHaveBeenCalled();
  });
});

describe("botão no editor (Palco)", () => {
  let n = 0;
  async function editor() {
    let k = 0;
    const ed = criarEditor({ armazem: await abrirArmazem(`ver-espaco-${++n}`), calcular: async (p) => calcularResumo(p), gerarId: () => `e${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
    await ed.iniciar();
    await new Promise((r) => setTimeout(r, 10));
    return ed;
  }
  const botao = () => screen.getByRole("button", { name: "Ver no meu espaço" }) as HTMLButtonElement;

  it("sem seleção: um clique abre o projeto inteiro e só então o visualizador é carregado (R11, R13)", async () => {
    const urls = urlsFalsas();
    const ed = await editor();
    const carregar = carregadorFalso();
    render(Palco, { editor: ed, tema: "claro", carregarVisualizador: carregar });
    expect(carregar).not.toHaveBeenCalled();
    expect(botao().disabled).toBe(false);
    await fireEvent.click(botao());
    expect(screen.queryByRole("group", { name: /O que mostrar/ })).toBeNull();
    expect(screen.getByRole("dialog")).toBeTruthy();
    await waitFor(() => expect(carregar).toHaveBeenCalledTimes(1));
    expect(urls.criadas.size).toBe(2);
    expect(screen.getByText(/Projeto inteiro/)).toBeTruthy();
  });

  it("com módulo selecionado: pergunta; “Só este módulo” gera um arquivo menor que “Projeto inteiro”", async () => {
    const urls = urlsFalsas();
    const ed = await editor();
    expect(ed.projeto.modules.length).toBeGreaterThan(1);
    ed.selecionar(ed.projeto.modules[1]!.id);
    render(Palco, { editor: ed, tema: "claro", carregarVisualizador: carregadorFalso() });
    await fireEvent.click(botao());
    const grupo = await screen.findByRole("group", { name: /O que mostrar/ });
    expect(screen.queryByRole("dialog")).toBeNull();   // ainda perguntando
    await fireEvent.click(within(grupo).getByRole("button", { name: "Projeto inteiro" }));
    await waitFor(() => expect(urls.criadas.size).toBe(2));
    const inteiro = [...urls.criadas.values()].find((b) => b.type === TIPO_GLB)!.size;
    await fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    await fireEvent.click(botao());
    await fireEvent.click(within(await screen.findByRole("group", { name: /O que mostrar/ })).getByRole("button", { name: "Só este módulo" }));
    await waitFor(() => expect(urls.criadas.size).toBe(4));
    const so = [...urls.criadas.values()].filter((b) => b.type === TIPO_GLB)[1]!.size;
    expect(so).toBeLessThan(inteiro);
    expect(screen.getByText(/Só o módulo escolhido/)).toBeTruthy();
  });

  it("projeto sem módulos: botão desabilitado, com title explicando", async () => {
    urlsFalsas();
    const ed = await editor();
    ed.novoProjeto({ base: "vazio" });
    await new Promise((r) => setTimeout(r, 15));
    render(Palco, { editor: ed, tema: "claro", carregarVisualizador: carregadorFalso() });
    expect(ed.projeto.modules).toHaveLength(0);
    expect(botao().disabled).toBe(true);
    expect(botao().title).toBe(MENSAGEM_PROJETO_VAZIO);
  });

  it("R15: projeto com medidas estimadas continua com o botão ligado e o diálogo traz o aviso", async () => {
    urlsFalsas();
    const ed = await editor();
    expect(ed.alterarAmbiente({ medidasEstimadas: true }).ok).toBe(true);
    render(Palco, { editor: ed, tema: "claro", carregarVisualizador: carregadorFalso() });
    expect(botao().disabled).toBe(false);
    await fireEvent.click(botao());
    expect(screen.getByText(AVISO_MEDIDAS_ESTIMADAS_AR)).toBeTruthy();
  });

  it("ao fechar, o foco volta ao botão da barra", async () => {
    urlsFalsas();
    const ed = await editor();
    render(Palco, { editor: ed, tema: "claro", carregarVisualizador: carregadorFalso() });
    await fireEvent.click(botao());
    await fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(document.activeElement).toBe(botao());
  });
});

describe("botão na proposta pública", () => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
  function visao(over: Partial<VisaoCliente["cena"]> = {}): VisaoCliente {
    return {
      empresa: { nome: "Marcenaria Silva", telefone: null, email: null, documento: null, cor: null, logo: false },
      projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 2, status: "enviado",
      emitidoEmMs: Date.UTC(2026, 10, 1, 12), validoAteMs: Date.UTC(2026, 10, 16, 12),
      modulos: [{ id: "m1", nome: "Balcão pia", tipo: "balcao", w: 800, h: 720, d: 560, valor: 185_050 }],
      total: 1_234_567, vista: 1_172_839, parcela: 123_457, parcelas: 10, descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
      cena: {
        ambiente: { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira" },
        modulos: [balcao({ id: "m1" })],
        materiais: { "DTX-BRD": { cor: "#f2f2f0", tex: "liso" }, "DTX-HAN": { cor: "#a07040", tex: "madeira" } },
        ...over,
      },
    } as VisaoCliente;
  }
  const abrir = (v: VisaoCliente, carregarVisualizador = carregadorFalso()) => {
    const f = (async () => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    render(PaginaProposta, {
      token: TOKEN, api: criarApiPropostaPublica(f), carregarVisualizador,
      carregarCena: async () => ({ Cena: class { constructor() { throw new Error("sem WebGL"); } } as never }),
    });
    return carregarVisualizador;
  };

  it("R12: o botão fica acima do 3D; o clique abre o diálogo com a cena da proposta e carrega o visualizador só então", async () => {
    const urls = urlsFalsas();
    const carregar = abrir(visao());
    const botao = await screen.findByRole("button", { name: "Ver no meu espaço" });
    const palco = screen.getByRole("region", { name: "Visualização 3D do projeto" });
    expect(botao.compareDocumentPosition(palco) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(carregar).not.toHaveBeenCalled();
    await fireEvent.click(botao);
    await waitFor(() => expect(carregar).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector("model-viewer")).not.toBeNull());
    expect(urls.criadas.size).toBe(2);
    expect(screen.queryByText(AVISO_MEDIDAS_ESTIMADAS_AR)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Fechar" }));
    expect(urls.revogadas.sort()).toEqual([...urls.criadas.keys()].sort());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ver no meu espaço" }));
  });

  it("as cores vêm de cena.materiais: material diferente gera um GLB diferente", async () => {
    const a = urlsFalsas();
    abrir(visao());
    await fireEvent.click(await screen.findByRole("button", { name: "Ver no meu espaço" }));
    await waitFor(() => expect(a.criadas.size).toBe(2));
    const glbA = await bytes([...a.criadas.values()].find((b) => b.type === TIPO_GLB)!);
    cleanup();
    const b = urlsFalsas();
    abrir(visao({ materiais: { "DTX-BRD": { cor: "#101010", tex: "liso" }, "DTX-HAN": { cor: "#101010", tex: "liso" }, "GEN-MDF6-BR": { cor: "#101010", tex: "liso" } } }));
    await fireEvent.click(await screen.findByRole("button", { name: "Ver no meu espaço" }));
    await waitFor(() => expect(b.criadas.size).toBe(2));
    expect(await bytes([...b.criadas.values()].find((x) => x.type === TIPO_GLB)!)).not.toEqual(glbA);
  });

  it("proposta sem módulos na cena: botão desabilitado", async () => {
    urlsFalsas();
    abrir(visao({ modulos: [] }));
    expect(((await screen.findByRole("button", { name: "Ver no meu espaço" })) as HTMLButtonElement).disabled).toBe(true);
  });
});

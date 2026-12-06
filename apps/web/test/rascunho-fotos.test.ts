// F5.7 — rascunho por fotos (SPEC-006 R4, R12, R27; ADR-0028; Z44): cliente SSE, validação defensiva, aplicação pelo editor,
// faixa de medidas estimadas e bloqueio da emissão e dos arquivos de produção.
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  AVISO_LGPD, CUSTO_RASCUNHO, aberturaCabe, corpoRascunho, gerarRascunho, problemaDaEntrada, rascunhoValido, semForaDaParede,
  type RascunhoFotos,
} from "../src/lib/rascunho-fotos";
import { mensagemDeErro } from "../src/lib/ia";
import { MENSAGEM_MEDIDAS_ESTIMADAS, podeConferirMedidas, temMedidasEstimadas } from "../src/lib/medidas-estimadas";
import { criarOrcamentos } from "../src/lib/orcamentos";
import { exportar } from "../src/lib/exportacoes";
import { criarEditor } from "../src/lib/editor.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { ServicoSessao } from "../src/lib/sessao";
import type { Sincronizador } from "../src/lib/sincronizador.svelte";
import type { Fonte, NavegadorFotos } from "../src/lib/imagens-ambiente";
import PainelRascunhoFotos from "../src/ui/PainelRascunhoFotos.svelte";
import PainelIa from "../src/ui/PainelIa.svelte";
import FaixaMedidasEstimadas from "../src/ui/FaixaMedidasEstimadas.svelte";
import VersoesOrcamento from "../src/ui/VersoesOrcamento.svelte";
import Arquivos from "../src/ui/Arquivos.svelte";

const EXEC = "55555555-5555-4555-8555-555555555555";
const rascunho = (extra: Partial<RascunhoFotos> = {}): RascunhoFotos => ({
  execucaoId: EXEC,
  ambiente: { w: 3000, d: 2800, h: 2600, wallR: false, floor: "madeira", medidasEstimadas: true },
  modulos: [{ type: "balcao", nome: "Balcão da pia", x: 2000, z: 0, rot: 0, w: 800, h: 720, d: 560, doors: 2 }],
  aberturas: [{ tipo: "janela", parede: "fundo", x: 1000, largura: 1200, altura: 1000, peitoril: 1100 }, { tipo: "porta", parede: "esquerda", x: 200, largura: 800, altura: 2100 }],
  pontos: [{ tipo: "agua", parede: "fundo", x: 1500, altura: 600 }],
  confianca: "media", observacoes: "Pia embaixo da janela.", avisos: ["Medida de profundidade estimada pela porta."],
  validacao: { valido: true, violacoes: [], resumo: { modulos: 1, pecas: 12, chapas: 1, totalCentavos: 150000 } }, modelo: "claude-opus-5-5",
  ...extra,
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
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/problem+json" } });
const img = (dados = "/9j/AAAA", legenda = "") => ({ tipo: "image/jpeg" as const, dados, legenda });

describe("validação do rascunho", () => {
  it("aceita o contrato; recusa sem medidasEstimadas = true (Z44)", () => {
    expect(rascunhoValido(rascunho())).toBe(true);
    const semMarca = rascunho();
    delete semMarca.ambiente.medidasEstimadas;
    expect(rascunhoValido(semMarca)).toBe(false);
    expect(rascunhoValido(rascunho({ ambiente: { ...rascunho().ambiente, medidasEstimadas: false } }))).toBe(false);
  });

  it("recusa formatos fora do contrato", () => {
    const ruins: Partial<RascunhoFotos>[] = [
      { execucaoId: "nao-e-uuid" },
      { ambiente: { ...rascunho().ambiente, w: 500 } },
      { modulos: [] },
      { modulos: [{ ...rascunho().modulos[0]!, type: "geladeira" as never }] },
      { aberturas: [{ tipo: "claraboia" as never, parede: "fundo", x: 0, largura: 500, altura: 500 }] },
      { aberturas: [{ tipo: "janela", parede: "teto" as never, x: 0, largura: 500, altura: 500 }] },
      { aberturas: [{ tipo: "janela", parede: "fundo", x: -1, largura: 500, altura: 500 }] },
      { pontos: [{ tipo: "agua", parede: "fundo", x: 1.5, altura: 600 }] },
      { confianca: "certeza" as never },
      { avisos: ["x".repeat(301)] },
      { validacao: undefined as never },
    ];
    for (const r of ruins) expect(rascunhoValido(rascunho(r)), JSON.stringify(r)).toBe(false);
    expect(rascunhoValido(null)).toBe(false);
  });

  it("abertura ou ponto fora da parede citada é descartado (defesa em profundidade da T-SPEC-006-36)", () => {
    const r = rascunho({
      aberturas: [...rascunho().aberturas, { tipo: "janela", parede: "fundo", x: 2500, largura: 1000, altura: 1000 }, { tipo: "porta", parede: "direita", x: 0, largura: 900, altura: 2700 }],
      pontos: [...rascunho().pontos, { tipo: "gas", parede: "esquerda", x: 2900, altura: 300 }],
    });
    const { rascunho: limpo, descartados } = semForaDaParede(r);
    expect(descartados).toBe(3);
    expect(limpo.aberturas).toEqual(rascunho().aberturas);
    expect(limpo.pontos).toEqual(rascunho().pontos);
    expect(aberturaCabe({ tipo: "porta", parede: "esquerda", x: 2000, largura: 800, altura: 2100 }, r.ambiente)).toBe(true);   // esquerda corre na profundidade (2800)
  });
});

describe("entrada", () => {
  it("corpo: só tipo, dados e legenda; referência e descrição só quando preenchidas; nunca o nome do arquivo", () => {
    const imagem = { ...img("AAAA", "  parede da pia  "), id: "img-1", rotulo: "Foto 1", largura: 10, altura: 10, origem: "foto" as const, nome: "IMG_0001.jpg" };
    const c = corpoRascunho({ imagens: [imagem, img("BBBB")], referencia: { tipo: "largura-parede", mm: 3000, descricao: " " }, descricao: "  " });
    expect(c).toEqual({ imagens: [{ tipo: "image/jpeg", dados: "AAAA", legenda: "parede da pia" }, { tipo: "image/jpeg", dados: "BBBB" }], referencia: { tipo: "largura-parede", mm: 3000 } });
    expect(JSON.stringify(c)).not.toMatch(/IMG_0001|rotulo|Foto 1/);
    expect(corpoRascunho({ imagens: [img()], descricao: "cozinha" })).toEqual({ imagens: [{ tipo: "image/jpeg", dados: "/9j/AAAA" }], descricao: "cozinha" });
  });

  it("problemas: sem imagens, mais de 6, imagem grande, referência fora de 300–20 000 mm, corpo acima de 4,5 MB", () => {
    expect(problemaDaEntrada({ imagens: [] })).toMatch(/pelo menos uma/);
    expect(problemaDaEntrada({ imagens: Array.from({ length: 7 }, () => img()) })).toMatch(/no máximo 6/);
    expect(problemaDaEntrada({ imagens: [img("A".repeat(700_001))] })).toMatch(/grande demais/);
    expect(problemaDaEntrada({ imagens: [img()], referencia: { tipo: "pe-direito", mm: 299 } })).toMatch(/300 e 20\.000 mm/);
    expect(problemaDaEntrada({ imagens: [img()], referencia: { tipo: "pe-direito", mm: 2650.5 } })).toMatch(/300 e 20\.000/);
    expect(problemaDaEntrada({ imagens: Array.from({ length: 6 }, () => img("A".repeat(700_000))), descricao: "x".repeat(2000) })).toBeNull();
    expect(problemaDaEntrada({ imagens: Array.from({ length: 6 }, () => img("A".repeat(700_000), "l".repeat(120))), referencia: { tipo: "outro", mm: 300 } })).toBeNull();
    expect(problemaDaEntrada({ imagens: [img()], referencia: { tipo: "pe-direito", mm: 2650 } })).toBeNull();
  });
});

describe("gerarRascunho (SSE)", () => {
  it("fluxo feliz: progresso e rascunho validado; o corpo vai como JSON para a rota certa", async () => {
    const f = vi.fn(async () => fluxo([
      sse("progresso", { etapa: "analisando", tentativa: 1 }), sse("progresso", { etapa: "gerando", tentativa: 1 }),
      sse("progresso", { etapa: "validando", tentativa: 2 }), sse("rascunho", rascunho()),
    ]));
    const etapas: string[] = [];
    const r = await gerarRascunho({ imagens: [img()], referencia: { tipo: "pe-direito", mm: 2650 } }, { f: f as unknown as typeof fetch, onProgresso: (p) => etapas.push(`${p.etapa}:${p.tentativa}`) });
    expect(r).toMatchObject({ ok: true, rascunho: { execucaoId: EXEC } });
    expect(etapas).toEqual(["analisando:1", "gerando:1", "validando:2"]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/ia/rascunho-fotos");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ imagens: [{ tipo: "image/jpeg", dados: "/9j/AAAA" }], referencia: { tipo: "pe-direito", mm: 2650 } });
  });

  it("rascunho sem a marca de medidas estimadas: recusado como saída inválida", async () => {
    const semMarca = rascunho({ ambiente: { w: 3000, d: 2800, h: 2600, wallR: false, floor: "madeira" } });
    const f = (async () => fluxo([sse("rascunho", semMarca)])) as unknown as typeof fetch;
    const r = await gerarRascunho({ imagens: [img()] }, { f });
    expect(r).toMatchObject({ ok: false, codigo: "IA_PROPOSTA_INVALIDA", mensagem: expect.stringMatching(/formato inesperado/) });
  });

  it("erros HTTP em pt-BR: 413, 422, 403, 429, 503, 401", async () => {
    const casos: [number, unknown, RegExp][] = [
      [413, { codigo: "CORPO_GRANDE_DEMAIS" }, /fotos ficaram grandes demais/],
      [413, {}, /fotos ficaram grandes demais/],
      [422, { codigo: "REQUISICAO_INVALIDA" }, /de 1 a 6 fotos/],
      [403, {}, /papel não permite gerar rascunho por fotos/],
      [429, { codigo: "IA_LIMITE_PLANO", renovaEm: "2027-01-01T03:00:00Z" }, /créditos de IA deste mês acabaram\. Eles renovam em 1 de janeiro/],
      [503, { codigo: "IA_INDISPONIVEL" }, /indisponível.*Os créditos foram devolvidos/],
      [503, {}, /indisponível no momento/],
      [401, {}, /sessão expirou/],
    ];
    for (const [status, corpo, re] of casos) {
      const r = await gerarRascunho({ imagens: [img()] }, { f: (async () => json(status, corpo)) as unknown as typeof fetch });
      expect(r, String(status)).toMatchObject({ ok: false, mensagem: expect.stringMatching(re) });
    }
  });

  it("evento erro do fluxo (créditos devolvidos), fim sem rascunho e sem rede", async () => {
    const erro = await gerarRascunho({ imagens: [img()] }, { f: (async () => fluxo([sse("erro", { codigo: "IA_RECUSADA" })])) as unknown as typeof fetch });
    expect(erro).toMatchObject({ ok: false, codigo: "IA_RECUSADA", mensagem: expect.stringMatching(/sem pessoas nem documentos/) });
    const saida = await gerarRascunho({ imagens: [img()] }, { f: (async () => fluxo([sse("erro", { codigo: "IA_SAIDA_INVALIDA" })])) as unknown as typeof fetch });
    expect(saida).toMatchObject({ ok: false, mensagem: expect.stringMatching(/créditos foram devolvidos/) });
    const curto = await gerarRascunho({ imagens: [img()] }, { f: (async () => fluxo([sse("progresso", { etapa: "gerando", tentativa: 1 })])) as unknown as typeof fetch });
    expect(curto).toMatchObject({ ok: false, mensagem: expect.stringMatching(/terminou antes do rascunho/) });
    const semRede = await gerarRascunho({ imagens: [img()] }, { f: (async () => { throw new TypeError("rede"); }) as unknown as typeof fetch });
    expect(semRede).toMatchObject({ ok: false, mensagem: expect.stringMatching(/Sem conexão/) });
  });

  it("cancelar: resolve com cancelado e nada alterado", async () => {
    const c = new AbortController();
    const f = (async (_u: string, init: RequestInit) => fluxo([sse("progresso", { etapa: "analisando", tentativa: 1 })], { sinal: init.signal!, aberto: true })) as unknown as typeof fetch;
    const p = gerarRascunho({ imagens: [img()] }, { f, signal: c.signal });
    setTimeout(() => c.abort(), 10);
    expect(await p).toMatchObject({ ok: false, cancelado: true, mensagem: expect.stringMatching(/Rascunho cancelado/) });
  });

  it("entrada inválida não chega ao servidor (nada debitado)", async () => {
    const f = vi.fn();
    expect(await gerarRascunho({ imagens: [] }, { f: f as unknown as typeof fetch })).toMatchObject({ ok: false });
    expect(f).not.toHaveBeenCalled();
  });

  it("mensagemDeErro: códigos do rascunho", () => {
    expect(mensagemDeErro(null, { codigo: "IA_INDISPONIVEL" }, null, "rascunho").mensagem).toMatch(/créditos foram devolvidos/);
    expect(mensagemDeErro(500, null, null, "rascunho").mensagem).toMatch(/montar o rascunho/);
    expect(CUSTO_RASCUNHO).toBe(2);
  });
});

// ---------- editor ----------
let n = 0;
async function criar() {
  let k = 0;
  const armazem = await abrirArmazem(`rascunho-${++n}`);
  const ed = criarEditor({ armazem, calcular: async (p) => calcularResumo(p), gerarId: () => `id${++k}`, agora: () => 1000 + k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  return ed;
}

describe("editor: aplicar o rascunho e conferir as medidas (Z44)", () => {
  it("aplicar grava o ambiente estimado com medidasEstimadas = true e os módulos; desfazer volta tudo, com false explícito", async () => {
    const ed = await criar();
    const antes = { ...ed.projeto.room }, nMod = ed.projeto.modules.length, log = ed.historico.log.length;
    expect(antes.medidasEstimadas).toBeUndefined();
    const r = ed.aplicarRascunho({ w: 3000, d: 2800, h: 2600 }, rascunho().modulos);
    expect(r).toEqual({ ok: true, adicionados: 1, passos: 2 });
    expect(ed.projeto.room).toMatchObject({ w: 3000, d: 2800, h: 2600, medidasEstimadas: true, wallR: antes.wallR, floor: antes.floor });
    expect(temMedidasEstimadas(ed.projeto.room)).toBe(true);
    expect(ed.projeto.modules).toHaveLength(nMod + 1);
    // Tudo pelos comandos comuns (sincronizados): as medidas com a marca, depois os módulos.
    const comandos = ed.historico.log.slice(log).map((e) => e.comando);
    expect(comandos.map((c) => c.t)).toEqual(["ambiente.alterar", "modulo.adicionar"]);
    expect(comandos[0]).toEqual({ t: "ambiente.alterar", campos: { w: 3000, d: 2800, h: 2600, medidasEstimadas: true } });
    ed.desfazerUltimos(r.ok ? r.passos : 0);
    expect(ed.projeto.room).toMatchObject({ w: antes.w, d: antes.d, h: antes.h });
    expect(temMedidasEstimadas(ed.projeto.room)).toBe(false);
    expect(ed.projeto.modules).toHaveLength(nMod);
    // o inverso do passo com a marca leva false (editor-estado), que sobrevive ao JSON da nuvem
    const inverso = ed.historico.log.at(-1)!.comando;
    expect(JSON.parse(JSON.stringify(inverso))).toEqual({ t: "ambiente.alterar", campos: { w: antes.w, d: antes.d, h: antes.h, medidasEstimadas: false } });
  });

  it("tudo ou nada: módulo inválido não deixa rastro, nem no ambiente", async () => {
    const ed = await criar();
    const room = { ...ed.projeto.room }, log = ed.historico.log.length;
    const r = ed.aplicarRascunho({ w: 3000, d: 2800, h: 2600 }, [{ ...rascunho().modulos[0]!, w: -5 }]);
    expect(r).toMatchObject({ ok: false, erro: expect.stringMatching(/Nada foi alterado/) });
    expect(ed.projeto.room).toEqual(room);
    expect(ed.historico.log).toHaveLength(log);
    expect(ed.aplicarRascunho({ w: 0, d: 2800, h: 2600 }, rascunho().modulos)).toMatchObject({ ok: false, erro: expect.stringMatching(/ambiente do rascunho/) });
  });

  it("conferir: ambiente.alterar comum com false; um segundo rascunho liga a marca de novo", async () => {
    const ed = await criar();
    ed.aplicarRascunho({ w: 3000, d: 2800, h: 2600 }, rascunho().modulos);
    expect(ed.conferirMedidas().ok).toBe(true);
    expect(ed.projeto.room.medidasEstimadas).toBe(false);
    expect(ed.historico.log.at(-1)!.comando).toEqual({ t: "ambiente.alterar", campos: { medidasEstimadas: false } });
    const r = ed.aplicarRascunho({ w: 3100, d: 2800, h: 2600 }, [{ ...rascunho().modulos[0]!, x: 0, nome: "Outro" }]);
    expect(r).toMatchObject({ ok: true, passos: 2 });
    expect(ed.projeto.room.medidasEstimadas).toBe(true);
  });
});

// ---------- interface ----------
const contaCom = async (papeis: string[] | null | "offline") => {
  const servico: ServicoSessao = {
    obter: async () => (papeis === "offline" ? null : papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }),
    entrar: vi.fn(), sair: vi.fn(async () => {}),
  };
  const c = criarConta(servico);
  await c.carregar();
  return c;
};
const pronto = () => new Promise((r) => setTimeout(r, 20));
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "oficina", limite: 60, usados: 12, restantes: 48, renovaEm: "2027-01-01T03:00:00Z" } };
/** Navegador de fotos simulado: qualquer foto vira um JPEG pequeno sem EXIF. */
const navFotos: NavegadorFotos<Fonte> = {
  abrir: async () => ({ largura: 4000, altura: 3000, fechar: () => {} }),
  codificar: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xd9])], { type: "image/jpeg" }),
};
const foto = (nome = "IMG_0001.jpg") => new File([new Uint8Array(500)], nome, { type: "image/jpeg" });
async function escolher(arquivos: File[]) {
  const input = screen.getByLabelText("Escolher fotos") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: arquivos, configurable: true });
  await fireEvent.change(input);
  await vi.waitFor(() => expect(screen.getByTestId("rf-preparo").textContent).toBe(""));
}

describe("PainelRascunhoFotos", () => {
  it("aviso LGPD, custo de 2 créditos e botão só com imagem; referência fora da faixa desabilita", async () => {
    const ed = await criar();
    render(PainelRascunhoFotos, { editor: ed, creditos: estadoOk.creditos, navFotos });
    expect(screen.getByTestId("rf-lgpd").textContent).toBe(AVISO_LGPD);
    expect(screen.getByTestId("rf-custo").textContent).toMatch(/2 créditos/);
    expect(screen.getByText(/sem uma medida conhecida, o rascunho fica impreciso/)).toBeTruthy();
    const botao = () => screen.getByRole("button", { name: "Gerar rascunho (2 créditos)" }) as HTMLButtonElement;
    expect(botao().disabled).toBe(true);
    await escolher([foto(), foto("b.jpg")]);
    expect(screen.getAllByTestId("rf-imagem")).toHaveLength(2);
    expect(botao().disabled).toBe(false);
    await fireEvent.change(screen.getByLabelText("O que foi medido"), { target: { value: "pe-direito" } });
    await fireEvent.input(screen.getByLabelText("Medida (mm)"), { target: { value: "120" } });
    expect(botao().disabled).toBe(true);
    await fireEvent.input(screen.getByLabelText("Medida (mm)"), { target: { value: "2650" } });
    expect(botao().disabled).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Remover Foto 1" }));
    expect(screen.getAllByTestId("rf-imagem")).toHaveLength(1);
  });

  it("mais de 6 fotos: as que sobram ficam de fora com aviso; PDF é recusado", async () => {
    const ed = await criar();
    render(PainelRascunhoFotos, { editor: ed, creditos: estadoOk.creditos, navFotos });
    await escolher([...Array.from({ length: 7 }, (_, i) => foto(`f${i}.jpg`))]);
    expect(screen.getAllByTestId("rf-imagem")).toHaveLength(6);
    expect(screen.getByTestId("rf-problemas").textContent).toMatch(/1 ficou de fora/);
    expect((screen.getByLabelText("Escolher fotos") as HTMLInputElement).disabled).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Remover Foto 6" }));
    await escolher([new File([new Uint8Array(10)], "contrato.pdf", { type: "application/pdf" })]);
    expect(screen.getByTestId("rf-problemas").textContent).toMatch(/não é uma foto/);
  });

  it("sem IA (R12) ou sem créditos suficientes: botão desabilitado com a explicação", async () => {
    const ed = await criar();
    const a = render(PainelRascunhoFotos, { editor: ed, disponivel: false, navFotos });
    await escolher([foto()]);
    expect((screen.getByRole("button", { name: /Gerar rascunho/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("rf-dica").textContent).toMatch(/indisponível/);
    a.unmount();
    render(PainelRascunhoFotos, { editor: ed, creditos: { ...estadoOk.creditos, restantes: 1.8 }, navFotos });
    await escolher([foto()]);
    expect((screen.getByRole("button", { name: /Gerar rascunho/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("rf-dica").textContent).toMatch(/créditos de IA suficientes/);
  });

  it("conferência: diff do ambiente, módulos, aberturas e pontos marcados como estimados; só aplica no clique", async () => {
    const ed = await criar();
    const nMod = ed.projeto.modules.length;
    const aoTerminar = vi.fn();
    const f = vi.fn(async () => fluxo([sse("progresso", { etapa: "analisando", tentativa: 1 }), sse("rascunho", rascunho())])) as unknown as typeof fetch;
    render(PainelRascunhoFotos, { editor: ed, creditos: estadoOk.creditos, navFotos, f, aoTerminar });
    await escolher([foto()]);
    await fireEvent.input(screen.getByLabelText("Legenda (opcional)"), { target: { value: "parede da pia" } });
    await fireEvent.click(screen.getByRole("button", { name: "Gerar rascunho (2 créditos)" }));
    const painel = await screen.findByTestId("rf-rascunho");
    await vi.waitFor(() => expect(aoTerminar).toHaveBeenCalled());
    const corpo = JSON.parse(((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1] as RequestInit).body as string);
    expect(corpo.imagens[0].legenda).toBe("parede da pia");
    expect(JSON.stringify(corpo)).not.toContain("IMG_0001");
    expect(screen.getByTestId("rf-confianca").textContent).toMatch(/média/);
    expect(within(painel).getAllByTestId("rf-ambiente").map((l) => l.textContent)).toEqual([
      expect.stringMatching(/Largura3\.4003\.000 estimado/), expect.stringMatching(/Profundidade2\.6002\.800 estimado/), expect.stringMatching(/Pé-direito2\.6502\.600 estimado/),
    ]);
    expect(within(painel).getAllByTestId("rf-abertura")).toHaveLength(2);
    expect(within(painel).getAllByTestId("rf-abertura")[0]!.textContent).toMatch(/Janela estimado.*fundo.*1\.000.*1\.200 × 1\.000.*1\.100/);
    expect(within(painel).getAllByTestId("rf-ponto")[0]!.textContent).toMatch(/Água estimado/);
    expect(within(painel).getByText("Pia embaixo da janela.")).toBeTruthy();
    expect(ed.projeto.modules).toHaveLength(nMod);   // R4: nada muda antes do clique
    expect(temMedidasEstimadas(ed.projeto.room)).toBe(false);
    await fireEvent.click(screen.getByRole("button", { name: "Aplicar rascunho" }));
    expect(ed.projeto.modules).toHaveLength(nMod + 1);
    expect(ed.projeto.room).toMatchObject({ w: 3000, d: 2800, h: 2600, medidasEstimadas: true });
    expect(screen.queryAllByTestId("rf-imagem")).toHaveLength(0);   // as fotos saem da memória da página
    await fireEvent.click(screen.getByRole("button", { name: "Desfazer o rascunho" }));
    expect(ed.projeto.modules).toHaveLength(nMod);
    expect(temMedidasEstimadas(ed.projeto.room)).toBe(false);
  });

  it("rascunho com problemas de engenharia não pode ser aplicado; descartar não muda nada", async () => {
    const ed = await criar();
    const invalido = rascunho({ validacao: { valido: false, violacoes: [{ modulo: 0, codigo: "X", mensagem: "Balcão fora do ambiente." }], resumo: { modulos: 1, pecas: 0, chapas: 0, totalCentavos: 0 } } });
    render(PainelRascunhoFotos, { editor: ed, creditos: estadoOk.creditos, navFotos, f: (async () => fluxo([sse("rascunho", invalido)])) as unknown as typeof fetch });
    await escolher([foto()]);
    await fireEvent.click(screen.getByRole("button", { name: /Gerar rascunho/ }));
    await screen.findByTestId("rf-rascunho");
    expect(screen.getByText("Balcão fora do ambiente.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Aplicar rascunho" }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(screen.getByTestId("rf-info").textContent).toMatch(/Nada foi alterado/);
    expect(temMedidasEstimadas(ed.projeto.room)).toBe(false);
  });

  it("no PainelIa: dono e projetista veem o rascunho; produção não", async () => {
    const ed = await criar();
    const f = vi.fn(async (u: string) => (u === "/v1/ia/estado" ? json(200, estadoOk) : json(404, {}))) as unknown as typeof fetch;
    const a = render(PainelIa, { editor: ed, conta: await contaCom(["projetista"]), f });
    expect(await screen.findByTestId("rascunho-fotos")).toBeTruthy();
    a.unmount();
    render(PainelIa, { editor: ed, conta: await contaCom(["producao"]), f });
    await pronto();
    expect(screen.queryByTestId("rascunho-fotos")).toBeNull();
  });
});

describe("faixa e bloqueios (Z44)", () => {
  it("helpers: estado e papéis", () => {
    expect([temMedidasEstimadas(undefined), temMedidasEstimadas({}), temMedidasEstimadas({ medidasEstimadas: false }), temMedidasEstimadas({ medidasEstimadas: true })]).toEqual([false, false, false, true]);
    expect([podeConferirMedidas(["dono"]), podeConferirMedidas(["projetista"]), podeConferirMedidas(["producao", "leitura"])]).toEqual([true, true, false]);
  });

  it("faixa: aparece só com a marca; dono confirma num diálogo e grava false; cancelar não muda nada", async () => {
    const ed = await criar();
    render(FaixaMedidasEstimadas, { editor: ed, conta: await contaCom(["dono"]) });
    expect(screen.queryByTestId("faixa-medidas-estimadas")).toBeNull();
    ed.aplicarRascunho({ w: 3000, d: 2800, h: 2600 }, rascunho().modulos);
    await pronto();
    expect(screen.getByTestId("faixa-medidas-estimadas").textContent).toMatch(/Medidas estimadas por fotos: confira na obra antes de orçar ou produzir/);
    await fireEvent.click(screen.getByRole("button", { name: "Conferi as medidas na obra" }));
    expect(screen.getByRole("dialog").textContent).toMatch(/3\.000 × 2\.800 mm e pé-direito de 2\.600 mm/);
    await fireEvent.click(screen.getByRole("button", { name: "Ainda não" }));
    expect(ed.projeto.room.medidasEstimadas).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Conferi as medidas na obra" }));
    await fireEvent.click(screen.getByRole("button", { name: "Sim, conferi na obra" }));
    expect(ed.projeto.room.medidasEstimadas).toBe(false);
    await pronto();
    expect(screen.queryByTestId("faixa-medidas-estimadas")).toBeNull();
  });

  it("faixa: produção e leitura veem o aviso sem o botão", async () => {
    const ed = await criar();
    ed.aplicarRascunho({ w: 3000, d: 2800, h: 2600 }, rascunho().modulos);
    render(FaixaMedidasEstimadas, { editor: ed, conta: await contaCom(["producao"]) });
    expect(screen.getByTestId("faixa-medidas-estimadas")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Conferi as medidas na obra" })).toBeNull();
  });

  it("emitir orçamento: desabilitado com a explicação; 422 do servidor mostra a mesma mensagem", async () => {
    const conta = await contaCom(["dono"]);
    const sync = { prepararExportacao: vi.fn(async () => ({ projetoId: "p1", rev: 3 })) } as unknown as Sincronizador;
    const orcamentos = criarOrcamentos((async (u: string) => (u.startsWith("/v1/projetos/") ? json(200, { itens: [] }) : json(422, { codigo: "PROJETO_MEDIDAS_ESTIMADAS" }))) as unknown as typeof fetch);
    const a = render(VersoesOrcamento, { projetoId: "p1", conta, sync, orcamentos, medidasEstimadas: true });
    const emitir = screen.getByRole("button", { name: "Emitir orçamento" }) as HTMLButtonElement;
    expect(emitir.disabled).toBe(true);
    expect(screen.getByTestId("orc-medidas-estimadas").textContent).toBe(MENSAGEM_MEDIDAS_ESTIMADAS);
    expect(emitir.getAttribute("aria-describedby")).toBe("orc-medidas-estimadas");
    a.unmount();
    // a marca local já foi desligada, mas a nuvem ainda a tem (outro aparelho): o 422 explica o mesmo
    render(VersoesOrcamento, { projetoId: "p1", conta, sync, orcamentos, medidasEstimadas: false });
    await fireEvent.click(screen.getByRole("button", { name: "Emitir orçamento" }));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toBe(MENSAGEM_MEDIDAS_ESTIMADAS));
  });

  it("clientes: 422 PROJETO_MEDIDAS_ESTIMADAS no orçamento e na exportação de produção", async () => {
    const f = (async () => json(422, { codigo: "PROJETO_MEDIDAS_ESTIMADAS" })) as unknown as typeof fetch;
    const preparar = async () => ({ projetoId: "p1", rev: 3 });
    expect(await criarOrcamentos(f).emitir(preparar)).toEqual({ ok: false, mensagem: MENSAGEM_MEDIDAS_ESTIMADAS, codigo: "PROJETO_MEDIDAS_ESTIMADAS" });
    for (const tipo of ["dxf", "proposta", "whatsapp"] as const)
      expect(await exportar(tipo, {}, { preparar, f }), tipo).toEqual({ ok: false, mensagem: MENSAGEM_MEDIDAS_ESTIMADAS, codigo: "PROJETO_MEDIDAS_ESTIMADAS" });
  });

  it("arquivos: produção, proposta e WhatsApp desabilitados com a explicação (SPEC-005 R1 v1.7); 422 do servidor explicado", async () => {
    const conta = await contaCom(["dono"]);
    const sync = { prepararExportacao: vi.fn(async () => ({ projetoId: "p1", rev: 3 })) } as unknown as Sincronizador;
    const f = (async () => json(422, { codigo: "PROJETO_MEDIDAS_ESTIMADAS" })) as unknown as typeof fetch;
    const a = render(Arquivos, { conta, sync, f, medidasEstimadas: true });
    for (const nome of ["Baixar CSV", "Baixar DXF", "Baixar ZIP", "Copiar peças"]) expect((screen.getByRole("button", { name: nome }) as HTMLButtonElement).disabled, nome).toBe(true);
    expect(screen.getAllByRole("button", { name: "Abrir para imprimir" }).every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    for (const nome of ["Abrir proposta", "Copiar resumo"]) expect((screen.getByRole("button", { name: nome }) as HTMLButtonElement).disabled, nome).toBe(true);
    expect(screen.getByTestId("arquivos-medidas-estimadas").textContent).toBe(MENSAGEM_MEDIDAS_ESTIMADAS);
    expect(screen.getByTestId("arquivos-medidas-estimadas-cliente").textContent).toBe(MENSAGEM_MEDIDAS_ESTIMADAS);
    a.unmount();
    render(Arquivos, { conta, sync, f, medidasEstimadas: false });
    await fireEvent.click(screen.getByRole("button", { name: "Copiar resumo" }));
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toBe(MENSAGEM_MEDIDAS_ESTIMADAS));
  });
});

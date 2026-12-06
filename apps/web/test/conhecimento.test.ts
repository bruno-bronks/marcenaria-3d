// F5.3 — perguntar com fontes (SSE, SPEC-006 R20, Z40) e fichas técnicas (REST, R21): clientes e mensagens em pt-BR.
import { describe, expect, it, vi } from "vitest";
import { mensagemDeErro, podeGerirFichas, podePerguntarComIa } from "../src/lib/ia";
import {
  NAO_ENCONTREI, dividirMarcadores, fonteValida, fontesOrdenadas, localDaFonte, perguntar, respostaValida, type FonteCitada, type RespostaIa,
} from "../src/lib/perguntar";
import { documentoValido, enviarDocumento, listarDocumentos, mensagemConhecimento, removerDocumento, type DocumentoConhecimento } from "../src/lib/conhecimento";

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
const ID = "33333333-3333-4333-8333-333333333333";
const DOC = "44444444-4444-4444-8444-444444444444";

function fluxo(pedacos: string[], opts: { aberto?: boolean; sinal?: AbortSignal } = {}) {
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

const ficha: FonteCitada = { n: 1, tipo: "ficha-tecnica", titulo: "Corrediça telescópica 450", documentoId: DOC, pagina: 3, trecho: "Carga máxima de 30 kg por par." };
const boas: FonteCitada = { n: 2, tipo: "boas-praticas", titulo: "Prateleiras", trecho: "Vão de até 800 mm sem reforço." };
const resposta = (o: Partial<RespostaIa> = {}): RespostaIa => ({ execucaoId: ID, texto: "A carga é de 30 kg [1] e o vão fica em 800 mm [2].", encontrou: true, citacoes: [ficha, boas], modelo: "claude-opus-5-5", ...o });
const naoAchou = (o: Partial<RespostaIa> = {}): RespostaIa => ({ execucaoId: null, texto: NAO_ENCONTREI, encontrou: false, citacoes: [], ...o });

describe("papéis", () => {
  it("perguntar: dono, projetista e produção; fichas: só dono e projetista", () => {
    expect(podePerguntarComIa(["producao"])).toBe(true);
    expect(podePerguntarComIa(["leitura"])).toBe(false);
    expect(podePerguntarComIa([])).toBe(false);
    expect(podeGerirFichas(["projetista"])).toBe(true);
    expect(podeGerirFichas(["producao"])).toBe(false);
  });
});

describe("mensagens de erro de perguntar", () => {
  it("por código, com a consulta devolvida", () => {
    expect(mensagemDeErro(null, { codigo: "IA_SAIDA_INVALIDA" }, null, "perguntar").mensagem).toContain("consulta foi devolvida");
    expect(mensagemDeErro(null, { codigo: "IA_RECUSADA" }, null, "perguntar").mensagem).toContain("recusou esta pergunta");
    expect(mensagemDeErro(null, { codigo: "IA_INDISPONIVEL" }, null, "perguntar").mensagem).toContain("indisponível");
  });

  it("por status", () => {
    expect(mensagemDeErro(401, null, null, "perguntar").mensagem).toContain("sessão expirou");
    expect(mensagemDeErro(403, null, null, "perguntar").mensagem).toContain("dono, dos projetistas e da produção");
    expect(mensagemDeErro(422, null, null, "perguntar").mensagem).toContain("entre 3 e 1.000");
    expect(mensagemDeErro(429, null, "2026-12-01T03:00:00Z", "perguntar").mensagem).toContain("renovam em 1 de dezembro");
    expect(mensagemDeErro(500, null, null, "perguntar").mensagem).toBe("Não foi possível responder agora. Tente de novo em instantes.");
  });
});

describe("validação da resposta (Z40)", () => {
  it("aceita resposta com fontes e a de 'não encontrei'", () => {
    expect(respostaValida(resposta())).toBe(true);
    expect(respostaValida(naoAchou())).toBe(true);
    expect(respostaValida(naoAchou({ execucaoId: ID }))).toBe(true);   // o modelo foi chamado e disse que não bastava
  });

  it("recusa o que quebra o contrato", () => {
    expect(respostaValida(null)).toBe(false);
    expect(respostaValida(resposta({ encontrou: false }))).toBe(false);          // encontrou=false com citações
    expect(respostaValida(resposta({ citacoes: [] }))).toBe(false);              // encontrou=true sem citações
    expect(respostaValida(resposta({ citacoes: [ficha, { ...ficha }] }))).toBe(false);   // número repetido
    expect(respostaValida(resposta({ texto: "" }))).toBe(false);
    expect(respostaValida(resposta({ texto: "x".repeat(4001) }))).toBe(false);
    expect(respostaValida(resposta({ execucaoId: "abc" }))).toBe(false);
    expect(respostaValida(resposta({ citacoes: Array.from({ length: 13 }, (_, i) => ({ ...boas, n: i + 1 })) }))).toBe(false);
    expect(fonteValida({ ...ficha, tipo: "web" })).toBe(false);
    expect(fonteValida({ ...ficha, pagina: 0 })).toBe(false);
    expect(fonteValida({ ...ficha, trecho: "x".repeat(601) })).toBe(false);
    expect(fonteValida({ ...ficha, documentoId: "nao-uuid" })).toBe(false);
    expect(fonteValida({ ...boas, ref: 7 })).toBe(false);
  });
});

describe("perguntar()", () => {
  it("fluxo feliz: progresso (buscando, respondendo) e a resposta; o corpo só leva a pergunta aparada", async () => {
    const etapas: string[] = [];
    const f = vi.fn(async () => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 }), sse("progresso", { etapa: "respondendo", tentativa: 1 }), sse("resposta", resposta())]));
    const r = await perguntar("  Qual a carga da corrediça?  ", { f: f as unknown as typeof fetch, onProgresso: (p) => etapas.push(p.etapa) });
    expect(r).toEqual({ ok: true, resposta: resposta() });
    expect(etapas).toEqual(["buscando", "respondendo"]);
    const [url, init] = (f.mock.calls[0] as unknown) as [string, RequestInit];
    expect(url).toBe("/v1/ia/perguntar");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ pergunta: "Qual a carga da corrediça?" });
    expect((init.headers as Record<string, string>).accept).toBe("text/event-stream");
  });

  it("resposta 'não encontrei' sem consulta (execucaoId null)", async () => {
    const f = vi.fn(async () => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 }), sse("resposta", naoAchou())]));
    const r = await perguntar("algo que não existe", { f: f as unknown as typeof fetch });
    expect(r).toEqual({ ok: true, resposta: naoAchou() });
  });

  it("evento erro do SSE vira mensagem em pt-BR", async () => {
    const f = vi.fn(async () => fluxo([sse("progresso", { etapa: "respondendo", tentativa: 1 }), sse("erro", { type: "about:blank", title: "x", status: 422, codigo: "IA_SAIDA_INVALIDA" })]));
    const r = await perguntar("pergunta válida", { f: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, codigo: "IA_SAIDA_INVALIDA", mensagem: expect.stringContaining("resposta válida") });
  });

  it("resposta fora do formato não é mostrada", async () => {
    const f = vi.fn(async () => fluxo([sse("resposta", resposta({ citacoes: [] }))]));
    const r = await perguntar("pergunta válida", { f: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, codigo: "IA_RESPOSTA_INVALIDA" });
  });

  it("falhas HTTP antes do fluxo: 429, 403 e 503", async () => {
    const com = (status: number, corpo: unknown = {}) => perguntar("pergunta válida", { f: (async () => json(status, corpo)) as unknown as typeof fetch, renovaEm: "2026-12-01T03:00:00Z" });
    expect(await com(429, { codigo: "IA_LIMITE_PLANO" })).toMatchObject({ ok: false, codigo: "IA_LIMITE_PLANO", mensagem: expect.stringContaining("renovam em 1 de dezembro") });
    expect(await com(403)).toMatchObject({ ok: false, mensagem: expect.stringContaining("papel não permite perguntar") });
    expect(await com(503)).toMatchObject({ ok: false, mensagem: expect.stringContaining("indisponível") });
  });

  it("sem rede e fluxo que termina antes da resposta", async () => {
    const semRede = (async () => { throw new TypeError("rede"); }) as unknown as typeof fetch;
    expect(await perguntar("pergunta válida", { f: semRede })).toMatchObject({ ok: false, mensagem: expect.stringContaining("Sem conexão") });
    const curto = (async () => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 })])) as unknown as typeof fetch;
    expect(await perguntar("pergunta válida", { f: curto })).toMatchObject({ ok: false, mensagem: expect.stringContaining("terminou antes da resposta") });
  });

  it("cancelar resolve com cancelado", async () => {
    const c = new AbortController();
    const f = (async (_u: string, init?: RequestInit) => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 })], { aberto: true, sinal: init?.signal as AbortSignal })) as unknown as typeof fetch;
    const p = perguntar("pergunta válida", { f, signal: c.signal, onProgresso: () => c.abort() });
    expect(await p).toEqual({ ok: false, cancelado: true, mensagem: "Pergunta cancelada." });
  });
});

describe("dividirMarcadores", () => {
  it("marcadores com citação viram chips; o resto é texto puro", () => {
    expect(dividirMarcadores("A carga é de 30 kg [1] e o vão fica em 800 mm [2].", [ficha, boas])).toEqual([
      { tipo: "texto", texto: "A carga é de 30 kg " }, { tipo: "marcador", n: 1, texto: "[1]" },
      { tipo: "texto", texto: " e o vão fica em 800 mm " }, { tipo: "marcador", n: 2, texto: "[2]" }, { tipo: "texto", texto: "." },
    ]);
  });

  it("marcadores colados, repetidos e no começo ou fim", () => {
    expect(dividirMarcadores("[1][2] ok [1]", [ficha, boas]).map((s) => (s.tipo === "marcador" ? `#${s.n}` : s.texto))).toEqual(["#1", "#2", " ok ", "#1"]);
  });

  it("[n] sem citação, e colchetes que não são marcador, ficam como texto", () => {
    expect(dividirMarcadores("veja [3] e [x] e [] e [1", [ficha])).toEqual([{ tipo: "texto", texto: "veja [3] e [x] e [] e [1" }]);
  });

  it("HTML no texto do modelo continua sendo só texto", () => {
    const ataque = 'Use <img src=x onerror="alert(1)"> [1] <script>alert(2)</script>';
    const segs = dividirMarcadores(ataque, [ficha]);
    expect(segs.filter((s) => s.tipo === "texto").map((s) => s.texto).join("")).toBe('Use <img src=x onerror="alert(1)"> ' + " <script>alert(2)</script>");
    expect(segs.filter((s) => s.tipo === "marcador")).toHaveLength(1);
  });

  it("sem citações, nada vira chip", () => {
    expect(dividirMarcadores("só texto [1]", [])).toEqual([{ tipo: "texto", texto: "só texto [1]" }]);
  });
});

describe("apresentação das fontes", () => {
  it("local: página da ficha, referência do catálogo, nada nas boas práticas", () => {
    expect(localDaFonte(ficha)).toBe("pág. 3");
    expect(localDaFonte({ n: 3, tipo: "catalogo", titulo: "Corrediça 450", ref: "COR-450", trecho: "…" })).toBe("ref. COR-450");
    expect(localDaFonte(boas)).toBeNull();
  });

  it("ordenadas pelo número sem mexer na lista original", () => {
    const original = [boas, ficha];
    expect(fontesOrdenadas(original).map((c) => c.n)).toEqual([1, 2]);
    expect(original.map((c) => c.n)).toEqual([2, 1]);
  });
});

// ---------- REST ----------

const doc = (o: Partial<DocumentoConhecimento> = {}): DocumentoConhecimento => ({
  id: DOC, titulo: "Corrediça telescópica 450", nomeArquivo: "corredica-450.pdf", paginas: 3, trechos: 7, caracteres: 5400, criadoEm: "2026-11-30T15:00:00Z", criadoPor: "Ana", ...o,
});
const fichaEnvio = { titulo: "Corrediça telescópica 450", nomeArquivo: "corredica-450.pdf", paginas: [{ numero: 1, texto: "Carga máxima de 30 kg." }] };

describe("listarDocumentos()", () => {
  it("devolve os documentos e o limite", async () => {
    const f = vi.fn(async () => json(200, { documentos: [doc()], limite: 100 }));
    expect(await listarDocumentos(f as unknown as typeof fetch)).toEqual({ ok: true, documentos: [doc()], limite: 100 });
    expect(f).toHaveBeenCalledWith("/v1/conhecimento/documentos", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("limite ausente cai no padrão de 100; corpo fora do formato e erros viram mensagem", async () => {
    expect(await listarDocumentos((async () => json(200, { documentos: [] })) as unknown as typeof fetch)).toEqual({ ok: true, documentos: [], limite: 100 });
    expect(await listarDocumentos((async () => json(200, { documentos: [{ id: 1 }] })) as unknown as typeof fetch)).toMatchObject({ ok: false, mensagem: expect.stringContaining("formato inesperado") });
    expect(await listarDocumentos((async () => json(401, {})) as unknown as typeof fetch)).toMatchObject({ ok: false, status: 401, mensagem: expect.stringContaining("sessão expirou") });
    expect(await listarDocumentos((async () => json(403, {})) as unknown as typeof fetch)).toMatchObject({ ok: false, status: 403, mensagem: expect.stringContaining("ver as fichas") });
    expect(await listarDocumentos((async () => { throw new TypeError("rede"); }) as unknown as typeof fetch)).toMatchObject({ ok: false, mensagem: expect.stringContaining("Sem conexão") });
  });
});

describe("enviarDocumento()", () => {
  it("POST só com título, nome do arquivo e páginas; 201 devolve o documento", async () => {
    const f = vi.fn(async () => json(201, doc()));
    const r = await enviarDocumento(fichaEnvio, f as unknown as typeof fetch);
    expect(r).toEqual({ ok: true, documento: doc() });
    const [url, init] = (f.mock.calls[0] as unknown) as [string, RequestInit];
    expect(url).toBe("/v1/conhecimento/documentos");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(fichaEnvio);
  });

  it("CONHECIMENTO_INVALIDO, CONHECIMENTO_LIMITE e 403 têm mensagem amigável", async () => {
    const com = (status: number, codigo?: string) => enviarDocumento(fichaEnvio, (async () => json(status, { codigo })) as unknown as typeof fetch);
    expect(await com(422, "CONHECIMENTO_INVALIDO")).toMatchObject({ ok: false, codigo: "CONHECIMENTO_INVALIDO", status: 422, mensagem: expect.stringContaining("200 páginas") });
    expect(await com(409, "CONHECIMENTO_LIMITE")).toMatchObject({ ok: false, codigo: "CONHECIMENTO_LIMITE", status: 409, mensagem: expect.stringContaining("100 fichas") });
    expect(await com(403)).toMatchObject({ ok: false, status: 403, mensagem: "Só o dono e os projetistas enviam e apagam fichas técnicas." });
    expect(await com(500)).toMatchObject({ ok: false, mensagem: expect.stringContaining("guardar a ficha") });
  });

  it("201 com corpo fora do formato não é aceito", async () => {
    expect(await enviarDocumento(fichaEnvio, (async () => json(201, { id: DOC })) as unknown as typeof fetch)).toMatchObject({ ok: false });
  });
});

describe("removerDocumento()", () => {
  it("DELETE com o id na URL; 204 é sucesso", async () => {
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    expect(await removerDocumento(DOC, f as unknown as typeof fetch)).toEqual({ ok: true });
    const [url, init] = (f.mock.calls[0] as unknown) as [string, RequestInit];
    expect(url).toBe(`/v1/conhecimento/documentos/${DOC}`);
    expect(init.method).toBe("DELETE");
  });

  it("404 (já apagada) e 403 têm mensagem própria", async () => {
    expect(await removerDocumento(DOC, (async () => json(404, {})) as unknown as typeof fetch)).toMatchObject({ ok: false, status: 404, mensagem: expect.stringContaining("não existe mais") });
    expect(await removerDocumento(DOC, (async () => json(403, {})) as unknown as typeof fetch)).toMatchObject({ ok: false, status: 403, mensagem: expect.stringContaining("Só o dono e os projetistas") });
  });
});

describe("mensagemConhecimento / documentoValido", () => {
  it("cobre os demais status", () => {
    expect(mensagemConhecimento(503, undefined, "listar")).toContain("indisponível");
    expect(mensagemConhecimento(500, undefined, "remover")).toContain("apagar");
    expect(documentoValido(doc())).toBe(true);
    expect(documentoValido({ ...doc(), paginas: "3" })).toBe(false);
  });
});

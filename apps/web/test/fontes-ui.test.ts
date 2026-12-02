// F5.3 — "Perguntar" e "Fichas técnicas da empresa" na aba Assistente IA (SPEC-006 R7, R12, R20, R21; Z40).
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { criarEditor } from "../src/lib/editor.svelte";
import { criarConta } from "../src/lib/conta.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { ServicoSessao } from "../src/lib/sessao";
import type { LeitorPdf } from "../src/lib/ficha-pdf";
import type { DocumentoConhecimento } from "../src/lib/conhecimento";
import type { FonteCitada, RespostaIa } from "../src/lib/perguntar";
import PainelIa from "../src/ui/PainelIa.svelte";

// O pdf.js real só roda no navegador (coberto pelo e2e): aqui o leitor é um falso controlado pelo teste.
const lerPaginas = vi.hoisted(() => ({ paginas: [] as string[], falhaAoBaixar: false }));
vi.mock("../src/lib/pdfjs", () => ({
  carregarLeitorPdfjs: async (): Promise<LeitorPdf> => {
    if (lerPaginas.falhaAoBaixar) throw new Error("chunk");
    return { abrir: async () => ({ numPaginas: lerPaginas.paginas.length, textoDaPagina: async (n: number) => lerPaginas.paginas[n - 1]!, encerrar: () => {} }) };
  },
}));

const sse = (evento: string, dados: unknown) => `event: ${evento}\ndata: ${JSON.stringify(dados)}\n\n`;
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
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

const ID = "33333333-3333-4333-8333-333333333333";
const DOC_A = "44444444-4444-4444-8444-444444444444";
const DOC_B = "55555555-5555-4555-8555-555555555555";
const doc = (o: Partial<DocumentoConhecimento> = {}): DocumentoConhecimento => ({
  id: DOC_A, titulo: "Corrediça telescópica 450", nomeArquivo: "corredica-450.pdf", paginas: 3, trechos: 7, caracteres: 5400, criadoEm: "2026-11-30T15:00:00Z", criadoPor: "Ana", ...o,
});
const fichaFonte: FonteCitada = { n: 1, tipo: "ficha-tecnica", titulo: "Corrediça telescópica 450", documentoId: DOC_A, pagina: 3, trecho: "Carga máxima de 30 kg por par." };
const boasFonte: FonteCitada = { n: 2, tipo: "boas-praticas", titulo: "Prateleiras", trecho: "Vão de até 800 mm sem reforço." };
const catFonte: FonteCitada = { n: 3, tipo: "catalogo", titulo: "Corrediça 450 mm", ref: "COR-450", trecho: "Corrediça telescópica 450 mm." };
const resposta = (o: Partial<RespostaIa> = {}): RespostaIa => ({
  execucaoId: ID, texto: "A carga é de 30 kg [1]. O vão fica em 800 mm [2]. O item é o COR-450 [3].", encontrou: true, citacoes: [fichaFonte, boasFonte, catFonte], modelo: "claude-opus-5-5", ...o,
});
const estadoOk = { disponivel: true, motivo: null, creditos: { plano: "oficina", limite: 60, usados: 12.5, restantes: 47.5, renovaEm: "2026-12-01T03:00:00Z" } };
const estadoFora = { disponivel: false, motivo: "provedor-indisponivel", creditos: null };

const contaCom = async (papeis: string[] | null | "offline") => {
  const servico: ServicoSessao = {
    obter: async () => (papeis === "offline" ? null : papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }),
    entrar: vi.fn(), sair: vi.fn(async () => {}),
  };
  const c = criarConta(servico);
  await c.carregar();
  return c;
};
async function criar() {
  const arm = await abrirArmazem(`ia-fontes-${Math.random()}`);
  let n = 0;
  const ed = criarEditor({ armazem: arm, calcular: async (p, cat) => calcularResumo(p, cat), gerarId: () => `id-${++n}`, agora: () => 1_700_000_000_000 });
  await ed.iniciar();
  return ed;
}

interface Servidor {
  estado?: unknown; docs?: DocumentoConhecimento[]; limite?: number;
  perguntar?: (init: RequestInit) => Response | Promise<Response>;
  enviar?: (corpo: unknown) => Response | Promise<Response>;
  remover?: (id: string) => Response | Promise<Response>;
  listar?: () => Response | Promise<Response>;
}
/** API falsa: estado da IA, perguntar (SSE) e as três rotas de fichas, com a lista em memória. */
function servidor(o: Servidor = {}) {
  const docs = [...(o.docs ?? [])];
  const chamadas: { url: string; metodo: string; corpo?: unknown }[] = [];
  const f = vi.fn(async (url: string, init: RequestInit = {}) => {
    const metodo = init.method ?? "GET";
    const corpo = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    chamadas.push({ url, metodo, corpo });
    if (url === "/v1/ia/estado") return json(200, o.estado ?? estadoOk);
    if (url === "/v1/ia/perguntar") return o.perguntar ? o.perguntar(init) : fluxo([sse("resposta", resposta())]);
    if (url === "/v1/conhecimento/documentos" && metodo === "GET") return o.listar ? o.listar() : json(200, { documentos: docs, limite: o.limite ?? 100 });
    if (url === "/v1/conhecimento/documentos" && metodo === "POST") {
      if (o.enviar) return o.enviar(corpo);
      const novo = doc({ id: DOC_B, titulo: (corpo as { titulo: string }).titulo, nomeArquivo: (corpo as { nomeArquivo: string }).nomeArquivo, paginas: (corpo as { paginas: unknown[] }).paginas.length });
      docs.unshift(novo);
      return json(201, novo);
    }
    if (url.startsWith("/v1/conhecimento/documentos/") && metodo === "DELETE") {
      const id = url.split("/").pop()!;
      if (o.remover) return o.remover(id);
      docs.splice(docs.findIndex((d) => d.id === id), 1);
      return new Response(null, { status: 204 });
    }
    return json(404, {});
  });
  return { f: f as unknown as typeof fetch, chamadas, docs };
}

const montar = async (papeis: string[] | null | "offline", s = servidor()) => {
  const ed = await criar();
  render(PainelIa, { editor: ed, conta: await contaCom(papeis), f: s.f });
  return { ed, s };
};
const digitar = async (texto: string) => fireEvent.input(await screen.findByLabelText("Sua pergunta"), { target: { value: texto } });
const botaoPerguntar = () => screen.getByRole("button", { name: "Perguntar (0,2 crédito)" }) as HTMLButtonElement;
const perguntarAgora = async (texto = "Qual a carga da corrediça de 450 mm?") => {
  await digitar(texto);
  await fireEvent.click(botaoPerguntar());
};

beforeEach(() => { lerPaginas.paginas = []; lerPaginas.falhaAoBaixar = false; });

describe("Perguntar", () => {
  it("dono, projetista e produção veem o campo; leitura, demonstração e offline, só a dica", async () => {
    const a = (await montar(["producao"])).s;   // produção não gera, mas pergunta
    expect(await screen.findByLabelText("Sua pergunta")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Gerar proposta" })).toBeNull();
    expect(a.chamadas.some((c) => c.url === "/v1/ia/estado")).toBe(true);
    cleanupTudo();

    await montar(["leitura"], servidor());
    expect((await screen.findByTestId("perg-dica")).textContent).toContain("dono, dos projetistas e da produção");
    expect(screen.queryByLabelText("Sua pergunta")).toBeNull();
    cleanupTudo();

    await montar(null);
    expect(screen.getByTestId("perg-dica").textContent).toContain("Entre na sua conta");
    expect(screen.queryByLabelText("Sua pergunta")).toBeNull();
    cleanupTudo();

    await montar("offline");
    expect(screen.getByTestId("perg-dica").textContent).toContain("Entre na sua conta");
  });

  it("contador até 1000 e botão só com 3+ caracteres, com o custo no rótulo", async () => {
    await montar(["projetista"]);
    expect((await screen.findByTestId("perg-creditos")).textContent).toContain("0,2 crédito");
    expect(screen.getByTestId("perg-creditos").textContent).toContain("47,5");
    const campo = screen.getByLabelText("Sua pergunta") as HTMLTextAreaElement;
    expect(campo.maxLength).toBe(1000);
    expect(botaoPerguntar().disabled).toBe(true);
    await digitar("oi");
    expect(screen.getByText(/2 \/ 1\.000/)).toBeTruthy();
    expect(botaoPerguntar().disabled).toBe(true);
    await digitar("  oi?  ");
    expect(botaoPerguntar().disabled).toBe(false);
  });

  it("mostra o progresso, a resposta com chips e as fontes com tipo, título e local", async () => {
    let liberar!: () => void;
    const segura = new Promise<void>((ok) => { liberar = ok; });
    const s = servidor({
      perguntar: async () => {
        await segura;
        return fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 }), sse("progresso", { etapa: "respondendo", tentativa: 1 }), sse("resposta", resposta())]);
      },
    });
    await montar(["dono"], s);
    await perguntarAgora();
    expect(screen.getByTestId("perg-progresso").textContent).toContain("Enviando a pergunta");
    expect(screen.getByRole("button", { name: "Cancelar pergunta" })).toBeTruthy();
    liberar();
    const painel = await screen.findByTestId("perg-resposta");
    await vi.waitFor(() => expect(document.activeElement).toBe(within(painel).getByRole("heading", { name: "Resposta" })));

    const chips = within(painel).getAllByTestId("perg-chip");
    expect(chips.map((c) => c.textContent)).toEqual(["[1]", "[2]", "[3]"]);
    expect(screen.getByTestId("perg-texto").textContent).toBe("A carga é de 30 kg [1]. O vão fica em 800 mm [2]. O item é o COR-450 [3].");

    const fontes = within(painel).getAllByTestId("perg-fonte");
    expect(fontes).toHaveLength(3);
    expect(within(fontes[0]!).getByTestId("perg-fonte-tipo").textContent).toBe("Ficha técnica");
    expect(fontes[0]!.textContent).toContain("Corrediça telescópica 450");
    expect(fontes[0]!.textContent).toContain("pág. 3");
    expect(fontes[0]!.textContent).toContain("Carga máxima de 30 kg por par.");
    expect(within(fontes[1]!).getByTestId("perg-fonte-tipo").textContent).toBe("Boas práticas");
    expect(within(fontes[2]!).getByTestId("perg-fonte-tipo").textContent).toBe("Catálogo");
    expect(fontes[2]!.textContent).toContain("ref. COR-450");
    expect(screen.getByTestId("perg-rodape").textContent).toContain("Usou 0,2 crédito");

    // corpo do pedido: só a pergunta
    expect(s.chamadas.find((c) => c.url === "/v1/ia/perguntar")?.corpo).toEqual({ pergunta: "Qual a carga da corrediça de 450 mm?" });
    // o saldo é relido ao fim
    expect(s.chamadas.filter((c) => c.url === "/v1/ia/estado").length).toBeGreaterThanOrEqual(2);
  });

  it("clicar no chip destaca e foca a fonte correspondente", async () => {
    await montar(["dono"]);
    await perguntarAgora();
    const chips = await screen.findAllByTestId("perg-chip");
    const fontes = screen.getAllByTestId("perg-fonte");
    expect(fontes.some((f) => f.getAttribute("aria-current") === "true")).toBe(false);
    await fireEvent.click(chips[1]!);
    await vi.waitFor(() => expect(fontes[1]!.getAttribute("aria-current")).toBe("true"));
    expect(document.activeElement).toBe(fontes[1]);
    expect(chips[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(fontes[0]!.getAttribute("aria-current")).toBeNull();
    await fireEvent.click(chips[0]!);
    await vi.waitFor(() => expect(fontes[0]!.getAttribute("aria-current")).toBe("true"));
    expect(fontes[1]!.getAttribute("aria-current")).toBeNull();
    expect(chips[0]!.getAttribute("aria-label")).toBe("[1] ver a fonte: Corrediça telescópica 450");
  });

  it("o texto do modelo nunca vira HTML (nem no texto, nem no trecho, nem no título)", async () => {
    const ataque = '<img src=x onerror="alert(1)"> veja [1] <b>negrito</b>';
    const fonte = { ...fichaFonte, titulo: "<script>alert(1)</script>", trecho: "<iframe src=x></iframe>" };
    const s = servidor({ perguntar: () => fluxo([sse("resposta", resposta({ texto: ataque, citacoes: [fonte] }))]) });
    await montar(["dono"], s);
    await perguntarAgora();
    const painel = await screen.findByTestId("perg-resposta");
    expect(painel.querySelector("img, script, iframe, [onerror]")).toBeNull();
    expect(screen.getByTestId("perg-texto").querySelector("b, img")).toBeNull();
    expect(screen.getByTestId("perg-texto").textContent).toBe(ataque);
    expect(painel.textContent).toContain("<script>alert(1)</script>");
    expect(painel.textContent).toContain("<iframe src=x></iframe>");
  });

  it("'não encontrei' sem execução: mostra a frase fixa e 'Nenhum crédito usado'", async () => {
    const s = servidor({ perguntar: () => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 }), sse("resposta", { execucaoId: null, texto: "Não encontrei isso nas fontes.", encontrou: false, citacoes: [] })]) });
    await montar(["dono"], s);
    await perguntarAgora("Qual o prazo de entrega do fornecedor?");
    expect((await screen.findByTestId("perg-nao-encontrei")).textContent).toBe("Não encontrei isso nas fontes.");
    expect(screen.getByTestId("perg-rodape").textContent).toContain("Nenhum crédito usado");
    expect(screen.queryByTestId("perg-fontes")).toBeNull();
    expect(screen.queryAllByTestId("perg-chip")).toHaveLength(0);
  });

  it("'não encontrei' depois de o modelo ser chamado: diz que o crédito foi usado", async () => {
    const s = servidor({ perguntar: () => fluxo([sse("resposta", { execucaoId: ID, texto: "Não encontrei isso nas fontes.", encontrou: false, citacoes: [] })]) });
    await montar(["dono"], s);
    await perguntarAgora();
    await screen.findByTestId("perg-nao-encontrei");
    expect(screen.getByTestId("perg-rodape").textContent).toContain("crédito desta pergunta (0,2) foi usado");
    expect(screen.getByTestId("perg-rodape").textContent).not.toContain("Nenhum crédito usado");
  });

  it("erros: 429 com a data de renovação, e o evento erro do fluxo", async () => {
    const a = servidor({ perguntar: () => json(429, { codigo: "IA_LIMITE_PLANO" }) });
    await montar(["dono"], a);
    await perguntarAgora();
    expect((await screen.findByTestId("perg-erro")).textContent).toContain("renovam em 1 de dezembro");
    cleanupTudo();

    const b = servidor({ perguntar: () => fluxo([sse("erro", { type: "about:blank", title: "x", status: 422, codigo: "IA_RECUSADA" })]) });
    await montar(["dono"], b);
    await perguntarAgora();
    expect((await screen.findByTestId("perg-erro")).textContent).toContain("recusou esta pergunta");
    expect(botaoPerguntar().disabled).toBe(false);   // dá para tentar de novo
  });

  it("Cancelar interrompe a pergunta sem erro", async () => {
    const s = servidor({ perguntar: (init) => fluxo([sse("progresso", { etapa: "buscando", tentativa: 1 })], { aberto: true, sinal: init.signal as AbortSignal }) });
    await montar(["dono"], s);
    await perguntarAgora();
    await vi.waitFor(() => expect(screen.getByTestId("perg-progresso").textContent).toContain("Buscando nas fontes…"));
    expect(screen.getByTestId("perg-progresso").getAttribute("aria-live")).toBe("polite");
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar pergunta" }));
    expect((await screen.findByTestId("perg-info")).textContent).toContain("cancelada");
    expect(screen.queryByTestId("perg-erro")).toBeNull();
    expect(botaoPerguntar()).toBeTruthy();
  });

  it("IA indisponível (R12): campo e botão desabilitados com a mensagem; a lista de fichas continua", async () => {
    const s = servidor({ estado: estadoFora, docs: [doc()] });
    await montar(["dono"], s);
    expect((await screen.findByTestId("perg-dica")).textContent).toContain("Assistente indisponível no momento");
    expect((screen.getByLabelText("Sua pergunta") as HTMLTextAreaElement).disabled).toBe(true);
    expect(botaoPerguntar().disabled).toBe(true);
    // as fichas só dependem do projeto-svc
    expect((await screen.findAllByTestId("ficha"))).toHaveLength(1);
    expect((screen.getByRole("button", { name: "Enviar PDF" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("sem créditos: botão desabilitado com a dica", async () => {
    const semSaldo = { ...estadoOk, creditos: { ...estadoOk.creditos, restantes: 0.1 } };
    await montar(["dono"], servidor({ estado: semSaldo }));
    await digitar("Qual a carga da corrediça?");
    expect(botaoPerguntar().disabled).toBe(true);
    expect(screen.getByTestId("perg-dica").textContent).toContain("Sem créditos");
  });
});

function cleanupTudo() { document.body.innerHTML = ""; }

describe("Fichas técnicas da empresa", () => {
  const arquivoPdf = (nome = "Dobradiça 110.pdf", conteudo = "%PDF-1.7\n...") => new File([conteudo], nome, { type: "application/pdf" });
  const escolher = async (arquivo: File) => {
    const entrada = await screen.findByTestId("fichas-arquivo");
    await fireEvent.change(entrada, { target: { files: [arquivo] } });
  };

  it("lista com título, arquivo, páginas e data; contador 'N de 100'", async () => {
    await montar(["dono"], servidor({ docs: [doc(), doc({ id: DOC_B, titulo: "Dobradiça 110", nomeArquivo: "dobradica.pdf", paginas: 1, criadoEm: "2026-11-28T12:00:00Z" })] }));
    const itens = await screen.findAllByTestId("ficha");
    expect(itens).toHaveLength(2);
    expect(within(itens[0]!).getByTestId("ficha-titulo").textContent).toBe("Corrediça telescópica 450");
    expect(itens[0]!.textContent).toContain("corredica-450.pdf");
    expect(itens[0]!.textContent).toContain("3 páginas");
    expect(itens[0]!.textContent).toContain("30/11/2026");
    expect(itens[1]!.textContent).toContain("1 página ·");
    expect(screen.getByTestId("fichas-contador").textContent).toBe("2 de 100 fichas");
  });

  it("lista vazia", async () => {
    await montar(["projetista"]);
    expect((await screen.findByTestId("fichas-vazio")).textContent).toContain("Nenhuma ficha técnica ainda");
    expect(screen.getByTestId("fichas-contador").textContent).toBe("0 de 100 fichas");
  });

  it("produção e leitura só consultam: sem Enviar PDF nem Remover", async () => {
    await montar(["producao"], servidor({ docs: [doc()] }));
    await screen.findAllByTestId("ficha");
    expect(screen.queryByRole("button", { name: "Enviar PDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Remover/ })).toBeNull();
    expect(screen.getByTestId("fichas-so-leitura").textContent).toContain("Só o dono e os projetistas");
  });

  it("sem login (demonstração) e offline: só pede para entrar, sem chamar o servidor", async () => {
    const s = servidor();
    await montar(null, s);
    expect(screen.getByTestId("fichas-dica").textContent).toContain("Entre na sua conta");
    expect(screen.queryByRole("button", { name: "Enviar PDF" })).toBeNull();
    expect(s.chamadas.some((c) => c.url.startsWith("/v1/conhecimento"))).toBe(false);
  });

  it("falha ao carregar a lista: mensagem e 'Tentar de novo'", async () => {
    let n = 0;
    const s = servidor({ listar: () => (++n === 1 ? json(503, {}) : json(200, { documentos: [doc()], limite: 100 })) });
    await montar(["dono"], s);
    expect((await screen.findByTestId("fichas-erro-lista")).textContent).toContain("indisponível");
    await fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findAllByTestId("ficha")).toHaveLength(1);
    expect(screen.queryByTestId("fichas-erro-lista")).toBeNull();
  });

  it("remover pede confirmação; Cancelar mantém; 'Sim, apagar' apaga de vez", async () => {
    const s = servidor({ docs: [doc(), doc({ id: DOC_B, titulo: "Dobradiça 110" })] });
    await montar(["dono"], s);
    await screen.findAllByTestId("ficha");
    await fireEvent.click(screen.getByRole("button", { name: "Remover a ficha Corrediça telescópica 450" }));
    expect(screen.getByTestId("ficha-confirma").textContent).toContain("Apagar de vez? Os trechos saem da base");
    await fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByTestId("ficha-confirma")).toBeNull();
    expect(s.chamadas.some((c) => c.metodo === "DELETE")).toBe(false);

    await fireEvent.click(screen.getByRole("button", { name: "Remover a ficha Corrediça telescópica 450" }));
    await fireEvent.click(screen.getByRole("button", { name: "Sim, apagar" }));
    await vi.waitFor(() => expect(screen.getAllByTestId("ficha")).toHaveLength(1));
    expect(s.chamadas.find((c) => c.metodo === "DELETE")?.url).toBe(`/v1/conhecimento/documentos/${DOC_A}`);
    expect(screen.getByTestId("fichas-info").textContent).toContain("apagada");
    expect(screen.getByTestId("fichas-contador").textContent).toBe("1 de 100 fichas");
  });

  it("remover com 403 mostra a mensagem e mantém a ficha", async () => {
    await montar(["dono"], servidor({ docs: [doc()], remover: () => json(403, {}) }));
    await screen.findAllByTestId("ficha");
    await fireEvent.click(screen.getByRole("button", { name: /Remover a ficha/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Sim, apagar" }));
    expect((await screen.findByTestId("fichas-erro")).textContent).toContain("Só o dono e os projetistas");
    expect(screen.getAllByTestId("ficha")).toHaveLength(1);
  });

  it("remover uma ficha que já não existe (404) tira da lista e avisa", async () => {
    await montar(["dono"], servidor({ docs: [doc()], remover: () => json(404, {}) }));
    await screen.findAllByTestId("ficha");
    await fireEvent.click(screen.getByRole("button", { name: /Remover a ficha/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Sim, apagar" }));
    expect((await screen.findByTestId("fichas-erro")).textContent).toContain("não existe mais");
    expect(screen.queryAllByTestId("ficha")).toHaveLength(0);
  });

  it("envia um PDF: lê o texto no navegador, deixa editar o título e guarda só o texto", async () => {
    lerPaginas.paginas = ["Dobradiça 110°\nCarga: 8 kg", "", "Instalação: 3 parafusos"];
    const s = servidor();
    await montar(["projetista"], s);
    await screen.findByTestId("fichas-vazio");
    await escolher(arquivoPdf());
    const campo = (await screen.findByLabelText("Título da ficha")) as HTMLInputElement;
    expect(campo.value).toBe("Dobradiça 110");
    expect(screen.getByTestId("fichas-resumo-leitura").textContent).toContain("2 páginas com texto");
    expect(s.chamadas.some((c) => c.metodo === "POST")).toBe(false);   // ainda nada foi enviado

    await fireEvent.input(campo, { target: { value: "  Dobradiça Blum 110°  " } });
    await fireEvent.click(screen.getByRole("button", { name: "Guardar na base" }));
    await vi.waitFor(() => expect(screen.getAllByTestId("ficha")).toHaveLength(1));
    const post = s.chamadas.find((c) => c.metodo === "POST")!;
    expect(post.corpo).toEqual({
      titulo: "Dobradiça Blum 110°", nomeArquivo: "Dobradiça 110.pdf",
      paginas: [{ numero: 1, texto: "Dobradiça 110°\nCarga: 8 kg" }, { numero: 3, texto: "Instalação: 3 parafusos" }],
    });
    expect(screen.getByTestId("ficha-titulo").textContent).toBe("Dobradiça Blum 110°");
    expect(screen.getByTestId("fichas-info").textContent).toContain("guardada");
    expect(screen.queryByTestId("fichas-novo")).toBeNull();
    expect(screen.getByTestId("fichas-contador").textContent).toBe("1 de 100 fichas");
  });

  it("Cancelar na conferência do título não envia nada", async () => {
    lerPaginas.paginas = ["texto"];
    const s = servidor();
    await montar(["dono"], s);
    await screen.findByTestId("fichas-vazio");
    await escolher(arquivoPdf());
    await screen.findByLabelText("Título da ficha");
    await fireEvent.click(within(screen.getByTestId("fichas-novo")).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByTestId("fichas-novo")).toBeNull();
    expect(s.chamadas.some((c) => c.metodo === "POST")).toBe(false);
  });

  it("PDF digitalizado (sem texto): recusa no navegador e não chama o servidor", async () => {
    lerPaginas.paginas = ["", "  "];
    const s = servidor();
    await montar(["dono"], s);
    await screen.findByTestId("fichas-vazio");
    await escolher(arquivoPdf());
    expect((await screen.findByTestId("fichas-erro")).textContent).toContain("Este PDF não tem texto selecionável");
    expect(screen.queryByTestId("fichas-novo")).toBeNull();
    expect(s.chamadas.some((c) => c.metodo === "POST")).toBe(false);
  });

  it("arquivo que não é PDF: recusa sem baixar o pdf.js", async () => {
    lerPaginas.falhaAoBaixar = true;   // se tentasse baixar o leitor, a mensagem seria outra
    const s = servidor();
    await montar(["dono"], s);
    await screen.findByTestId("fichas-vazio");
    await escolher(new File(["a,b"], "planilha.csv", { type: "text/csv" }));
    expect((await screen.findByTestId("fichas-erro")).textContent).toContain("não é um PDF");
    expect(s.chamadas.some((c) => c.metodo === "POST")).toBe(false);
  });

  it("PDF com mais de 200 páginas: recusa no navegador", async () => {
    lerPaginas.paginas = Array.from({ length: 201 }, () => "texto");
    await montar(["dono"]);
    await screen.findByTestId("fichas-vazio");
    await escolher(arquivoPdf());
    expect((await screen.findByTestId("fichas-erro")).textContent).toContain("201 páginas");
  });

  it("servidor recusa o envio: CONHECIMENTO_INVALIDO, CONHECIMENTO_LIMITE e 403 com mensagem amigável", async () => {
    lerPaginas.paginas = ["texto"];
    const casos: [number, string | undefined, string][] = [
      [422, "CONHECIMENTO_INVALIDO", "200 páginas"], [409, "CONHECIMENTO_LIMITE", "100 fichas"], [403, undefined, "Só o dono e os projetistas"],
    ];
    for (const [status, codigo, trecho] of casos) {
      const s = servidor({ enviar: () => json(status, { codigo }) });
      await montar(["dono"], s);
      await screen.findByTestId("fichas-vazio");
      await escolher(arquivoPdf());
      await fireEvent.click(await screen.findByRole("button", { name: "Guardar na base" }));
      expect((await screen.findByTestId("fichas-erro")).textContent).toContain(trecho);
      expect(screen.getByTestId("fichas-novo")).toBeTruthy();   // o texto lido fica: dá para tentar de novo
      cleanupTudo();
    }
  });

  it("limite cheio: Enviar PDF desabilitado com o aviso", async () => {
    await montar(["dono"], servidor({ docs: [doc(), doc({ id: DOC_B })], limite: 2 }));
    await screen.findAllByTestId("ficha");
    expect(screen.getByTestId("fichas-contador").textContent).toBe("2 de 2 fichas");
    expect((screen.getByRole("button", { name: "Enviar PDF" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("fichas-cheio").textContent).toContain("limite de 2 fichas");
  });
});

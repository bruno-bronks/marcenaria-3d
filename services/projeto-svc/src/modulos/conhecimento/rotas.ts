// Base de conhecimento (contrato 1.23.0; SPEC-006 R7, R17, R20, R21, R24; Z40; ADR-0024). A empresa vem SEMPRE do token.
// - GET /v1/conhecimento/documentos: todos os papéis.
// - POST e DELETE /v1/conhecimento/documentos: dono e projetista.
// - POST /interno/conhecimento/buscar: só o ia-svc chama (o BFF só repassa /v1/*; NetworkPolicy), com o token do
//   usuário; dono, projetista e produção (os papéis que perguntam). Busca sob RLS.
// - POST /interno/catalogo/buscar (F5.5, servidor MCP): mesma chamada interna, todos os papéis; catálogo efetivo pontuado.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TIPOS_ITEM, arestasValidas, catalogoEfetivo, itemDeCentavos, itemParaCentavos } from "@esquadro/core";
import { TokenInvalido, podeEscreverProjetos, podeExportarProducao, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { RepositorioCatalogo } from "../catalogo/repositorio";
import type { RepositorioCompatibilidade } from "../catalogo/compatibilidade";
import type { RepositorioConhecimento } from "./repositorio";
import { LIMITES_CONHECIMENTO, consultaTsquery, prepararDocumento, termosDaPergunta, type DocumentoRecebido } from "./texto";
import { compatibilidadeDoItem, descreverItem, melhoresItens } from "./catalogo-busca";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-conhecimento");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
type Acesso = "ler" | "escrever" | "perguntar";
declare module "fastify" { interface FastifyContextConfig { acesso?: Acesso } }
const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

const PERMISSAO: Readonly<Record<Acesso, [(id: Identidade) => boolean, string]>> = {
  ler: [podeLerProjetos, "Seu papel não permite esta ação"],
  escrever: [podeEscreverProjetos, "Só o dono ou o projetista enviam ou removem fichas técnicas"],
  perguntar: [podeExportarProducao, "Seu papel não permite perguntar à IA"],
};

/** Fonte entregue ao ia-svc. `id` é estável e único na resposta; o ia-svc numera (1..n) na ordem recebida. */
export type Fonte =
  | { id: string; tipo: "ficha-tecnica"; titulo: string; documentoId: string; pagina: number; texto: string }
  | { id: string; tipo: "boas-praticas"; titulo: string; texto: string }
  | { id: string; tipo: "catalogo"; titulo: string; ref: string; texto: string };

export function registrarRotasConhecimento(raiz: FastifyInstance, deps: {
  repo: RepositorioConhecimento; catalogo: RepositorioCatalogo;
  /** Mapa de compatibilidade da empresa: as arestas de cada item entram no texto da fonte `catalogo` (SPEC-006 R24). */
  compatibilidade?: RepositorioCompatibilidade;
  autenticar: Autenticador; problema: Problema;
}) {
  const { repo, catalogo, compatibilidade, autenticar, problema } = deps;
  const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;

  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {   // antes de ler o corpo: sem login ou sem papel, nem parsing
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; req.log.info({ motivo: e.message }, "token recusado"); id = null; }
      if (!id) { reply.header("www-authenticate", 'Bearer realm="esquadro"'); return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar"); }
      const [pode, mensagem] = PERMISSAO[req.routeOptions.config.acesso ?? "escrever"];
      if (!pode(id)) return problema(reply, 403, "SEM_PERMISSAO", mensagem);
      (req as ComIdentidade)[IDENTIDADE] = id;
    });

    app.get("/v1/conhecimento/documentos", { config: { acesso: "ler" } }, async (req) =>
      ({ documentos: await repo.listar(quem(req).tenant), limite: LIMITES_CONHECIMENTO.documentosPorEmpresa }));

    // O corpo pode chegar a ~1,2 MB (400 000 caracteres em UTF-8 + JSON); cabe no limite de 2 MB do app e do BFF.
    // O schema só garante a forma; os limites da R7 dão CONHECIMENTO_INVALIDO com a explicação em pt-BR.
    app.post<{ Body: DocumentoRecebido }>("/v1/conhecimento/documentos", {
      config: { acesso: "escrever" },
      schema: { body: { type: "object", additionalProperties: false, required: ["titulo", "nomeArquivo", "paginas"], properties: {
        titulo: { type: "string" }, nomeArquivo: { type: "string" },
        paginas: { type: "array", items: { type: "object", additionalProperties: false, required: ["numero", "texto"], properties: {
          numero: { type: "integer" }, texto: { type: "string" } } } } } } },
    }, async (req, reply) => {
      const p = prepararDocumento(req.body);
      if (!p.ok) return problema(reply, 422, "CONHECIMENTO_INVALIDO", "Não foi possível guardar esta ficha técnica", p.motivo);
      const r = await repo.inserir(quem(req).tenant, quem(req).sujeito, p.documento);
      if (!r.ok) {
        return problema(reply, 409, "CONHECIMENTO_LIMITE", "Limite de fichas técnicas atingido",
          `A empresa já tem ${LIMITES_CONHECIMENTO.documentosPorEmpresa} documentos. Remova algum para enviar outro.`);
      }
      req.log.info({ documento: r.documento.id, paginas: r.documento.paginas, trechos: r.documento.trechos }, "conhecimento.documento.enviado");
      return reply.code(201).send(r.documento);
    });

    app.delete<{ Params: { documentoId: string } }>("/v1/conhecimento/documentos/:documentoId", {
      config: { acesso: "escrever" },
      schema: { params: { type: "object", required: ["documentoId"], properties: { documentoId: { type: "string", pattern: UUID } } } },
    }, async (req, reply) => {
      const ok = await repo.remover(quem(req).tenant, req.params.documentoId.toLowerCase());
      if (!ok) return problema(reply, 404, "CONHECIMENTO_NAO_ENCONTRADO", "Documento não encontrado");
      req.log.info({ documento: req.params.documentoId }, "conhecimento.documento.removido");
      return reply.code(204).send();
    });

    app.post<{ Body: { pergunta: string } }>("/interno/conhecimento/buscar", {
      config: { acesso: "perguntar" },
      bodyLimit: 16 * 1024,
      schema: { body: { type: "object", additionalProperties: false, required: ["pergunta"], properties: {
        pergunta: { type: "string", minLength: 3, maxLength: 1000 } } } },
    }, async (req) => {
      const termos = termosDaPergunta(req.body.pergunta);
      if (!termos.length) return { fontes: [] };
      const tenant = quem(req).tenant;
      const [trechos, daEmpresa, arestas] = await Promise.all([
        repo.buscar(tenant, consultaTsquery(termos)),
        catalogo.listar(tenant).then((c) => c.itens.map(itemDeCentavos)),
        compatibilidade ? compatibilidade.listar(tenant) : Promise.resolve([]),
      ]);
      const fontes: Fonte[] = trechos.map((t): Fonte => t.tipo === "ficha-tecnica"
        ? { id: `t:${t.documentoId}:${t.ordem}`, tipo: t.tipo, titulo: t.titulo, documentoId: t.documentoId, pagina: t.pagina, texto: t.texto }
        : { id: `g:${t.arquivo}:${t.ordem}`, tipo: t.tipo, titulo: t.titulo, texto: t.texto });
      const efetivo = catalogoEfetivo(daEmpresa);
      // Só as arestas que o catálogo de agora ainda valida (R8): item que saiu do catálogo não aparece no texto.
      const mapa = { arestas: arestasValidas(arestas, efetivo), catalogo: efetivo };
      for (const item of melhoresItens(efetivo, termos)) {
        fontes.push({ id: `c:${item.ref}`, tipo: "catalogo", titulo: item.nome.slice(0, 200), ref: item.ref, texto: descreverItem(item, mapa) });
      }
      req.log.info({ termos: termos.length, trechos: trechos.length, catalogo: fontes.length - trechos.length }, "ia.rag.recuperar");
      return { fontes };
    });
    // Busca no catálogo efetivo para o servidor MCP (SPEC-006 R13, R25; Z42): mesma pontuação da pergunta (melhoresItens),
    // preços em centavos e o mapa de compatibilidade de cada item. Todos os papéis leem o catálogo; só leitura, sob RLS.
    app.post<{ Body: { termo: string; tipo?: string; limite?: number } }>("/interno/catalogo/buscar", {
      config: { acesso: "ler" },
      bodyLimit: 4 * 1024,
      schema: { body: { type: "object", additionalProperties: false, required: ["termo"], properties: {
        termo: { type: "string", minLength: 2, maxLength: 100 },
        tipo: { type: "string", enum: Object.keys(TIPOS_ITEM) },
        limite: { type: "integer", minimum: 1, maximum: 20, default: 10 } } } },
    }, async (req) => {
      const { termo, tipo, limite = 10 } = req.body;
      const termos = termosDaPergunta(termo);
      if (!termos.length) return { itens: [] };
      const tenant = quem(req).tenant;
      const [daEmpresa, arestas] = await Promise.all([
        catalogo.listar(tenant).then((c) => c.itens.map(itemDeCentavos)),
        compatibilidade ? compatibilidade.listar(tenant) : Promise.resolve([]),
      ]);
      const efetivo = catalogoEfetivo(daEmpresa);
      const mapa = { arestas: arestasValidas(arestas, efetivo), catalogo: efetivo };
      const candidatos = tipo ? efetivo.filter((i) => i.tipo === tipo) : efetivo;
      const itens = melhoresItens(candidatos, termos, limite).map((item) => {
        const { ref, nome, fab, tipo: t, precos, preco, fita } = itemParaCentavos(item);
        return { ref, nome, fab, tipo: t, ...(precos ? { precos } : {}), ...(preco != null ? { preco } : {}), ...(fita != null ? { fita } : {}), compatibilidade: compatibilidadeDoItem(item, mapa) };
      });
      req.log.info({ termos: termos.length, tipo: tipo ?? null, itens: itens.length }, "catalogo.buscar");
      return { itens };
    });
  });
}

// Rotas do catálogo da empresa (contrato 1.4.0; SPEC-004 v1.1). Leitura: qualquer papel do projeto. Escrita: dono/projetista.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { itemDeCentavos, itemParaCentavos, prepararImportacao } from "@esquadro/core";
import { TokenInvalido, podeEditarCatalogo, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { RepositorioCatalogo } from "./repositorio";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-catalogo");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const ESCRITA = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const REF = "^[A-Z0-9][A-Z0-9 ._/-]{0,39}$";

export function registrarRotasCatalogo(raiz: FastifyInstance, deps: { repo: RepositorioCatalogo; autenticar: Autenticador; problema: Problema }) {
  const { repo, autenticar, problema } = deps;
  const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;

  raiz.register(async (app) => {
    app.addHook("onRequest", async (req, reply) => {   // antes de ler o corpo: sem login, nem parsing
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; id = null; }
      if (!id) {
        reply.header("www-authenticate", 'Bearer realm="esquadro"');
        return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar");
      }
      const ok = ESCRITA.has(req.method) ? podeEditarCatalogo(id) : podeLerProjetos(id);
      if (!ok) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite alterar o catálogo");
      (req as ComIdentidade)[IDENTIDADE] = id;
    });

    // listarItens: só os itens da EMPRESA (o base vem no @esquadro/core de cada lado). ETag = versão do catálogo.
    app.get("/v1/catalogo/itens", async (req, reply) => {
      const { itens, versao } = await repo.listar(quem(req).tenant);
      const etag = `"cat-${versao}"`;
      if (req.headers["if-none-match"] === etag) return reply.code(304).header("etag", etag).send();
      return reply.header("etag", etag).send({ itens, proximoCursor: null, versao });
    });

    app.delete<{ Params: { ref: string } }>("/v1/catalogo/itens/:ref", {
      schema: { params: { type: "object", required: ["ref"], properties: { ref: { type: "string", pattern: REF } } } },
    }, async (req, reply) => {
      const ok = await repo.remover(quem(req).tenant, req.params.ref, quem(req).sujeito);
      return ok ? reply.code(204).send() : problema(reply, 404, "CATALOGO_ITEM_NAO_ENCONTRADO", "Item não encontrado no catálogo da empresa");
    });

    // SPEC-004 R3: confirmar=false → só pré-visualiza (nada é gravado); confirmar=true → aplica numa transação.
    // A mesma função (prepararImportacao) faz as duas coisas: o que se vê na prévia é o que se grava.
    app.post<{ Body: { conteudo: string; confirmar?: boolean } }>("/v1/catalogo/importacoes", {
      bodyLimit: 3 * 1024 * 1024,
      schema: {
        body: {
          type: "object", required: ["conteudo"], additionalProperties: false,
          properties: { conteudo: { type: "string", minLength: 1, maxLength: 2_200_000 }, confirmar: { type: "boolean", default: false } },
        },
      },
    }, async (req, reply) => {
      const { conteudo, confirmar } = req.body;
      if (!confirmar) {
        const atuais = (await repo.listar(quem(req).tenant)).itens.map(itemDeCentavos);
        const r = prepararImportacao(conteudo, atuais);
        if (!r.ok) return problema(reply, 422, "CATALOGO_IMPORTACAO_INVALIDA", "Não foi possível ler o arquivo", r.erro);
        const { itens, novos, atualizados, rejeitadas } = r.relatorio;
        return { aplicada: false, novos, atualizados, rejeitadas, itens: itens.map(itemParaCentavos) };
      }
      let erro: string | null = null;
      let relatorio: { novos: string[]; atualizados: string[]; rejeitadas: { linha: number; motivo: string }[] } | null = null;
      const gravado = await repo.substituirItens(quem(req).tenant, quem(req).sujeito, (atuais) => {
        const r = prepararImportacao(conteudo, atuais.map(itemDeCentavos));
        if (!r.ok) { erro = r.erro; return null; }
        relatorio = r.relatorio;
        return r.relatorio.itens.map(itemParaCentavos);
      });
      if (!gravado) return problema(reply, 422, "CATALOGO_IMPORTACAO_INVALIDA", "Não foi possível ler o arquivo", erro ?? undefined);
      req.log.info({ novos: gravado.novos.length, atualizados: gravado.atualizados.length }, "catalogo.importar");
      return { aplicada: true, novos: gravado.novos, atualizados: gravado.atualizados, rejeitadas: relatorio!.rejeitadas, inalterados: gravado.inalterados };
    });
  });
}

// Rotas do catálogo da empresa (contrato 1.4.0; SPEC-004 v1.1; item avulso: contrato 1.25.0, SPEC-004 R11) e do mapa de compatibilidade (contrato 1.24.0; SPEC-006
// R8; ADR-0025). Leitura: qualquer papel do projeto. Escrita: dono/projetista.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { LIMITES_COMPATIBILIDADE, itemDeCentavos, itemParaCentavos, prepararImportacao } from "@esquadro/core";
import { TokenInvalido, podeEditarCatalogo, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import type { RepositorioCatalogo } from "./repositorio";
import type { RepositorioCompatibilidade } from "./compatibilidade";
import { ESQUEMA_ITEM_AVULSO, prepararItemAvulso, type CorpoItemAvulso } from "./item-avulso";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-catalogo");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };
const ESCRITA = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const REF = "^[A-Z0-9][A-Z0-9 ._/-]{0,39}$";
const UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";

export function registrarRotasCatalogo(raiz: FastifyInstance, deps: {
  repo: RepositorioCatalogo; compatibilidade?: RepositorioCompatibilidade; autenticar: Autenticador; problema: Problema;
}) {
  const { repo, compatibilidade, autenticar, problema } = deps;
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

    // gravarItem (SPEC-004 R11; ADR-0027): item avulso, sem planilha. Mesma normalização e mesma gravação da importação
    // (trava consultiva, histórico e versão). Qualquer violação, inclusive de forma, → 422 CATALOGO_ITEM_INVALIDO.
    app.put<{ Params: { ref: string }; Body: CorpoItemAvulso }>("/v1/catalogo/itens/:ref", {
      bodyLimit: 16 * 1024,
      attachValidation: true,
      schema: { body: ESQUEMA_ITEM_AVULSO },
    }, async (req, reply) => {
      const invalido = (detalhe: string) => problema(reply, 422, "CATALOGO_ITEM_INVALIDO", "Não foi possível gravar o item", detalhe);
      if (req.validationError) return invalido(req.validationError.message);
      const r = prepararItemAvulso(req.params.ref, req.body);
      if (!r.ok) return invalido(r.motivo);
      const gravado = await repo.substituirItens(quem(req).tenant, quem(req).sujeito, () => [r.item]);
      const criado = gravado!.novos.includes(r.item.ref);
      req.log.info({ ref: r.item.ref, source: r.item.source, criado, inalterado: gravado!.inalterados > 0 }, "catalogo.item.gravado");
      return reply.code(criado ? 201 : 200).send(r.item);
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

    if (compatibilidade) registrarMapa(app, compatibilidade);
  });

  /**
   * Mapa de compatibilidade (SPEC-006 R8; Z41). A camada derivada não vem aqui: o core a calcula do catálogo.
   * O corpo do POST só tem a forma conferida pelo esquema (campos conhecidos; extras são descartados): toda a validação,
   * com o motivo em pt-BR, é a `validarAresta` do core, contra o catálogo efetivo da empresa.
   */
  function registrarMapa(app: FastifyInstance, mapa: RepositorioCompatibilidade) {
    app.get("/v1/catalogo/compatibilidade", async (req) =>
      ({ arestas: await mapa.listar(quem(req).tenant), limite: LIMITES_COMPATIBILIDADE.arestasPorEmpresa }));

    app.post<{ Body: Record<string, unknown> }>("/v1/catalogo/compatibilidade", {
      bodyLimit: 16 * 1024,
      schema: { body: { type: "object", additionalProperties: false, properties: { tipo: {}, de: {}, para: {}, requisito: {}, nota: {} } } },
    }, async (req, reply) => {
      const r = await mapa.inserir(quem(req).tenant, quem(req).sujeito, req.body);
      if (r.ok) {
        req.log.info({ aresta: r.aresta.id, tipo: r.aresta.tipo }, "catalogo.compatibilidade.criada");
        return reply.code(201).send(r.aresta);
      }
      if (r.motivo === "invalida") return problema(reply, 422, "COMPAT_INVALIDA", "Não foi possível cadastrar esta relação", r.detalhe);
      if (r.motivo === "duplicada") {
        return problema(reply, 409, "COMPAT_DUPLICADA", "Esta relação já está cadastrada",
          "Já existe uma relação do mesmo tipo entre esses itens. Para mudá-la, remova a atual e cadastre de novo.");
      }
      return problema(reply, 409, "COMPAT_LIMITE", "Limite do mapa de compatibilidade atingido",
        `A empresa já tem ${LIMITES_COMPATIBILIDADE.arestasPorEmpresa} relações cadastradas. Remova alguma para cadastrar outra.`);
    });

    app.delete<{ Params: { arestaId: string } }>("/v1/catalogo/compatibilidade/:arestaId", {
      schema: { params: { type: "object", required: ["arestaId"], properties: { arestaId: { type: "string", pattern: UUID } } } },
    }, async (req, reply) => {
      const ok = await mapa.remover(quem(req).tenant, req.params.arestaId.toLowerCase());
      if (!ok) return problema(reply, 404, "COMPAT_NAO_ENCONTRADA", "Relação não encontrada no mapa de compatibilidade");
      req.log.info({ aresta: req.params.arestaId }, "catalogo.compatibilidade.removida");
      return reply.code(204).send();
    });
  }
}

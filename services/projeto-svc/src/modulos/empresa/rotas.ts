// Rotas do perfil da empresa (contrato 1.8.0; SPEC-007 R24–R25). Todos os papéis leem; só o dono altera.
// A empresa vem SEMPRE do token: nenhuma rota recebe tenant na requisição.
import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  LOGO_MAX_BYTES, corComContraste, inspecionarImagem, logoDentroDosLimites, validarDocumento, type ConfigProjeto, type TipoImagem,
} from "@esquadro/core";
import { TokenInvalido, podeLerProjetos, type Autenticador, type Identidade } from "@esquadro/identidade";
import { configCompleta, type PerfilEmpresa, type RepositorioEmpresa } from "./repositorio";
import { permitirCacheDaLogo, responderLogo } from "./http-logo";

type Problema = (reply: FastifyReply, status: number, codigo: string, title: string, detail?: string) => FastifyReply;
const IDENTIDADE = Symbol("identidade-empresa");
type ComIdentidade = FastifyRequest & { [IDENTIDADE]?: Identidade };

/** Escrita no perfil e no padrão comercial: só o dono (R24, R25). */
export const podeEditarEmpresa = (id: Identidade) => id.papeis.includes("dono");
export const TIPOS_LOGO: readonly TipoImagem[] = ["image/png", "image/jpeg", "image/webp"];

const textoOuNulo = (max: number) => ({ type: ["string", "null"], maxLength: max }) as const;
/** PerfilEmpresaEntrada (o `preValidation` já aparou os textos e trocou vazio por null). */
const SCHEMA_PERFIL = {
  type: "object", additionalProperties: false, required: ["nome"],
  properties: {
    nome: { type: "string", minLength: 1, maxLength: 80 },
    razaoSocial: textoOuNulo(120),
    documento: { type: ["string", "null"], pattern: "^([0-9]{11}|[0-9]{14})$" },
    telefone: textoOuNulo(30),
    email: { type: ["string", "null"], format: "email", maxLength: 120 },
    endereco: textoOuNulo(200),
    cor: { type: ["string", "null"], pattern: "^#[0-9a-fA-F]{6}$" },
  },
} as const;
const CAMPOS_PERFIL = Object.keys(SCHEMA_PERFIL.properties) as (keyof PerfilEmpresa)[];

// ConfigComercial: os limites do contrato e, onde ele não fixa, faixas que um projeto real nunca ultrapassa.
const inteiro = (minimum: number, maximum: number) => ({ type: "integer", minimum, maximum }) as const;
const numero = (minimum: number, maximum: number) => ({ type: "number", minimum, maximum }) as const;
const SCHEMA_CONFIG = {
  type: "object", additionalProperties: false,
  properties: {
    sheetL: inteiro(100, 10_000), sheetW: inteiro(100, 10_000), kerf: inteiro(0, 20), trim: inteiro(0, 100),
    chargeMode: { type: "string", enum: ["inteira", "area"] },
    perdaFita: numero(0, 100),
    moM2: numero(0, 100_000), instalacao: numero(0, 10_000_000), frete: numero(0, 10_000_000),
    margem: numero(0, 1000), impostos: numero(0, 100), descontoVista: numero(0, 100),
    parcelas: inteiro(1, 48), prazo: inteiro(0, 3650), validade: inteiro(1, 365), garantia: inteiro(0, 600),
  },
} as const;

/** Textos aparados; vazio vira null (menos o nome, que é obrigatório); documento formatado vira só dígitos. */
function normalizarPerfil(corpo: unknown) {
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return;
  const b = corpo as Record<string, unknown>;
  for (const k of CAMPOS_PERFIL) {
    if (typeof b[k] !== "string") continue;
    let v = (b[k] as string).trim();
    if (k === "documento" && /^[0-9.\-/\s]+$/.test(v)) v = v.replace(/[^0-9]/g, "");
    b[k] = v === "" && k !== "nome" ? null : v;
  }
}

/** Tipo de mídia sem parâmetros, em minúsculas (`image/PNG; x=1` → `image/png`). */
const tipoDeMidia = (ct: string | undefined) => (ct ?? "").split(";")[0]!.trim().toLowerCase();

export function registrarRotasEmpresa(raiz: FastifyInstance, deps: { repo: RepositorioEmpresa; autenticar: Autenticador; problema: Problema }) {
  const { repo, autenticar, problema } = deps;
  const quem = (req: FastifyRequest) => (req as ComIdentidade)[IDENTIDADE]!;

  raiz.register(async (app) => {
    // Antes de ler o corpo: sem login ou sem papel de dono, nem o upload da logo é lido.
    app.addHook("onRequest", async (req, reply) => {
      let id: Identidade | null;
      try { id = await autenticar(req.headers.authorization); }
      catch (e) { if (!(e instanceof TokenInvalido)) throw e; id = null; }
      if (!id) { reply.header("www-authenticate", 'Bearer realm="esquadro"'); return problema(reply, 401, "NAO_AUTENTICADO", "Entre na sua conta para continuar"); }
      if (!podeLerProjetos(id)) return problema(reply, 403, "SEM_PERMISSAO", "Seu papel não permite ver os dados da empresa");
      if (req.method !== "GET" && req.method !== "HEAD" && !podeEditarEmpresa(id)) return problema(reply, 403, "SEM_PERMISSAO", "Só o dono altera os dados da empresa");
      (req as ComIdentidade)[IDENTIDADE] = id;
    });

    app.get("/v1/empresa", async (req) => repo.obter(quem(req).tenant));

    app.put<{ Body: PerfilEmpresa }>("/v1/empresa", {
      bodyLimit: 16 * 1024,
      preValidation: async (req) => normalizarPerfil(req.body),
      schema: { body: SCHEMA_PERFIL },
    }, async (req, reply) => {
      const b = req.body;
      if (b.documento && !validarDocumento(b.documento))
        return problema(reply, 422, "EMPRESA_DOCUMENTO_INVALIDO", "CPF ou CNPJ inválido", "Confira os números: os dígitos verificadores não conferem.");
      if (b.cor && !corComContraste(b.cor))
        return problema(reply, 422, "EMPRESA_COR_SEM_CONTRASTE", "Cor clara demais", "Escolha uma cor mais escura: o texto branco precisa de contraste de pelo menos 4,5:1.");
      const perfil = Object.fromEntries(CAMPOS_PERFIL.map((k) => [k, b[k] ?? null])) as unknown as PerfilEmpresa;
      perfil.nome = b.nome;
      if (perfil.cor) perfil.cor = perfil.cor.toLowerCase();
      return repo.salvarPerfil(quem(req).tenant, perfil);
    });

    app.put<{ Body: Partial<ConfigProjeto> }>("/v1/empresa/config-comercial", {
      bodyLimit: 16 * 1024,
      schema: { body: SCHEMA_CONFIG },
    }, async (req) => repo.salvarConfig(quem(req).tenant, configCompleta(req.body)));   // o que faltar vem do padrão do sistema

    // ---- logo: corpo binário só aqui; nenhum outro parser vale neste escopo ----
    app.register(async (logo) => {
      logo.removeAllContentTypeParsers();
      logo.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: LOGO_MAX_BYTES }, (_req, corpo, feito) => feito(null, corpo));
      logo.setErrorHandler((err: { code?: string }, _req, reply) => {
        if (err.code === "FST_ERR_CTP_BODY_TOO_LARGE")
          return problema(reply, 413, "EMPRESA_LOGO_GRANDE", "Logo grande demais", "O arquivo pode ter até 256 KB.");
        throw err;   // o tratador do app responde o resto
      });
      permitirCacheDaLogo(logo);

      logo.get("/v1/empresa/logo", async (req, reply) => {
        const l = await repo.lerLogo(quem(req).tenant);
        return l ? responderLogo(req, reply, l) : problema(reply, 404, "EMPRESA_LOGO_NAO_ENCONTRADA", "A empresa ainda não tem logo");
      });

      logo.put("/v1/empresa/logo", {
        bodyLimit: LOGO_MAX_BYTES,
        // o tipo declarado é conferido antes de ler o corpo
        onRequest: async (req, reply) => {
          if (!TIPOS_LOGO.includes(tipoDeMidia(req.headers["content-type"]) as TipoImagem))
            return problema(reply, 415, "EMPRESA_LOGO_TIPO", "Tipo de arquivo não aceito", "Envie a logo em PNG, JPEG ou WebP. SVG não é aceito.");
        },
      }, async (req, reply) => {
        const tipo = tipoDeMidia(req.headers["content-type"]) as TipoImagem;
        const corpo = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const info = inspecionarImagem(corpo);
        if (!info || info.tipo !== tipo)
          return problema(reply, 422, "EMPRESA_LOGO_INVALIDA", "Imagem inválida", "O conteúdo do arquivo não confere com o tipo informado.");
        if (!logoDentroDosLimites(corpo.length, info))
          return problema(reply, 422, "EMPRESA_LOGO_INVALIDA", "Imagem grande demais", `A logo pode ter até 1024 px no maior lado (esta tem ${info.largura} × ${info.altura} px).`);
        const hash = createHash("sha256").update(corpo).digest("hex");
        return repo.salvarLogo(quem(req).tenant, { conteudo: corpo, tipo, hash, largura: info.largura, altura: info.altura });
      });

      logo.delete("/v1/empresa/logo", async (req, reply) => {
        await repo.removerLogo(quem(req).tenant);
        return reply.code(204).send();
      });
    });
  });
}

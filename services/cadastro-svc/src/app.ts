// cadastro-svc (ADR-0020): autocadastro de marcenarias. Único serviço com a credencial administrativa do Zitadel;
// recebe tráfego só do BFF (NetworkPolicy), que acrescenta x-cliente-ip. Sem banco.
//
// Ordem das verificações em POST /v1/cadastro (nenhuma chamada externa antes do Turnstile, nenhuma ao IdP antes dos limites):
//   configuração → x-cliente-ip → campo-isca (400) → corpo (422) → versão dos termos (422) → limites (429) →
//   Turnstile (400/503) → registro no limite → saga → resposta 202 idêntica, segurada até um tempo mínimo.
import { isIP } from "node:net";
import { randomInt } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import type { Config } from "./config";
import { TurnstileIndisponivel, type VerificadorTurnstile } from "./adapters/out/turnstile";
import { CadastroIndisponivel, type SagaCadastro } from "./application/cadastro";
import type { Limitador } from "./application/limites";

export const NOME_SERVICO = "cadastro-svc";
export const MENSAGEM_ACEITO = "Se o e-mail puder ser usado, você vai receber um convite para definir a senha.";

/**
 * Tempo mínimo da resposta 202 (R20): e-mail novo (5 chamadas ao IdP), e-mail existente (1–2) e convite que falhou
 * saem todos depois de `minimoMs` + um acaso de até `variacaoMs`, contados da chegada da requisição. O mínimo cobre a
 * saga típica (~5 chamadas de 50–200 ms); se o IdP estiver lento a ponto de passar dele, a saga domina o tempo.
 */
export interface Atraso { minimoMs: number; variacaoMs: number }
export const ATRASO_PADRAO: Atraso = { minimoMs: 2_500, variacaoMs: 400 };

export interface Dependencias {
  config: Config;
  /** Ausentes quando falta configuração: o serviço sobe, mas não aceita cadastros. */
  saga: SagaCadastro | null;
  turnstile: VerificadorTurnstile | null;
  limites: Limitador;
  /** Prontidão: o token do Zitadel pode ser obtido. */
  pronto?: () => Promise<boolean>;
  atraso?: Atraso;
  dormir?: (ms: number) => Promise<void>;
  agora?: () => number;
  /** Destino do log (os testes capturam para provar que não há dado pessoal). */
  destinoLog?: { write(linha: string): void };
}

function problema(reply: FastifyReply, status: number, codigo: string, title: string, extra: Record<string, unknown> = {}) {
  return reply.code(status).type("application/problem+json")
    .send({ type: `https://esquadro.app/erros/${codigo}`, title, status, codigo, ...extra, instance: "/v1/cadastro" });
}

const TEXTO_SEM_CONTROLE = "^[^\\u0000-\\u001f\\u007f]+$";
// Depois de aparado e em minúsculas. Sem Unicode na parte local (o Zitadel também valida).
const EMAIL = "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$";

/** Corpo conforme CadastroEntrada (contrato 1.10.0). `site` (isca) é tratado antes, com 400. */
const ESQUEMA_CORPO = {
  type: "object",
  additionalProperties: false,
  required: ["empresa", "nome", "email", "aceite", "turnstile"],
  properties: {
    empresa: { type: "string", minLength: 2, maxLength: 80, pattern: TEXTO_SEM_CONTROLE },
    nome: { type: "string", minLength: 2, maxLength: 80, pattern: TEXTO_SEM_CONTROLE },
    email: { type: "string", maxLength: 120, pattern: EMAIL },
    aceite: {
      type: "object",
      additionalProperties: false,
      required: ["termos", "privacidade", "versao"],
      properties: {
        termos: { type: "boolean", const: true },
        privacidade: { type: "boolean", const: true },
        versao: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      },
    },
    turnstile: { type: "string", minLength: 1, maxLength: 2048 },
    site: { type: "string", maxLength: 0 },
  },
} as const;

interface Corpo {
  empresa: string; nome: string; email: string;
  aceite: { termos: true; privacidade: true; versao: string };
  turnstile: string; site?: string;
}

interface ErroAjv { instancePath: string; keyword: string; params: Record<string, unknown> }
const MENSAGENS: Record<string, string> = {
  empresa: "Informe o nome da empresa, com 2 a 80 caracteres.",
  nome: "Informe o seu nome, com 2 a 80 caracteres.",
  email: "Informe um e-mail válido, com até 120 caracteres.",
  aceite: "É preciso aceitar os Termos de Uso e a Política de Privacidade.",
  turnstile: "A verificação antirrobô não veio. Recarregue a página e tente de novo.",
};
/** Erros do Ajv em português, sem ecoar valores enviados. */
function errosDeValidacao(lista: ErroAjv[]): Array<{ campo: string; mensagem: string }> {
  return lista.map((e) => {
    const faltante = e.keyword === "required" ? String(e.params.missingProperty ?? "") : "";
    const extra = e.keyword === "additionalProperties" ? String(e.params.additionalProperty ?? "") : "";
    const caminho = e.instancePath.replace(/^\//, "").split("/").filter(Boolean);
    const campo = [...caminho, faltante || extra].filter(Boolean).join(".") || "corpo";
    if (extra) return { campo, mensagem: `O campo ${campo} não é aceito.` };
    if (campo === "corpo") return { campo, mensagem: "O corpo precisa ser um objeto JSON." };
    return { campo, mensagem: MENSAGENS[campo.split(".")[0]!] ?? `O campo ${campo} é inválido.` };
  });
}

const aparar = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v);

export function criarApp({ config, saga, turnstile, limites, pronto = async () => true, atraso = ATRASO_PADRAO,
  dormir = (ms) => new Promise((r) => setTimeout(r, ms)), agora = Date.now, destinoLog }: Dependencias): FastifyInstance {
  const app = Fastify({
    logger: {
      level: config.nivelLog,
      base: { servico: NOME_SERVICO, versao: config.versao },
      // Nada do corpo é logado (Fastify não loga corpo); cabeçalhos com IP ou credencial são removidos por garantia.
      redact: {
        paths: ["req.headers.authorization", "req.headers.cookie", 'req.headers["x-cliente-ip"]', 'req.headers["x-forwarded-for"]', "req.body"],
        remove: true,
      },
      ...(destinoLog ? { stream: destinoLog } : {}),
    },
    requestIdHeader: "x-request-id",
    bodyLimit: 8 * 1024,
    // Fastify, por padrão, REMOVE propriedades extras em silêncio e converte tipos; aqui additionalProperties: false recusa.
    ajv: { customOptions: { removeAdditional: false, coerceTypes: false, useDefaults: false, allErrors: false } },
  });

  app.addHook("onSend", async (_req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
  });

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (req, reply) => {
    if (!saga || !turnstile) {
      return reply.code(503).send({ status: "sem-configuracao", faltando: config.faltando });
    }
    try {
      if (await pronto()) return { status: "pronto" };
    } catch (e) {
      req.log.warn({ erro: e instanceof Error ? e.name : typeof e }, "readyz: IdP indisponível");
    }
    return reply.code(503).send({ status: "idp-indisponivel" });
  });

  app.post<{ Body: Corpo }>("/v1/cadastro", {
    schema: { body: ESQUEMA_CORPO },
    // Antes da validação: aparar textos, e-mail em minúsculas e campo-isca → 400 sem chamar nada externo.
    preValidation: async (req, reply) => {
      if (!saga || !turnstile || !config.cadastro) {
        return problema(reply, 503, "SERVICO_INDISPONIVEL", "O cadastro está indisponível no momento. Tente mais tarde.");
      }
      const ip = req.headers["x-cliente-ip"];
      if (typeof ip !== "string" || isIP(ip) === 0) {
        return problema(reply, 403, "ORIGEM_RECUSADA", "Origem não permitida");
      }
      const b = req.body as unknown as Record<string, unknown> | null;
      if (b && typeof b === "object" && !Array.isArray(b)) {
        if (typeof b.site === "string" && b.site.length > 0) {
          req.log.info({ motivo: "isca" }, "cadastro.recusado");
          return problema(reply, 400, "CADASTRO_VERIFICACAO_FALHOU", "Não foi possível confirmar que você não é um robô. Recarregue a página e tente de novo.");
        }
        for (const k of ["empresa", "nome", "email"] as const) if (k in b) b[k] = aparar(b[k]);
        if (typeof b.email === "string") b.email = b.email.toLowerCase();
        if (typeof b.turnstile === "string") b.turnstile = b.turnstile.trim();
      }
    },
  }, async (req, reply) => {
    const inicio = agora();
    const c = config.cadastro!;
    const ip = req.headers["x-cliente-ip"] as string;
    const corpo = req.body;

    if (corpo.aceite.versao !== c.versaoTermos) {
      return problema(reply, 422, "CADASTRO_TERMOS_DESATUALIZADOS", "Os termos mudaram",
        { detail: `Os Termos de Uso e a Política de Privacidade foram atualizados (versão vigente: ${c.versaoTermos}). Recarregue a página e aceite a versão atual.` });
    }

    const limite = (v: { ok: false; retryAfterS: number }) => {
      reply.header("retry-after", String(v.retryAfterS));
      return problema(reply, 429, "CADASTRO_LIMITE_EXCEDIDO", "Muitas tentativas de cadastro",
        { detail: "Muitos cadastros em pouco tempo. Tente de novo mais tarde." });
    };
    // Estourado já antes do Turnstile: não gasta verificação nem chega ao IdP.
    const antes = limites.verificar(ip);
    if (!antes.ok) { req.log.info({ motivo: "limite" }, "cadastro.recusado"); return limite(antes); }

    let verificado;
    try { verificado = await turnstile!(corpo.turnstile, ip); }
    catch (e) {
      req.log.error({ erro: e instanceof TurnstileIndisponivel ? e.message : "desconhecido" }, "cadastro.turnstile_indisponivel");
      return problema(reply, 503, "SERVICO_INDISPONIVEL", "Não foi possível verificar o cadastro agora. Tente de novo em alguns minutos.");
    }
    if (!verificado.ok) {
      req.log.info({ motivo: `turnstile-${verificado.motivo}` }, "cadastro.recusado");
      return problema(reply, 400, "CADASTRO_VERIFICACAO_FALHOU", "Não foi possível confirmar que você não é um robô. Recarregue a página e tente de novo.");
    }
    // Conta a tentativa que passou do Turnstile (verifica de novo: outra requisição pode ter consumido no intervalo).
    const consumo = limites.consumir(ip);
    if (!consumo.ok) { req.log.info({ motivo: "limite" }, "cadastro.recusado"); return limite(consumo); }

    try {
      const desfecho = await saga!.cadastrar({ empresa: corpo.empresa, nome: corpo.nome, email: corpo.email, ip, versaoTermos: c.versaoTermos }, req.log);
      req.log.info({ desfecho }, "cadastro.aceito");
    } catch (e) {
      if (!(e instanceof CadastroIndisponivel)) req.log.error({ erro: e instanceof Error ? e.name : typeof e }, "cadastro.erro_inesperado");
      return problema(reply, 503, "SERVICO_INDISPONIVEL", "Não foi possível concluir o cadastro agora. Nada foi criado; tente de novo em alguns minutos.");
    }

    const alvo = atraso.minimoMs + (atraso.variacaoMs > 0 ? randomInt(atraso.variacaoMs + 1) : 0);
    const resta = alvo - (agora() - inicio);
    if (resta > 0) await dormir(resta);
    return reply.code(202).type("application/json").send({ mensagem: MENSAGEM_ACEITO });
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).type("application/problem+json")
    .send({ type: "https://esquadro.app/erros/RECURSO_NAO_ENCONTRADO", title: "Recurso não encontrado", status: 404, codigo: "RECURSO_NAO_ENCONTRADO" }));
  app.setErrorHandler((err: { statusCode?: number; message: string; validation?: unknown; code?: string }, req, reply) => {
    if (err.validation) {
      const erros = errosDeValidacao(err.validation as ErroAjv[]);
      return problema(reply, 422, "REQUISICAO_INVALIDA", "Requisição inválida", { detail: erros.map((e) => e.mensagem).join(" "), erros });
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      const s = err.statusCode === 413 || err.statusCode === 415 ? err.statusCode : 400;
      return problema(reply, s, "REQUISICAO_INVALIDA", "Requisição inválida");
    }
    req.log.error({ erro: err.code ?? "desconhecido" }, "erro inesperado");
    return problema(reply, 500, "ERRO_INTERNO", "Erro interno");
  });
  return app;
}

// Cliente mínimo da API do Zitadel v4.20.0 (ADR-0020). Campos e rotas conferidos nos .proto da tag v4.20.0:
//   proto/zitadel/org/v2/org_service.proto            AddOrganization (POST /v2/organizations), DeleteOrganization (DELETE /v2/organizations/{id})
//   proto/zitadel/user/v2/user_service.proto          ListUsers (POST /v2/users), CreateUser (POST /v2/users/new),
//                                                     CreateInviteCode (POST /v2/users/{id}/invite_code)
//   proto/zitadel/project/v2/project_service.proto    CreateProjectGrant (Connect)
//   proto/zitadel/authorization/v2/authorization_service.proto  CreateAuthorization, ListAuthorizations,
//                                                     UpdateAuthorization, DeleteAuthorization (Connect)
//   (equipe, F3.4d) ListUsers por organização e DeleteUser (DELETE /v2/users/{id})
// Autenticação: JWT profile (private_key_jwt, grant jwt-bearer) com a chave do usuário de máquina; o token de acesso
// fica só em memória e é renovado antes de expirar (ou na primeira resposta 401).
//
// Nenhum corpo de resposta de erro do Zitadel vai para o log: as mensagens podem ecoar o e-mail ou o nome.
import { SignJWT } from "jose";
import type { ChaveZitadel } from "../../config";

export type Fetch = typeof fetch;

/** Falha numa chamada ao Zitadel: `status` HTTP e `codigo` gRPC/Connect normalizado (ex.: "already_exists"). */
export class ErroZitadel extends Error {
  constructor(readonly operacao: string, readonly status: number, readonly codigo: string) {
    super(`zitadel ${operacao}: HTTP ${status} (${codigo})`);
    this.name = "ErroZitadel";
  }
}

const ESCOPO = "openid urn:zitadel:iam:org:project:id:zitadel:aud";
const GRANT_JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer";
/** Renova quando faltar menos que isto para expirar (relógios diferentes, chamadas longas). */
const MARGEM_RENOVACAO_MS = 60_000;
const TEMPO_LIMITE_MS = 10_000;

// Códigos gRPC numéricos (gateway REST) → nomes do Connect.
const CODIGOS_GRPC: Record<number, string> = {
  1: "canceled", 2: "unknown", 3: "invalid_argument", 4: "deadline_exceeded", 5: "not_found", 6: "already_exists",
  7: "permission_denied", 8: "resource_exhausted", 9: "failed_precondition", 10: "aborted", 11: "out_of_range",
  12: "unimplemented", 13: "internal", 14: "unavailable", 15: "data_loss", 16: "unauthenticated",
};

async function codigoDoErro(r: Response): Promise<string> {
  try {
    const corpo = (await r.json()) as { code?: unknown };
    if (typeof corpo.code === "string") return corpo.code;                     // Connect: { code: "already_exists", message }
    if (typeof corpo.code === "number") return CODIGOS_GRPC[corpo.code] ?? "unknown"; // REST: { code: 6, message }
  } catch { /* corpo não-JSON */ }
  return "unknown";
}

export interface OpcoesZitadel {
  url: string;
  chave: ChaveZitadel;
  fetch?: Fetch;
  agora?: () => number;
}

export interface UsuarioEncontrado { userId: string; organizationId: string }

/** Estado do usuário no Zitadel (UserState), sem o prefixo. */
export type EstadoUsuario = "ACTIVE" | "INACTIVE" | "DELETED" | "LOCKED" | "INITIAL" | "UNSPECIFIED";

/**
 * `aceitou`: e-mail confirmado ou senha definida. No Zitadel v4 o usuário criado sem senha já nasce ACTIVE (não INITIAL),
 * então o estado não diz se o convite foi aceito (conferido na integração real).
 */
export interface UsuarioDaOrganizacao { userId: string; estado: EstadoUsuario; nome: string; email: string; humano: boolean; aceitou: boolean }

export interface Autorizacao { id: string; userId: string; papeis: string[]; ativa: boolean }

export interface NovoUsuario {
  organizationId: string;
  email: string;
  nomeCompleto: string;
  metadata: Record<string, string>;
}

export function criarClienteZitadel({ url, chave, fetch: f = fetch, agora = Date.now }: OpcoesZitadel) {
  let token: { valor: string; expiraEm: number } | null = null;
  let renovando: Promise<string> | null = null;

  async function pedirToken(): Promise<string> {
    const segundos = Math.floor(agora() / 1000);
    const assertion = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: chave.keyId })
      .setIssuer(chave.userId).setSubject(chave.userId).setAudience(url)
      .setIssuedAt(segundos).setExpirationTime(segundos + 300)
      .sign(chave.chavePrivada);
    const r = await f(`${url}/oauth/v2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: GRANT_JWT_BEARER, scope: ESCOPO, assertion }).toString(),
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
    if (!r.ok) throw new ErroZitadel("token", r.status, r.status === 400 || r.status === 401 ? "unauthenticated" : "unavailable");
    const corpo = (await r.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof corpo.access_token !== "string" || typeof corpo.expires_in !== "number") throw new ErroZitadel("token", r.status, "unknown");
    token = { valor: corpo.access_token, expiraEm: agora() + corpo.expires_in * 1000 };
    return token.valor;
  }

  /** Token válido; renovações simultâneas viram uma só (single-flight). */
  async function tokenAtual(): Promise<string> {
    if (token && token.expiraEm - agora() > MARGEM_RENOVACAO_MS) return token.valor;
    renovando ??= pedirToken().finally(() => { renovando = null; });
    return renovando;
  }

  async function chamar<T>(operacao: string, metodo: "GET" | "POST" | "DELETE", caminho: string, corpo?: unknown, connect = false): Promise<T> {
    for (let tentativa = 0; ; tentativa++) {
      const valor = await tokenAtual();
      const headers: Record<string, string> = { authorization: `Bearer ${valor}`, accept: "application/json" };
      if (corpo !== undefined) headers["content-type"] = "application/json";
      if (connect) headers["connect-protocol-version"] = "1";
      const r = await f(`${url}${caminho}`, {
        method: metodo, headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
      // Token revogado ou expirado antes da hora: descarta e tenta uma vez com um novo.
      if (r.status === 401 && tentativa === 0) { token = null; continue; }
      if (!r.ok) throw new ErroZitadel(operacao, r.status, await codigoDoErro(r));
      const texto = await r.text();
      return (texto ? JSON.parse(texto) : {}) as T;
    }
  }

  const rpc = <T>(operacao: string, servico: string, metodo: string, corpo: unknown) =>
    chamar<T>(operacao, "POST", `/${servico}/${metodo}`, corpo, true);

  return {
    /** Todo usuário da instância (qualquer organização) cujo login, nome de usuário ou e-mail seja este endereço. */
    async buscarPorEmail(email: string): Promise<UsuarioEncontrado[]> {
      const r = await chamar<{ result?: Array<{ userId?: string; details?: { resourceOwner?: string } }> }>("listar-usuarios", "POST", "/v2/users", {
        query: { limit: 10 },
        queries: [{
          orQuery: {
            queries: [
              { emailQuery: { emailAddress: email, method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE" } },
              { userNameQuery: { userName: email, method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE" } },
              { loginNameQuery: { loginName: email, method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE" } },
            ],
          },
        }],
      });
      return (r.result ?? []).filter((u) => typeof u.userId === "string")
        .map((u) => ({ userId: u.userId!, organizationId: u.details?.resourceOwner ?? "" }));
    },

    /** AddOrganization SEM `admins` (eles ganhariam ORG_OWNER no console). */
    async criarOrganizacao(nome: string): Promise<string> {
      const r = await chamar<{ organizationId?: string }>("criar-organizacao", "POST", "/v2/organizations", { name: nome });
      if (!r.organizationId) throw new ErroZitadel("criar-organizacao", 200, "unknown");
      return r.organizationId;
    },

    async removerOrganizacao(organizationId: string): Promise<void> {
      await chamar("remover-organizacao", "DELETE", `/v2/organizations/${encodeURIComponent(organizationId)}`);
    },

    /**
     * CreateUser humano SEM senha. `email.isVerified: false` liga `NoEmailVerification` no Zitadel (nenhum e-mail de
     * verificação à parte); o e-mail é verificado quando a pessoa usa o código do convite (VerifyInviteCode).
     * Os metadados (aceite dos termos) vão no mesmo comando: ficam gravados junto com o usuário, sem passo extra.
     */
    async criarUsuario(u: NovoUsuario): Promise<string> {
      const partes = u.nomeCompleto.split(/\s+/);
      const primeiro = partes[0]!;
      const resto = partes.slice(1).join(" ");
      const r = await chamar<{ id?: string }>("criar-usuario", "POST", "/v2/users/new", {
        organizationId: u.organizationId,
        username: u.email,
        human: {
          profile: { givenName: primeiro, familyName: resto || primeiro, displayName: u.nomeCompleto, preferredLanguage: "pt" },
          email: { email: u.email, isVerified: false },
        },
        metadata: Object.entries(u.metadata).map(([key, valor]) => ({ key, value: Buffer.from(valor, "utf8").toString("base64") })),
      });
      if (!r.id) throw new ErroZitadel("criar-usuario", 200, "unknown");
      return r.id;
    },

    async concederProjeto(projectId: string, grantedOrganizationId: string, roleKeys: string[]): Promise<void> {
      await rpc("conceder-projeto", "zitadel.project.v2.ProjectService", "CreateProjectGrant", { projectId, grantedOrganizationId, roleKeys });
    },

    async autorizar(userId: string, projectId: string, organizationId: string, roleKeys: string[]): Promise<string> {
      const r = await rpc<{ id?: string }>("autorizar", "zitadel.authorization.v2.AuthorizationService", "CreateAuthorization",
        { userId, projectId, organizationId, roleKeys });
      return r.id ?? "";
    },

    /**
     * CreateInviteCode com `sendCode`: o Zitadel envia o e-mail pelo SMTP dele (Brevo). Sem `urlTemplate`, o link é o da
     * tela de convite do login embutido (/ui/login/user/invite), porque a instância usa LoginV2.Required=false.
     */
    async convidar(userId: string): Promise<void> {
      await chamar("convidar", "POST", `/v2/users/${encodeURIComponent(userId)}/invite_code`, { sendCode: { applicationName: "Esquadro 3D" } });
    },

    /** Usuários de UMA organização (até 200: uma marcenaria tem bem menos). */
    async usuariosDaOrganizacao(organizationId: string): Promise<UsuarioDaOrganizacao[]> {
      type Bruto = { userId?: string; state?: string; human?: { profile?: { displayName?: string; givenName?: string; familyName?: string }; email?: { email?: string; isVerified?: boolean }; passwordChanged?: string } };
      const r = await chamar<{ result?: Bruto[] }>("listar-usuarios-org", "POST", "/v2/users", {
        query: { limit: 200 },
        queries: [{ organizationIdQuery: { organizationId } }],
      });
      return (r.result ?? []).filter((u) => typeof u.userId === "string").map((u) => {
        const p = u.human?.profile;
        return {
          userId: u.userId!,
          estado: (u.state ?? "").replace(/^USER_STATE_/, "") as EstadoUsuario || "UNSPECIFIED",
          nome: p?.displayName || [p?.givenName, p?.familyName].filter(Boolean).join(" "),
          email: u.human?.email?.email ?? "",
          humano: !!u.human,
          aceitou: u.human?.email?.isVerified === true || !!u.human?.passwordChanged,
        };
      });
    },

    /** Autorizações do projeto concedidas NESTA organização. */
    async autorizacoesDaOrganizacao(projectId: string, organizationId: string): Promise<Autorizacao[]> {
      type Bruta = { id?: string; user?: { id?: string }; roles?: Array<{ key?: string }>; state?: string };
      const r = await rpc<{ authorizations?: Bruta[] }>("listar-autorizacoes", "zitadel.authorization.v2.AuthorizationService", "ListAuthorizations", {
        pagination: { limit: 200 },
        filters: [{ projectId: { id: projectId } }, { organizationId: { id: organizationId } }],
      });
      return (r.authorizations ?? []).filter((a) => typeof a.id === "string" && typeof a.user?.id === "string").map((a) => ({
        id: a.id!, userId: a.user!.id!,
        papeis: (a.roles ?? []).map((x) => x.key).filter((k): k is string => typeof k === "string"),
        ativa: a.state !== "STATE_INACTIVE",
      }));
    },

    /** UpdateAuthorization substitui a lista inteira de papéis. */
    async atualizarAutorizacao(id: string, roleKeys: string[]): Promise<void> {
      await rpc("atualizar-autorizacao", "zitadel.authorization.v2.AuthorizationService", "UpdateAuthorization", { id, roleKeys });
    },

    async removerAutorizacao(id: string): Promise<void> {
      await rpc("remover-autorizacao", "zitadel.authorization.v2.AuthorizationService", "DeleteAuthorization", { id });
    },

    async removerUsuario(userId: string): Promise<void> {
      await chamar("remover-usuario", "DELETE", `/v2/users/${encodeURIComponent(userId)}`);
    },

    /** Só para /readyz e testes: obtém (ou reaproveita) o token. */
    token: tokenAtual,
  };
}

export type ClienteZitadel = ReturnType<typeof criarClienteZitadel>;

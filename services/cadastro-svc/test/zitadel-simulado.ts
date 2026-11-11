// Zitadel simulado: servidor HTTP local que imita as rotas usadas pelo cadastro-svc (formatos dos .proto da v4.20.0),
// valida a asserção JWT profile com a chave pública e registra cada chamada para os testes conferirem ordem e corpos.
// As mensagens de erro ecoam o e-mail de propósito (como o Zitadel real pode fazer): o serviço não pode logá-las.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { KeyObject } from "node:crypto";
import { jwtVerify } from "jose";

export type Operacao = "token" | "buscar" | "organizacao" | "remover" | "usuario" | "concessao" | "autorizacao" | "convite";

export interface Chamada { operacao: Operacao; metodo: string; caminho: string; corpo: any; headers: IncomingMessage["headers"] }

export interface Usuario { id: string; org: string; username: string; email: string; inicializado: boolean }

interface Falha { status: number; codigo: string; vezes: number }

const GRPC: Record<string, number> = { invalid_argument: 3, not_found: 5, already_exists: 6, permission_denied: 7, failed_precondition: 9, internal: 13, unavailable: 14, unauthenticated: 16 };

export class ZitadelSimulado {
  url = "";
  chamadas: Chamada[] = [];
  usuarios: Usuario[] = [];
  orgs = new Map<string, string>();
  concessoes: Array<{ projectId: string; org: string; roleKeys: string[] }> = [];
  autorizacoes: Array<{ userId: string; projectId: string; org: string; roleKeys: string[] }> = [];
  convites: string[] = [];
  /** Segundos de validade dos tokens emitidos. */
  expiraEm = 3600;
  /** Atraso artificial por operação (para forçar corridas). */
  atrasos: Partial<Record<Operacao, number>> = {};
  /** A busca não enxerga usuários (projeção atrasada do Zitadel). */
  buscaCega = false;
  /** Força o id devolvido pela próxima AddOrganization. */
  forcarIdOrg: string | null = null;
  /** Relógio usado para validar a asserção (o mesmo relógio falso do serviço). */
  agora: () => number = Date.now;
  private falhas = new Map<Operacao, Falha>();
  private tokens = new Set<string>();
  private seq = 0;
  private servidor!: Server;

  constructor(private readonly chavePublica: KeyObject, private readonly userIdMaquina: string, private readonly keyId: string) {}

  /** A próxima (ou as próximas `vezes`) chamada(s) da operação falha(m) com o status e o código gRPC dados. */
  falhar(op: Operacao, status = 500, codigo = "internal", vezes = 1) { this.falhas.set(op, { status, codigo, vezes }); }
  revogarTokens() { this.tokens.clear(); }
  ops() { return this.chamadas.map((c) => c.operacao); }
  limpar() {
    this.chamadas = []; this.usuarios = []; this.orgs.clear(); this.concessoes = []; this.autorizacoes = []; this.convites = [];
    this.falhas.clear(); this.atrasos = {}; this.buscaCega = false; this.expiraEm = 3600; this.forcarIdOrg = null;
  }

  async iniciar() {
    this.servidor = createServer((req, res) => void this.atender(req, res).catch(() => { res.statusCode = 500; res.end(); }));
    await new Promise<void>((r) => this.servidor.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.servidor.address() as AddressInfo).port}`;
  }
  parar() { return new Promise<void>((r) => this.servidor.close(() => r())); }

  private async atender(req: IncomingMessage, res: import("node:http").ServerResponse) {
    const pedacos: Buffer[] = [];
    for await (const p of req) pedacos.push(p as Buffer);
    const texto = Buffer.concat(pedacos).toString("utf8");
    const caminho = req.url ?? "";
    const metodo = req.method ?? "";
    const connect = caminho.startsWith("/zitadel.");
    const json = (status: number, corpo: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(corpo)); };
    const erro = (status: number, codigo: string, mensagem: string) =>
      json(status, connect ? { code: codigo, message: mensagem } : { code: GRPC[codigo] ?? 2, message: mensagem, details: [] });

    const op = this.operacao(metodo, caminho);
    if (!op) return erro(404, "not_found", "rota desconhecida");
    let corpo: any = null;
    if (op === "token") corpo = Object.fromEntries(new URLSearchParams(texto));
    else if (texto) corpo = JSON.parse(texto);
    this.chamadas.push({ operacao: op, metodo, caminho, corpo, headers: req.headers });
    const atraso = this.atrasos[op];
    if (atraso) await new Promise((r) => setTimeout(r, atraso));

    const falha = this.falhas.get(op);
    if (falha) {
      if (--falha.vezes <= 0) this.falhas.delete(op);
      return erro(falha.status, falha.codigo, `falha simulada para ${JSON.stringify(corpo)}`);
    }

    if (op === "token") {
      if (corpo.grant_type !== "urn:ietf:params:oauth:grant-type:jwt-bearer") return json(400, { error: "unsupported_grant_type" });
      if (corpo.scope !== "openid urn:zitadel:iam:org:project:id:zitadel:aud") return json(400, { error: "invalid_scope" });
      try {
        const { payload, protectedHeader } = await jwtVerify(corpo.assertion, this.chavePublica, { audience: this.url, issuer: this.userIdMaquina, subject: this.userIdMaquina, currentDate: new Date(this.agora()) });
        if (protectedHeader.kid !== this.keyId || protectedHeader.alg !== "RS256" || !payload.exp) throw new Error("kid");
      } catch { return json(400, { error: "invalid_grant" }); }
      const t = `tok-${++this.seq}`;
      this.tokens.add(t);
      return json(200, { access_token: t, token_type: "Bearer", expires_in: this.expiraEm });
    }

    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ") || !this.tokens.has(auth.slice(7))) return erro(401, "unauthenticated", "token inválido");
    if (connect && req.headers["connect-protocol-version"] !== "1") return erro(415, "invalid_argument", "connect-protocol-version ausente");

    const id = () => `3000${String(++this.seq).padStart(14, "0")}`;
    switch (op) {
      case "buscar": {
        const alvo = JSON.stringify(corpo).toLowerCase();
        const achados = this.buscaCega ? [] : this.usuarios.filter((u) => alvo.includes(`"${u.email.toLowerCase()}"`));
        return json(200, { details: { totalResult: String(achados.length) }, result: achados.map((u) => ({ userId: u.id, username: u.username, details: { resourceOwner: u.org } })) });
      }
      case "organizacao": {
        if (!corpo?.name) return erro(400, "invalid_argument", "nome");
        if ([...this.orgs.values()].includes(corpo.name)) return erro(409, "already_exists", "Errors.Org.AlreadyExists");
        const o = this.forcarIdOrg ?? id(); this.forcarIdOrg = null; this.orgs.set(o, corpo.name);
        return json(201, { organizationId: o, createdAdmins: [] });
      }
      case "remover": {
        const o = decodeURIComponent(caminho.split("/")[3]!);
        if (!this.orgs.delete(o)) return erro(404, "not_found", "org");
        this.usuarios = this.usuarios.filter((u) => u.org !== o);
        this.concessoes = this.concessoes.filter((c) => c.org !== o);
        this.autorizacoes = this.autorizacoes.filter((a) => a.org !== o);
        return json(200, { deletionDate: new Date().toISOString() });
      }
      case "usuario": {
        if (!this.orgs.has(corpo.organizationId)) return erro(400, "failed_precondition", "org");
        if (this.usuarios.some((u) => u.username.toLowerCase() === String(corpo.username).toLowerCase())) {
          return erro(409, "already_exists", `User ${corpo.username} already exists`);
        }
        const u: Usuario = { id: id(), org: corpo.organizationId, username: corpo.username, email: corpo.human.email.email, inicializado: false };
        this.usuarios.push(u);
        return json(201, { id: u.id, creationDate: new Date().toISOString() });
      }
      case "concessao":
        this.concessoes.push({ projectId: corpo.projectId, org: corpo.grantedOrganizationId, roleKeys: corpo.roleKeys });
        return json(200, { creationDate: new Date().toISOString() });
      case "autorizacao": {
        const a = id();
        this.autorizacoes.push({ userId: corpo.userId, projectId: corpo.projectId, org: corpo.organizationId, roleKeys: corpo.roleKeys });
        return json(200, { id: a, creationDate: new Date().toISOString() });
      }
      case "convite": {
        const uid = decodeURIComponent(caminho.split("/")[3]!);
        const u = this.usuarios.find((x) => x.id === uid);
        if (!u) return erro(400, "failed_precondition", "Errors.User.NotFound");
        if (u.inicializado) return erro(400, "failed_precondition", "Errors.User.AlreadyInitialised");
        this.convites.push(uid);
        return json(200, { details: { sequence: "1" } });
      }
    }
  }

  private operacao(metodo: string, caminho: string): Operacao | null {
    if (metodo === "POST" && caminho === "/oauth/v2/token") return "token";
    if (metodo === "POST" && caminho === "/v2/users") return "buscar";
    if (metodo === "POST" && caminho === "/v2/organizations") return "organizacao";
    if (metodo === "DELETE" && /^\/v2\/organizations\/[^/]+$/.test(caminho)) return "remover";
    if (metodo === "POST" && caminho === "/v2/users/new") return "usuario";
    if (metodo === "POST" && caminho === "/zitadel.project.v2.ProjectService/CreateProjectGrant") return "concessao";
    if (metodo === "POST" && caminho === "/zitadel.authorization.v2.AuthorizationService/CreateAuthorization") return "autorizacao";
    if (metodo === "POST" && /^\/v2\/users\/[^/]+\/invite_code$/.test(caminho)) return "convite";
    return null;
  }
}

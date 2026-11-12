// Integração REAL (ADR-0020 §Confirmação): Zitadel v4.20.0 + Postgres + Mailpit em Testcontainers. Cobre o autocadastro
// (F3.4c) e a equipe (F3.4d: ListAuthorizations, UpdateAuthorization, DeleteAuthorization, DeleteUser).
// Só roda com ZITADEL_INTEGRACAO=1:  ZITADEL_INTEGRACAO=1 pnpm --filter cadastro-svc test:integracao
//
// Prepara a instância como o dono da VPS prepara a produção (docs/14-roadmap: passo a passo da F3.4c):
//   projeto "Esquadro" com os 4 papéis na organização dona; usuário de máquina "esquadro-cadastro" com chave JSON;
//   papel de instância IAM_ORG_MANAGER. O Turnstile continua simulado (nunca chamamos a Cloudflare em teste).
import { mkdtempSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GenericContainer, Network, Wait, type StartedNetwork, type StartedTestContainer } from "testcontainers";
import type { FastifyInstance } from "fastify";
import { MENSAGEM_ACEITO, criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarClienteZitadel } from "../src/adapters/out/zitadel";
import { criarVerificadorTurnstile } from "../src/adapters/out/turnstile";
import { METADADOS_ACEITE, criarSagaCadastro } from "../src/application/cadastro";
import { limitesDoCadastro, limitesDosConvites } from "../src/application/limites";
import { criarEquipe } from "../src/application/equipe";
import { criarTravaPorChave } from "../src/application/trava";

const LIGADO = process.env.ZITADEL_INTEGRACAO === "1";
const IMAGEM_ZITADEL = "ghcr.io/zitadel/zitadel:v4.20.0";
const IMAGEM_POSTGRES = "postgres:17-alpine";
const IMAGEM_MAILPIT = "axllent/mailpit:v1.29.1";
const MASTERKEY = "MasterkeyDeTesteCom32Caracteres!";   // só de teste: 32 caracteres
const HOST = "marcenaria.bronks.ia.br";
const VERSAO = "2026-11-11";
const PAPEIS = ["dono", "projetista", "producao", "leitura"];

const portaLivre = () => new Promise<number>((ok, falha) => {
  const s = createServer();
  s.once("error", falha);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function ate<T>(fn: () => Promise<T | null | undefined | false>, ms = 60_000, passo = 1_000): Promise<T> {
  const limite = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() > limite) throw new Error("tempo esgotado esperando condição");
    await esperar(passo);
  }
}

describe.skipIf(!LIGADO)("cadastro contra Zitadel v4.20.0 real", () => {
  let rede: StartedNetwork;
  let banco: StartedTestContainer, correio: StartedTestContainer, idp: StartedTestContainer;
  let pastaPat: string;
  let url: string, urlCorreio: string, pat: string;
  let orgDona: string, projetoId: string, chaveJson: string;
  let app: FastifyInstance;

  /** Chamada administrativa com o PAT do IAM_OWNER (só a preparação e as conferências usam). */
  async function admin<T = any>(metodo: string, caminho: string, corpo?: unknown, org?: string): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${pat}`, "content-type": "application/json", accept: "application/json" };
    if (org) headers["x-zitadel-orgid"] = org;
    if (caminho.startsWith("/zitadel.")) headers["connect-protocol-version"] = "1";
    const r = await fetch(`${url}${caminho}`, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
    const texto = await r.text();
    if (!r.ok) throw new Error(`${metodo} ${caminho}: HTTP ${r.status} ${texto}`);
    return (texto ? JSON.parse(texto) : {}) as T;
  }

  function montar(projeto: string, logs: string[] = []) {
    const config = lerConfig({
      LOG_LEVEL: "info", ZITADEL_URL: url, ZITADEL_PROJETO_ID: projeto, ZITADEL_ORG_DONA_ID: orgDona, ZITADEL_CHAVE: chaveJson,
      TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_HOSTNAME: HOST, VERSAO_TERMOS: VERSAO,
    });
    const c = config.cadastro;
    if (!c) throw new Error(`configuração incompleta: ${config.faltando.join(", ")}`);
    const zitadel = criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave });
    return criarApp({
      config,
      saga: criarSagaCadastro({ zitadel, projetoId: c.projetoId, orgDonaId: c.orgDonaId, trava: criarTravaPorChave() }),
      turnstile: criarVerificadorTurnstile({
        secret: c.turnstileSecret, hostname: c.turnstileHostname,
        fetch: async () => Response.json({ success: true, hostname: HOST, action: "cadastro" }),
      }),
      limites: limitesDoCadastro(Date.now),
      pronto: async () => { await zitadel.token(); return true; },
      atraso: { minimoMs: 0, variacaoMs: 0 },
      destinoLog: { write: (l) => { logs.push(l); } },
    });
  }

  const cadastrar = (a: FastifyInstance, email: string, empresa = "Marcenaria Integração") => a.inject({
    method: "POST", url: "/v1/cadastro", headers: { "x-cliente-ip": "203.0.113.10" },
    payload: { empresa, nome: "Joana da Silva", email, aceite: { termos: true, privacidade: true, versao: VERSAO }, turnstile: "token-de-teste" },
  });

  const usuariosComEmail = async (email: string) =>
    (await admin<{ result?: Array<{ userId: string; details: { resourceOwner: string } }> }>("POST", "/v2/users", {
      queries: [{ emailQuery: { emailAddress: email, method: "TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE" } }],
    })).result ?? [];

  beforeAll(async () => {
    rede = await new Network().start();
    banco = await new GenericContainer(IMAGEM_POSTGRES).withNetwork(rede).withNetworkAliases("db")
      .withEnvironment({ POSTGRES_PASSWORD: "postgres" })
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2)).start();
    correio = await new GenericContainer(IMAGEM_MAILPIT).withNetwork(rede).withNetworkAliases("mail")
      .withExposedPorts(8025).withWaitStrategy(Wait.forHttp("/livez", 8025)).start();
    urlCorreio = `http://${correio.getHost()}:${correio.getMappedPort(8025)}`;

    // O Zitadel confere o Host contra ExternalDomain:ExternalPort, e o `iss` dos tokens leva a porta: a porta do host
    // precisa ser a mesma do ExternalPort (mapeamento fixo).
    const porta = await portaLivre();
    url = `http://localhost:${porta}`;
    pastaPat = mkdtempSync(join(tmpdir(), "zitadel-pat-"));
    chmodSync(pastaPat, 0o777);
    idp = await new GenericContainer(IMAGEM_ZITADEL).withNetwork(rede)
      .withCommand(["start-from-init", "--masterkey", MASTERKEY, "--tlsMode", "disabled"])
      .withEnvironment({
        ZITADEL_DATABASE_POSTGRES_HOST: "db", ZITADEL_DATABASE_POSTGRES_PORT: "5432", ZITADEL_DATABASE_POSTGRES_DATABASE: "zitadel",
        ZITADEL_DATABASE_POSTGRES_USER_USERNAME: "zitadel", ZITADEL_DATABASE_POSTGRES_USER_PASSWORD: "zitadel", ZITADEL_DATABASE_POSTGRES_USER_SSL_MODE: "disable",
        ZITADEL_DATABASE_POSTGRES_ADMIN_USERNAME: "postgres", ZITADEL_DATABASE_POSTGRES_ADMIN_PASSWORD: "postgres", ZITADEL_DATABASE_POSTGRES_ADMIN_SSL_MODE: "disable",
        ZITADEL_EXTERNALDOMAIN: "localhost", ZITADEL_EXTERNALPORT: String(porta), ZITADEL_EXTERNALSECURE: "false",
        ZITADEL_FIRSTINSTANCE_ORG_NAME: "Esquadro",
        ZITADEL_FIRSTINSTANCE_ORG_MACHINE_MACHINE_USERNAME: "iam-admin-teste",
        ZITADEL_FIRSTINSTANCE_ORG_MACHINE_MACHINE_NAME: "IAM admin de teste",
        ZITADEL_FIRSTINSTANCE_ORG_MACHINE_PAT_EXPIRATIONDATE: "2099-01-01T00:00:00Z",
        ZITADEL_FIRSTINSTANCE_PATPATH: "/pat/admin.pat",
        // Como na produção: login embutido (v1) e e-mail pelo SMTP da instância (aqui, o Mailpit).
        ZITADEL_DEFAULTINSTANCE_FEATURES_LOGINV2_REQUIRED: "false",
        ZITADEL_DEFAULTINSTANCE_SMTPCONFIGURATION_SMTP_HOST: "mail:1025",
        ZITADEL_DEFAULTINSTANCE_SMTPCONFIGURATION_TLS: "false",
        ZITADEL_DEFAULTINSTANCE_SMTPCONFIGURATION_FROM: "nao-responda@bronks.ia.br",
        ZITADEL_DEFAULTINSTANCE_SMTPCONFIGURATION_FROMNAME: "Esquadro 3D",
      })
      .withUser("0")   // grava o PAT na pasta montada do host (só no teste)
      .withBindMounts([{ source: pastaPat, target: "/pat", mode: "rw" }])
      .withExposedPorts({ container: 8080, host: porta })
      .withWaitStrategy(Wait.forHttp("/debug/ready", 8080).forStatusCode(200))
      .withStartupTimeout(420_000)
      .start();
    pat = readFileSync(join(pastaPat, "admin.pat"), "utf8").trim();

    // Organização dona, projeto Esquadro e papéis.
    // /debug/ready responde antes do gateway REST v1 conseguir falar com o gRPC interno: espera a API de verdade.
    orgDona = await ate(async () => (await admin<{ org: { id: string } }>("GET", "/management/v1/orgs/me")).org.id, 120_000);
    projetoId = (await admin<{ id: string }>("POST", "/management/v1/projects", { name: "Esquadro", projectRoleAssertion: true }, orgDona)).id;
    await admin("POST", `/management/v1/projects/${projetoId}/roles/_bulk`, { roles: PAPEIS.map((key) => ({ key, displayName: key })) }, orgDona);

    // Usuário de máquina do cadastro-svc, chave JSON e papel de instância IAM_ORG_MANAGER (o mesmo da produção).
    const maquina = await admin<{ userId: string }>("POST", "/management/v1/users/machine", { userName: "esquadro-cadastro", name: "Esquadro cadastro-svc" }, orgDona);
    const chave = await admin<{ keyDetails: string }>("POST", `/management/v1/users/${maquina.userId}/keys`, { type: "KEY_TYPE_JSON", expirationDate: "2099-01-01T00:00:00Z" }, orgDona);
    chaveJson = Buffer.from(chave.keyDetails, "base64").toString("utf8");
    await admin("POST", "/admin/v1/members", { userId: maquina.userId, roles: ["IAM_ORG_MANAGER"] });

    app = montar(projetoId);
    await app.ready();
  }, 600_000);

  afterAll(async () => {
    await app?.close();
    await idp?.stop(); await correio?.stop(); await banco?.stop(); await rede?.stop();
    if (pastaPat) rmSync(pastaPat, { recursive: true, force: true });
  });

  it("/readyz obtém token com a chave JWT (IAM_ORG_MANAGER)", async () => {
    const r = await app.inject({ url: "/readyz" });
    expect(r.statusCode, r.body).toBe(200);
  });

  it("cria organização, concessão do projeto e dono; o convite chega com o link de definição de senha", async () => {
    const email = "joana.integracao@exemplo.com";
    const r = await cadastrar(app, email);
    expect(r.statusCode, r.body).toBe(202);
    expect(r.json()).toEqual({ mensagem: MENSAGEM_ACEITO });

    const [u] = await ate(async () => { const l = await usuariosComEmail(email); return l.length ? l : null; });
    const orgNova = u!.details.resourceOwner;
    expect(orgNova).not.toBe(orgDona);

    // Concessão do projeto Esquadro para a organização nova, com os 4 papéis.
    const concedidos = await ate(async () => {
      const g = await admin<{ result?: Array<{ projectId: string; grantedRoleKeys?: string[] }> }>("POST", "/management/v1/granted_projects/_search", {}, orgNova);
      return g.result?.find((x) => x.projectId === projetoId) ?? null;
    });
    expect([...(concedidos.grantedRoleKeys ?? [])].sort()).toEqual([...PAPEIS].sort());

    // Autorização dono do usuário, na organização nova.
    const autorizacao = await ate(async () => {
      const a = await admin<{ result?: Array<{ projectId: string; roleKeys: string[]; orgId: string }> }>("POST", "/management/v1/users/grants/_search",
        { queries: [{ userIdQuery: { userId: u!.userId } }] }, orgNova);
      return a.result?.find((x) => x.projectId === projetoId) ?? null;
    });
    expect(autorizacao.roleKeys).toEqual(["dono"]);

    // Aceite dos termos gravado como metadado do usuário.
    const meta = await admin<{ metadata?: Array<{ key: string; value: string }> }>("POST", `/v2/users/${u!.userId}/metadata/search`, {});
    const lidos = Object.fromEntries((meta.metadata ?? []).map((x) => [x.key, Buffer.from(x.value, "base64").toString()]));
    expect(lidos[METADADOS_ACEITE.versao]).toBe(VERSAO);
    expect(lidos[METADADOS_ACEITE.ip]).toBe("203.0.113.10");
    expect(Date.parse(lidos[METADADOS_ACEITE.instante]!)).toBeGreaterThan(0);

    // E-mail de convite no Mailpit, com o link da tela de convite do login embutido (definição de senha).
    const msg = await ate(async () => {
      const l = await (await fetch(`${urlCorreio}/api/v1/messages`)).json() as { messages: Array<{ ID: string; To: Array<{ Address: string }> }> };
      return l.messages.find((x) => x.To.some((t) => t.Address === email)) ?? null;
    }, 90_000, 2_000);
    const corpo = await (await fetch(`${urlCorreio}/api/v1/message/${msg.ID}`)).json() as { HTML: string; Text: string; From: { Address: string } };
    expect(corpo.From.Address).toBe("nao-responda@bronks.ia.br");
    const texto = `${corpo.HTML}\n${corpo.Text}`.replace(/&amp;/g, "&");
    expect(texto).toMatch(new RegExp(`${url.replace(/[.:/]/g, "\\$&")}/ui/login/user/invite\\?[^"\\s]*code=[A-Za-z0-9]+`));
    expect(texto).toContain(`userID=${u!.userId}`);

    // Um e-mail só: `isVerified: false` não dispara a verificação de e-mail à parte (o convite verifica).
    await esperar(5_000);
    const todas = await (await fetch(`${urlCorreio}/api/v1/messages`)).json() as { messages: Array<{ To: Array<{ Address: string }> }> };
    expect(todas.messages.filter((x) => x.To.some((t) => t.Address === email))).toHaveLength(1);
  });

  it("o mesmo e-mail de novo: mesma resposta e nenhuma organização nova", async () => {
    const email = "repetido.integracao@exemplo.com";
    const primeira = await cadastrar(app, email, "Marcenaria Repetida");
    await ate(async () => (await usuariosComEmail(email)).length === 1);
    const segunda = await cadastrar(app, email.toUpperCase(), "Marcenaria Repetida");
    expect(segunda.statusCode).toBe(primeira.statusCode);
    expect(segunda.body).toBe(primeira.body);
    await esperar(2_000);
    expect(await usuariosComEmail(email)).toHaveLength(1);
  });

  it("passo do meio falhando (projeto inexistente na concessão): a organização é removida e nada sobra", async () => {
    const logs: string[] = [];
    const quebrado = montar("999999999999999999", logs);
    await quebrado.ready();
    const email = "falha.integracao@exemplo.com";
    const r = await quebrado.inject({
      method: "POST", url: "/v1/cadastro", headers: { "x-cliente-ip": "203.0.113.11" },
      payload: { empresa: "Marcenaria Falha", nome: "Paulo", email, aceite: { termos: true, privacidade: true, versao: VERSAO }, turnstile: "t" },
    });
    expect(r.statusCode, r.body).toBe(503);
    const tudo = logs.join("\n");
    expect(tudo).toMatch(/"passo":"concessao"/);
    expect(tudo).toContain("cadastro.compensacao: organização removida");
    expect(tudo).not.toContain(email);
    await ate(async () => (await usuariosComEmail(email)).length === 0, 30_000);
    const orgs = await admin<{ result?: Array<{ name: string; state?: string }> }>("POST", "/v2/organizations/_search", {});
    expect((orgs.result ?? []).filter((o) => o.name.startsWith("Marcenaria Falha") && o.state !== "ORGANIZATION_STATE_REMOVED")).toHaveLength(0);
    await quebrado.close();
  });

  it("equipe (F3.4d): lista, convida, muda papel, protege o último dono, reenvia e remove", async () => {
    const emailDono = "dona.equipe@exemplo.com";
    expect((await cadastrar(app, emailDono, "Marcenaria Equipe")).statusCode).toBe(202);
    const [dono] = await ate(async () => { const l = await usuariosComEmail(emailDono); return l.length ? l : null; });
    const org = dono!.details.resourceOwner;
    // A dona define a senha (como faria pelo convite): passa de pendente para ativa.
    await admin("POST", `/v2/users/${dono!.userId}/password`, { newPassword: { password: "Senha-de-teste-123!", changeRequired: false } });

    const logs: string[] = [];
    const config = lerConfig({
      LOG_LEVEL: "info", ZITADEL_URL: url, ZITADEL_PROJETO_ID: projetoId, ZITADEL_ORG_DONA_ID: orgDona, ZITADEL_CHAVE: chaveJson,
      TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_HOSTNAME: HOST, VERSAO_TERMOS: VERSAO,
    });
    const c = config.cadastro!;
    const zitadel = criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave });
    const eq = criarApp({
      config, saga: null, turnstile: null, limites: limitesDoCadastro(Date.now),
      equipe: criarEquipe({ zitadel, projetoId, orgDonaId: orgDona, trava: criarTravaPorChave(), limites: limitesDosConvites(Date.now) }),
      autenticar: async () => ({ tenant: "t", sujeito: dono!.userId, papeis: ["dono"], organizacao: org }),
      destinoLog: { write: (l) => { logs.push(l); } },
    });
    await eq.ready();
    const pedir = (method: "GET" | "POST" | "PUT" | "DELETE", u: string, payload?: object) =>
      eq.inject({ method, url: u, payload, headers: { authorization: "Bearer x" } });

    try {
      const lista = await ate(async () => {
        const r = await pedir("GET", "/v1/equipe");
        const ms = r.json().membros as Array<{ id: string; situacao: string; papeis: string[]; voce: boolean }>;
        return ms?.length === 1 && ms[0]!.situacao === "ativo" ? ms : null;
      }, 30_000);
      expect(lista[0]).toMatchObject({ id: dono!.userId, papeis: ["dono"], voce: true });

      const emailNovo = "convidado.equipe@exemplo.com";
      const conv = await pedir("POST", "/v1/equipe/convites", { nome: "Rafael Convidado", email: emailNovo, papeis: ["projetista"] });
      expect(conv.statusCode, conv.body).toBe(201);
      expect(conv.json().convite).toBe("enviado");
      const idNovo = conv.json().membro.id as string;
      const membros = (await pedir("GET", "/v1/equipe")).json().membros as Array<{ id: string; situacao: string }>;
      expect(membros.find((m) => m.id === idNovo)?.situacao).toBe("pendente");
      await ate(async () => {
        const l = await (await fetch(`${urlCorreio}/api/v1/messages`)).json() as { messages: Array<{ To: Array<{ Address: string }> }> };
        return l.messages.some((x) => x.To.some((t) => t.Address === emailNovo));
      }, 90_000, 2_000);

      // E-mail já usado (a própria dona) → 409
      expect((await pedir("POST", "/v1/equipe/convites", { nome: "Outra", email: emailDono, papeis: ["leitura"] })).json().codigo).toBe("EQUIPE_EMAIL_EM_USO");

      const alt = await pedir("PUT", `/v1/equipe/${idNovo}/papeis`, { papeis: ["producao", "leitura"] });
      expect(alt.statusCode, alt.body).toBe(200);
      const grants = await admin<{ result?: Array<{ projectId: string; roleKeys: string[] }> }>("POST", "/management/v1/users/grants/_search",
        { queries: [{ userIdQuery: { userId: idNovo } }] }, org);
      expect([...grants.result!.find((g) => g.projectId === projetoId)!.roleKeys].sort()).toEqual(["leitura", "producao"]);

      // Z23: a única dona ativa não sai nem é rebaixada (o convidado com papel dono pendente não conta)
      expect((await pedir("PUT", `/v1/equipe/${idNovo}/papeis`, { papeis: ["dono"] })).statusCode).toBe(200);
      expect((await pedir("PUT", `/v1/equipe/${dono!.userId}/papeis`, { papeis: ["projetista"] })).json().codigo).toBe("EQUIPE_ULTIMO_DONO");
      expect((await pedir("DELETE", `/v1/equipe/${dono!.userId}`)).json().codigo).toBe("EQUIPE_ULTIMO_DONO");

      expect((await pedir("POST", `/v1/equipe/${idNovo}/convite`)).statusCode).toBe(202);
      expect((await pedir("POST", `/v1/equipe/${dono!.userId}/convite`)).json().codigo).toBe("EQUIPE_JA_ATIVO");

      // Isolamento: um id da organização dona (o usuário de máquina) é invisível → 404
      const maquina = JSON.parse(chaveJson).userId as string;
      expect((await pedir("DELETE", `/v1/equipe/${maquina}`)).statusCode).toBe(404);

      const rem = await pedir("DELETE", `/v1/equipe/${idNovo}`);
      expect(rem.statusCode, rem.body).toBe(204);
      await ate(async () => (await usuariosComEmail(emailNovo)).length === 0, 30_000);
      expect(((await pedir("GET", "/v1/equipe")).json().membros as unknown[]).length).toBe(1);
      expect(logs.join("\n")).not.toContain(emailNovo);
    } finally { await eq.close(); }
  });
});

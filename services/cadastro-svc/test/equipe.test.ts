// SPEC-007 R23–R23d, T-SPEC-007-09/10/13–16 e Z23–Z25 — equipe com Zitadel simulado.
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { TokenInvalido, type Autenticador, type Identidade } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarClienteZitadel } from "../src/adapters/out/zitadel";
import { METADADOS_CONVITE, criarEquipe } from "../src/application/equipe";
import { criarLimitador, limitesDoCadastro, limitesDosConvites, DIA_MS } from "../src/application/limites";
import { criarTravaPorChave } from "../src/application/trava";
import { ZitadelSimulado, type Usuario } from "./zitadel-simulado";
import { ProjetoSvcIndisponivel, criarLeitorDeLimite, type LerLimiteUsuarios } from "../src/adapters/out/projeto-svc";

const PROJETO = "398864433880760367";
const ORG_DONA = "398856000000000001";
const USER_MAQUINA = "398870000000000099";
const KEY_ID = "398870000000000100";
const ORG_A = "100000000000000001";
const ORG_B = "200000000000000001";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const CHAVE_JSON = JSON.stringify({ type: "serviceaccount", keyId: KEY_ID, key: privateKey.export({ type: "pkcs1", format: "pem" }), userId: USER_MAQUINA });

const zitadel = new ZitadelSimulado(publicKey, USER_MAQUINA, KEY_ID);
let logs: string[] = [];
let relogio = 1_800_000_000_000;

/** Tokens de teste → identidade (o adaptador OIDC real é testado no pacote @esquadro/identidade). */
const tokens = new Map<string, Identidade>();
const autenticar: Autenticador = async (cab) => {
  if (!cab) return null;
  const t = cab.replace(/^Bearer /, "");
  if (t === "quebrado") throw new TokenInvalido("ERR_JWS_INVALID");
  return tokens.get(t) ?? null;
};
const id = (sujeito: string, organizacao: string, papeis: Identidade["papeis"]): Identidade => ({ tenant: `t-${organizacao}`, sujeito, papeis, organizacao });

function usuario(uid: string, org: string, email: string, nome: string, papeis: string[] | null, extra: Partial<Usuario> = {}) {
  zitadel.usuarios.push({ id: uid, org, username: email, email, nome, inicializado: true, ...extra });
  if (papeis) zitadel.autorizacoes.push({ id: `9${uid}`, userId: uid, projectId: PROJETO, org, roleKeys: papeis });
}

/** Empresa A: Ana (dono, ativa), Beto (projetista, ativo), Caio (leitura, pendente); um usuário sem autorização e um de máquina.
 *  Empresa B: Bia (dona). Organização dona: Bronks (dono) e o administrador do Zitadel (sem autorização). */
function semear() {
  zitadel.orgs.set(ORG_A, "Marcenaria A · abc123");
  zitadel.orgs.set(ORG_B, "Marcenaria B · def456");
  zitadel.orgs.set(ORG_DONA, "Esquadro");
  usuario("1001", ORG_A, "ana@a.com.br", "Ana Lima", ["dono"]);
  usuario("1002", ORG_A, "beto@a.com.br", "Beto Reis", ["projetista"]);
  usuario("1003", ORG_A, "caio@a.com.br", "Caio Melo", ["leitura"], { inicializado: false });
  usuario("1004", ORG_A, "sem-acesso@a.com.br", "Sem Acesso", null);
  usuario("1005", ORG_A, "robo", "Robô", ["dono"], { maquina: true });
  usuario("2001", ORG_B, "bia@b.com.br", "Bia Souza", ["dono"]);
  usuario("3001", ORG_DONA, "bronks@esquadro.app", "Bronks", ["dono"]);
  usuario("3002", ORG_DONA, "admin@esquadro.app", "Admin Zitadel", null);
  tokens.clear();
  tokens.set("ana", id("1001", ORG_A, ["dono"]));
  tokens.set("beto", id("1002", ORG_A, ["projetista"]));
  tokens.set("bia", id("2001", ORG_B, ["dono"]));
  tokens.set("bronks", id("3001", ORG_DONA, ["dono"]));
}

async function montar(opcoes: { semEquipe?: boolean; limites?: ReturnType<typeof criarLimitador>; limiteUsuarios?: LerLimiteUsuarios } = {}): Promise<FastifyInstance> {
  const config = lerConfig({
    ZITADEL_URL: zitadel.url, ZITADEL_PROJETO_ID: PROJETO, ZITADEL_ORG_DONA_ID: ORG_DONA, ZITADEL_CHAVE: CHAVE_JSON,
    TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_HOSTNAME: "marcenaria.bronks.ia.br", VERSAO_TERMOS: "2026-11-11",
  });
  const c = config.cadastro!;
  const cliente = criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave, agora: () => relogio });
  const app = criarApp({
    config, saga: null, turnstile: null, limites: limitesDoCadastro(() => relogio),
    equipe: opcoes.semEquipe ? null : criarEquipe({
      zitadel: cliente, projetoId: PROJETO, orgDonaId: ORG_DONA, trava: criarTravaPorChave(),
      limites: opcoes.limites ?? limitesDosConvites(() => relogio),
      limiteUsuarios: opcoes.limiteUsuarios ?? null,
      agora: () => new Date(relogio), dormir: async (ms) => { relogio += ms; },
    }),
    autenticar,
    destinoLog: { write: (l) => { logs.push(l); } },
  });
  await app.ready();
  return app;
}

let app: FastifyInstance;
const pedir = (metodo: "GET" | "POST" | "PUT" | "DELETE", url: string, token: string | null, payload?: object) =>
  app.inject({ method: metodo, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
const membros = async (token = "ana") => (await pedir("GET", "/v1/equipe", token)).json().membros as Array<{ id: string; papeis: string[]; situacao: string; voce: boolean; nome: string; email: string }>;
const donosAtivos = (org: string) => {
  const ativos = new Set(zitadel.usuarios.filter((u) => u.org === org && u.inicializado && !u.maquina).map((u) => u.id));
  return zitadel.autorizacoes.filter((a) => a.org === org && ativos.has(a.userId) && a.roleKeys.includes("dono")).length;
};

beforeAll(async () => { await zitadel.iniciar(); zitadel.agora = () => relogio; });
afterAll(async () => { await app?.close(); await zitadel.parar(); });
beforeEach(async () => {
  await app?.close();
  zitadel.limpar(); semear(); logs = [];
  app = await montar();
});

describe("autenticação e papel (R23b)", () => {
  it("sem token, com token inválido ou sem organização → 401", async () => {
    expect((await pedir("GET", "/v1/equipe", null)).statusCode).toBe(401);
    expect((await pedir("GET", "/v1/equipe", "quebrado")).statusCode).toBe(401);
    tokens.set("sem-org", { tenant: "t", sujeito: "1", papeis: ["dono"] });
    const r = await pedir("GET", "/v1/equipe", "sem-org");
    expect(r.statusCode).toBe(401);
    expect(r.json().codigo).toBe("NAO_AUTENTICADO");
  });

  it("T-SPEC-007-15: projetista não lista nem altera → 403, sem chamar o IdP", async () => {
    for (const [m, u, p] of [["GET", "/v1/equipe"], ["POST", "/v1/equipe/convites", { nome: "Xx", email: "x@x.com", papeis: ["leitura"] }],
      ["PUT", "/v1/equipe/1001/papeis", { papeis: ["leitura"] }], ["DELETE", "/v1/equipe/1001"]] as const) {
      const r = await pedir(m, u, "beto", p as object | undefined);
      expect(r.statusCode).toBe(403);
      expect(r.json().codigo).toBe("SEM_PERMISSAO");
    }
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("sem configuração de equipe → 503", async () => {
    await app.close();
    app = await montar({ semEquipe: true });
    expect((await pedir("GET", "/v1/equipe", "ana")).statusCode).toBe(503);
  });
});

describe("listar (R23a)", () => {
  it("só humanos da própria organização com autorização no projeto, com situação e 'voce'", async () => {
    const r = await pedir("GET", "/v1/equipe", "ana");
    expect(r.statusCode).toBe(200);
    expect(r.json().membros).toEqual([
      { id: "1001", nome: "Ana Lima", email: "ana@a.com.br", papeis: ["dono"], situacao: "ativo", voce: true },
      { id: "1002", nome: "Beto Reis", email: "beto@a.com.br", papeis: ["projetista"], situacao: "ativo", voce: false },
      { id: "1003", nome: "Caio Melo", email: "caio@a.com.br", papeis: ["leitura"], situacao: "pendente", voce: false },
    ]);
  });

  it("organização dona do projeto: o administrador do Zitadel não aparece", async () => {
    expect((await membros("bronks")).map((m) => m.id)).toEqual(["3001"]);
  });

  it("usuário bloqueado ou autorização desativada → inativo", async () => {
    zitadel.usuarios.find((u) => u.id === "1002")!.bloqueado = true;
    expect((await membros()).find((m) => m.id === "1002")!.situacao).toBe("inativo");
  });

  it("IdP fora → 503", async () => {
    zitadel.falhar("autorizacoes", 503, "unavailable");
    expect((await pedir("GET", "/v1/equipe", "ana")).statusCode).toBe(503);
  });
});

describe("isolamento (Z25, T-SPEC-007-10)", () => {
  it("dono da A não altera, não remove nem reenvia convite de membro da B → 404, e a B não muda", async () => {
    const antes = JSON.stringify(zitadel.autorizacoes);
    for (const [m, u, p] of [["PUT", "/v1/equipe/2001/papeis", { papeis: ["leitura"] }], ["DELETE", "/v1/equipe/2001"], ["POST", "/v1/equipe/2001/convite"]] as const) {
      const r = await pedir(m, u, "ana", p as object | undefined);
      expect(r.statusCode).toBe(404);
      expect(r.json().codigo).toBe("EQUIPE_MEMBRO_NAO_ENCONTRADO");
    }
    expect(JSON.stringify(zitadel.autorizacoes)).toBe(antes);
    expect(zitadel.usuarios.some((u) => u.id === "2001")).toBe(true);
  });

  it("usuário da própria organização sem autorização é intocável → 404", async () => {
    expect((await pedir("DELETE", "/v1/equipe/1004", "ana")).statusCode).toBe(404);
    expect((await pedir("DELETE", "/v1/equipe/1005", "ana")).statusCode).toBe(404);   // máquina
  });

  it("id fora do formato → 404 (não 422)", async () => {
    expect((await pedir("DELETE", "/v1/equipe/abc", "ana")).statusCode).toBe(404);
  });
});

describe("último dono (Z23)", () => {
  it("T-SPEC-007-09: único dono ativo não vira projetista nem se remove → 409", async () => {
    for (const r of [await pedir("PUT", "/v1/equipe/1001/papeis", "ana", { papeis: ["projetista"] }), await pedir("DELETE", "/v1/equipe/1001", "ana")]) {
      expect(r.statusCode).toBe(409);
      expect(r.json().codigo).toBe("EQUIPE_ULTIMO_DONO");
    }
    expect(donosAtivos(ORG_A)).toBe(1);
    expect(zitadel.ops()).not.toContain("atualizar-aut");
    expect(zitadel.ops()).not.toContain("remover-aut");
  });

  it("T-SPEC-007-16: convidado dono pendente não conta", async () => {
    zitadel.autorizacoes.find((a) => a.userId === "1003")!.roleKeys = ["dono"];
    expect((await pedir("DELETE", "/v1/equipe/1001", "ana")).statusCode).toBe(409);
  });

  it("com outro dono ativo, pode se rebaixar e adicionar papéis sem perder o dono", async () => {
    expect((await pedir("PUT", "/v1/equipe/1002/papeis", "ana", { papeis: ["projetista", "dono"] })).json().papeis).toEqual(["dono", "projetista"]);
    const r = await pedir("PUT", "/v1/equipe/1001/papeis", "ana", { papeis: ["leitura"] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ id: "1001", papeis: ["leitura"], voce: true });
    expect(donosAtivos(ORG_A)).toBe(1);
  });

  it("T-SPEC-007-13: dois donos se rebaixam ao mesmo tempo (projeção atrasada) → um 200, um 409; sobra um dono", async () => {
    zitadel.autorizacoes.find((a) => a.userId === "1002")!.roleKeys = ["dono"];
    zitadel.atrasoProjecao = 3;
    const [r1, r2] = await Promise.all([
      pedir("PUT", "/v1/equipe/1001/papeis", "ana", { papeis: ["leitura"] }),
      pedir("PUT", "/v1/equipe/1002/papeis", "ana", { papeis: ["leitura"] }),
    ]);
    expect([r1.statusCode, r2.statusCode].sort()).toEqual([200, 409]);
    expect(donosAtivos(ORG_A)).toBe(1);
  });

  it("os mesmos papéis de novo não escrevem nada", async () => {
    expect((await pedir("PUT", "/v1/equipe/1002/papeis", "ana", { papeis: ["projetista"] })).statusCode).toBe(200);
    expect(zitadel.ops()).not.toContain("atualizar-aut");
  });
});

describe("convidar (R23c)", () => {
  const convite = (extra: Record<string, unknown> = {}) => ({ nome: "  Davi   Nunes ", email: " Davi@A.com.br ", papeis: ["producao", "leitura"], ...extra });

  it("cria pendente na organização do token, com os papéis em ordem, e envia o convite", async () => {
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite());
    expect(r.statusCode).toBe(201);
    const corpo = r.json();
    expect(corpo).toMatchObject({ convite: "enviado", membro: { nome: "Davi Nunes", email: "davi@a.com.br", papeis: ["producao", "leitura"], situacao: "pendente", voce: false } });
    const ops = zitadel.ops().filter((o) => o !== "token" && o !== "usuarios-org" && o !== "autorizacoes");
    expect(ops).toEqual(["buscar", "usuario", "autorizacao", "convite"]);
    const criar = zitadel.chamadas.find((c) => c.operacao === "usuario")!.corpo;
    expect(criar.organizationId).toBe(ORG_A);
    expect(criar.human.email).toEqual({ email: "davi@a.com.br", isVerified: false });
    const meta = Object.fromEntries(criar.metadata.map((m: { key: string; value: string }) => [m.key, Buffer.from(m.value, "base64").toString()]));
    expect(meta[METADADOS_CONVITE.por]).toBe("1001");
    expect(zitadel.chamadas.find((c) => c.operacao === "autorizacao")!.corpo).toMatchObject({ projectId: PROJETO, organizationId: ORG_A, roleKeys: ["producao", "leitura"] });
    expect((await membros()).map((m) => m.email)).toContain("davi@a.com.br");
  });

  it("T-SPEC-007-14: e-mail que já é de outra empresa → 409, nada criado", async () => {
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite({ email: "BIA@b.com.br" }));
    expect(r.statusCode).toBe(409);
    expect(r.json().codigo).toBe("EQUIPE_EMAIL_EM_USO");
    expect(zitadel.ops()).not.toContain("usuario");
  });

  it("corrida: CreateUser responde already_exists → 409", async () => {
    zitadel.falhar("usuario", 409, "already_exists");
    expect((await pedir("POST", "/v1/equipe/convites", "ana", convite())).json().codigo).toBe("EQUIPE_EMAIL_EM_USO");
  });

  it("e-mail não saiu → 201 com convite 'falhou'; o membro existe e pode ser reenviado", async () => {
    zitadel.falhar("convite", 500, "internal");
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite());
    expect(r.statusCode).toBe(201);
    expect(r.json().convite).toBe("falhou");
    const idNovo = r.json().membro.id;
    expect((await pedir("POST", `/v1/equipe/${idNovo}/convite`, "ana")).statusCode).toBe(202);
    expect(zitadel.convites).toEqual([idNovo]);
  });

  it("autorização falhou → usuário apagado (compensação) e 503", async () => {
    zitadel.falhar("autorizacao", 500, "internal");
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite());
    expect(r.statusCode).toBe(503);
    expect(zitadel.usuarios.some((u) => u.email === "davi@a.com.br")).toBe(false);
    expect(zitadel.ops()).toContain("remover-usuario");
  });

  it("entrada inválida → 422 sem chamar o IdP", async () => {
    for (const p of [convite({ papeis: [] }), convite({ papeis: ["admin"] }), convite({ papeis: ["dono", "dono"] }), convite({ email: "sem-arroba" }),
      convite({ nome: "x" }), convite({ extra: 1 })]) {
      const r = await pedir("POST", "/v1/equipe/convites", "ana", p);
      expect(r.statusCode).toBe(422);
      expect(r.json().codigo).toBe("REQUISICAO_INVALIDA");
    }
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("limite de 20 convites por empresa em 24 h (novos e reenviados) → 429 com Retry-After", async () => {
    await app.close();
    app = await montar({ limites: criarLimitador([{ chave: (o) => `org:${o}`, maximo: 2, janelaMs: DIA_MS }], () => relogio) });
    expect((await pedir("POST", "/v1/equipe/convites", "ana", convite({ email: "um@a.com.br" }))).statusCode).toBe(201);
    expect((await pedir("POST", "/v1/equipe/1003/convite", "ana")).statusCode).toBe(202);
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite({ email: "tres@a.com.br" }));
    expect(r.statusCode).toBe(429);
    expect(r.json().codigo).toBe("EQUIPE_LIMITE_CONVITES");
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    // Outra empresa não é afetada
    expect((await pedir("POST", "/v1/equipe/convites", "bia", convite({ email: "quatro@b.com.br" }))).statusCode).toBe(201);
  });

  it("o padrão de produção é 20 por empresa e 80 no total", () => {
    const l = limitesDosConvites(() => relogio);
    for (let i = 0; i < 20; i++) expect(l.consumir("org").ok).toBe(true);
    expect(l.consumir("org").ok).toBe(false);
    for (let i = 0; i < 60; i++) expect(l.consumir(`o${i}`).ok).toBe(true);
    expect(l.consumir("outra").ok).toBe(false);
  });
});

describe("reenviar e remover (R23c, R23d)", () => {
  it("reenviar para membro ativo → 409 EQUIPE_JA_ATIVO", async () => {
    const r = await pedir("POST", "/v1/equipe/1002/convite", "ana");
    expect(r.statusCode).toBe(409);
    expect(r.json().codigo).toBe("EQUIPE_JA_ATIVO");
  });

  it("remove a autorização e depois o usuário, liberando o e-mail", async () => {
    expect((await pedir("DELETE", "/v1/equipe/1002", "ana")).statusCode).toBe(204);
    const ops = zitadel.ops();
    expect(ops.indexOf("remover-aut")).toBeLessThan(ops.indexOf("remover-usuario"));
    expect(zitadel.usuarios.some((u) => u.id === "1002")).toBe(false);
    expect((await pedir("POST", "/v1/equipe/convites", "bia", { nome: "Beto Reis", email: "beto@a.com.br", papeis: ["leitura"] })).statusCode).toBe(201);
  });

  it("organização dona do projeto: só tira a autorização, nunca apaga o usuário", async () => {
    usuario("3003", ORG_DONA, "colega@esquadro.app", "Colega", ["projetista"]);
    expect((await pedir("DELETE", "/v1/equipe/3003", "bronks")).statusCode).toBe(204);
    expect(zitadel.ops()).not.toContain("remover-usuario");
    expect(zitadel.usuarios.some((u) => u.id === "3003")).toBe(true);
    expect(zitadel.autorizacoes.some((a) => a.userId === "3003")).toBe(false);
  });

  it("falha ao apagar o usuário → 503; o acesso já saiu e uma nova tentativa conclui", async () => {
    zitadel.falhar("remover-usuario", 500, "internal");
    expect((await pedir("DELETE", "/v1/equipe/1002", "ana")).statusCode).toBe(503);
    expect(zitadel.autorizacoes.some((a) => a.userId === "1002")).toBe(false);
    // Sem autorização, o usuário já não é membro: some da lista (e o e-mail continua preso até o dono do IdP limpar).
    expect((await membros()).some((m) => m.id === "1002")).toBe(false);
    expect(logs.join("\n")).toContain("remover-usuario");
  });

  it("projeção atrasada: a remoção só responde quando a leitura já não mostra o membro", async () => {
    usuario("3003", ORG_DONA, "colega@esquadro.app", "Colega", ["projetista"]);   // aqui só a autorização sai
    zitadel.atrasoProjecao = 4;
    expect((await pedir("DELETE", "/v1/equipe/3003", "bronks")).statusCode).toBe(204);
    expect(zitadel.ops().filter((o) => o === "autorizacoes").length).toBeGreaterThanOrEqual(5);
  });
});

it("nenhum nome ou e-mail no log", async () => {
  await pedir("GET", "/v1/equipe", "ana");
  await pedir("POST", "/v1/equipe/convites", "ana", { nome: "Davi Nunes", email: "davi@a.com.br", papeis: ["leitura"] });
  zitadel.falhar("atualizar-aut", 500, "internal");
  await pedir("PUT", "/v1/equipe/1002/papeis", "ana", { papeis: ["leitura"] });
  await pedir("DELETE", "/v1/equipe/1003", "ana");
  const tudo = logs.join("\n");
  for (const pii of ["Davi", "davi@a.com.br", "Ana Lima", "ana@a.com.br", "Beto", "caio@a.com.br"]) expect(tudo).not.toContain(pii);
});

describe("limite de usuários do plano (R9c, T-SPEC-007-22)", () => {
  const convite = (email: string) => ({ nome: "Pessoa Nova", email, papeis: ["leitura"] });
  it("conta ativos e pendentes; no limite → 402 com limite e uso, sem criar nada; o token do dono segue para o projeto-svc", async () => {
    const vistos: string[] = [];
    await app.close();
    app = await montar({ limiteUsuarios: async (auth) => { vistos.push(auth); return { plano: "ouro", limite: 3 }; } });
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite("nova@a.com.br"));   // Ana, Beto e Caio (pendente) = 3
    expect(r.statusCode).toBe(402);
    expect(r.json()).toMatchObject({ codigo: "PLANO_LIMITE_USUARIOS", limite: 3, emUso: 3, plano: "ouro", detail: "O plano Ouro permite 3 pessoas. Remova alguém ou mude de plano." });
    expect(zitadel.ops()).not.toContain("usuario");
    expect(vistos).toEqual(["Bearer ana"]);
    // inativo não conta: bloqueado o Beto, cabe mais um
    zitadel.usuarios.find((u) => u.id === "1002")!.bloqueado = true;
    expect((await pedir("POST", "/v1/equipe/convites", "ana", convite("nova@a.com.br"))).statusCode).toBe(201);
  });

  it("Bronze (1 pessoa): o dono sozinho já ocupa a vaga → 402", async () => {
    await app.close();
    app = await montar({ limiteUsuarios: async () => ({ plano: "bronze", limite: 1 }) });
    const r = await pedir("POST", "/v1/equipe/convites", "ana", convite("b1@a.com.br"));
    expect(r.statusCode).toBe(402);
    expect(r.json()).toMatchObject({ codigo: "PLANO_LIMITE_USUARIOS", limite: 1, plano: "bronze", detail: "O plano Bronze permite 1 pessoa. Remova alguém ou mude de plano." });
    expect(zitadel.ops()).not.toContain("usuario");
  });

  it("situação expirada → 402 PLANO_EXPIRADO, sem criar nada (teste e carência com textos próprios)", async () => {
    for (const [jaPagou, texto] of [[false, "Seu teste acabou."], [true, "O plano venceu e a carência de 7 dias acabou."]] as const) {
      await app.close();
      app = await montar({ limiteUsuarios: async () => ({ plano: null, limite: 0, jaPagou }) });
      const r = await pedir("POST", "/v1/equipe/convites", "ana", convite("exp@a.com.br"));
      expect(r.statusCode).toBe(402);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.json()).toMatchObject({ codigo: "PLANO_EXPIRADO", situacao: "expirada", detail: `${texto} Assine um plano para continuar convidando pessoas.` });
      expect(zitadel.ops()).not.toContain("usuario");
    }
  });

  it("sem limite (null) convida normalmente", async () => {
    await app.close();
    app = await montar({ limiteUsuarios: async () => ({ plano: "ouro", limite: null }) });
    expect((await pedir("POST", "/v1/equipe/convites", "ana", convite("x1@a.com.br"))).statusCode).toBe(201);
  });

  it("projeto-svc fora → 503 (falha fechada), sem criar nada", async () => {
    await app.close();
    app = await montar({ limiteUsuarios: async () => { throw new ProjetoSvcIndisponivel(503); } });
    expect((await pedir("POST", "/v1/equipe/convites", "ana", convite("x2@a.com.br"))).statusCode).toBe(503);
    expect(zitadel.ops()).not.toContain("usuario");
  });

  it("PROJETO_SVC_URL: opcional, mas, se vier, precisa ser http(s)://host[:porta]", () => {
    expect(lerConfig({}).projetoSvcUrl).toBeNull();
    expect(lerConfig({ PROJETO_SVC_URL: "http://projeto-svc:8080" }).projetoSvcUrl).toBe("http://projeto-svc:8080");
    expect(() => lerConfig({ PROJETO_SVC_URL: "http://projeto-svc:8080/v1" })).toThrow(/PROJETO_SVC_URL/);
    expect(() => lerConfig({ PROJETO_SVC_URL: "file:///etc" })).toThrow(/PROJETO_SVC_URL/);
  });

  it("leitor HTTP: repassa o Authorization, lê limites.usuarios e recusa respostas estranhas", async () => {
    const chamadas: Array<{ url: string; auth: string | null }> = [];
    const f = (corpo: unknown, status = 200) => (async (url: string, init?: RequestInit) => {
      chamadas.push({ url: String(url), auth: new Headers(init?.headers).get("authorization") });
      return Response.json(corpo, { status });
    }) as unknown as typeof fetch;
    expect(await criarLeitorDeLimite({ url: "http://projeto-svc:8080", fetch: f({ plano: "prata", limites: { usuarios: 2 } }) })("Bearer t"))
      .toEqual({ plano: "prata", limite: 2 });
    expect(chamadas[0]).toEqual({ url: "http://projeto-svc:8080/v1/assinatura", auth: "Bearer t" });
    expect(await criarLeitorDeLimite({ url: "http://p", fetch: f({ plano: "ouro", limites: { usuarios: null } }) })("x")).toEqual({ plano: "ouro", limite: null });
    // Situação expirada (contrato 1.27.0): plano null e limites zerados.
    expect(await criarLeitorDeLimite({ url: "http://p", fetch: f({ plano: null, situacao: "expirada", planoPago: null, limites: { usuarios: 0 } }) })("x"))
      .toEqual({ plano: null, limite: 0, jaPagou: false });
    expect(await criarLeitorDeLimite({ url: "http://p", fetch: f({ plano: null, situacao: "expirada", planoPago: "prata", limites: { usuarios: 0 } }) })("x"))
      .toEqual({ plano: null, limite: 0, jaPagou: true });
    // plano null sem a situação expirada é resposta estranha: falha fechada
    await expect(criarLeitorDeLimite({ url: "http://p", fetch: f({ plano: null, situacao: "teste", limites: { usuarios: 1 } }) })("x")).rejects.toThrow(ProjetoSvcIndisponivel);
    await expect(criarLeitorDeLimite({ url: "http://p", fetch: f({}, 401) })("x")).rejects.toThrow(ProjetoSvcIndisponivel);
    await expect(criarLeitorDeLimite({ url: "http://p", fetch: f({ plano: "x", limites: { usuarios: 0 } }) })("x")).rejects.toThrow(ProjetoSvcIndisponivel);
    await expect(criarLeitorDeLimite({ url: "http://p", fetch: (async () => { throw new TypeError("rede"); }) as unknown as typeof fetch })("x")).rejects.toThrow(ProjetoSvcIndisponivel);
  });
});


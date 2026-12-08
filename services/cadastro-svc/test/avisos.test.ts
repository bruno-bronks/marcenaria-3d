// F8.4 (SPEC-007 R11b, ADR-0032) — rota interna POST /interno/avisos: só o projeto-svc, com o segredo; um e-mail por dono
// ativo, pela API do Brevo simulada (nenhum teste usa a internet); nada pessoal no log nem na resposta.
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarClienteZitadel } from "../src/adapters/out/zitadel";
import { ErroBrevo, criarEnviadorBrevo } from "../src/adapters/out/brevo";
import { criarAvisos, montarMensagem, type AvisoExclusao } from "../src/application/avisos";
import { limitesDoCadastro } from "../src/application/limites";
import { ZitadelSimulado } from "./zitadel-simulado";

const PROJETO = "398864433880760367", ORG_DONA = "398856000000000001", USER_MAQUINA = "398870000000000099", KEY_ID = "398870000000000100";
const SEGREDO = "f3a9".repeat(16), CHAVE_BREVO = "chave-brevo-de-teste-0123456789";
const ORG = "300000000000000777", OUTRA = "300000000000000666";
const MARINA = "marina.pinheiro@exemplo.com.br", JOAO = "joao.pinheiro@exemplo.com.br";
const AVISO: AvisoExclusao = { organizacao: ORG, tipo: "exclusao_24h", fimTeste: "2026-12-23T01:05:00.000Z", exclusaoEm: "2026-12-24T02:30:00.000Z" };

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const CHAVE_JSON = JSON.stringify({ type: "serviceaccount", keyId: KEY_ID, key: privateKey.export({ type: "pkcs1", format: "pem" }), userId: USER_MAQUINA });
const zitadel = new ZitadelSimulado(publicKey, USER_MAQUINA, KEY_ID);

let logs: string[] = [];
let enviados: Array<{ url: string; init: RequestInit; corpo: { sender: unknown; to: Array<{ email: string }>; subject: string; textContent: string; htmlContent: string } }> = [];
/** Resposta do Brevo por destinatário; o corpo ecoa o endereço e a chave de propósito. */
let responder: (para: string) => Response | Promise<Response>;
const brevo = (async (url: string, init: RequestInit) => {
  const corpo = JSON.parse(init.body as string);
  enviados.push({ url, init, corpo });
  return responder(corpo.to[0].email);
}) as unknown as typeof fetch;
const aceitar = () => new Response(JSON.stringify({ messageId: "<x@brevo>" }), { status: 201 });
const recusar = (status: number) => (para: string) => new Response(JSON.stringify({ code: "x", message: `${para} ${CHAVE_BREVO}` }), { status });

function env(extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    LOG_LEVEL: "info", ZITADEL_URL: zitadel.url, ZITADEL_PROJETO_ID: PROJETO, ZITADEL_ORG_DONA_ID: ORG_DONA, ZITADEL_CHAVE: CHAVE_JSON,
    TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_HOSTNAME: "marcenaria.bronks.ia.br", VERSAO_TERMOS: "2026-11-11",
    CADASTRO_INTERNO_SEGREDO: SEGREDO, BREVO_API_KEY: CHAVE_BREVO, ...extra,
  };
}
async function montar(e = env(), agora?: () => number): Promise<FastifyInstance> {
  const config = lerConfig(e);
  const c = config.cadastro!;
  const app = criarApp({
    config, saga: null, turnstile: null, limites: limitesDoCadastro(Date.now),
    // A mesma montagem do main.ts.
    avisos: config.brevoChave ? criarAvisos({
      zitadel: criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave }), projetoId: c.projetoId, orgDonaId: c.orgDonaId, urlApp: config.urlApp, agora,
      enviar: criarEnviadorBrevo({ chave: config.brevoChave, remetente: config.remetente, fetch: brevo }),
    }) : null,
    destinoLog: { write: (l) => { logs.push(l); } },
  });
  await app.ready();
  return app;
}
const avisar = (app: FastifyInstance, corpo: unknown = AVISO, authorization: string | null = `Bearer ${SEGREDO}`) =>
  app.inject({ method: "POST", url: "/interno/avisos", headers: { "content-type": "application/json", ...(authorization === null ? {} : { authorization }) }, payload: JSON.stringify(corpo) });

let seq = 0;
function pessoa(email: string, papeis: string[], extra: { org?: string; inicializado?: boolean; bloqueado?: boolean; maquina?: boolean; inativa?: boolean } = {}) {
  const id = `3000000000001${String(++seq).padStart(5, "0")}`, org = extra.org ?? ORG;
  zitadel.usuarios.push({ id, org, username: email, email, nome: "Marina Pinheiro", inicializado: extra.inicializado ?? true, bloqueado: extra.bloqueado, maquina: extra.maquina });
  zitadel.autorizacoes.push({ id: `9${id}`, userId: id, projectId: PROJETO, org, roleKeys: papeis, inativa: extra.inativa });
}
const destinatarios = () => enviados.map((e) => e.corpo.to.map((t) => t.email));
function semDadosPessoais(...textos: string[]) {
  for (const t of [...textos, logs.join("\n")]) for (const p of [MARINA, JOAO, "pinheiro", "Pinheiro", CHAVE_BREVO, SEGREDO.slice(0, 20)]) expect(t).not.toContain(p);
}

let app: FastifyInstance;
beforeAll(async () => { await zitadel.iniciar(); });
afterAll(async () => { await zitadel.parar(); });
beforeEach(async () => {
  zitadel.limpar();
  logs = []; enviados = []; responder = aceitar;
  app = await montar();
});

describe("acesso e corpo", () => {
  it("sem segredo, com segredo errado ou com token de usuário → 401, sem Zitadel e sem e-mail", async () => {
    pessoa(MARINA, ["dono"]);
    for (const a of [null, "Bearer ", `Bearer ${SEGREDO.slice(0, -1)}x`, SEGREDO, "Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.assinatura"]) {
      expect([a, (await avisar(app, AVISO, a)).statusCode]).toEqual([a, 401]);
    }
    expect((await avisar(await montar(env({ CADASTRO_INTERNO_SEGREDO: undefined })))).statusCode).toBe(503);
    expect(zitadel.chamadas).toEqual([]);
    expect(enviados).toEqual([]);
  });

  it("corpo fora do esquema → 422, sem chamar nada", async () => {
    const { tipo: _t, ...semTipo } = AVISO;
    for (const c of [
      {}, [], null, semTipo, { ...AVISO, tipo: "outro" }, { ...AVISO, organizacao: "abc" }, { ...AVISO, organizacao: 300 }, { ...AVISO, organizacao: "1".repeat(31) },
      { ...AVISO, para: MARINA }, { ...AVISO, fimTeste: "2026-12-22" }, { ...AVISO, fimTeste: "2026-13-45T25:00:00.000Z" }, { ...AVISO, fimTeste: "2026-02-30T00:00:00.000Z" },
      { ...AVISO, exclusaoEm: "<b>hoje</b>" }, { ...AVISO, exclusaoEm: `${AVISO.exclusaoEm}\n` },
      { ...AVISO, exclusaoEm: "2026-12-23T12:00:00.000Z" },   // menos de 24 h depois do fim do teste
    ]) expect([c, (await avisar(app, c)).statusCode]).toEqual([c, 422]);
    expect(zitadel.chamadas).toEqual([]);
    expect(enviados).toEqual([]);
  });

  it("só a rota interna: nada sob /v1, nada em GET", async () => {
    const headers = { authorization: `Bearer ${SEGREDO}` };
    expect((await app.inject({ method: "POST", url: "/v1/avisos", headers, payload: AVISO })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/interno/avisos", headers })).statusCode).toBe(404);
  });

  it("sem a chave do Brevo (ou malformada): o pod sobe e a rota responde 503 AVISO_NAO_CONFIGURADO", async () => {
    pessoa(MARINA, ["dono"]);
    for (const chave of [undefined, "", "curta", "com espaço no meio da chave"]) {
      const semChave = await montar(env({ BREVO_API_KEY: chave }));
      const r = await avisar(semChave);
      expect([chave, r.statusCode, r.json().codigo]).toEqual([chave, 503, "AVISO_NAO_CONFIGURADO"]);
      expect((await semChave.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
    }
    expect(enviados).toEqual([]);
  });

  it("remetente e endereço do app: padrão seguro; configuração inválida derruba a subida", () => {
    expect(lerConfig(env())).toMatchObject({ remetente: { nome: "Esquadro", email: "nao-responda@marcenaria.bronks.ia.br" }, urlApp: "https://marcenaria.bronks.ia.br" });
    expect(lerConfig(env({ AVISO_REMETENTE: "Outro Nome <x@exemplo.com>" })).remetente).toEqual({ nome: "Outro Nome", email: "x@exemplo.com" });
    for (const v of ["x@exemplo.com", "Nome <semarroba>", "A\nB <x@exemplo.com>"]) expect(() => lerConfig(env({ AVISO_REMETENTE: v }))).toThrow(/AVISO_REMETENTE/);
    for (const v of ["http://exemplo.com", "https://exemplo.com/pagar", "javascript:alert(1)"]) expect(() => lerConfig(env({ APP_URL: v }))).toThrow(/APP_URL/);
  });
});

describe("destinatários (R11b)", () => {
  it("dois donos: um e-mail para cada um, nunca os dois no mesmo \"to\"", async () => {
    pessoa(MARINA, ["dono"]);
    pessoa(JOAO, ["projetista", "dono"]);
    const r = await avisar(app);
    expect([r.statusCode, r.body]).toEqual([204, ""]);
    expect(destinatarios().sort()).toEqual([[JOAO], [MARINA]]);
    const { url, init, corpo } = enviados[0]!;
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect((init.headers as Record<string, string>)["api-key"]).toBe(CHAVE_BREVO);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(corpo).sort()).toEqual(["htmlContent", "sender", "subject", "textContent", "to"]);   // sem cc, bcc ou nome
    expect(corpo.sender).toEqual({ name: "Esquadro", email: "nao-responda@marcenaria.bronks.ia.br" });
    semDadosPessoais();
    expect(logs.join("\n")).toContain('"aceitos":2');
  });

  it("só donos ativos e humanos da organização: pendente, bloqueado, autorização inativa, máquina, outro papel e outra empresa ficam de fora", async () => {
    pessoa(MARINA, ["dono"]);
    pessoa("pendente@exemplo.com", ["dono"], { inicializado: false });
    pessoa("bloqueado@exemplo.com", ["dono"], { bloqueado: true });
    pessoa("inativa@exemplo.com", ["dono"], { inativa: true });
    pessoa("maquina@exemplo.com", ["dono"], { maquina: true });
    pessoa("projetista@exemplo.com", ["projetista", "producao", "leitura"]);
    pessoa("outra@exemplo.com", ["dono"], { org: OUTRA });
    pessoa(MARINA.toUpperCase(), ["dono"]);   // mesmo endereço: um e-mail só
    expect((await avisar(app)).statusCode).toBe(204);
    expect(destinatarios()).toEqual([[MARINA]]);
  });

  it("sem dono ativo → 409 AVISO_SEM_DESTINATARIO, sem e-mail", async () => {
    pessoa(MARINA, ["dono"], { bloqueado: true });
    pessoa(JOAO, ["leitura"]);
    const r = await avisar(app);
    expect([r.statusCode, r.json().codigo]).toEqual([409, "AVISO_SEM_DESTINATARIO"]);
    expect(enviados).toEqual([]);
    semDadosPessoais(r.body);
  });

  it("a organização dona do Esquadro nunca é avisada → 403, sem chamar o Zitadel nem o Brevo", async () => {
    pessoa(MARINA, ["dono"], { org: ORG_DONA });
    const r = await avisar(app, { ...AVISO, organizacao: ORG_DONA });
    expect([r.statusCode, r.json().codigo]).toEqual([403, "ORGANIZACAO_PROTEGIDA"]);
    expect(zitadel.chamadas).toEqual([]);
    expect(enviados).toEqual([]);
  });
});

describe("falhas", () => {
  it("falhou para um dono e deu certo para o outro → aceito", async () => {
    pessoa(MARINA, ["dono"]);
    pessoa(JOAO, ["dono"]);
    responder = (para) => (para === JOAO ? recusar(400)(para) : aceitar());
    const r = await avisar(app);
    expect(r.statusCode).toBe(204);
    expect(enviados).toHaveLength(2);
    expect(logs.join("\n")).toContain('"status":[400]');
    semDadosPessoais(r.body);
  });

  it("Brevo fora, recusando a chave ou sem responder → 503 AVISO_PROVEDOR_INDISPONIVEL, sem endereço no corpo nem no log", async () => {
    pessoa(MARINA, ["dono"]);
    pessoa(JOAO, ["dono"]);
    const rede = () => Promise.reject(new TypeError(`fetch failed ${MARINA} ${CHAVE_BREVO}`));
    for (const falha of [recusar(401), recusar(429), recusar(500), recusar(302), rede]) {
      responder = falha;
      const r = await avisar(app);
      expect([r.statusCode, r.json().codigo]).toEqual([503, "AVISO_PROVEDOR_INDISPONIVEL"]);
      semDadosPessoais(r.body);
    }
  });

  it("Zitadel fora → 503 SERVICO_INDISPONIVEL, sem e-mail; Zitadel lento demais → desiste antes de enviar", async () => {
    pessoa(MARINA, ["dono"]);
    zitadel.falhar("usuarios-org", 503, "unavailable");
    const r = await avisar(app);
    expect([r.statusCode, r.json().codigo]).toEqual([503, "SERVICO_INDISPONIVEL"]);
    let t = 0;
    const lento = await montar(env(), () => (t += 31_000));
    expect((await avisar(lento)).statusCode).toBe(503);
    expect(enviados).toEqual([]);
    semDadosPessoais(r.body);
  });

  it("tempo limite do Brevo: o envio é abortado e vira ErroBrevo(0)", async () => {
    const pendurado = ((_u: string, init: RequestInit) => new Promise((_ok, falha) => {
      init.signal!.addEventListener("abort", () => falha(init.signal!.reason));
    })) as unknown as typeof fetch;
    const manter = setInterval(() => {}, 10);   // AbortSignal.timeout não segura o processo
    const enviar = criarEnviadorBrevo({ chave: CHAVE_BREVO, remetente: { nome: "x", email: "x@exemplo.com" }, fetch: pendurado, tempoLimiteMs: 30 });
    try { await expect(enviar(MARINA, { assunto: "a", texto: "b", html: "c" })).rejects.toEqual(new ErroBrevo(0)); }
    finally { clearInterval(manter); }
  });
});

describe("texto dos e-mails", () => {
  const URL_APP = "https://marcenaria.bronks.ia.br";

  it("exclusao_24h: assunto, hora da exclusão em Brasília e como evitar, em texto e em HTML", () => {
    const m = montarMensagem(AVISO, URL_APP);
    expect(m.assunto).toBe("Sua conta do Esquadro será apagada em 24 horas");
    for (const t of [m.texto, m.html]) {
      expect(t).toContain("terminou em 22/12/2026 às 22:05 (horário de Brasília)");
      expect(t).toContain("serão apagados a partir de 23/12/2026 às 23:30 (horário de Brasília)");
      expect(t).toContain("o dono da empresa pode assinar pelo painel Plano");
      expect(t).toContain("Um pagamento confirmado antes dessa hora cancela a exclusão.");
      expect(t).toContain("exporte os seus arquivos");
      expect(t).toContain("Se você já pagou, pode ignorar este e-mail.");
    }
  });

  it("teste_acabando: assunto, fim do teste e hora da exclusão", () => {
    const m = montarMensagem({ ...AVISO, tipo: "teste_acabando" }, URL_APP);
    expect(m.assunto).toBe("Seu teste do Esquadro está acabando");
    for (const t of [m.texto, m.html]) {
      expect(t).toContain("termina em 22/12/2026 às 22:05 (horário de Brasília). Se nenhum plano for assinado");
      expect(t).toContain("a partir de 23/12/2026 às 23:30 (horário de Brasília)");
    }
  });

  it("o único link é o do app, e todo valor é escapado", () => {
    for (const tipo of ["teste_acabando", "exclusao_24h"] as const) {
      const m = montarMensagem({ ...AVISO, tipo }, URL_APP);
      expect([...m.html.matchAll(/(?:href|src)="([^"]*)"/g)].map((x) => x[1])).toEqual([URL_APP]);
      expect(m.texto.match(/https?:\/\/\S+/g)).toEqual([URL_APP]);
      expect(m.texto).not.toContain("<");
    }
    expect(montarMensagem(AVISO, `https://x"><script>`).html).not.toContain("<script>");
  });
});

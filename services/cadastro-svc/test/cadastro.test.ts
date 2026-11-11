// SPEC-007 R18–R22, T-SPEC-007-07/08 e ADR-0020 — autocadastro com Zitadel simulado e Turnstile simulado.
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { ATRASO_PADRAO, MENSAGEM_ACEITO, criarApp, type Atraso } from "../src/app";
import { lerConfig, type Config } from "../src/config";
import { criarClienteZitadel, type Fetch } from "../src/adapters/out/zitadel";
import { URL_SITEVERIFY, criarVerificadorTurnstile } from "../src/adapters/out/turnstile";
import { METADADOS_ACEITE, PAPEIS, criarSagaCadastro } from "../src/application/cadastro";
import { DIA_MS, HORA_MS, criarLimitador, limitesDoCadastro } from "../src/application/limites";
import { criarTravaPorChave } from "../src/application/trava";
import { ZitadelSimulado } from "./zitadel-simulado";

// Chaves de teste oficiais da Cloudflare: 1x… sempre passa, 2x… sempre falha. Só por simulação de fetch.
const SECRET_PASSA = "1x0000000000000000000000000000000AA";
const SECRET_FALHA = "2x0000000000000000000000000000000AA";
const HOST = "marcenaria.bronks.ia.br";
const VERSAO = "2026-11-11";
const PROJETO = "398864433880760367";
const ORG_DONA = "398856000000000001";
const USER_MAQUINA = "398870000000000099";
const KEY_ID = "398870000000000100";

// Dados pessoais "marcados": nenhum deles pode aparecer no log.
const EMAIL = "marina.pinheiro@exemplo.com.br";
const NOME = "Marina Pinheiro Souza";
const EMPRESA = "Marcenaria Pinheiro";
const IP = "203.0.113.77";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
// O Zitadel entrega a chave em PKCS#1 ("BEGIN RSA PRIVATE KEY"): o teste usa o mesmo formato.
const CHAVE_JSON = JSON.stringify({ type: "serviceaccount", keyId: KEY_ID, key: privateKey.export({ type: "pkcs1", format: "pem" }), userId: USER_MAQUINA });

const zitadel = new ZitadelSimulado(publicKey, USER_MAQUINA, KEY_ID);
let logs: string[] = [];
let relogio = 0;
let turnstile: { chamadas: URLSearchParams[]; resposta: (p: URLSearchParams) => Promise<Response> | Response };

function envBase(): Record<string, string> {
  return {
    LOG_LEVEL: "info", ZITADEL_URL: zitadel.url, ZITADEL_PROJETO_ID: PROJETO, ZITADEL_ORG_DONA_ID: ORG_DONA, ZITADEL_CHAVE: CHAVE_JSON,
    TURNSTILE_SECRET: SECRET_PASSA, TURNSTILE_HOSTNAME: HOST, VERSAO_TERMOS: VERSAO,
  };
}

/** Simula o siteverify como a Cloudflare responde às chaves de teste (hostname/action ajustáveis por teste). */
function cloudflareSimulada(extra: { hostname?: string; action?: string } = {}) {
  return (p: URLSearchParams) => {
    const ok = p.get("secret") === SECRET_PASSA;
    return Response.json(ok
      ? { success: true, challenge_ts: new Date().toISOString(), hostname: extra.hostname ?? HOST, action: extra.action ?? "cadastro", "error-codes": [] }
      : { success: false, "error-codes": ["invalid-input-secret"] });
  };
}

const fetchTurnstile: Fetch = async (url, init) => {
  expect(String(url)).toBe(URL_SITEVERIFY);
  const p = new URLSearchParams(String(init?.body));
  turnstile.chamadas.push(p);
  return turnstile.resposta(p);
};

interface Montagem { app: FastifyInstance; config: Config; dormidas: number[] }
async function montar(env = envBase(), atraso: Atraso = { minimoMs: 0, variacaoMs: 0 }): Promise<Montagem> {
  const config = lerConfig(env);
  const c = config.cadastro;
  const cliente = c ? criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave, agora: () => relogio }) : null;
  const dormidas: number[] = [];
  const app = criarApp({
    config,
    saga: c && cliente ? criarSagaCadastro({ zitadel: cliente, projetoId: c.projetoId, orgDonaId: c.orgDonaId, trava: criarTravaPorChave(), agora: () => new Date(relogio), dormir: async () => {} }) : null,
    turnstile: c ? criarVerificadorTurnstile({ secret: c.turnstileSecret, hostname: c.turnstileHostname, fetch: fetchTurnstile }) : null,
    limites: limitesDoCadastro(() => relogio),
    pronto: async () => { await cliente?.token(); return cliente !== null; },
    atraso,
    dormir: async (ms) => { dormidas.push(ms); },
    agora: () => relogio,
    destinoLog: { write: (l) => { logs.push(l); } },
  });
  await app.ready();
  return { app, config, dormidas };
}

const corpo = (extra: Record<string, unknown> = {}) => ({
  empresa: EMPRESA, nome: NOME, email: EMAIL,
  aceite: { termos: true, privacidade: true, versao: VERSAO },
  turnstile: "XXXX.DUMMY.TOKEN.XXXX",
  ...extra,
});

const enviar = (app: FastifyInstance, payload: unknown = corpo(), ip: string | null = IP) =>
  app.inject({ method: "POST", url: "/v1/cadastro", payload: payload as object, headers: ip ? { "x-cliente-ip": ip } : {} });

/** Status, tipo e bytes do corpo: o que o cliente consegue observar. */
const observavel = (r: { statusCode: number; headers: Record<string, unknown>; body: string }) =>
  ({ status: r.statusCode, tipo: r.headers["content-type"], tamanho: r.headers["content-length"], corpo: r.body });

let m: Montagem;
beforeAll(async () => { await zitadel.iniciar(); zitadel.agora = () => relogio; });
afterAll(async () => { await zitadel.parar(); });
beforeEach(async () => {
  zitadel.limpar();
  logs = [];
  relogio = Date.parse("2026-11-11T12:00:00Z");
  turnstile = { chamadas: [], resposta: cloudflareSimulada() };
  m = await montar();
});

describe("caminho feliz (R18, R19)", () => {
  it("cria organização, usuário sem senha, concessão, papel dono e convite, nessa ordem", async () => {
    const r = await enviar(m.app);
    expect(r.statusCode).toBe(202);
    expect(r.headers["content-type"]).toMatch(/^application\/json/);
    expect(r.json()).toEqual({ mensagem: MENSAGEM_ACEITO });
    expect(zitadel.ops()).toEqual(["token", "buscar", "organizacao", "usuario", "concessao", "autorizacao", "convite"]);

    const [token, buscar, org, usuario, concessao, autorizacao, convite] = zitadel.chamadas;
    expect(token!.corpo.grant_type).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(token!.corpo.scope).toBe("openid urn:zitadel:iam:org:project:id:zitadel:aud");
    expect(JSON.stringify(buscar!.corpo)).toContain(EMAIL);

    // AddOrganization sem admins (não dá ORG_OWNER no console a ninguém); nome único com sufixo.
    expect(Object.keys(org!.corpo)).toEqual(["name"]);
    expect(org!.corpo.name).toMatch(new RegExp(`^${EMPRESA} · [a-z2-9]{6}$`));
    const orgId = [...zitadel.orgs.keys()][0]!;

    // CreateUser humano: username = e-mail, sem nenhum campo de senha, e-mail não verificado (o convite verifica).
    expect(usuario!.corpo.organizationId).toBe(orgId);
    expect(usuario!.corpo.username).toBe(EMAIL);
    expect(usuario!.corpo.human.profile).toEqual({ givenName: "Marina", familyName: "Pinheiro Souza", displayName: NOME, preferredLanguage: "pt" });
    expect(usuario!.corpo.human.email).toEqual({ email: EMAIL, isVerified: false });
    expect(JSON.stringify(usuario!.corpo)).not.toMatch(/password/i);
    const meta = Object.fromEntries((usuario!.corpo.metadata as Array<{ key: string; value: string }>).map((x) => [x.key, Buffer.from(x.value, "base64").toString()]));
    expect(meta).toEqual({ [METADADOS_ACEITE.versao]: VERSAO, [METADADOS_ACEITE.instante]: "2026-11-11T12:00:00.000Z", [METADADOS_ACEITE.ip]: IP });

    expect(concessao!.headers["connect-protocol-version"]).toBe("1");
    expect(concessao!.corpo).toEqual({ projectId: PROJETO, grantedOrganizationId: orgId, roleKeys: [...PAPEIS] });
    expect(autorizacao!.headers["connect-protocol-version"]).toBe("1");
    expect(autorizacao!.corpo).toEqual({ userId: zitadel.usuarios[0]!.id, projectId: PROJETO, organizationId: orgId, roleKeys: ["dono"] });
    expect(convite!.caminho).toBe(`/v2/users/${zitadel.usuarios[0]!.id}/invite_code`);
    expect(convite!.corpo).toEqual({ sendCode: { applicationName: "Esquadro 3D" } });
    for (const c of zitadel.chamadas.slice(1)) expect(c.headers.authorization).toBe("Bearer tok-1");

    // Turnstile com secret, token e IP do cliente.
    expect(turnstile.chamadas).toHaveLength(1);
    expect(Object.fromEntries(turnstile.chamadas[0]!)).toEqual({ secret: SECRET_PASSA, response: "XXXX.DUMMY.TOKEN.XXXX", remoteip: IP });
  });

  it("apara os textos e normaliza o e-mail em minúsculas", async () => {
    const r = await enviar(m.app, corpo({ empresa: `  ${EMPRESA}  `, nome: "  Marina   Pinheiro Souza ", email: `  ${EMAIL.toUpperCase()} ` }));
    expect(r.statusCode).toBe(202);
    const usuario = zitadel.chamadas.find((c) => c.operacao === "usuario")!;
    expect(usuario.corpo.username).toBe(EMAIL);
    expect(usuario.corpo.human.profile.displayName).toBe(NOME);
    expect(zitadel.chamadas.find((c) => c.operacao === "organizacao")!.corpo.name.startsWith(`${EMPRESA} · `)).toBe(true);
  });

  it("nome de uma palavra só: sobrenome obrigatório do Zitadel recebe o próprio nome", async () => {
    await enviar(m.app, corpo({ nome: "Marina" }));
    expect(zitadel.chamadas.find((c) => c.operacao === "usuario")!.corpo.human.profile).toMatchObject({ givenName: "Marina", familyName: "Marina", displayName: "Marina" });
  });

  it("segura a resposta 202 até o tempo mínimo (R20: o tempo não denuncia o e-mail)", async () => {
    const lento = await montar(envBase(), { minimoMs: 2_500, variacaoMs: 0 });
    expect((await enviar(lento.app)).statusCode).toBe(202);
    expect(lento.dormidas).toEqual([2_500]);   // relógio parado: a saga "levou" 0 ms
    zitadel.usuarios[0]!.inicializado = true;
    expect((await enviar(lento.app, corpo(), "203.0.113.78")).statusCode).toBe(202);
    expect(lento.dormidas).toEqual([2_500, 2_500]);
    expect(ATRASO_PADRAO.minimoMs).toBeGreaterThanOrEqual(2_000);
  });

  it("o atraso desconta o tempo que a verificação e a saga já levaram", async () => {
    const lento = await montar(envBase(), { minimoMs: 2_500, variacaoMs: 0 });
    const base = cloudflareSimulada();
    turnstile.resposta = (p) => { relogio += 1_000; return base(p); };   // o Turnstile "levou" 1 s
    expect((await enviar(lento.app)).statusCode).toBe(202);
    expect(lento.dormidas).toEqual([1_500]);
  });

  it("com variação, o atraso fica entre o mínimo e o mínimo + variação", async () => {
    const lento = await montar(envBase(), { minimoMs: 1_000, variacaoMs: 300 });
    for (let i = 0; i < 5; i++) await enviar(lento.app, corpo({ email: `v${i}@exemplo.com` }));
    for (const d of lento.dormidas) { expect(d).toBeGreaterThanOrEqual(1_000); expect(d).toBeLessThanOrEqual(1_300); }
  });

  it("respostas de recusa (400/422/429) não são seguradas: não dependem do e-mail", async () => {
    const lento = await montar(envBase(), { minimoMs: 2_500, variacaoMs: 0 });
    await enviar(lento.app, corpo({ site: "x" }));
    await enviar(lento.app, corpo({ email: "x" }));
    expect(lento.dormidas).toEqual([]);
  });
});

describe("e-mail já usado (R20, T-SPEC-007-07)", () => {
  it("não cria nada e responde exatamente o mesmo (status, tipo e bytes)", async () => {
    const novo = observavel(await enviar(m.app));
    zitadel.usuarios[0]!.inicializado = true;   // a pessoa já definiu a senha
    zitadel.chamadas = [];
    const repetido = observavel(await enviar(m.app, corpo({ email: EMAIL.toUpperCase() }), "203.0.113.78"));
    expect(repetido).toEqual(novo);
    expect(zitadel.ops()).toEqual(["buscar", "convite"]);   // convite recusado: usuário já inicializado
    expect(zitadel.orgs.size).toBe(1);
    expect(zitadel.usuarios).toHaveLength(1);
  });

  it("e-mail de usuário de outra organização (ex.: um membro de equipe) também não cria nada", async () => {
    zitadel.orgs.set("1", "Outra");
    zitadel.usuarios.push({ id: "77", org: "1", username: "outro.login", email: EMAIL, inicializado: true });
    const r = await enviar(m.app);
    expect(r.statusCode).toBe(202);
    expect(zitadel.ops()).not.toContain("organizacao");
    expect(zitadel.ops()).not.toContain("usuario");
  });

  it("cadastro pendente (ainda sem senha): reemite o convite, sem criar outra organização", async () => {
    zitadel.falhar("convite", 503, "unavailable");
    expect((await enviar(m.app)).statusCode).toBe(202);
    expect(zitadel.convites).toHaveLength(0);
    zitadel.chamadas = [];
    expect((await enviar(m.app, corpo(), "203.0.113.78")).statusCode).toBe(202);
    expect(zitadel.ops()).toEqual(["buscar", "convite"]);
    expect(zitadel.convites).toEqual([zitadel.usuarios[0]!.id]);
    expect(zitadel.orgs.size).toBe(1);
  });

  it("corrida com a projeção do Zitadel (busca não vê, criação acusa já existente): desfaz a organização e responde 202", async () => {
    zitadel.orgs.set("1", "Outra");
    zitadel.usuarios.push({ id: "77", org: "1", username: EMAIL, email: EMAIL, inicializado: true });
    zitadel.buscaCega = true;
    const r = await enviar(m.app);
    expect(r.statusCode).toBe(202);
    expect(r.json()).toEqual({ mensagem: MENSAGEM_ACEITO });
    expect(zitadel.ops()).toEqual(["token", "buscar", "organizacao", "usuario", "remover"]);
    expect([...zitadel.orgs.keys()]).toEqual(["1"]);
  });
});

describe("saga com compensação (R19, T-SPEC-007-08)", () => {
  for (const passo of ["usuario", "concessao", "autorizacao"] as const) {
    it(`falha em ${passo}: remove a organização criada, nada sobra, 503`, async () => {
      zitadel.falhar(passo, 500, "internal");
      const r = await enviar(m.app);
      expect(r.statusCode).toBe(503);
      expect(r.headers["content-type"]).toMatch(/^application\/problem\+json/);
      expect(r.json()).toMatchObject({ status: 503, codigo: "SERVICO_INDISPONIVEL" });
      expect(zitadel.ops().at(-1)).toBe("remover");
      expect(zitadel.chamadas.at(-1)!.caminho).toBe(`/v2/organizations/${zitadel.chamadas.find((c) => c.operacao === "remover")!.caminho.split("/")[3]}`);
      expect(zitadel.orgs.size).toBe(0);
      expect(zitadel.usuarios).toHaveLength(0);
      expect(zitadel.concessoes).toHaveLength(0);
      expect(zitadel.autorizacoes).toHaveLength(0);
      expect(zitadel.ops()).not.toContain("convite");
    });
  }

  it("falha ao criar a organização: nada a desfazer, 503", async () => {
    zitadel.falhar("organizacao", 503, "unavailable");
    const r = await enviar(m.app);
    expect(r.statusCode).toBe(503);
    expect(zitadel.ops()).toEqual(["token", "buscar", "organizacao"]);
  });

  it("falha na busca do e-mail ou no token: 503 sem criar nada", async () => {
    zitadel.falhar("buscar", 503, "unavailable");
    expect((await enviar(m.app)).statusCode).toBe(503);
    zitadel.falhar("token", 500, "internal");
    const m2 = await montar();
    expect((await enviar(m2.app, corpo(), "203.0.113.78")).statusCode).toBe(503);
    expect(zitadel.ops()).not.toContain("organizacao");
  });

  it("compensação insiste 3 vezes e, se não conseguir, registra COMPENSACAO_FALHOU com o id da organização", async () => {
    zitadel.falhar("concessao", 500, "internal");
    zitadel.falhar("remover", 503, "unavailable", 3);
    const r = await enviar(m.app);
    expect(r.statusCode).toBe(503);
    expect(zitadel.ops().filter((o) => o === "remover")).toHaveLength(3);
    const orgId = [...zitadel.orgs.keys()][0]!;
    expect(logs.some((l) => l.includes("COMPENSACAO_FALHOU") && l.includes(orgId))).toBe(true);
  });

  it("compensação que falha uma vez e depois consegue: nada sobra", async () => {
    zitadel.falhar("autorizacao", 500, "internal");
    zitadel.falhar("remover", 503, "unavailable", 1);
    expect((await enviar(m.app)).statusCode).toBe(503);
    expect(zitadel.orgs.size).toBe(0);
  });

  it("nunca remove a organização dona do projeto, mesmo que o IdP devolva o id dela", async () => {
    zitadel.forcarIdOrg = ORG_DONA;
    zitadel.falhar("usuario", 500, "internal");
    const r = await enviar(m.app);
    expect(r.statusCode).toBe(503);
    expect(zitadel.ops()).not.toContain("remover");
    expect(logs.some((l) => l.includes("compensacao recusada") && l.includes('"level":60'))).toBe(true);
  });

  it("convite que falha depois da criação: 202 idêntico, empresa fica criada e o erro vai para o log", async () => {
    const referencia = observavel(await (await montar()).app.inject({ method: "POST", url: "/v1/cadastro", payload: corpo({ email: "ref@exemplo.com" }), headers: { "x-cliente-ip": "198.51.100.1" } }));
    zitadel.limpar();
    zitadel.falhar("convite", 503, "unavailable");
    const r = observavel(await enviar(m.app));
    expect(r).toEqual(referencia);
    expect(zitadel.orgs.size).toBe(1);
    expect(zitadel.ops()).not.toContain("remover");
    expect(logs.some((l) => l.includes("cadastro.convite_falhou") && l.includes('"level":50'))).toBe(true);
  });
});

describe("Turnstile e campo-isca (R21)", () => {
  it("secret que sempre falha → 400 CADASTRO_VERIFICACAO_FALHOU, IdP não é chamado", async () => {
    const m2 = await montar({ ...envBase(), TURNSTILE_SECRET: SECRET_FALHA });
    const r = await enviar(m2.app);
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ codigo: "CADASTRO_VERIFICACAO_FALHOU", status: 400 });
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("hostname diferente do nosso → 400", async () => {
    turnstile.resposta = cloudflareSimulada({ hostname: "site-falso.example" });
    expect((await enviar(m.app)).statusCode).toBe(400);
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("action diferente de \"cadastro\" → 400", async () => {
    turnstile.resposta = cloudflareSimulada({ action: "login" });
    expect((await enviar(m.app)).json().codigo).toBe("CADASTRO_VERIFICACAO_FALHOU");
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("Cloudflare fora do ar (erro de rede, HTTP 5xx ou corpo ilegível) → 503, nunca aceita sem verificar", async () => {
    turnstile.resposta = () => { throw new TypeError("fetch failed"); };
    expect((await enviar(m.app)).statusCode).toBe(503);
    turnstile.resposta = () => new Response("erro", { status: 502 });
    expect((await enviar(m.app)).statusCode).toBe(503);
    turnstile.resposta = () => new Response("<html>", { status: 200 });
    expect((await enviar(m.app)).statusCode).toBe(503);
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("campo-isca preenchido → 400 sem chamar Turnstile nem IdP", async () => {
    const r = await enviar(m.app, corpo({ site: "https://spam.example" }));
    expect(r.statusCode).toBe(400);
    expect(r.json().codigo).toBe("CADASTRO_VERIFICACAO_FALHOU");
    expect(turnstile.chamadas).toHaveLength(0);
    expect(zitadel.chamadas).toHaveLength(0);
  });

  it("campo-isca vazio é aceito", async () => {
    expect((await enviar(m.app, corpo({ site: "" }))).statusCode).toBe(202);
  });
});

describe("validação do corpo (contrato CadastroEntrada)", () => {
  const casos: Array<[string, Record<string, unknown>]> = [
    ["campo extra", { cnpj: "00.000.000/0001-00" }],
    ["campo extra no aceite", { aceite: { termos: true, privacidade: true, versao: VERSAO, extra: 1 } }],
    ["termos não aceitos", { aceite: { termos: false, privacidade: true, versao: VERSAO } }],
    ["privacidade ausente", { aceite: { termos: true, versao: VERSAO } }],
    ["e-mail inválido", { email: "nao-e-email" }],
    ["e-mail longo demais", { email: `${"a".repeat(110)}@exemplo.com` }],
    ["empresa com 1 caractere depois de aparar", { empresa: "  A  " }],
    ["nome longo demais", { nome: "x".repeat(81) }],
    ["nome com caractere de controle", { nome: "Marina\u0000Souza" }],
    ["turnstile vazio", { turnstile: "" }],
    ["tipo errado (coerção desligada)", { empresa: 12345 }],
    ["termos como texto (coerção desligada)", { aceite: { termos: "true", privacidade: true, versao: VERSAO } }],
  ];
  for (const [nome, extra] of casos) {
    it(`${nome} → 422 sem chamadas externas`, async () => {
      const r = await enviar(m.app, corpo(extra));
      expect(r.statusCode).toBe(422);
      expect(r.json()).toMatchObject({ codigo: "REQUISICAO_INVALIDA", status: 422 });
      expect(r.json().erros[0].campo).toMatch(/^[a-z.]+$/);
      expect(r.json().detail).not.toMatch(/must|should/);   // mensagens em português, sem o texto do Ajv
      expect(turnstile.chamadas).toHaveLength(0);
      expect(zitadel.chamadas).toHaveLength(0);
    });
  }

  it("versão dos termos diferente da vigente → 422 com detail claro", async () => {
    const r = await enviar(m.app, corpo({ aceite: { termos: true, privacidade: true, versao: "2026-01-01" } }));
    expect(r.statusCode).toBe(422);
    expect(r.json().codigo).toBe("CADASTRO_TERMOS_DESATUALIZADOS");
    expect(r.json().detail).toContain(VERSAO);
    expect(r.json().detail).toContain("Recarregue a página");
    expect(turnstile.chamadas).toHaveLength(0);
  });

  it("JSON malformado → 400; corpo que não é objeto → 422", async () => {
    const r = await m.app.inject({ method: "POST", url: "/v1/cadastro", payload: "{", headers: { "content-type": "application/json", "x-cliente-ip": IP } });
    expect(r.statusCode).toBe(400);
    expect((await enviar(m.app, [1, 2])).statusCode).toBe(422);
  });

  it("corpo grande demais → 413", async () => {
    const r = await enviar(m.app, corpo({ turnstile: "x".repeat(9_000) }));
    expect(r.statusCode).toBe(413);
  });
});

describe("origem (R22: só o BFF chama)", () => {
  it("sem x-cliente-ip → 403 ORIGEM_RECUSADA", async () => {
    const r = await enviar(m.app, corpo(), null);
    expect(r.statusCode).toBe(403);
    expect(r.json().codigo).toBe("ORIGEM_RECUSADA");
  });
  it("x-cliente-ip que não é IP → 403", async () => {
    expect((await enviar(m.app, corpo(), "203.0.113.77, 10.0.0.1")).statusCode).toBe(403);
    expect((await enviar(m.app, corpo(), "<script>")).statusCode).toBe(403);
    expect(turnstile.chamadas).toHaveLength(0);
  });
  it("aceita IPv6", async () => {
    expect((await enviar(m.app, corpo(), "2001:db8::1")).statusCode).toBe(202);
  });
});

describe("limites (R21)", () => {
  const email = (i: number) => `pessoa${i}@exemplo.com`;

  it("5 por IP por hora → a 6ª é 429 com Retry-After, sem chamar Turnstile nem IdP; passa a hora, libera", async () => {
    for (let i = 0; i < 5; i++) { expect((await enviar(m.app, corpo({ email: email(i) }))).statusCode).toBe(202); relogio += 60_000; }
    const chamadasAntes = zitadel.chamadas.length;
    const r = await enviar(m.app, corpo({ email: email(9) }));
    expect(r.statusCode).toBe(429);
    expect(r.json().codigo).toBe("CADASTRO_LIMITE_EXCEDIDO");
    // a 1ª foi às 12:00; agora são 12:05 → libera às 13:00 = 3300 s
    expect(r.headers["retry-after"]).toBe("3300");
    expect(turnstile.chamadas).toHaveLength(5);
    expect(zitadel.chamadas.length).toBe(chamadasAntes);
    // outro IP não é afetado
    expect((await enviar(m.app, corpo({ email: email(10) }), "198.51.100.2")).statusCode).toBe(202);
    relogio += 3_300_000;
    expect((await enviar(m.app, corpo({ email: email(11) }))).statusCode).toBe(202);
  });

  it("20 por IP por dia, mesmo respeitando o limite por hora", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await enviar(m.app, corpo({ email: email(i) }))).statusCode).toBe(202);
      relogio += 15 * 60_000;   // 4 por hora
    }
    const r = await enviar(m.app, corpo({ email: email(99) }));
    expect(r.statusCode).toBe(429);
    // 1ª às 12:00 do dia 11; agora 17:00 → libera às 12:00 do dia 12 = 19 h
    expect(Number(r.headers["retry-after"])).toBe(19 * 3600);
  });

  it("200 por dia no total (todos os IPs)", async () => {
    const lim = limitesDoCadastro(() => relogio);
    for (let i = 0; i < 200; i++) expect(lim.consumir(`198.51.${Math.floor(i / 4)}.${i % 4}`).ok).toBe(true);
    const v = lim.consumir("192.0.2.200");
    expect(v.ok).toBe(false);
    relogio += DIA_MS;
    expect(lim.consumir("192.0.2.200").ok).toBe(true);
  });

  it("200 por dia no total, pela rota: a 201ª é 429", async () => {
    zitadel.orgs.set("1", "Outra");
    zitadel.usuarios.push({ id: "77", org: "1", username: EMAIL, email: EMAIL, inicializado: true });   // caminho curto
    for (let i = 0; i < 200; i++) {
      const r = await enviar(m.app, corpo(), `198.51.${Math.floor(i / 5)}.${i % 5}`);
      expect(r.statusCode).toBe(202);
    }
    const r = await enviar(m.app, corpo(), "192.0.2.1");
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("só contam as tentativas que passam do Turnstile", async () => {
    turnstile.resposta = cloudflareSimulada({ action: "outra" });
    for (let i = 0; i < 10; i++) expect((await enviar(m.app, corpo({ email: email(i) }))).statusCode).toBe(400);
    turnstile.resposta = cloudflareSimulada();
    expect((await enviar(m.app)).statusCode).toBe(202);
  });

  it("janela deslizante limpa as chaves vencidas", () => {
    const lim = criarLimitador([{ chave: (x) => x, maximo: 1, janelaMs: HORA_MS }], () => relogio);
    expect(lim.consumir("a").ok).toBe(true);
    expect(lim.verificar("a")).toEqual({ ok: false, retryAfterS: 3600 });
    relogio += HORA_MS;
    expect(lim.verificar("a").ok).toBe(true);
    expect(lim.tamanho()).toBe(0);
  });
});

describe("concorrência (idempotência por e-mail)", () => {
  it("dois envios simultâneos do mesmo e-mail criam UMA organização e recebem a mesma resposta", async () => {
    zitadel.atrasos.organizacao = 50;
    const [a, b] = await Promise.all([enviar(m.app), enviar(m.app, corpo({ email: ` ${EMAIL.toUpperCase()}` }), "198.51.100.9")]);
    expect(observavel(a)).toEqual(observavel(b));
    expect(a.statusCode).toBe(202);
    expect(zitadel.ops().filter((o) => o === "organizacao")).toHaveLength(1);
    expect(zitadel.orgs.size).toBe(1);
    expect(zitadel.usuarios).toHaveLength(1);
  });

  it("e-mails diferentes em paralelo seguem independentes", async () => {
    const rs = await Promise.all([1, 2, 3].map((i) => enviar(m.app, corpo({ email: `p${i}@exemplo.com` }), `198.51.100.${i}`)));
    expect(rs.map((r) => r.statusCode)).toEqual([202, 202, 202]);
    expect(zitadel.orgs.size).toBe(3);
  });

  it("serializar executa uma de cada vez na mesma chave (base da F3.4d)", async () => {
    const trava = criarTravaPorChave();
    const ordem: string[] = [];
    const tarefa = (n: string, ms: number) => trava.serializar("empresa-1", async () => { ordem.push(`ini-${n}`); await new Promise((r) => setTimeout(r, ms)); ordem.push(`fim-${n}`); });
    await Promise.all([tarefa("a", 20), tarefa("b", 1), trava.serializar("empresa-1", async () => { throw new Error("x"); }).catch(() => {}), tarefa("c", 1)]);
    expect(ordem).toEqual(["ini-a", "fim-a", "ini-b", "fim-b", "ini-c", "fim-c"]);
  });
});

describe("token do Zitadel (JWT profile)", () => {
  it("reaproveita o token enquanto vale e renova antes de expirar", async () => {
    zitadel.expiraEm = 300;
    await enviar(m.app, corpo({ email: "a@exemplo.com" }));
    relogio += 60_000;
    await enviar(m.app, corpo({ email: "b@exemplo.com" }));
    expect(zitadel.ops().filter((o) => o === "token")).toHaveLength(1);
    relogio += 181_000;   // faltam 59 s (< margem de 60 s)
    await enviar(m.app, corpo({ email: "c@exemplo.com" }));
    const tokens = zitadel.chamadas.filter((c) => c.operacao === "token");
    expect(tokens).toHaveLength(2);
    expect(zitadel.chamadas.at(-1)!.headers.authorization).toBe(`Bearer ${"tok-"}${Number(zitadel.chamadas.at(-1)!.headers.authorization!.slice(11))}`);
    expect(zitadel.chamadas.at(-1)!.headers.authorization).not.toBe(zitadel.chamadas[1]!.headers.authorization);
    expect(zitadel.usuarios).toHaveLength(3);
  });

  it("token recusado (401) é descartado, renovado e a chamada repetida uma vez", async () => {
    await enviar(m.app, corpo({ email: "a@exemplo.com" }));
    zitadel.revogarTokens();
    const r = await enviar(m.app, corpo({ email: "b@exemplo.com" }));
    expect(r.statusCode).toBe(202);
    expect(zitadel.ops().filter((o) => o === "token")).toHaveLength(2);
    expect(zitadel.usuarios).toHaveLength(2);
  });

  it("renovações simultâneas viram um único pedido de token", async () => {
    const c = lerConfig(envBase()).cadastro!;
    const cliente = criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave, agora: () => relogio });
    await Promise.all([cliente.token(), cliente.token(), cliente.token()]);
    expect(zitadel.ops()).toEqual(["token"]);
  });

  it("asserção assinada com a chave errada é recusada pelo IdP → 503", async () => {
    const outra = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
    const m2 = await montar({ ...envBase(), ZITADEL_CHAVE: JSON.stringify({ type: "serviceaccount", keyId: KEY_ID, key: outra, userId: USER_MAQUINA }) });
    expect((await enviar(m2.app)).statusCode).toBe(503);
    expect((await m2.app.inject({ url: "/readyz" })).statusCode).toBe(503);
  });
});

describe("configuração (falta → 503, nunca aceita sem configuração)", () => {
  const obrigatorias = ["ZITADEL_URL", "ZITADEL_PROJETO_ID", "ZITADEL_ORG_DONA_ID", "ZITADEL_CHAVE", "TURNSTILE_SECRET", "TURNSTILE_HOSTNAME", "VERSAO_TERMOS"];
  for (const v of obrigatorias) {
    it(`sem ${v}: /healthz ok, /readyz 503 e /v1/cadastro 503 sem chamadas externas`, async () => {
      const env = envBase(); delete env[v];
      const m2 = await montar(env);
      expect(m2.config.faltando).toEqual([v]);
      expect((await m2.app.inject({ url: "/healthz" })).statusCode).toBe(200);
      const pronto = await m2.app.inject({ url: "/readyz" });
      expect(pronto.statusCode).toBe(503);
      expect(pronto.json().faltando).toEqual([v]);
      const r = await enviar(m2.app);
      expect(r.statusCode).toBe(503);
      expect(r.json().codigo).toBe("SERVICO_INDISPONIVEL");
      expect(turnstile.chamadas).toHaveLength(0);
      expect(zitadel.chamadas).toHaveLength(0);
    });
  }

  it("valores inválidos contam como ausentes", () => {
    const c = lerConfig({ ...envBase(), ZITADEL_URL: "http://auth.exemplo.com", ZITADEL_CHAVE: "{\"keyId\":\"1\"}", VERSAO_TERMOS: "11/11/2026", ZITADEL_PROJETO_ID: "abc" });
    expect(c.cadastro).toBeNull();
    expect(c.faltando.sort()).toEqual(["VERSAO_TERMOS", "ZITADEL_CHAVE", "ZITADEL_PROJETO_ID", "ZITADEL_URL"]);
    expect(lerConfig({ ...envBase(), ZITADEL_CHAVE: "nao-json" }).faltando).toEqual(["ZITADEL_CHAVE"]);
    expect(lerConfig({ ...envBase(), ZITADEL_URL: "https://auth.bronks.ia.br/" }).faltando).toEqual(["ZITADEL_URL"]);
    expect(lerConfig({ ...envBase(), ZITADEL_URL: "https://auth.bronks.ia.br" }).faltando).toEqual([]);
  });

  it("PORT ou LOG_LEVEL inválidos derrubam a partida (erro de implantação, não de segredo)", () => {
    expect(() => lerConfig({ PORT: "0" })).toThrow(/PORT/);
    expect(() => lerConfig({ LOG_LEVEL: "verboso" })).toThrow(/LOG_LEVEL/);
  });

  it("configurado: /readyz obtém o token e responde pronto", async () => {
    const r = await m.app.inject({ url: "/readyz" });
    expect(r.statusCode).toBe(200);
    expect(zitadel.ops()).toEqual(["token"]);
  });

  it("a mensagem de erro de configuração não expõe valores, só nomes", async () => {
    const m2 = await montar({ ...envBase(), ZITADEL_CHAVE: "{\"segredo\":\"valor-secreto-123\"}" });
    const r = await m2.app.inject({ url: "/readyz" });
    expect(r.body).not.toContain("valor-secreto-123");
    expect(logs.join("\n")).not.toContain("valor-secreto-123");
  });
});

describe("logs sem dado pessoal (RNF-023, T-SPEC-007-06)", () => {
  it("em todos os desfechos, nenhum e-mail, nome, empresa, IP ou segredo aparece no log", async () => {
    await enviar(m.app);                                               // criado
    zitadel.usuarios[0]!.inicializado = true;
    await enviar(m.app, corpo(), "203.0.113.78");                      // existente
    zitadel.limpar();
    zitadel.falhar("convite", 500, "internal");
    await enviar(m.app, corpo(), "203.0.113.79");                      // convite falhou
    zitadel.limpar();
    zitadel.falhar("concessao", 500, "internal");
    await enviar(m.app, corpo(), "203.0.113.80");                      // compensado
    zitadel.limpar();
    zitadel.orgs.set("1", "Outra");
    zitadel.usuarios.push({ id: "77", org: "1", username: EMAIL, email: EMAIL, inicializado: true });
    zitadel.buscaCega = true;
    await enviar(m.app, corpo(), "203.0.113.81");                      // corrida (o IdP ecoa o e-mail no erro)
    await enviar(m.app, corpo({ site: "x" }), "203.0.113.82");          // isca
    await enviar(m.app, corpo({ email: "invalido" }), "203.0.113.83");  // 422
    turnstile.resposta = cloudflareSimulada({ hostname: "x.example" });
    await enviar(m.app, corpo(), "203.0.113.84");                      // turnstile

    const tudo = logs.join("\n");
    expect(logs.length).toBeGreaterThan(10);
    for (const proibido of [EMAIL, EMAIL.split("@")[0]!, "Marina", "Pinheiro", "203.0.113.", SECRET_PASSA, "BEGIN RSA", "tok-", "XXXX.DUMMY"]) {
      expect(tudo, `log contém ${proibido}`).not.toContain(proibido);
    }
    expect(tudo).toContain("cadastro.concluido");
    expect(tudo).toContain("cadastro.convite_falhou");
  });
});

describe("rotas e cabeçalhos", () => {
  it("rota desconhecida → 404 problem+json; respostas não vão para cache", async () => {
    const r = await m.app.inject({ url: "/v1/qualquer" });
    expect(r.statusCode).toBe(404);
    expect(r.headers["content-type"]).toMatch(/problem\+json/);
    const ok = await enviar(m.app);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
  });
});

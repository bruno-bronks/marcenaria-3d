// F8.2 (SPEC-007 R11a, ADR-0031 §6) — rota interna DELETE /interno/organizacoes/{id}: só o projeto-svc, com o segredo
// compartilhado; remove a organização (e, com ela, os usuários) no Zitadel simulado; idempotente.
import { generateKeyPairSync } from "node:crypto";
import * as cripto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarClienteZitadel } from "../src/adapters/out/zitadel";
import { limitesDoCadastro } from "../src/application/limites";
import { criarRemocaoDeOrganizacao, segredoConfere, segredoDoCabecalho } from "../src/application/remocao-conta";
import { ZitadelSimulado } from "./zitadel-simulado";

// timingSafeEqual observado (o resto do node:crypto é o real): prova que a comparação é sempre de tamanho fixo.
vi.mock("node:crypto", async (original) => {
  const real = await original<typeof import("node:crypto")>();
  return { ...real, timingSafeEqual: vi.fn(real.timingSafeEqual) };
});

const PROJETO = "398864433880760367", ORG_DONA = "398856000000000001", USER_MAQUINA = "398870000000000099", KEY_ID = "398870000000000100";
const SEGREDO = "f3a9".repeat(16);   // 64 caracteres, como o openssl rand -hex 32 do runbook
const ORG = "300000000000000777";
const EMAIL = "marina.pinheiro@exemplo.com.br";

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const CHAVE_JSON = JSON.stringify({ type: "serviceaccount", keyId: KEY_ID, key: privateKey.export({ type: "pkcs1", format: "pem" }), userId: USER_MAQUINA });
const zitadel = new ZitadelSimulado(publicKey, USER_MAQUINA, KEY_ID);
let logs: string[] = [];

function env(extra: Record<string, string> = {}): Record<string, string> {
  return {
    LOG_LEVEL: "info", ZITADEL_URL: zitadel.url, ZITADEL_PROJETO_ID: PROJETO, ZITADEL_ORG_DONA_ID: ORG_DONA, ZITADEL_CHAVE: CHAVE_JSON,
    TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_HOSTNAME: "marcenaria.bronks.ia.br", VERSAO_TERMOS: "2026-11-11", ...extra,
  };
}
async function montar(e = env({ CADASTRO_INTERNO_SEGREDO: SEGREDO })): Promise<FastifyInstance> {
  const config = lerConfig(e);
  const c = config.cadastro!;
  const cliente = criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave });
  const app = criarApp({
    config, saga: null, turnstile: null, limites: limitesDoCadastro(Date.now),
    remocao: criarRemocaoDeOrganizacao({ zitadel: cliente, orgDonaId: c.orgDonaId }),
    destinoLog: { write: (l) => { logs.push(l); } },
  });
  await app.ready();
  return app;
}
const remover = (app: FastifyInstance, id = ORG, authorization: string | null = `Bearer ${SEGREDO}`) =>
  app.inject({ method: "DELETE", url: `/interno/organizacoes/${id}`, headers: authorization === null ? {} : { authorization } });

let app: FastifyInstance;
beforeAll(async () => { await zitadel.iniciar(); });
afterAll(async () => { await zitadel.parar(); });
beforeEach(async () => {
  zitadel.limpar();
  logs = [];
  zitadel.orgs.set(ORG, "Marcenaria Pinheiro · abc123");
  zitadel.orgs.set(ORG_DONA, "Esquadro");
  zitadel.usuarios.push({ id: "300000000000000888", org: ORG, username: EMAIL, email: EMAIL, inicializado: true });
  zitadel.usuarios.push({ id: "300000000000000999", org: ORG_DONA, username: "dono@esquadro", email: "dono@esquadro", inicializado: true });
  app = await montar();
});

describe("acesso à rota interna", () => {
  it("sem segredo, com segredo errado, com outro tamanho, ou com um token de usuário → 401, sem tocar no Zitadel", async () => {
    for (const a of [null, "Bearer ", `Bearer ${SEGREDO.slice(0, -1)}x`, `Bearer ${SEGREDO}0`, `Bearer ${SEGREDO.slice(0, 10)}`, SEGREDO, `Basic ${SEGREDO}`,
      "Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.assinatura"]) {
      const r = await remover(app, ORG, a);
      expect([a, r.statusCode, r.json().codigo]).toEqual([a, 401, "NAO_AUTENTICADO"]);
    }
    expect(zitadel.chamadas).toEqual([]);
    expect(zitadel.orgs.has(ORG)).toBe(true);
    expect(logs.join("\n")).not.toContain(SEGREDO.slice(0, 20));
  });

  it("comparação em tempo constante: sempre timingSafeEqual sobre resumos de 32 bytes, qualquer que seja o tamanho recebido", () => {
    const espiao = vi.mocked(cripto.timingSafeEqual);
    espiao.mockClear();
    for (const r of [undefined, "", "x", SEGREDO, SEGREDO + SEGREDO, "y".repeat(500)]) segredoConfere(r, SEGREDO);
    expect(espiao).toHaveBeenCalledTimes(6);
    for (const [a, b] of espiao.mock.calls) expect([(a as Buffer).length, (b as Buffer).length]).toEqual([32, 32]);
    expect(segredoConfere(SEGREDO, SEGREDO)).toBe(true);
    expect(segredoConfere(undefined, SEGREDO)).toBe(false);
    expect(segredoConfere(SEGREDO.toUpperCase(), SEGREDO)).toBe(false);
    expect(segredoDoCabecalho(["Bearer a", "Bearer b"])).toBeUndefined();
    expect(segredoDoCabecalho(`Bearer ${SEGREDO}`)).toBe(SEGREDO);
  });

  it("sem o Secret (CADASTRO_INTERNO_SEGREDO ausente): o serviço sobe e a rota responde 503", async () => {
    const semSegredo = await montar(env());
    const r = await remover(semSegredo);
    expect(r.statusCode).toBe(503);
    expect(zitadel.chamadas).toEqual([]);
    expect((await semSegredo.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
  });

  it("segredo inválido na configuração derruba a subida (erro de implantação)", () => {
    expect(() => lerConfig(env({ CADASTRO_INTERNO_SEGREDO: "curto" }))).toThrow(/CADASTRO_INTERNO_SEGREDO/);
    expect(lerConfig(env()).segredoInterno).toBeNull();
  });
});

describe("remoção da organização (R11a)", () => {
  it("remove a organização e, com ela, os usuários; repetir é idempotente (404 do Zitadel = já removida)", async () => {
    const r1 = await remover(app);
    expect(r1.statusCode).toBe(204);
    expect(zitadel.orgs.has(ORG)).toBe(false);
    expect(zitadel.usuarios.some((u) => u.org === ORG)).toBe(false);
    expect(zitadel.usuarios.some((u) => u.org === ORG_DONA)).toBe(true);   // vizinha intacta
    const del = zitadel.chamadas.filter((c) => c.operacao === "remover");
    expect(del.map((c) => [c.metodo, c.caminho])).toEqual([["DELETE", `/v2/organizations/${ORG}`]]);

    const r2 = await remover(app);
    expect(r2.statusCode).toBe(204);
    expect(zitadel.chamadas.filter((c) => c.operacao === "remover")).toHaveLength(2);
    const log = logs.join("\n");
    expect(log).toContain('"desfecho":"removida"');
    expect(log).toContain('"desfecho":"inexistente"');
    expect(log).not.toContain(EMAIL);
    expect(log).not.toContain("Pinheiro");
    expect(log).not.toContain(SEGREDO.slice(0, 20));
  });

  it("a organização dona do projeto Esquadro nunca é removida → 403, sem chamar o Zitadel", async () => {
    const r = await remover(app, ORG_DONA);
    expect([r.statusCode, r.json().codigo]).toEqual([403, "ORGANIZACAO_PROTEGIDA"]);
    expect(zitadel.chamadas.filter((c) => c.operacao === "remover")).toEqual([]);
    expect(zitadel.orgs.has(ORG_DONA)).toBe(true);
  });

  it("Zitadel fora → 503 (o projeto-svc tenta de novo na próxima volta); id inválido → 422", async () => {
    zitadel.falhar("remover", 503, "unavailable");
    expect((await remover(app)).statusCode).toBe(503);
    expect(zitadel.orgs.has(ORG)).toBe(true);
    expect((await remover(app)).statusCode).toBe(204);
    for (const id of ["abc", "1".repeat(31), "..%2F..%2Fv2%2Fusers"]) expect([id, (await remover(app, id)).statusCode]).toEqual([id, 422]);
  });

  it("a rota interna não aceita outros métodos nem vive sob /v1 (o BFF só repassa /v1/*)", async () => {
    expect((await app.inject({ method: "GET", url: `/interno/organizacoes/${ORG}`, headers: { authorization: `Bearer ${SEGREDO}` } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/v1/organizacoes/${ORG}`, headers: { authorization: `Bearer ${SEGREDO}` } })).statusCode).toBe(404);
    expect(zitadel.orgs.has(ORG)).toBe(true);
  });
});

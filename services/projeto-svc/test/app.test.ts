// Serviço esqueleto da Fase F1: prova o "caminho até produção" (docs/08-microservicos/servicos.md §5).
import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { CORE_VERSION, PLANOS_PADRAO } from "@esquadro/core";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

const config = lerConfig({ PORT: "8080", SERVICE_VERSION: "1.2.3", LOG_LEVEL: "silent" });

describe("chassis do serviço", () => {
  it("GET /healthz responde 200 (liveness não depende de dependências)", async () => {
    app = criarApp({ config, verificacoes: [async () => { throw new Error("banco fora"); }] });
    const r = await app.inject({ method: "GET", url: "/healthz" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "ok" });
  });

  it("GET /readyz responde 200 quando todas as verificações passam", async () => {
    app = criarApp({ config, verificacoes: [async () => {}] });
    const r = await app.inject({ method: "GET", url: "/readyz" });
    expect(r.statusCode).toBe(200);
  });

  it("GET /readyz responde 503 em problem+json quando uma dependência falha", async () => {
    app = criarApp({ config, verificacoes: [async () => { throw new Error("banco fora"); }] });
    const r = await app.inject({ method: "GET", url: "/readyz" });
    expect(r.statusCode).toBe(503);
    expect(r.headers["content-type"]).toContain("application/problem+json");
    expect(r.json()).toMatchObject({ status: 503, codigo: "SERVICO_INDISPONIVEL" });
  });

  it("GET /v1/info expõe versão do serviço e do core (front compara coreVersion — ADR-0005)", async () => {
    app = criarApp({ config, verificacoes: [] });
    const r = await app.inject({ method: "GET", url: "/v1/info" });
    expect(r.json()).toEqual({ servico: "projeto-svc", versao: "1.2.3", coreVersion: CORE_VERSION });
  });

  it("rota inexistente → 404 em RFC 9457 com código estável", async () => {
    app = criarApp({ config, verificacoes: [] });
    const r = await app.inject({ method: "GET", url: "/nao-existe" });
    expect(r.statusCode).toBe(404);
    expect(r.headers["content-type"]).toContain("application/problem+json");
    expect(r.json()).toMatchObject({ type: "https://esquadro.app/erros/RECURSO_NAO_ENCONTRADO", status: 404, codigo: "RECURSO_NAO_ENCONTRADO" });
  });

  it("erro inesperado → 500 sem vazar detalhes internos", async () => {
    app = criarApp({ config, verificacoes: [] });
    app.get("/explode", async () => { throw new Error("segredo interno: senha=123"); });
    const r = await app.inject({ method: "GET", url: "/explode" });
    expect(r.statusCode).toBe(500);
    expect(r.body).not.toContain("senha");
    expect(r.json()).toMatchObject({ codigo: "ERRO_INTERNO" });
  });

  it("cabeçalhos de segurança em toda resposta", async () => {
    app = criarApp({ config, verificacoes: [] });
    const r = await app.inject({ method: "GET", url: "/healthz" });
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["referrer-policy"]).toBe("no-referrer");
    expect(r.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("configuração (12-factor)", () => {
  it("usa padrões seguros", () => {
    expect(lerConfig({})).toEqual({
      porta: 8080, host: "0.0.0.0", nivelLog: "info", versao: "0.0.0-dev", tempoEncerramentoMs: 20000,
      // planos provisórios, nenhuma cortesia e cobrança DESLIGADA (ADR-0021 §4)
      assinatura: { planos: PLANOS_PADRAO, cortesia: new Set(), cobrancaHabilitada: false, urlApp: null, termosExclusaoDesde: null }, infinitepayHandle: null,
      // F8.2: exclusão do teste DESLIGADA, sem Termos novos, sem cadastro-svc e sem segredo
      exclusao: { habilitada: false, intervaloMs: 15 * 60_000, cadastroUrl: null, segredo: null },
    });
  });

  it("rejeita porta inválida e nível de log desconhecido", () => {
    expect(() => lerConfig({ PORT: "abc" })).toThrow(/PORT/);
    expect(() => lerConfig({ PORT: "70000" })).toThrow(/PORT/);
    expect(() => lerConfig({ LOG_LEVEL: "verboso" })).toThrow(/LOG_LEVEL/);
  });
});

// F3.5b — cobrança pela InfinitePay (SPEC-007 R10–R10a, Z30; T-SPEC-007-05/19/20/21; contrato 1.13.0) com Postgres real
// e o Checkout da InfinitePay simulado (mesmos campos da documentação).
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import pgLib from "pg";
import { DIA_MS, somarMeses } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioAssinatura } from "../src/modulos/assinatura/repositorio";
import { criarServicoAssinatura } from "../src/modulos/assinatura/servico";
import { API_CHECKOUT, criarInfinitePay, urlDoCheckout } from "../src/modulos/assinatura/infinitepay";

const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
const HANDLE = "bruno-fernandes-x3v";
const APP = "https://marcenaria.bronks.ia.br";
let pool: pgLib.Pool;
let app: FastifyInstance;
let desligado: FastifyInstance;
let token: (org: string, papeis?: string[]) => Promise<string>;
let relogio = Date.UTC(2026, 10, 12, 15);
let seq = 800;
const novaOrg = () => `3988560000000${String(++seq).padStart(5, "0")}`;

/** InfinitePay simulada: pagamentos "reais" registrados por (order_nsu, transaction_nsu, slug). */
const ip = {
  links: [] as Array<Record<string, unknown>>,
  checks: [] as Array<Record<string, unknown>>,
  pagos: new Map<string, { amount: number; paid_amount: number; installments: number; capture_method: string }>(),
  respostaLink: null as unknown,
  fora: false,
  limpar() { this.links = []; this.checks = []; this.pagos.clear(); this.respostaLink = null; this.fora = false; },
};
const chave = (o: string, t: string, s: string) => `${o}|${t}|${s}`;
const fetchIp = (async (url: string, init?: RequestInit) => {
  const corpo = JSON.parse(String(init?.body));
  if (ip.fora) return new Response("erro", { status: 502 });
  if (url === `${API_CHECKOUT}/links`) {
    ip.links.push(corpo);
    return Response.json(ip.respostaLink ?? { url: `https://checkout.infinitepay.io/${HANDLE}/${corpo.order_nsu.slice(0, 8)}` });
  }
  if (url === `${API_CHECKOUT}/payment_check`) {
    ip.checks.push(corpo);
    const p = corpo.handle === HANDLE ? ip.pagos.get(chave(corpo.order_nsu, corpo.transaction_nsu, corpo.slug)) : undefined;
    return Response.json(p ? { success: true, paid: true, ...p } : { success: false, paid: false, amount: 0, paid_amount: 0, installments: 0, capture_method: "" });
  }
  return new Response("?", { status: 404 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  token = (org, papeis = ["dono"]) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": org,
    [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const montar = async (env: Record<string, string>) => {
    const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO, ...env });
    const a = criarApp({
      config, verificacoes: [], projetos: criarRepositorioProjetos(pool),
      assinatura: criarServicoAssinatura({
        repo: criarRepositorioAssinatura(pool), config: config.assinatura, agora: () => relogio,
        infinitepay: config.infinitepayHandle ? criarInfinitePay({ handle: config.infinitepayHandle, fetch: fetchIp }) : null,
      }),
      autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
      agora: () => relogio,
    });
    await a.ready();
    return a;
  };
  app = await montar({ COBRANCA_HABILITADA: "true", INFINITEPAY_HANDLE: `$${HANDLE}`, APP_URL: APP });
  desligado = await montar({});
});
afterAll(async () => { await app.close(); await desligado.close(); await pool.end(); });
beforeEach(() => ip.limpar());

const pedir = async (org: string, method: "GET" | "POST", url: string, payload?: object, papeis?: string[], a = app) =>
  a.inject({ method, url, headers: { authorization: await token(org, papeis) }, ...(payload ? { payload } : {}) });
const assinatura = async (org: string) => (await pedir(org, "GET", "/v1/assinatura")).json();
const cobrar = (org: string, plano = "prata", ciclo = "mensal") => pedir(org, "POST", "/v1/assinatura/cobrancas", { plano, ciclo });
const webhook = (corpo: object, cip = "198.51.100.7") => app.inject({ method: "POST", url: "/v1/cobrancas/webhook", payload: corpo, headers: { "x-cliente-ip": cip } });
/** O comprador paga o link na InfinitePay (registro "real" que o payment_check enxerga). */
function pagar(orderNsu: string, valor: number, extra: Partial<{ paid_amount: number; installments: number; capture_method: string }> = {}) {
  const t = `T${Math.random().toString(36).slice(2, 10)}`, s = `s${Math.random().toString(36).slice(2, 8)}`;
  ip.pagos.set(chave(orderNsu, t, s), { amount: valor, paid_amount: valor, installments: 1, capture_method: "pix", ...extra });
  return { transaction_nsu: t, invoice_slug: s };
}

describe("pedir cobrança (R10)", () => {
  it("desligada (valores provisórios) → 409 COBRANCA_DESABILITADA, sem chamar a InfinitePay", async () => {
    const r = await pedir(novaOrg(), "POST", "/v1/assinatura/cobrancas", { plano: "prata", ciclo: "mensal" }, undefined, desligado);
    expect(r.statusCode).toBe(409);
    expect(r.json().codigo).toBe("COBRANCA_DESABILITADA");
    expect(ip.links).toHaveLength(0);
  });

  it("cria o link só com handle e item (sem dados do cliente), retorno e webhook do app; reaproveita por 7 dias", async () => {
    const org = novaOrg();
    const r = await cobrar(org);
    expect(r.statusCode).toBe(201);
    const k = r.json();
    expect(k).toMatchObject({ plano: "prata", ciclo: "mensal", valor: 39_700, url: expect.stringMatching(/^https:\/\/checkout\.infinitepay\.io\//) });
    expect(ip.links).toEqual([{
      handle: HANDLE, items: [{ quantity: 1, price: 39_700, description: "Esquadro — plano Prata (mensal)" }], order_nsu: k.id,
      redirect_url: `${APP}/?retorno=pagamento&cobranca=${k.id}`, webhook_url: `${APP}/v1/cobrancas/webhook`,
    }]);
    expect((await assinatura(org)).cobrancaPendente).toEqual(k);

    expect((await cobrar(org)).json().id).toBe(k.id);                       // mesmo plano e ciclo: o mesmo link
    expect(ip.links).toHaveLength(1);
    expect((await cobrar(org, "prata", "anual")).json()).toMatchObject({ ciclo: "anual", valor: 397_000 });
    relogio += 8 * DIA_MS;
    try { expect((await cobrar(org)).json().id).not.toBe(k.id); } finally { relogio -= 8 * DIA_MS; }
  });

  it("só o dono; ids antigos (indústria, oficina, inicial) não existem na entrada", async () => {
    expect((await pedir(novaOrg(), "POST", "/v1/assinatura/cobrancas", { plano: "prata", ciclo: "mensal" }, ["projetista"])).statusCode).toBe(403);
    for (const antigo of ["industria", "oficina", "inicial"]) expect((await cobrar(novaOrg(), antigo)).statusCode).toBe(422);
    expect(ip.links).toHaveLength(0);
  });

  it("InfinitePay fora, ou resposta sem link https da InfinitePay → 503 e nada gravado", async () => {
    const org = novaOrg();
    ip.fora = true;
    expect((await cobrar(org)).statusCode).toBe(503);
    ip.fora = false;
    ip.respostaLink = { url: "https://golpe.exemplo.com/pagar" };
    expect((await cobrar(org)).statusCode).toBe(503);
    expect((await assinatura(org)).cobrancaPendente).toBeNull();
  });

  it("urlDoCheckout aceita os nomes prováveis do campo e só domínio da InfinitePay", () => {
    expect(urlDoCheckout({ url: "https://checkout.infinitepay.io/x/1" })).toBe("https://checkout.infinitepay.io/x/1");
    expect(urlDoCheckout({ link: "https://pay.infinitepay.io/a" })).toBe("https://pay.infinitepay.io/a");
    expect(urlDoCheckout({ data: { checkout_url: "https://infinitepay.io/c" } })).toBe("https://infinitepay.io/c");
    expect(urlDoCheckout({ url: "http://checkout.infinitepay.io/x" })).toBeNull();
    expect(urlDoCheckout({ url: "https://infinitepay.io.golpe.com/x" })).toBeNull();
    expect(urlDoCheckout(null)).toBeNull();
  });
});

describe("confirmação no servidor (R10, Z30)", () => {
  it("T-SPEC-007-20 pelo webhook: Prata mensal pago no 3º dia do teste → ativa até fim do teste + 1 mês", async () => {
    const org = novaOrg();
    const antes = await assinatura(org);
    relogio += 3 * DIA_MS;
    try {
      const k = (await cobrar(org)).json();
      const pago = pagar(k.id, 39_700, { installments: 1, capture_method: "pix" });
      const r = await webhook({ order_nsu: k.id, ...pago, amount: 39_700, paid: true });
      expect(r.statusCode).toBe(200);
      expect(ip.checks).toEqual([{ handle: HANDLE, order_nsu: k.id, transaction_nsu: pago.transaction_nsu, slug: pago.invoice_slug }]);
      const a = await assinatura(org);
      expect(a).toMatchObject({ plano: "prata", situacao: "ativa", planoPago: "prata", cobrancaPendente: null });
      expect(a.fimPago).toBe(new Date(somarMeses(Date.parse(antes.fimTeste), 1)).toISOString());
    } finally { relogio -= 3 * DIA_MS; }
  });

  it("T-SPEC-007-19: webhook forjado (paid no corpo), mas o payment_check não confirma → nada muda", async () => {
    const org = novaOrg();
    const k = (await cobrar(org)).json();
    const r = await webhook({ order_nsu: k.id, invoice_slug: "forjado", transaction_nsu: "forjado", paid: true, amount: 39_700, paid_amount: 39_700 });
    expect(r.statusCode).toBe(200);
    expect(await assinatura(org)).toMatchObject({ situacao: "teste", planoPago: null });
  });

  it("valor diferente do da cobrança (link de R$ 1,00 com o order_nsu de outra) → não credita", async () => {
    const org = novaOrg();
    const k = (await cobrar(org)).json();
    const pago = pagar(k.id, 100);
    expect((await pedir(org, "POST", `/v1/assinatura/cobrancas/${k.id}/confirmar`, { slug: pago.invoice_slug, transactionNsu: pago.transaction_nsu })).json())
      .toEqual({ resultado: "nao_confirmada" });
    expect((await assinatura(org)).planoPago).toBeNull();
  });

  it("T-SPEC-007-05: webhook 3× e retorno do navegador, ao mesmo tempo → um crédito só", async () => {
    const org = novaOrg();
    const k = (await cobrar(org, "ouro", "anual")).json();
    const pago = pagar(k.id, 549_000, { paid_amount: 431_000, installments: 12, capture_method: "credit_card" });
    const rs = await Promise.all([
      webhook({ order_nsu: k.id, ...pago }), webhook({ order_nsu: k.id, ...pago }), webhook({ order_nsu: k.id, ...pago }),
      pedir(org, "POST", `/v1/assinatura/cobrancas/${k.id}/confirmar`, { slug: pago.invoice_slug, transactionNsu: pago.transaction_nsu }),
    ]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200, 200, 200]);
    const a = await assinatura(org);
    expect(a).toMatchObject({ plano: "ouro", situacao: "ativa" });
    expect(a.fimPago).toBe(new Date(somarMeses(Date.parse(a.fimTeste), 12)).toISOString());   // 12 meses, uma vez só
    const creditos = await pool.query("SELECT count(*)::int AS n FROM assinatura.credito WHERE cobranca_id = $1", [k.id]).catch(() => null);
    expect(creditos).toBeNull();   // a aplicação não lê créditos sem empresa definida (RLS)
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantDaOrganizacao(org)]);
      const l = (await c.query("SELECT valor_pago, metodo, parcelas, origem FROM assinatura.credito WHERE cobranca_id = $1", [k.id])).rows;
      expect(l).toHaveLength(1);
      expect(l[0]).toMatchObject({ valor_pago: 431_000, metodo: "credit_card", parcelas: 12 });
      // append-only: nem UPDATE nem DELETE nos créditos; a assinatura só muda plano e fim do pago
      await expect(c.query("DELETE FROM assinatura.credito")).rejects.toThrow(/permission denied/);
    } finally { await c.query("ROLLBACK"); c.release(); }
    // retorno repetido depois: ja_creditada
    expect((await pedir(org, "POST", `/v1/assinatura/cobrancas/${k.id}/confirmar`, { slug: pago.invoice_slug, transactionNsu: pago.transaction_nsu })).json())
      .toEqual({ resultado: "ja_creditada" });
  });

  it("T-SPEC-007-21: transação já creditada chega para outra cobrança (de outra empresa) → recusada", async () => {
    const a = novaOrg(), b = novaOrg();
    const ka = (await cobrar(a)).json(), kb = (await cobrar(b)).json();
    const pago = pagar(ka.id, 39_700);
    expect((await webhook({ order_nsu: ka.id, ...pago })).statusCode).toBe(200);
    // a mesma transação "aparece" válida também para a cobrança da B (cenário de replay/defeito do provedor)
    ip.pagos.set(chave(kb.id, pago.transaction_nsu, pago.invoice_slug), { amount: 39_700, paid_amount: 39_700, installments: 1, capture_method: "pix" });
    expect((await pedir(b, "POST", `/v1/assinatura/cobrancas/${kb.id}/confirmar`, { slug: pago.invoice_slug, transactionNsu: pago.transaction_nsu })).json())
      .toEqual({ resultado: "transacao_reutilizada" });
    expect((await assinatura(b)).planoPago).toBeNull();
  });

  it("troca de plano: o restante do Prata vira dias de Ouro", async () => {
    const org = novaOrg();
    const k1 = (await cobrar(org)).json();
    await webhook({ order_nsu: k1.id, ...pagar(k1.id, 39_700) });
    const fim1 = Date.parse((await assinatura(org)).fimPago);
    relogio += 20 * DIA_MS;
    try {
      const k2 = (await cobrar(org, "ouro", "mensal")).json();
      await webhook({ order_nsu: k2.id, ...pagar(k2.id, 54_900) });
      const a = await assinatura(org);
      const dias = Math.floor(((fim1 - relogio) / DIA_MS) * 39_700 / 54_900);
      expect(a).toMatchObject({ plano: "ouro", planoPago: "ouro" });
      expect(a.fimPago).toBe(new Date(somarMeses(relogio + dias * DIA_MS, 1)).toISOString());
    } finally { relogio -= 20 * DIA_MS; }
  });

  it("retorno: cobrança de outra empresa → 404; InfinitePay fora → 503 (webhook também, para reenviar)", async () => {
    const a = novaOrg(), b = novaOrg();
    const k = (await cobrar(a)).json();
    expect((await pedir(b, "POST", `/v1/assinatura/cobrancas/${k.id}/confirmar`, { slug: "s", transactionNsu: "t" })).statusCode).toBe(404);
    ip.fora = true;
    expect((await pedir(a, "POST", `/v1/assinatura/cobrancas/${k.id}/confirmar`, { slug: "s", transactionNsu: "t" })).statusCode).toBe(503);
    expect((await webhook({ order_nsu: k.id, invoice_slug: "s", transaction_nsu: "t" })).statusCode).toBe(503);
  });

  it("webhook com order_nsu desconhecido, malformado ou incompleto → 200 sem consultar a InfinitePay", async () => {
    expect((await webhook({ order_nsu: "00000000-0000-4000-8000-000000000000", invoice_slug: "s", transaction_nsu: "t" })).statusCode).toBe(200);
    expect((await webhook({ order_nsu: "' OR 1=1 --", invoice_slug: "s", transaction_nsu: "t" })).statusCode).toBe(200);
    expect((await webhook({ order_nsu: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(200);
    expect(ip.checks).toHaveLength(0);
    expect((await app.inject({ method: "POST", url: "/v1/cobrancas/webhook", payload: "não é json", headers: { "content-type": "application/json" } })).statusCode).toBe(400);
  });

  it("webhook: 60 por minuto por IP → 429", async () => {
    const rs = [];
    for (let i = 0; i < 61; i++) rs.push((await webhook({ order_nsu: "x" }, "203.0.113.200")).statusCode);
    expect(rs.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(rs[60]).toBe(429);
    expect((await webhook({ order_nsu: "x" }, "203.0.113.201")).statusCode).toBe(200);
  });
});

describe("configuração", () => {
  it("cobrança ligada exige handle e APP_URL; handle aceita com ou sem $", () => {
    expect(() => lerConfig({ COBRANCA_HABILITADA: "true" })).toThrow(/INFINITEPAY_HANDLE e APP_URL/);
    expect(() => lerConfig({ INFINITEPAY_HANDLE: "Com Espaço" })).toThrow(/INFINITEPAY_HANDLE/);
    expect(() => lerConfig({ APP_URL: "http://inseguro" })).toThrow(/APP_URL/);
    expect(lerConfig({ INFINITEPAY_HANDLE: "$bruno-fernandes-x3v" }).infinitepayHandle).toBe("bruno-fernandes-x3v");
  });
});

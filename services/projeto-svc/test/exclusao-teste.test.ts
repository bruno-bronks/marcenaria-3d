// Z47 — exclusão da conta de teste nunca paga (F8.2; SPEC-007 R9a, R11a; ADR-0031) com Postgres real e os MESMOS papéis
// da produção (a aplicação é esquadro_app, sem BYPASSRLS; quem apaga é a função SECURITY DEFINER da migração 15).
// As tabelas da empresa são descobertas pelo catálogo do banco (toda coluna tenant_id): tabela nova sem semente aqui ou
// sem exclusão na função faz este teste falhar.
import { randomBytes, randomUUID, type webcrypto } from "node:crypto";
import type { FastifyInstance } from "fastify";
import fc from "fast-check";
import pg from "pg";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { DIA_MS, EXCLUSAO_ESPERA_MS } from "@esquadro/core";
import { autenticadorOidc, tenantDaOrganizacao } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { migrar } from "../src/adapters/out/db/migrador";
import { criarPool } from "../src/adapters/out/db/pool";
import { criarRepositorioProjetos } from "../src/adapters/out/db/repositorio-projetos";
import { criarRepositorioAssinatura } from "../src/modulos/assinatura/repositorio";
import { criarServicoAssinatura } from "../src/modulos/assinatura/servico";
import { criarServicoCreditosIa } from "../src/modulos/assinatura/creditos-ia";
import type { InfinitePay } from "../src/modulos/assinatura/infinitepay";
import {
  criarRemovedorDeOrganizacao, criarRotinaExclusao, excluirConta, iniciarExclusaoSeHabilitada, type ResumoVolta,
} from "../src/modulos/assinatura/exclusao-teste";

const HORA = 3_600_000;
const ISSUER = "https://auth.exemplo.com", PROJETO = "398864433880760367";
// Dados pessoais "marcados" na empresa: nenhum deles pode aparecer no log nem no registro da exclusão.
const EMAIL = "marina.pinheiro@exemplo.com.br", NOME_EMPRESA = "Marcenaria Pinheiro";

let pool: pg.Pool;
let su: pg.Client;
let seq = 0;
const novaOrg = () => `39886${String(Date.now() % 1e7).padStart(7, "0")}${String(++seq).padStart(6, "0")}`;

beforeAll(async () => {
  await migrar(inject("urlDono"));
  pool = criarPool(inject("urlApp"));
  su = new pg.Client({ connectionString: inject("urlSu") });
  await su.connect();
});
afterAll(async () => { await su.end(); await pool.end(); });

// ---------- descoberta genérica das tabelas da empresa ----------
const AUDITORIA = "assinatura.exclusoes_conta";
async function tabelasDaEmpresa(): Promise<string[]> {
  const { rows } = await su.query<{ t: string }>(`SELECT DISTINCT table_schema || '.' || table_name AS t FROM information_schema.columns
    WHERE column_name = 'tenant_id' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1`);
  return rows.map((r) => r.t).filter((t) => t !== AUDITORIA);
}
/** Impressão digital do conteúdo de cada tabela, por empresa (md5 das linhas ordenadas). */
async function digitais(tenants: string[]): Promise<Map<string, Record<string, string>>> {
  const m = new Map<string, Record<string, string>>(tenants.map((t) => [t, {}]));
  for (const tab of await tabelasDaEmpresa()) {
    const { rows } = await su.query<{ tenant_id: string; n: string; h: string }>(
      `SELECT x.tenant_id::text, count(*)::text AS n, md5(string_agg(x::text, '|' ORDER BY x::text)) AS h FROM ${tab} x WHERE x.tenant_id = ANY($1::uuid[]) GROUP BY x.tenant_id`, [tenants]);
    for (const r of rows) m.get(r.tenant_id)![tab] = `${r.n}:${r.h}`;
  }
  return m;
}

// ---------- empresas de cada tipo (Z47) ----------
type Tipo = "cortesia" | "paga" | "sem_marca" | "em_teste" | "vencida_menos_24h" | "vencida_mais_24h" | "cobranca_recente" | "sem_organizacao";
const TIPOS: readonly Tipo[] = ["cortesia", "paga", "sem_marca", "em_teste", "vencida_menos_24h", "vencida_mais_24h", "cobranca_recente", "sem_organizacao"];
const EXCLUIVEIS: ReadonlySet<Tipo> = new Set(["vencida_mais_24h"]);
interface Empresa { tipo: Tipo; org: string; tenant: string; cobranca: string }
/** Toda empresa de cortesia criada neste arquivo (a configuração de cortesia vale para todas as rotinas). */
const CORTESIA = new Set<string>();

/** Semeia TODAS as tabelas da empresa (superusuário: passa por cima do RLS, como um backup restaurado). */
async function semear(tipo: Tipo, desvioH = 0): Promise<Empresa> {
  const org = novaOrg(), t = tenantDaOrganizacao(org);
  if (tipo === "cortesia") CORTESIA.add(t);
  const agora = Date.now();
  const fimTeste = {
    cortesia: agora - 30 * DIA_MS, paga: agora - 60 * DIA_MS, sem_marca: agora - 30 * DIA_MS, em_teste: agora + 3 * DIA_MS + desvioH * HORA,
    vencida_menos_24h: agora - 23 * HORA + desvioH * 60_000, vencida_mais_24h: agora - 25 * HORA - desvioH * HORA,
    cobranca_recente: agora - 3 * DIA_MS, sem_organizacao: agora - 30 * DIA_MS,
  }[tipo];
  const paga = tipo === "paga";
  const q = (sql: string, p: unknown[]) => su.query(sql, p);
  await q(`INSERT INTO assinatura.assinatura (tenant_id, fim_teste, plano_pago, fim_pago, excluir_ao_fim_do_teste, organizacao) VALUES ($1, $2, $3, $4, $5, $6)`,
    [t, new Date(fimTeste), paga ? "bronze" : null, paga ? new Date(agora - 20 * DIA_MS) : null, tipo !== "sem_marca", tipo === "sem_organizacao" ? null : org]);
  const cobranca = randomUUID();
  await q(`INSERT INTO assinatura.cobranca (id, tenant_id, plano, ciclo, valor, url, criada_em) VALUES ($1, $2, 'bronze', 'mensal', 29700, 'https://checkout.infinitepay.io/x', $3)`,
    [cobranca, t, new Date(tipo === "cobranca_recente" ? agora - 2 * HORA : agora - 5 * DIA_MS)]);
  if (paga) await q(`INSERT INTO assinatura.credito (cobranca_id, tenant_id, transacao, slug, valor_pago, origem, fim_pago_depois) VALUES ($1, $2, $3, 's', 29700, 'webhook', $4)`,
    [cobranca, t, `T-${randomUUID()}`, new Date(agora - 20 * DIA_MS)]);
  await q(`INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em) VALUES ($1, $2, 'pergunta', 10, '2026-12', now())`, [t, randomUUID()]);
  await q(`INSERT INTO projeto (tenant_id, id, nome, rev, documento) VALUES ($1, 'p1', 'Cozinha da Marina', 1, '{}')`, [t]);
  await q(`INSERT INTO projeto_revisao (tenant_id, projeto_id, rev, documento, autor) VALUES ($1, 'p1', 1, '{}', 'u')`, [t]);
  await q(`INSERT INTO op_log_recebido (tenant_id, projeto_id, dispositivo_id, seq, comando, resultado, rev_resultante) VALUES ($1, 'p1', 'd1', 1, '{}', 'aplicada', 1)`, [t]);
  await q(`INSERT INTO catalogo.item (tenant_id, ref, item, atualizado_por) VALUES ($1, 'MDF15', '{"ref":"MDF15"}', 'u')`, [t]);
  await q(`INSERT INTO catalogo.item_historico (tenant_id, ref, item, autor) VALUES ($1, 'MDF15', '{"ref":"MDF15"}', 'u')`, [t]);
  await q(`INSERT INTO catalogo.compatibilidade (tenant_id, id, tipo, de, para, criado_por) VALUES ($1, $2, 'substitui', 'A', 'B', 'u')`, [t, randomUUID()]);
  const orc = randomUUID(), ordem = randomUUID();
  await q(`INSERT INTO comercial.orcamento (tenant_id, id, projeto_id, versao, projeto_rev, snapshot, hash, total_centavos, emitido_em, valido_ate, emitido_por)
    VALUES ($1, $2, 'p1', 1, 1, '{}', $3, 100, now(), now() + interval '10 days', 'u')`, [t, orc, randomBytes(32).toString("hex")]);
  await q(`INSERT INTO comercial.orcamento_evento (tenant_id, orcamento_id, tipo, autor) VALUES ($1, $2, 'emitido', 'u')`, [t, orc]);
  await q(`INSERT INTO comercial.link_publico (tenant_id, id, orcamento_id, token_hash, criado_por) VALUES ($1, $2, $3, $4, 'u')`, [t, randomUUID(), orc, randomBytes(32).toString("hex")]);
  await q(`INSERT INTO public.outbox (tenant_id, tipo, assunto, dados) VALUES ($1, 'x', 'esquadro.teste', '{}')`, [t]);
  await q(`INSERT INTO producao.ordem (tenant_id, id, numero, orcamento_id, projeto_id, projeto_rev, versao, status) VALUES ($1, $2, 1, $3, 'p1', 1, 1, 'a_fazer')`, [t, ordem, orc]);
  await q(`INSERT INTO producao.ordem_evento (tenant_id, ordem_id, para, autor) VALUES ($1, $2, 'a_fazer', 'u')`, [t, ordem]);
  await q(`INSERT INTO empresa.perfil (tenant_id, nome, email) VALUES ($1, $2, $3)`, [t, NOME_EMPRESA, EMAIL]);
  const doc = randomUUID();
  await q(`INSERT INTO conhecimento.documento (tenant_id, id, titulo, nome_arquivo, paginas, caracteres, trechos, criado_por) VALUES ($1, $2, 'Ficha', 'f.pdf', 1, 10, 1, 'u')`, [t, doc]);
  await q(`INSERT INTO conhecimento.trecho (tenant_id, documento_id, ordem, pagina, texto, texto_busca) VALUES ($1, $2, 0, 1, 'texto', 'texto')`, [t, doc]);
  return { tipo, org, tenant: t, cobranca };
}

/** Em série: o cliente do superusuário é um só (consultas paralelas no mesmo cliente são obsoletas no pg). */
async function semearTodas(lista: ReadonlyArray<{ tipo: Tipo; desvio?: number }>): Promise<Empresa[]> {
  const r: Empresa[] = [];
  for (const x of lista) r.push(await semear(x.tipo, x.desvio ?? 0));
  return r;
}

interface Rotina { rotina: ReturnType<typeof criarRotinaExclusao>; removidas: string[]; logs: string[]; falharZitadel: { vezes: number } }
function montarRotina(cortesia: Iterable<string> = CORTESIA): Rotina {
  const removidas: string[] = [], logs: string[] = [];
  const falharZitadel = { vezes: 0 };
  const registrar = (nivel: string) => (o: object, m: string) => { logs.push(JSON.stringify({ nivel, m, ...o })); };
  const rotina = criarRotinaExclusao({
    pool, cortesia: new Set(cortesia), log: { info: registrar("info"), warn: registrar("warn"), error: registrar("error") },
    removerOrganizacao: async (o) => {
      if (falharZitadel.vezes > 0) { falharZitadel.vezes--; throw new Error("cadastro-svc respondeu 503"); }
      removidas.push(o);
    },
  });
  return { rotina, removidas, logs, falharZitadel };
}
const registro = async (tenant: string) =>
  (await su.query("SELECT organizacao, motivo, zitadel_pendente, cobrancas::text[] AS cobrancas FROM assinatura.exclusoes_conta WHERE tenant_id = $1", [tenant])).rows[0];

describe("Z47 — só as excluíveis somem; vizinhas intactas em TODAS as tabelas; idempotente", () => {
  it("a semente cobre toda tabela com tenant_id (tabela nova sem semente quebra este teste)", async () => {
    const amostra = await semearTodas([{ tipo: "paga" }, { tipo: "vencida_mais_24h" }]);
    const d = await digitais(amostra.map((e) => e.tenant));
    const tabelas = await tabelasDaEmpresa();
    expect(tabelas.length).toBeGreaterThanOrEqual(19);
    for (const tab of tabelas) expect([tab, [...d.values()].some((x) => tab in x)]).toEqual([tab, true]);
  });

  it("propriedade: empresas aleatórias × rotina repetida — some exatamente quem é excluível; o resto fica byte a byte", async () => {
    await fc.assert(fc.asyncProperty(
      fc.array(fc.record({ tipo: fc.constantFrom(...TIPOS), desvio: fc.integer({ min: 0, max: 48 }) }), { minLength: 0, maxLength: 6 }),
      async (extras) => {
        // Uma de cada tipo, sempre, mais as aleatórias.
        const empresas = await semearTodas([...TIPOS.map((tipo) => ({ tipo })), ...extras]);
        const tenants = empresas.map((e) => e.tenant);
        const antes = await digitais(tenants);
        const r = montarRotina();

        const v1 = (await r.rotina.executar())!;
        expect(v1).not.toBeNull();
        const depois = await digitais(tenants);
        for (const e of empresas) {
          if (EXCLUIVEIS.has(e.tipo)) {
            expect([e.tipo, depois.get(e.tenant)]).toEqual([e.tipo, {}]);   // nenhuma linha em nenhuma tabela
            expect(await registro(e.tenant)).toEqual({ organizacao: e.org, motivo: "teste_nao_pago", zitadel_pendente: false, cobrancas: [e.cobranca] });
            expect(r.removidas.filter((o) => o === e.org)).toHaveLength(1);
          } else {
            expect([e.tipo, depois.get(e.tenant)]).toEqual([e.tipo, antes.get(e.tenant)]);
            expect(await registro(e.tenant)).toBeUndefined();
            expect(r.removidas).not.toContain(e.org);
          }
        }
        // Repetir não muda nada (nem o registro, nem o Zitadel).
        const regs = await su.query("SELECT * FROM assinatura.exclusoes_conta WHERE tenant_id = ANY($1::uuid[]) ORDER BY tenant_id", [tenants]);
        await r.rotina.executar();
        expect(await digitais(tenants)).toEqual(depois);
        expect((await su.query("SELECT * FROM assinatura.exclusoes_conta WHERE tenant_id = ANY($1::uuid[]) ORDER BY tenant_id", [tenants])).rows).toEqual(regs.rows);
        expect(r.removidas.filter((o) => empresas.some((e) => e.org === o))).toHaveLength(empresas.filter((e) => EXCLUIVEIS.has(e.tipo)).length);
        // Log: contagens e ids, nunca dado pessoal.
        const log = r.logs.join("\n");
        expect(log).toContain('"m":"conta.excluida"');
        expect(log).toContain('"m":"exclusao_teste.volta"');
        expect(log).not.toContain(EMAIL);
        expect(log).not.toContain(NOME_EMPRESA);
        expect(log).not.toContain("Marina");
      },
    ), { numRuns: 4 });
  });

  it("o registro de auditoria não guarda dado pessoal (só ids, instante, motivo e cobranças)", async () => {
    const e = await semear("vencida_mais_24h");
    await montarRotina().rotina.executar();
    const linha = (await su.query("SELECT row_to_json(x)::text AS j FROM assinatura.exclusoes_conta x WHERE tenant_id = $1", [e.tenant])).rows[0].j as string;
    expect(Object.keys(JSON.parse(linha)).sort()).toEqual(["cobrancas", "excluida_em", "motivo", "organizacao", "tenant_id", "zitadel_pendente", "zitadel_removida_em"]);
    expect(linha).not.toContain(EMAIL);
    expect(linha).not.toContain(NOME_EMPRESA);
  });
});

describe("Z47 — concorrência", () => {
  it("duas rotinas simultâneas (duas réplicas): uma exclusão e uma remoção no Zitadel por empresa", async () => {
    const es = await semearTodas([{ tipo: "vencida_mais_24h" }, { tipo: "vencida_mais_24h" }, { tipo: "paga" }]);
    const a = montarRotina(), b = montarRotina();
    const [ra, rb] = await Promise.all([a.rotina.executar(), b.rotina.executar()]);
    expect([ra, rb].some((x) => x !== null)).toBe(true);
    const d = await digitais(es.map((e) => e.tenant));
    expect(d.get(es[0]!.tenant)).toEqual({});
    expect(d.get(es[1]!.tenant)).toEqual({});
    expect(Object.keys(d.get(es[2]!.tenant)!).length).toBeGreaterThan(0);
    for (const e of es.slice(0, 2)) expect([...a.removidas, ...b.removidas].filter((o) => o === e.org)).toHaveLength(1);
  });

  it("a função chamada duas vezes ao mesmo tempo para a mesma empresa: uma exclui, a outra não faz nada de errado", async () => {
    const e = await semear("vencida_mais_24h");
    const rs = await Promise.all([excluirConta(pool, e.tenant, e.org, false), excluirConta(pool, e.tenant, e.org, false)]);
    expect(rs.filter((x) => x === "excluida")).toHaveLength(1);
    expect(rs.filter((x) => x !== "excluida").every((x) => x === "empresa_ocupada" || x === "repetida")).toBe(true);
    expect((await digitais([e.tenant])).get(e.tenant)).toEqual({});
    expect((await su.query("SELECT count(*)::int AS n FROM assinatura.exclusoes_conta WHERE tenant_id = $1", [e.tenant])).rows[0].n).toBe(1);
  });

  it("crédito com a assinatura travada primeiro: a exclusão espera e desiste (o pagamento vence)", async () => {
    const e = await semear("vencida_mais_24h");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [e.tenant]);
      await c.query("SELECT * FROM assinatura.assinatura FOR UPDATE");
      const exclusao = excluirConta(pool, e.tenant, e.org, false);
      await new Promise((r) => setTimeout(r, 300));
      await c.query("UPDATE assinatura.assinatura SET plano_pago = 'bronze', fim_pago = now() + interval '30 days'");
      await c.query("COMMIT");
      expect(await exclusao).toBe("nao_excluivel");
    } finally { c.release(); }
    expect(Object.keys((await digitais([e.tenant])).get(e.tenant)!).length).toBeGreaterThan(10);
    expect(await registro(e.tenant)).toBeUndefined();
  });

  it("confirmação de pagamento em andamento (webhook chegou): a volta pula a empresa; depois do crédito, nunca mais é excluível", async () => {
    const e = await semear("vencida_mais_24h");
    let liberar!: () => void;
    const segurar = new Promise<void>((r) => { liberar = r; });
    const ip = {
      criarLink: async () => "https://checkout.infinitepay.io/x",
      verificar: async () => { await segurar; return { success: true, paid: true, amount: 29700, paidAmount: 29700, installments: 1, captureMethod: "pix" }; },
    } as unknown as InfinitePay;
    const config = lerConfig({ LOG_LEVEL: "silent" });
    const servico = criarServicoAssinatura({ repo: criarRepositorioAssinatura(pool), config: config.assinatura, infinitepay: ip });
    const confirmacao = servico.confirmar(e.cobranca, `T-${randomUUID()}`, "slug", "webhook");
    await new Promise((r) => setTimeout(r, 200));   // a confirmação já pegou a trava e está consultando a InfinitePay
    const r = montarRotina();
    const v = (await r.rotina.executar())!;
    expect(v.adiadas).toBeGreaterThanOrEqual(1);
    expect(r.logs.join("\n")).toContain(`"tenant":"${e.tenant}","resultado":"empresa_ocupada"`);
    liberar();
    expect(await confirmacao).toBe("creditada");
    await r.rotina.executar();
    expect(Object.keys((await digitais([e.tenant])).get(e.tenant)!).length).toBeGreaterThan(10);
    expect(await registro(e.tenant)).toBeUndefined();
  });

  it("muitas confirmações ao mesmo tempo não esgotam o pool de conexões", async () => {
    const repo = criarRepositorioAssinatura(pool);
    let juntas = 0, maximo = 0;
    const r = await Promise.all(Array.from({ length: 12 }, (_, i) => repo.comTravaDePagamento!(randomUUID(), async () => {
      maximo = Math.max(maximo, ++juntas);
      await pool.query("SELECT pg_sleep(0.05)");   // a confirmação usa uma segunda conexão
      juntas--;
      if (i === 3) throw new Error("falhou");      // a falha devolve a vaga
      return i;
    }).catch(() => -1)));
    expect(maximo).toBe(2);
    expect(r).toEqual([0, 1, 2, -1, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("exclusão antes da confirmação: o pagamento atrasado não recria nada (desconhecida) e o order_nsu fica no registro para estorno", async () => {
    const e = await semear("vencida_mais_24h");
    await montarRotina().rotina.executar();
    const ip = { verificar: async () => ({ success: true, paid: true, amount: 29700, paidAmount: 29700, installments: 1, captureMethod: "pix" }) } as unknown as InfinitePay;
    const servico = criarServicoAssinatura({ repo: criarRepositorioAssinatura(pool), config: lerConfig({}).assinatura, infinitepay: ip });
    expect(await servico.confirmar(e.cobranca, "T-atrasada", "slug", "webhook")).toBe("desconhecida");
    expect((await digitais([e.tenant])).get(e.tenant)).toEqual({});
    expect((await registro(e.tenant)).cobrancas).toEqual([e.cobranca]);
  });
});

describe("Zitadel: remoção pelo cadastro-svc, repetida até confirmar", () => {
  it("falha no cadastro-svc → zitadel_pendente; a próxima volta tenta de novo e confirma; sobras escritas depois são apagadas", async () => {
    const e = await semear("vencida_mais_24h");
    const r = montarRotina();
    r.falharZitadel.vezes = 1;
    const v1 = (await r.rotina.executar())!;
    expect(v1).toMatchObject({ excluidas: 1 });
    expect(v1.zitadelPendentes).toBeGreaterThanOrEqual(1);
    expect((await registro(e.tenant)).zitadel_pendente).toBe(true);
    // Token ainda válido: alguém grava no catálogo depois da exclusão (o RLS deixa; a assinatura não renasce).
    await su.query(`INSERT INTO catalogo.item (tenant_id, ref, item, atualizado_por) VALUES ($1, 'SOBRA', '{"ref":"SOBRA"}', 'u')`, [e.tenant]);
    const v2 = (await r.rotina.executar()) as ResumoVolta;
    expect(v2.zitadelRemovidas).toBeGreaterThanOrEqual(1);
    expect((await registro(e.tenant)).zitadel_pendente).toBe(false);
    expect(r.removidas.filter((o) => o === e.org)).toHaveLength(1);
    expect((await digitais([e.tenant])).get(e.tenant)).toEqual({});
    // Mais uma volta: nada a fazer no Zitadel.
    await r.rotina.executar();
    expect(r.removidas.filter((o) => o === e.org)).toHaveLength(1);
  });

  it("cliente da rota interna: segredo no Authorization; só 204 confirma (404 da rota não é 'já removida')", async () => {
    const pedidos: Array<{ url: string; init: RequestInit }> = [];
    let status = 204;
    const f = (async (url: string, init: RequestInit) => { pedidos.push({ url, init }); return new Response(null, { status }); }) as unknown as typeof fetch;
    const remover = criarRemovedorDeOrganizacao({ url: "http://cadastro-svc", segredo: "s".repeat(64), fetch: f });
    await remover("398856000000000123");
    expect(pedidos[0]!.url).toBe("http://cadastro-svc/interno/organizacoes/398856000000000123");
    expect(pedidos[0]!.init.method).toBe("DELETE");
    expect((pedidos[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${"s".repeat(64)}`);
    status = 404;
    await expect(remover("398856000000000123")).rejects.toThrow(/404/);
    status = 503;
    await expect(remover("398856000000000123")).rejects.toThrow(/503/);
    await expect(remover("../x")).rejects.toThrow(/inválida/);
  });
});

describe("chave e configuração (nada é apagado sem ter como pagar)", () => {
  const SEGURA = { COBRANCA_HABILITADA: "true", INFINITEPAY_HANDLE: "esquadro", APP_URL: "https://marcenaria.bronks.ia.br",
    TERMOS_EXCLUSAO_DESDE: "2026-12-15T12:00:00-03:00", DATABASE_URL: "postgres://x@y/z", CADASTRO_SVC_URL: "http://cadastro-svc", CADASTRO_INTERNO_SEGREDO: "a".repeat(64) };

  it("subida recusada com a exclusão ligada e configuração insegura", () => {
    expect(lerConfig({ ...SEGURA, EXCLUSAO_TESTE_HABILITADA: "true" }).exclusao).toMatchObject({ habilitada: true, intervaloMs: 15 * 60_000 });
    for (const falta of ["COBRANCA_HABILITADA", "TERMOS_EXCLUSAO_DESDE", "DATABASE_URL", "CADASTRO_SVC_URL", "CADASTRO_INTERNO_SEGREDO"]) {
      const env: Record<string, string | undefined> = { ...SEGURA, EXCLUSAO_TESTE_HABILITADA: "true", [falta]: undefined };
      if (falta === "COBRANCA_HABILITADA") env.COBRANCA_HABILITADA = "false";
      expect(() => lerConfig(env), falta).toThrow(new RegExp(`EXCLUSAO_TESTE_HABILITADA=true exige .*${falta}`));
    }
    expect(() => lerConfig({ EXCLUSAO_TESTE_HABILITADA: "sim" })).toThrow(/EXCLUSAO_TESTE_HABILITADA/);
    expect(() => lerConfig({ TERMOS_EXCLUSAO_DESDE: "2026-12-15" })).toThrow(/TERMOS_EXCLUSAO_DESDE/);              // sem hora e fuso
    expect(() => lerConfig({ TERMOS_EXCLUSAO_DESDE: "2026-12-15T12:00:00" })).toThrow(/TERMOS_EXCLUSAO_DESDE/);     // sem fuso
    expect(() => lerConfig({ TERMOS_EXCLUSAO_DESDE: "2026-13-45T12:00:00Z" })).toThrow(/TERMOS_EXCLUSAO_DESDE/);
    expect(() => lerConfig({ CADASTRO_INTERNO_SEGREDO: "curto" })).toThrow(/CADASTRO_INTERNO_SEGREDO/);
    expect(() => lerConfig({ CADASTRO_SVC_URL: "http://cadastro-svc/interno" })).toThrow(/CADASTRO_SVC_URL/);
    expect(() => lerConfig({ EXCLUSAO_TESTE_INTERVALO_MIN: "0" })).toThrow(/EXCLUSAO_TESTE_INTERVALO_MIN/);
    // Desligada, o pod sobe sem o Secret (opcional nos values.yaml).
    expect(lerConfig({ EXCLUSAO_TESTE_HABILITADA: "false" }).exclusao).toEqual({ habilitada: false, intervaloMs: 15 * 60_000, cadastroUrl: null, segredo: null });
    expect(lerConfig({ TERMOS_EXCLUSAO_DESDE: "2026-12-15T15:00:00Z" }).assinatura.termosExclusaoDesde).toBe(Date.UTC(2026, 11, 15, 15));
  });

  it("chave desligada: a rotina nem começa, e nada é apagado", async () => {
    const e = await semear("vencida_mais_24h");
    const chamadas: string[] = [];
    const f = (async (u: string) => { chamadas.push(u); return new Response(null, { status: 204 }); }) as unknown as typeof fetch;
    const log = { info: () => {}, warn: () => {}, error: () => {} };
    const h = iniciarExclusaoSeHabilitada({ habilitada: false, intervaloMs: 50, cadastroUrl: "http://cadastro-svc", segredo: "a".repeat(64) },
      { pool, cortesia: new Set(), log, fetch: f, primeiraEmMs: 10 });
    expect(h).toBeNull();
    await new Promise((r) => setTimeout(r, 300));
    expect(Object.keys((await digitais([e.tenant])).get(e.tenant)!).length).toBeGreaterThan(10);
    expect(chamadas).toEqual([]);
    // Ligada: a primeira volta exclui e chama a rota interna.
    const ligada = iniciarExclusaoSeHabilitada({ habilitada: true, intervaloMs: 60_000, cadastroUrl: "http://cadastro-svc", segredo: "a".repeat(64) },
      { pool, cortesia: new Set(), log, fetch: f, primeiraEmMs: 10 })!;
    try {
      await expect.poll(async () => (await digitais([e.tenant])).get(e.tenant), { timeout: 5000 }).toEqual({});
      await expect.poll(() => chamadas.includes(`http://cadastro-svc/interno/organizacoes/${e.org}`), { timeout: 5000 }).toBe(true);
    } finally { await ligada.parar(); }
  });

  it("guarda: tabela nova com tenant_id fora da lista → a exclusão falha inteira (nada apagado)", async () => {
    const e = await semear("vencida_mais_24h");
    await su.query("CREATE TABLE public.tabela_nova_tmp (tenant_id uuid NOT NULL)");
    try {
      await expect(excluirConta(pool, e.tenant, e.org, false)).rejects.toThrow(/fora da lista: public\.tabela_nova_tmp/);
      expect(Object.keys((await digitais([e.tenant])).get(e.tenant)!).length).toBeGreaterThan(10);
    } finally { await su.query("DROP TABLE public.tabela_nova_tmp"); }
  });
});

describe("papéis do banco (ADR-0014, migração 15)", () => {
  it("a aplicação continua sem DELETE nas tabelas append-only e não grava o registro; a marca não muda nem pelo superusuário", async () => {
    const e = await semear("em_teste");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.tenant_id', $1, true)", [e.tenant]);
      for (const sql of ["DELETE FROM projeto_revisao", "DELETE FROM comercial.orcamento", "DELETE FROM assinatura.cobranca", "DELETE FROM assinatura.assinatura",
        "INSERT INTO assinatura.exclusoes_conta (tenant_id, organizacao, motivo) VALUES (gen_random_uuid(), '1', 'teste_nao_pago')", "DELETE FROM assinatura.exclusoes_conta"]) {
        await c.query("SAVEPOINT s");
        await expect(c.query(sql), sql).rejects.toThrow(/permission denied/);
        await c.query("ROLLBACK TO SAVEPOINT s");
      }
    } finally { await c.query("ROLLBACK"); c.release(); }
    await expect(su.query("UPDATE assinatura.assinatura SET excluir_ao_fim_do_teste = false WHERE tenant_id = $1", [e.tenant])).rejects.toThrow(/não mudam/);
    await expect(su.query("UPDATE assinatura.assinatura SET organizacao = '1' WHERE tenant_id = $1", [e.tenant])).rejects.toThrow(/não mudam/);
    // A função confere tudo de novo (sem o filtro do core na frente): nenhum tipo não excluível é apagado por ela.
    expect(await excluirConta(pool, e.tenant, e.org, false)).toBe("nao_excluivel");
    for (const tipo of TIPOS.filter((x) => !EXCLUIVEIS.has(x))) {
      const n = await semear(tipo);
      const antes = await digitais([n.tenant]);
      expect([tipo, await excluirConta(pool, n.tenant, n.org, tipo === "cortesia")]).toEqual([tipo, "nao_excluivel"]);
      expect(await digitais([n.tenant])).toEqual(antes);
    }
    // Organização trocada também não.
    const v = await semear("vencida_mais_24h");
    expect(await excluirConta(pool, v.tenant, "1", false)).toBe("nao_excluivel");
    expect(await excluirConta(pool, v.tenant, v.org, true)).toBe("nao_excluivel");   // cortesia
  });

  it("o dono das tabelas, fora da função, não enxerga nem apaga dados de empresa nenhuma", async () => {
    const e = await semear("vencida_mais_24h");
    const dono = new pg.Client({ connectionString: inject("urlDono") });
    await dono.connect();
    try {
      await dono.query("BEGIN");
      await dono.query("SELECT set_config('app.tenant_id', $1, true)", [randomUUID()]);
      expect((await dono.query("DELETE FROM catalogo.compatibilidade WHERE tenant_id = $1", [e.tenant])).rowCount).toBe(0);
      expect((await dono.query("DELETE FROM empresa.perfil WHERE tenant_id = $1", [e.tenant])).rowCount).toBe(0);
      await dono.query("ROLLBACK");
    } finally { await dono.end(); }
    expect(Object.keys((await digitais([e.tenant])).get(e.tenant)!).length).toBeGreaterThan(10);
  });
});

describe("marca na criação (R9a) e avisos na API (R11a)", () => {
  let app: FastifyInstance;
  let token: (org: string, papeis?: string[]) => Promise<string>;
  const TERMOS = Date.UTC(2026, 11, 15, 15);
  let relogio = TERMOS - DIA_MS;
  const ORG_CORTESIA = "398856000000077778";

  beforeAll(async () => {
    const par = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
    token = (org, papeis = ["dono"]) => new SignJWT({
      "urn:zitadel:iam:user:resourceowner:id": org,
      [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [org]: "x" }])),
    }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject(`u-${org}`).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m")
      .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
    const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO, ASSINATURA_CORTESIA: ORG_CORTESIA, TERMOS_EXCLUSAO_DESDE: new Date(TERMOS).toISOString() });
    app = criarApp({
      config, verificacoes: [], projetos: criarRepositorioProjetos(pool),
      assinatura: criarServicoAssinatura({ repo: criarRepositorioAssinatura(pool), config: config.assinatura, agora: () => relogio }),
      creditosIa: criarServicoCreditosIa({ pool, config: config.assinatura, agora: () => relogio }),
      autenticar: autenticadorOidc({ ...config.oidc!, chaves: createLocalJWKSet({ keys: [jwk] }) }),
      agora: () => relogio,
    });
    await app.ready();
  });
  afterAll(async () => { await app.close(); });

  const get = async (org: string, url = "/v1/assinatura", papeis?: string[]) => app.inject({ method: "GET", url, headers: { authorization: await token(org, papeis) } });
  const marca = async (org: string) => (await su.query("SELECT excluir_ao_fim_do_teste AS m, organizacao FROM assinatura.assinatura WHERE tenant_id = $1", [tenantDaOrganizacao(org)])).rows[0];

  it("antes dos Termos novos: sem marca, sem exclusaoEm; a partir deles: marcada, com a organização, e exclusaoEm = fim do teste + 24 h para todos os papéis", async () => {
    relogio = TERMOS - 1;
    const antiga = novaOrg();
    expect((await get(antiga)).json()).toMatchObject({ situacao: "teste", exclusaoEm: null });
    expect(await marca(antiga)).toEqual({ m: false, organizacao: antiga });

    relogio = TERMOS;
    const nova = novaOrg();
    const a = (await get(nova)).json();
    expect(await marca(nova)).toEqual({ m: true, organizacao: nova });
    expect(a.exclusaoEm).toBe(new Date(Date.parse(a.fimTeste) + EXCLUSAO_ESPERA_MS).toISOString());
    expect((await get(nova, "/v1/assinatura", ["leitura"])).json()).toMatchObject({ exclusaoEm: a.exclusaoEm, aviso: null });
    // Do 5º dia em diante, o dono recebe o aviso do fim do teste junto com a data da exclusão.
    relogio = TERMOS + 4 * DIA_MS;
    expect((await get(nova)).json()).toMatchObject({ aviso: { tipo: "teste_acabando" }, exclusaoEm: a.exclusaoEm });
    // Depois do fim do teste (últimas 24 h): expirada, com exclusaoEm.
    relogio = TERMOS + 7.5 * DIA_MS;
    expect((await get(nova, "/v1/assinatura", ["projetista"])).json()).toMatchObject({ situacao: "expirada", exclusaoEm: a.exclusaoEm });
    // A marca nunca muda depois, nem que os Termos "voltem" na configuração.
    expect(await marca(nova)).toEqual({ m: true, organizacao: nova });
  });

  it("cortesia nunca é marcada; o primeiro acesso pelas consultas de IA também grava a marca", async () => {
    relogio = TERMOS + DIA_MS;
    expect((await get(ORG_CORTESIA)).json()).toMatchObject({ situacao: "cortesia", exclusaoEm: null });
    expect((await marca(ORG_CORTESIA)).m).toBe(false);
    const viaIa = novaOrg();
    expect((await get(viaIa, "/v1/creditos-ia")).statusCode).toBe(200);
    expect(await marca(viaIa)).toEqual({ m: true, organizacao: viaIa });
  });

  it("quem pagou não tem exclusaoEm", async () => {
    relogio = TERMOS + DIA_MS;
    const org = novaOrg();
    await get(org);
    await su.query("UPDATE assinatura.assinatura SET plano_pago = 'prata', fim_pago = $2 WHERE tenant_id = $1", [tenantDaOrganizacao(org), new Date(relogio + 30 * DIA_MS)]);
    expect((await get(org)).json()).toMatchObject({ situacao: "ativa", exclusaoEm: null });
  });

  it("conta excluída não renasce com o token ainda válido: 410 CONTA_EXCLUIDA, sem teste novo", async () => {
    const e = await semear("vencida_mais_24h");
    expect(await excluirConta(pool, e.tenant, e.org, false)).toBe("excluida");
    for (const url of ["/v1/assinatura", "/v1/creditos-ia"]) {
      const r = await get(e.org, url);
      expect([url, r.statusCode, r.json().codigo]).toEqual([url, 410, "CONTA_EXCLUIDA"]);
    }
    const criar = await app.inject({ method: "POST", url: "/v1/projetos", headers: { authorization: await token(e.org) }, payload: { projeto: { id: "novo", name: "Novo", modules: [] } } });
    expect(criar.statusCode).toBe(410);
    expect((await digitais([e.tenant])).get(e.tenant)).toEqual({});
  });
});

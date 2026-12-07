// Migração 14 (ADR-0031; SPEC-007 R9 v1.5) sobre dados antigos: ids de plano trocados, marca de exclusão false para as
// empresas existentes, criado_em dos projetos antigos preservado e o CHECK do tipo de consumo de IA intacto.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { migrar } from "../src/adapters/out/db/migrador";
import { MIGRACOES } from "../src/adapters/out/db/migracoes";

const BANCO = "esquadro_m14";
const urlSu = () => inject("urlSu").replace(/\/esquadro$/, "/postgres");
const urlDono = () => inject("urlDono").replace(/\/esquadro$/, `/${BANCO}`);
const T1 = "00000000-0000-4000-8000-000000000001", T2 = "00000000-0000-4000-8000-000000000002", T3 = "00000000-0000-4000-8000-000000000003";

async function comSu<T>(url: string, f: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await f(c); } finally { await c.end(); }
}

beforeAll(async () => {
  await comSu(urlSu(), async (c) => {
    await c.query(`DROP DATABASE IF EXISTS ${BANCO}`);
    await c.query(`CREATE DATABASE ${BANCO} OWNER esquadro_dono`);
  });
  await migrar(urlDono(), MIGRACOES.filter((m) => m.versao <= 13));
  // Estado de antes da v1.5: plano pago "oficina" e "industria", cobrança pendente antiga, projetos de meses passados.
  await comSu(urlSu().replace(/\/postgres$/, `/${BANCO}`), async (c) => {
    await c.query(`INSERT INTO assinatura.assinatura (tenant_id, fim_teste, plano_pago, fim_pago) VALUES
      ($1, '2026-11-20T00:00:00Z', 'oficina', '2026-12-20T00:00:00Z'),
      ($2, '2026-11-20T00:00:00Z', 'industria', '2027-11-20T00:00:00Z'),
      ($3, '2026-11-20T00:00:00Z', NULL, NULL)`, [T1, T2, T3]);
    await c.query(`INSERT INTO assinatura.cobranca (id, tenant_id, plano, ciclo, valor, url) VALUES
      ('10000000-0000-4000-8000-000000000001', $1, 'oficina', 'mensal', 14900, 'https://checkout.infinitepay.io/x')`, [T3]);
    await c.query(`INSERT INTO projeto (tenant_id, id, nome, rev, documento, criado_em, arquivado) VALUES
      ($1, 'antigo', 'Antigo', 1, '{}', '2026-10-15T12:00:00Z', true)`, [T1]);
    await c.query(`INSERT INTO assinatura.consumo_ia (tenant_id, execucao_id, tipo, decimos, mes, criado_em) VALUES
      ($1, '20000000-0000-4000-8000-000000000001', 'pergunta', 2, '2026-11', now())`, [T1]);
  });
  const r = await migrar(urlDono(), MIGRACOES.filter((m) => m.versao <= 14));
  expect(r.aplicadas).toEqual([14]);
});

afterAll(async () => {
  await comSu(urlSu(), async (c) => { await c.query(`DROP DATABASE IF EXISTS ${BANCO} WITH (FORCE)`); });
});

describe("migração 14 (planos Bronze, Prata e Ouro)", () => {
  const banco = <T>(f: (c: pg.Client) => Promise<T>) => comSu(urlSu().replace(/\/postgres$/, `/${BANCO}`), f);

  it("oficina → prata, industria → ouro; sem plano pago continua sem; cobrança antiga também é trocada", async () => {
    await banco(async (c) => {
      const a = (await c.query("SELECT tenant_id, plano_pago, excluir_ao_fim_do_teste FROM assinatura.assinatura ORDER BY tenant_id")).rows;
      expect(a).toEqual([
        { tenant_id: T1, plano_pago: "prata", excluir_ao_fim_do_teste: false },
        { tenant_id: T2, plano_pago: "ouro", excluir_ao_fim_do_teste: false },
        { tenant_id: T3, plano_pago: null, excluir_ao_fim_do_teste: false },
      ]);
      expect((await c.query("SELECT plano, valor FROM assinatura.cobranca")).rows).toEqual([{ plano: "prata", valor: 14900 }]);
    });
  });

  it("os CHECK passam a aceitar só os ids novos", async () => {
    await banco(async (c) => {
      await expect(c.query("UPDATE assinatura.assinatura SET plano_pago = 'oficina' WHERE tenant_id = $1", [T1])).rejects.toThrow(/assinatura_plano_pago_check/);
      await expect(c.query(`INSERT INTO assinatura.cobranca (id, tenant_id, plano, ciclo, valor, url) VALUES
        (gen_random_uuid(), $1, 'industria', 'mensal', 100, 'https://x.infinitepay.io/a')`, [T1])).rejects.toThrow(/cobranca_plano_check/);
      await c.query("UPDATE assinatura.assinatura SET plano_pago = 'bronze' WHERE tenant_id = $1", [T1]);
      const nomes = (await c.query(`SELECT conname FROM pg_constraint WHERE conrelid IN ('assinatura.assinatura'::regclass, 'assinatura.cobranca'::regclass)
        AND contype = 'c' AND array_length(conkey, 1) = 1 AND pg_get_constraintdef(oid) LIKE '%plano%' ORDER BY conname`)).rows.map((r) => r.conname);
      expect(nomes).toEqual(["assinatura_plano_pago_check", "cobranca_plano_check"]);
    });
  });

  it("projetos antigos mantêm criado_em (a contagem do mês usa a própria coluna) e há índice para ela", async () => {
    await banco(async (c) => {
      expect((await c.query("SELECT criado_em FROM projeto WHERE id = 'antigo'")).rows[0].criado_em.toISOString()).toBe("2026-10-15T12:00:00.000Z");
      expect((await c.query("SELECT indexdef FROM pg_indexes WHERE indexname = 'projeto_criados'")).rows[0].indexdef).toMatch(/\(tenant_id, criado_em\)/);
    });
  });

  it("consumo_ia_tipo_check mantém os cinco tipos e o histórico de 0,2 continua lá", async () => {
    await banco(async (c) => {
      const def = (await c.query("SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'consumo_ia_tipo_check'")).rows[0].d as string;
      for (const t of ["geracao", "revisao", "pergunta", "sugestao", "rascunho"]) expect(def).toContain(`'${t}'`);
      expect((await c.query("SELECT decimos FROM assinatura.consumo_ia")).rows).toEqual([{ decimos: 2 }]);
    });
  });
});

describe("migração 14 mantém o RLS forçado", () => {
  it("assinatura e cobrança continuam com FORCE ROW LEVEL SECURITY", async () => {
    await comSu(urlSu().replace(/\/postgres$/, `/${BANCO}`), async (c) => {
      const r = (await c.query(`SELECT relname, relforcerowsecurity FROM pg_class WHERE oid IN ('assinatura.assinatura'::regclass, 'assinatura.cobranca'::regclass) ORDER BY relname`)).rows;
      expect(r).toEqual([{ relname: "assinatura", relforcerowsecurity: true }, { relname: "cobranca", relforcerowsecurity: true }]);
    });
  });
});

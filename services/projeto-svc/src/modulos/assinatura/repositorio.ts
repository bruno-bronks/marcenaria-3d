// Módulo assinatura (F3.5a, SPEC-007 R9–R11, ADR-0021): fatos da assinatura de cada empresa (RLS).
// O plano efetivo NÃO é guardado: sai de `planoEfetivo` (@esquadro/core) no instante da leitura (Z29).
import type pg from "pg";
import { IDS_PLANO, TESTE_DIAS, DIA_MS, type PlanoId } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export interface FatosAssinatura { fimTeste: number; planoPago: PlanoId | null; fimPago: number | null }

export interface RepositorioAssinatura {
  /** Lê a assinatura; sem linha, cria com o teste de 14 dias a partir de `agora` (R9a). */
  obterOuCriar(tenant: string, agora: number): Promise<FatosAssinatura>;
}

interface Linha { fim_teste: Date; plano_pago: string | null; fim_pago: Date | null }
const daLinha = (l: Linha): FatosAssinatura => ({
  fimTeste: l.fim_teste.getTime(),
  planoPago: (IDS_PLANO as readonly string[]).includes(l.plano_pago ?? "") ? (l.plano_pago as PlanoId) : null,
  fimPago: l.fim_pago?.getTime() ?? null,
});

export function criarRepositorioAssinatura(pool: pg.Pool): RepositorioAssinatura {
  return {
    obterOuCriar: (tenant, agora) => comTenant(pool, tenant, async (c) => {
      // ON CONFLICT: dois primeiros acessos simultâneos criam uma linha só, e os dois leem a mesma.
      await c.query("INSERT INTO assinatura.assinatura (tenant_id, fim_teste) VALUES ($1, $2) ON CONFLICT (tenant_id) DO NOTHING",
        [tenant, new Date(agora + TESTE_DIAS * DIA_MS)]);
      const { rows } = await c.query<Linha>("SELECT fim_teste, plano_pago, fim_pago FROM assinatura.assinatura");
      return daLinha(rows[0]!);
    }),
  };
}

// Plano efetivo e limites de uma empresa (SPEC-007 R9–R9d, Z29). Usado pela rota GET /v1/assinatura, pelo limite de
// projetos (criar e desarquivar) e, pelo cadastro-svc, para o limite de usuários (ADR-0021 §5).
import {
  avisoDaAssinatura, planoEfetivo, planoPorId, type Assinatura, type Aviso, type Efetivo, type Plano,
} from "@esquadro/core";
import type { RepositorioAssinatura } from "./repositorio";

export interface ConfigAssinatura {
  planos: readonly Plano[];
  /** Tenants (UUID) de cortesia: `industria` sem vencimento (a organização dona do Esquadro). */
  cortesia: ReadonlySet<string>;
  cobrancaHabilitada: boolean;
}

export interface EstadoAssinatura { fatos: Assinatura; efetivo: Efetivo; plano: Plano; aviso: Aviso }

export function criarServicoAssinatura({ repo, config, agora = Date.now }: { repo: RepositorioAssinatura; config: ConfigAssinatura; agora?: () => number }) {
  return {
    config,
    async estado(tenant: string): Promise<EstadoAssinatura> {
      const t = agora();
      const f = await repo.obterOuCriar(tenant, t);
      const fatos: Assinatura = { cortesia: config.cortesia.has(tenant), fimTeste: f.fimTeste, planoPago: f.planoPago, fimPago: f.fimPago };
      const efetivo = planoEfetivo(fatos, t);
      return { fatos, efetivo, plano: planoPorId(config.planos, efetivo.plano), aviso: avisoDaAssinatura(fatos, t) };
    },
  };
}

export type ServicoAssinatura = ReturnType<typeof criarServicoAssinatura>;

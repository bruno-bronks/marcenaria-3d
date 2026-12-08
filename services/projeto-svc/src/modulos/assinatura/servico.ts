// Plano efetivo e limites de uma empresa (SPEC-007 R9–R9d v1.5, Z29). Usado pela rota GET /v1/assinatura, pelo limite de
// projetos novos no mês (Z48) e, pelo cadastro-svc, para o limite de usuários (ADR-0021 §5).
import { randomUUID } from "node:crypto";
import {
  NOME_CICLO, avisoDaAssinatura, exclusaoComAviso, planoEfetivo, planoPorId, valorDoCiclo, type Assinatura, type Aviso, type Ciclo, type Efetivo, type Plano, type PlanoId,
} from "@esquadro/core";
import type { Cobranca, MarcaNaCriacao, RepositorioAssinatura, ResultadoCredito } from "./repositorio";
import type { InfinitePay } from "./infinitepay";

export interface ConfigAssinatura {
  planos: readonly Plano[];
  /** Tenants (UUID) de cortesia: `ouro` sem vencimento (a organização dona do Esquadro). */
  cortesia: ReadonlySet<string>;
  cobrancaHabilitada: boolean;
  /** Origem pública do app (https://marcenaria.bronks.ia.br): retorno do navegador e webhook da cobrança. */
  urlApp: string | null;
  /**
   * F8.2 (R9a, R11a): instante (ms) de publicação dos Termos com a exclusão em 24 h (TERMOS_EXCLUSAO_DESDE). Assinatura
   * criada a partir dele nasce com a marca; ausente ou null = ninguém é marcado.
   */
  termosExclusaoDesde?: number | null;
}

/**
 * Marca gravada no primeiro acesso (R9a, F8.2): `excluirAoFimDoTeste` só com os Termos novos em vigor no instante da
 * criação, fora da cortesia e com a organização conhecida (sem ela não há como remover a conta no Zitadel).
 */
export function marcaNaCriacao(config: Pick<ConfigAssinatura, "cortesia" | "termosExclusaoDesde">, tenant: string, organizacao: string | undefined, agora: number): MarcaNaCriacao {
  const org = organizacao && /^[0-9]{1,30}$/.test(organizacao) ? organizacao : null;
  const desde = config.termosExclusaoDesde ?? null;
  return { organizacao: org, excluirAoFimDoTeste: org !== null && desde !== null && agora >= desde && !config.cortesia.has(tenant) };
}

/** Recusa ao pedir cobrança, já com o código do contrato 1.13.0. */
export class ErroCobranca extends Error {
  constructor(readonly status: number, readonly codigo: string, readonly titulo: string) { super(codigo); this.name = "ErroCobranca"; }
}

export type ResultadoConfirmacao = ResultadoCredito | "nao_confirmada" | "desconhecida";

/**
 * `plano` null = situação expirada (sem plano). `instante`: o "agora" usado no cálculo (mesmo relógio do mês, Z48).
 * `exclusaoEm`: R11a/R11b, quando a conta de teste nunca paga pode ser excluída, a mesma hora do e-mail (null = a regra não vale).
 */
export interface EstadoAssinatura { fatos: Assinatura; efetivo: Efetivo; plano: Plano | null; aviso: Aviso; instante: number; exclusaoEm: number | null }

export function criarServicoAssinatura({ repo, config, infinitepay = null, agora = Date.now }: {
  repo: RepositorioAssinatura; config: ConfigAssinatura; infinitepay?: InfinitePay | null; agora?: () => number;
}) {
  return {
    config,
    repo,

    /** R10: cria (ou reaproveita por 7 dias) o link de pagamento do plano e ciclo. */
    async pedirCobranca(tenant: string, plano: PlanoId, ciclo: Ciclo, organizacao?: string): Promise<Cobranca> {
      if (!config.cobrancaHabilitada || !infinitepay || !config.urlApp) {
        throw new ErroCobranca(409, "COBRANCA_DESABILITADA", "A assinatura pelo app ainda não está aberta");
      }
      const p = planoPorId(config.planos, plano);
      const valor = valorDoCiclo(p, ciclo);
      if (valor === null) throw new ErroCobranca(422, "COBRANCA_PLANO_INVALIDO", "Este plano não tem cobrança nesse ciclo");
      const t0 = agora();
      await repo.obterOuCriar(tenant, t0, marcaNaCriacao(config, tenant, organizacao, t0));
      const pendente = await repo.cobrancaPendente(tenant, agora(), { plano, ciclo });
      if (pendente && pendente.valor === valor) return pendente;   // preço mudou desde o link? então nasce outro
      const id = randomUUID();
      // O link nasce antes da linha (que guarda a URL e é imutável). Se a gravação falhar, sobra um link órfão sem efeito.
      const url = await infinitepay.criarLink({
        orderNsu: id, valor, descricao: `Esquadro — plano ${p.nome} (${NOME_CICLO[ciclo]})`,
        redirectUrl: `${config.urlApp}/?retorno=pagamento&cobranca=${id}`,
        webhookUrl: `${config.urlApp}/v1/cobrancas/webhook`,
      });
      return repo.gravarCobranca(tenant, { id, plano, ciclo, valor, url, criadaEm: agora() });
    },

    /**
     * R10 / Z30: confirma no servidor (payment_check) e credita uma vez só. `tenantEsperado` (retorno do navegador):
     * a cobrança precisa ser da empresa do token. O corpo do webhook nunca decide nada.
     */
    async confirmar(cobrancaId: string, transacao: string, slug: string, origem: "webhook" | "retorno", tenantEsperado?: string): Promise<ResultadoConfirmacao> {
      const tenant = await repo.empresaDaCobranca(cobrancaId);
      if (!tenant || (tenantEsperado !== undefined && tenant !== tenantEsperado)) return "desconhecida";
      const k = await repo.obterCobranca(tenant, cobrancaId);
      if (!k) return "desconhecida";
      if (k.creditada) return "ja_creditada";
      if (!infinitepay) throw new Error("cobrança existente sem InfinitePay configurada");
      const ip = infinitepay;
      // F8.2: enquanto a confirmação roda, a rotina de exclusão do teste pula esta empresa (o pagamento vence).
      const confirmarComTrava = async (): Promise<ResultadoConfirmacao> => {
        const v = await ip.verificar(cobrancaId, transacao, slug);   // lança InfinitePayIndisponivel → 503
        if (!(v.success && v.paid && v.amount === k.valor)) return "nao_confirmada";
        // A exclusão pode ter vencido a corrida antes desta trava: a cobrança sumiu junto com a empresa.
        if (!(await repo.obterCobranca(tenant, cobrancaId))) return "desconhecida";
        return repo.creditar(tenant, {
          cobrancaId, transacao, slug, valorPago: v.paidAmount ?? v.amount, metodo: v.captureMethod,
          parcelas: v.installments !== null && v.installments >= 1 && v.installments <= 12 ? v.installments : null,
          origem, agora: agora(), planos: config.planos,
        });
      };
      return repo.comTravaDePagamento ? repo.comTravaDePagamento(tenant, confirmarComTrava) : confirmarComTrava();
    },

    /** `organizacao` (do token): gravada com a marca de exclusão se esta leitura criar a assinatura (R9a, F8.2). */
    async estado(tenant: string, organizacao?: string): Promise<EstadoAssinatura> {
      const t = agora();
      const f = await repo.obterOuCriar(tenant, t, marcaNaCriacao(config, tenant, organizacao, t));
      const fatos: Assinatura = {
        cortesia: config.cortesia.has(tenant), fimTeste: f.fimTeste, planoPago: f.planoPago, fimPago: f.fimPago, excluirAoFimDoTeste: f.excluirAoFimDoTeste,
      };
      const efetivo = planoEfetivo(fatos, t);
      return {
        fatos, efetivo, plano: efetivo.plano === null ? null : planoPorId(config.planos, efetivo.plano), aviso: avisoDaAssinatura(fatos, t), instante: t,
        exclusaoEm: exclusaoComAviso(fatos, t, f.exclusaoAnunciadaPara),
      };
    },
  };
}

export type ServicoAssinatura = ReturnType<typeof criarServicoAssinatura>;

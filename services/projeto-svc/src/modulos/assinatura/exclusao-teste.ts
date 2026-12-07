// Exclusão da conta de teste nunca paga (F8.2; SPEC-007 R11a, Z47, ADR-0031 §6). Laço de fundo do projeto-svc:
//   1. uma execução por vez em todas as réplicas (pg_try_advisory_lock de sessão);
//   2. candidatas = assinaturas marcadas, sem pagamento, 24 h depois do fim do teste (função SECURITY DEFINER);
//   3. para cada uma que o core diz `excluivel` (com a cortesia da configuração), a função
//      assinatura.excluir_conta_de_teste confere TUDO de novo dentro da transação, com a assinatura travada, e apaga os
//      dados da empresa em todas as tabelas + grava o registro mínimo (exclusoes_conta) — ou não faz nada;
//   4. organizações ainda pendentes no Zitadel: apaga de novo o que tiver voltado (token ainda válido) e pede ao
//      cadastro-svc (rota interna, segredo compartilhado) para remover a organização; repete a cada volta até confirmar.
// Nada de dado pessoal no log: só o tenant (UUID), a organização (id numérico do Zitadel) e contagens.
import type pg from "pg";
import { excluivel } from "@esquadro/core";

const TRAVA = "hashtext('esquadro:exclusao-teste')";
/** Depois da remoção no Zitadel, o token de acesso ainda vale até 15 min: a limpeza de sobras continua por 1 h. */
const LIMPEZA_APOS_ZITADEL = "1 hour";
const CANDIDATAS_POR_VOLTA = 500;

export type ResultadoExclusao = "excluida" | "repetida" | "empresa_ocupada" | "nao_excluivel";
export interface ResumoVolta { candidatas: number; excluidas: number; adiadas: number; zitadelRemovidas: number; zitadelPendentes: number }
interface Registro { info: (o: object, m: string) => void; warn: (o: object, m: string) => void; error: (o: object, m: string) => void }

export interface DependenciasExclusao {
  pool: pg.Pool;
  /** Tenants de cortesia (ASSINATURA_CORTESIA): nunca excluídos. */
  cortesia: ReadonlySet<string>;
  /** Remove a organização no Zitadel pelo cadastro-svc. Resolve = removida ou já inexistente; rejeita = tentar de novo. */
  removerOrganizacao: (organizacao: string) => Promise<void>;
  log: Registro;
  agora?: () => number;
}

/** Chama a função de exclusão (uma transação). */
export async function excluirConta(pool: pg.Pool, tenant: string, organizacao: string, cortesia: boolean): Promise<ResultadoExclusao> {
  const r = await pool.query<{ r: ResultadoExclusao }>("SELECT assinatura.excluir_conta_de_teste($1, $2, $3) AS r", [tenant, organizacao, cortesia]);
  return r.rows[0]!.r;
}

export function criarRotinaExclusao({ pool, cortesia, removerOrganizacao, log, agora = Date.now }: DependenciasExclusao) {
  /** Uma volta. `null` = outra execução (nesta ou noutra réplica) já está rodando. */
  async function executar(): Promise<ResumoVolta | null> {
    const c = await pool.connect();
    let descartar = true;
    try {
      if (!(await c.query<{ ok: boolean }>(`SELECT pg_try_advisory_lock(${TRAVA}) AS ok`)).rows[0]!.ok) { descartar = false; return null; }
      try {
        return await volta();
      } finally {
        await c.query(`SELECT pg_advisory_unlock(${TRAVA})`).then(() => { descartar = false; }, () => undefined);
      }
    } finally {
      c.release(descartar);
    }
  }

  async function volta(): Promise<ResumoVolta> {
    const resumo: ResumoVolta = { candidatas: 0, excluidas: 0, adiadas: 0, zitadelRemovidas: 0, zitadelPendentes: 0 };
    const candidatas = (await pool.query<{ tenant_id: string; organizacao: string; fim_teste: Date }>(
      "SELECT * FROM assinatura.candidatas_exclusao_teste($1)", [CANDIDATAS_POR_VOLTA])).rows;
    resumo.candidatas = candidatas.length;
    for (const k of candidatas) {
      const ehCortesia = cortesia.has(k.tenant_id);
      // Mesma regra do core (Z47); a função confere de novo com a linha travada e o relógio do banco.
      if (!excluivel({ cortesia: ehCortesia, fimTeste: k.fim_teste.getTime(), planoPago: null, fimPago: null, excluirAoFimDoTeste: true }, agora())) continue;
      try {
        const r = await excluirConta(pool, k.tenant_id, k.organizacao, ehCortesia);
        if (r === "excluida") { resumo.excluidas++; log.info({ tenant: k.tenant_id, organizacao: k.organizacao, motivo: "teste_nao_pago" }, "conta.excluida"); }
        else if (r === "empresa_ocupada" || r === "nao_excluivel") { resumo.adiadas++; log.info({ tenant: k.tenant_id, resultado: r }, "conta.exclusao_adiada"); }
      } catch (e) {
        log.error({ tenant: k.tenant_id, erro: e instanceof Error ? e.message.slice(0, 300) : String(e) }, "conta.exclusao_falhou");
      }
    }

    const pendentes = (await pool.query<{ tenant_id: string; organizacao: string; zitadel_pendente: boolean }>(
      `SELECT tenant_id, organizacao, zitadel_pendente FROM assinatura.exclusoes_conta
       WHERE zitadel_pendente OR zitadel_removida_em > now() - interval '${LIMPEZA_APOS_ZITADEL}' ORDER BY excluida_em`)).rows;
    for (const p of pendentes) {
      try {
        await excluirConta(pool, p.tenant_id, p.organizacao, false);   // 'repetida': só apaga o que tiver voltado
        if (!p.zitadel_pendente) continue;
        await removerOrganizacao(p.organizacao);
        await pool.query("UPDATE assinatura.exclusoes_conta SET zitadel_pendente = false, zitadel_removida_em = now() WHERE tenant_id = $1 AND zitadel_pendente",
          [p.tenant_id]);
        resumo.zitadelRemovidas++;
        log.info({ tenant: p.tenant_id, organizacao: p.organizacao }, "conta.organizacao_removida");
      } catch (e) {
        if (p.zitadel_pendente) resumo.zitadelPendentes++;
        log.warn({ tenant: p.tenant_id, organizacao: p.organizacao, erro: e instanceof Error ? e.message.slice(0, 300) : String(e) }, "conta.organizacao_pendente");
      }
    }
    // "Métrica" por log (os serviços TS ainda não exportam métricas): contagens da volta, para o Loki.
    log.info({ ...resumo }, "exclusao_teste.volta");
    return resumo;
  }

  return { executar };
}

export type RotinaExclusao = ReturnType<typeof criarRotinaExclusao>;

/**
 * Laço de fundo: primeira volta 1 min depois da subida, depois a cada `intervaloMs`; uma volta por vez; `parar()` espera
 * a volta em andamento. Só é chamado com EXCLUSAO_TESTE_HABILITADA=true (ver `iniciarExclusaoSeHabilitada`).
 */
export function iniciarRotinaExclusao(rotina: RotinaExclusao, log: Registro, intervaloMs: number, primeiraEmMs = 60_000) {
  let ativo = true;
  let atual: Promise<unknown> = Promise.resolve();
  const rodar = () => {
    if (!ativo) return;
    atual = atual.then(() => rotina.executar()).catch((e) => log.error({ erro: e instanceof Error ? e.message.slice(0, 300) : String(e) }, "exclusao_teste.volta_falhou"));
  };
  const primeira = setTimeout(rodar, primeiraEmMs);
  const timer = setInterval(rodar, intervaloMs);
  primeira.unref();
  timer.unref();
  return { async parar() { ativo = false; clearTimeout(primeira); clearInterval(timer); await atual; } };
}

/** Cliente da rota interna do cadastro-svc: DELETE /interno/organizacoes/{id} com o segredo compartilhado. 204 = feito. */
export function criarRemovedorDeOrganizacao({ url, segredo, fetch: f = fetch, tempoLimiteMs = 20_000 }: {
  url: string; segredo: string; fetch?: typeof fetch; tempoLimiteMs?: number;
}) {
  return async (organizacao: string): Promise<void> => {
    if (!/^[0-9]{1,30}$/.test(organizacao)) throw new Error("organização inválida");
    const r = await f(`${url}/interno/organizacoes/${organizacao}`, {
      method: "DELETE", headers: { authorization: `Bearer ${segredo}`, accept: "application/json" }, signal: AbortSignal.timeout(tempoLimiteMs),
    });
    // Só 204 confirma (404 do Zitadel já vira 204 no cadastro-svc; um 404 aqui seria rota ausente, não "já removida").
    if (r.status !== 204) throw new Error(`cadastro-svc respondeu ${r.status}`);
  };
}

/** Liga a rotina só com a chave ligada (a configuração já recusou subir ligada sem cobrança, Termos, URL e segredo). */
export function iniciarExclusaoSeHabilitada(cfg: { habilitada: boolean; intervaloMs: number; cadastroUrl: string | null; segredo: string | null },
  deps: Omit<DependenciasExclusao, "removerOrganizacao"> & { fetch?: typeof fetch; primeiraEmMs?: number }) {
  if (!cfg.habilitada || !cfg.cadastroUrl || !cfg.segredo) return null;
  const rotina = criarRotinaExclusao({ ...deps, removerOrganizacao: criarRemovedorDeOrganizacao({ url: cfg.cadastroUrl, segredo: cfg.segredo, fetch: deps.fetch }) });
  return iniciarRotinaExclusao(rotina, deps.log, cfg.intervaloMs, deps.primeiraEmMs);
}

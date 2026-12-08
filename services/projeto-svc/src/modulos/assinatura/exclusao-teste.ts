// Exclusão da conta de teste nunca paga (F8.2; SPEC-007 R11a, Z47, ADR-0031 §6). Laço de fundo do projeto-svc:
//   1. uma execução por vez em todas as réplicas (pg_try_advisory_lock de sessão);
//   1b. (F8.4; SPEC-007 R11b, Z49, ADR-0032) antes das exclusões, os e-mails devidos aos donos: o cadastro-svc envia e só
//      o aceite dele é registrado (assinatura.aviso_exclusao). Sem o exclusao_24h aceito há 23 h, o passo 3 não exclui
//      ninguém: provedor fora ou sem chave = nada apagado, e o log mostra `aviso.pendente`;
//   2. candidatas = assinaturas marcadas, sem pagamento, 24 h depois do fim do teste (função SECURITY DEFINER);
//   3. para cada uma que o core diz `excluivel` (com a cortesia da configuração), a função
//      assinatura.excluir_conta_de_teste confere TUDO de novo dentro da transação, com a assinatura travada, e apaga os
//      dados da empresa em todas as tabelas + grava o registro mínimo (exclusoes_conta) — ou não faz nada;
//   4. organizações ainda pendentes no Zitadel: apaga de novo o que tiver voltado (token ainda válido) e pede ao
//      cadastro-svc (rota interna, segredo compartilhado) para remover a organização; repete a cada volta até confirmar.
// Nada de dado pessoal no log: só o tenant (UUID), a organização (id numérico do Zitadel) e contagens.
import type pg from "pg";
import { EXCLUSAO_ESPERA_MS, excluivel } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";
import { chaveTravaPagamento } from "./repositorio";

const TRAVA = "hashtext('esquadro:exclusao-teste')";
/** Depois da remoção no Zitadel, o token de acesso ainda vale até 15 min: a limpeza de sobras continua por 1 h. */
const LIMPEZA_APOS_ZITADEL = "1 hour";
const CANDIDATAS_POR_VOLTA = 500;
const AVISOS_POR_VOLTA = 200;
/** Teto de tempo para começar novos envios numa volta: provedor lento não segura as exclusões nem a volta seguinte. */
const PRAZO_AVISOS_MS = 5 * 60_000;

export type ResultadoExclusao = "excluida" | "repetida" | "empresa_ocupada" | "nao_excluivel";
export interface ResumoVolta {
  candidatas: number; excluidas: number; adiadas: number; zitadelRemovidas: number; zitadelPendentes: number; avisosAceitos: number; avisosPendentes: number;
}
export type TipoAviso = "teste_acabando" | "exclusao_24h";
/** Corpo de POST /interno/avisos do cadastro-svc (nenhum dado pessoal; instantes ISO em UTC). */
export interface AvisoExclusao { organizacao: string; tipo: TipoAviso; fimTeste: string; exclusaoEm: string }
interface Registro { info: (o: object, m: string) => void; warn: (o: object, m: string) => void; error: (o: object, m: string) => void }

export interface DependenciasExclusao {
  pool: pg.Pool;
  /** Tenants de cortesia (ASSINATURA_CORTESIA): nunca excluídos. */
  cortesia: ReadonlySet<string>;
  /** Remove a organização no Zitadel pelo cadastro-svc. Resolve = removida ou já inexistente; rejeita = tentar de novo. */
  removerOrganizacao: (organizacao: string) => Promise<void>;
  /** Pede ao cadastro-svc o e-mail aos donos. Resolve = o provedor aceitou para ao menos um; rejeita = tentar de novo. */
  enviarAviso: (aviso: AvisoExclusao) => Promise<void>;
  log: Registro;
  agora?: () => number;
  prazoAvisosMs?: number;
}

/** Chama a função de exclusão (uma transação). */
export async function excluirConta(pool: pg.Pool, tenant: string, organizacao: string, cortesia: boolean): Promise<ResultadoExclusao> {
  const r = await pool.query<{ r: ResultadoExclusao }>("SELECT assinatura.excluir_conta_de_teste($1, $2, $3) AS r", [tenant, organizacao, cortesia]);
  return r.rows[0]!.r;
}

const mensagem = (e: unknown) => (e instanceof Error ? e.message.slice(0, 300) : String(e));

/**
 * Logo antes de enviar: a empresa continua sujeita à regra (marcada, sem pagamento nem confirmação em andamento, aviso
 * ainda não registrado, dentro da janela do tipo)? Devolve os instantes do e-mail, pelo relógio do banco, ou null.
 */
async function conferirAviso(pool: pg.Pool, tenant: string, organizacao: string, tipo: TipoAviso): Promise<{ fimTeste: Date; exclusaoEm: Date } | null> {
  return comTenant(pool, tenant, async (c) => {
    // Trava exclusiva só durante esta transação curta: falha se um pagamento está em confirmação.
    const livre = (await c.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS ok", [chaveTravaPagamento(tenant)])).rows[0]!.ok;
    if (!livre) return null;
    const l = (await c.query<{ fim_teste: Date; agora: Date }>(
      `SELECT a.fim_teste, now() AS agora FROM assinatura.assinatura a
       WHERE a.tenant_id = $1 AND a.organizacao = $2 AND a.excluir_ao_fim_do_teste AND a.plano_pago IS NULL AND a.fim_pago IS NULL
         AND NOT EXISTS (SELECT 1 FROM assinatura.credito k WHERE k.tenant_id = a.tenant_id)
         AND NOT EXISTS (SELECT 1 FROM assinatura.aviso_exclusao v WHERE v.tenant_id = a.tenant_id AND v.tipo = $3)
         AND CASE $3 WHEN 'exclusao_24h' THEN now() >= a.fim_teste ELSE now() >= a.fim_teste - interval '72 hours' AND now() < a.fim_teste END`,
      [tenant, organizacao, tipo])).rows[0];
    // ADR-0032 §4: o maior entre o fim do teste + 24 h e o envio + 24 h.
    return l ? { fimTeste: l.fim_teste, exclusaoEm: new Date(Math.max(l.fim_teste.getTime(), l.agora.getTime()) + EXCLUSAO_ESPERA_MS) } : null;
  });
}

export function criarRotinaExclusao({ pool, cortesia, removerOrganizacao, enviarAviso, log, agora = Date.now, prazoAvisosMs = PRAZO_AVISOS_MS }: DependenciasExclusao) {
  let interrompida = false;
  /** Aceitos pelo provedor cujo registro no banco falhou: a volta seguinte só grava, sem mandar o e-mail de novo. */
  const aceitosSemRegistro = new Map<string, Date>();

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

  /** Z49: avisos devidos. Nenhuma falha sai daqui: a volta segue para as exclusões. */
  async function avisar(resumo: ResumoVolta): Promise<void> {
    let devidos: Array<{ tenant_id: string; organizacao: string; tipo: TipoAviso }>;
    try {
      devidos = (await pool.query("SELECT * FROM assinatura.avisos_exclusao_devidos($1)", [AVISOS_POR_VOLTA])).rows;
    } catch (e) {
      log.error({ erro: mensagem(e) }, "aviso.listagem_falhou");
      return;
    }
    const inicio = performance.now();
    for (const d of devidos) {
      if (cortesia.has(d.tenant_id)) continue;
      if (interrompida) return;
      if (performance.now() - inicio >= prazoAvisosMs) { log.warn({ prazoMs: prazoAvisosMs }, "aviso.prazo_da_volta"); return; }
      const chave = `${d.tenant_id}:${d.tipo}`;
      try {
        let exclusaoEm = aceitosSemRegistro.get(chave);
        if (!exclusaoEm) {
          const k = await conferirAviso(pool, d.tenant_id, d.organizacao, d.tipo);
          if (!k) continue;
          await enviarAviso({ organizacao: d.organizacao, tipo: d.tipo, fimTeste: k.fimTeste.toISOString(), exclusaoEm: k.exclusaoEm.toISOString() });
          exclusaoEm = k.exclusaoEm;
          aceitosSemRegistro.set(chave, exclusaoEm);
        }
        const anunciada = exclusaoEm;
        await comTenant(pool, d.tenant_id, (c) => c.query(
          "INSERT INTO assinatura.aviso_exclusao (tenant_id, tipo, anunciada_para) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [d.tenant_id, d.tipo, anunciada]));
        aceitosSemRegistro.delete(chave);
        resumo.avisosAceitos++;
        log.info({ tenant: d.tenant_id, organizacao: d.organizacao, tipo: d.tipo }, "aviso.aceito");
      } catch (e) {
        resumo.avisosPendentes++;
        log.warn({ tenant: d.tenant_id, organizacao: d.organizacao, tipo: d.tipo, erro: mensagem(e) }, "aviso.pendente");
      }
    }
  }

  async function volta(): Promise<ResumoVolta> {
    const resumo: ResumoVolta = { candidatas: 0, excluidas: 0, adiadas: 0, zitadelRemovidas: 0, zitadelPendentes: 0, avisosAceitos: 0, avisosPendentes: 0 };
    await avisar(resumo);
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

  return { executar, /** Encerramento: não começa mais envios (o que está em curso termina). */ interromper() { interrompida = true; } };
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
  return { async parar() { ativo = false; clearTimeout(primeira); clearInterval(timer); rotina.interromper(); await atual; } };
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

/**
 * Cliente de POST /interno/avisos do cadastro-svc. 204 = aceito. O tempo limite é maior que o pior caso de lá (que não
 * começa a enviar depois de 30 s e espera o provedor por 10 s): desistir antes dele repetiria e-mails já enviados.
 */
export function criarEnviadorDeAvisos({ url, segredo, fetch: f = fetch, tempoLimiteMs = 60_000 }: {
  url: string; segredo: string; fetch?: typeof fetch; tempoLimiteMs?: number;
}) {
  return async (aviso: AvisoExclusao): Promise<void> => {
    const r = await f(`${url}/interno/avisos`, {
      method: "POST", headers: { authorization: `Bearer ${segredo}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(aviso), signal: AbortSignal.timeout(tempoLimiteMs),
    });
    if (r.status === 204) return;
    const codigo = await r.json().then((c) => (c as { codigo?: unknown } | null)?.codigo, () => null);
    throw new Error(`cadastro-svc respondeu ${r.status}${typeof codigo === "string" && /^[A-Z_]{1,60}$/.test(codigo) ? ` ${codigo}` : ""}`);
  };
}

/** Liga a rotina só com a chave ligada (a configuração já recusou subir ligada sem cobrança, Termos, URL e segredo). */
export function iniciarExclusaoSeHabilitada(cfg: { habilitada: boolean; intervaloMs: number; cadastroUrl: string | null; segredo: string | null },
  deps: Omit<DependenciasExclusao, "removerOrganizacao" | "enviarAviso"> & { fetch?: typeof fetch; primeiraEmMs?: number }) {
  if (!cfg.habilitada || !cfg.cadastroUrl || !cfg.segredo) return null;
  const rota = { url: cfg.cadastroUrl, segredo: cfg.segredo, fetch: deps.fetch };
  const rotina = criarRotinaExclusao({ ...deps, removerOrganizacao: criarRemovedorDeOrganizacao(rota), enviarAviso: criarEnviadorDeAvisos(rota) });
  return iniciarRotinaExclusao(rotina, deps.log, cfg.intervaloMs, deps.primeiraEmMs);
}

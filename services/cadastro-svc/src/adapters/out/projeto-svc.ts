// Leitura do plano da empresa no projeto-svc (ADR-0021 §5): GET /v1/assinatura com o MESMO token do dono, sem
// credencial nova. Qualquer falha vira exceção, e o convite responde 503 (falha fechada: sem saber o limite, não cresce).
import type { Fetch } from "./zitadel";

/**
 * `plano` null = situação expirada (sem plano, SPEC-007 R9b passo 5): convidar dá 402 PLANO_EXPIRADO.
 * `jaPagou`: a empresa já teve plano pago (o texto fala da carência, não do teste).
 */
export type LimiteUsuarios = { plano: string; limite: number | null } | { plano: null; limite: 0; jaPagou: boolean };
export type LerLimiteUsuarios = (autorizacao: string) => Promise<LimiteUsuarios>;

export class ProjetoSvcIndisponivel extends Error {
  constructor(readonly status: number) { super(`projeto-svc: HTTP ${status}`); this.name = "ProjetoSvcIndisponivel"; }
}

export function criarLeitorDeLimite({ url, fetch: f = fetch }: { url: string; fetch?: Fetch }): LerLimiteUsuarios {
  return async (autorizacao) => {
    let r: Response;
    try {
      r = await f(`${url}/v1/assinatura`, { headers: { authorization: autorizacao, accept: "application/json" }, signal: AbortSignal.timeout(5_000) });
    } catch { throw new ProjetoSvcIndisponivel(0); }
    if (r.status !== 200) throw new ProjetoSvcIndisponivel(r.status);
    const corpo = (await r.json()) as { plano?: unknown; situacao?: unknown; planoPago?: unknown; limites?: { usuarios?: unknown } };
    if (corpo.plano === null && corpo.situacao === "expirada") return { plano: null, limite: 0, jaPagou: typeof corpo.planoPago === "string" };
    const limite = corpo.limites?.usuarios;
    if (typeof corpo.plano !== "string" || !(limite === null || (Number.isInteger(limite) && (limite as number) >= 1))) throw new ProjetoSvcIndisponivel(r.status);
    return { plano: corpo.plano, limite: limite as number | null };
  };
}

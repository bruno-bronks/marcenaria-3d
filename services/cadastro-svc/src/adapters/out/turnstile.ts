// Verificação do Cloudflare Turnstile no servidor (SPEC-007 R21). O token do widget vale uma vez e por 300 s;
// conferimos também o hostname onde o widget rodou e a action, para um token gerado noutro site não servir aqui.
import type { Fetch } from "./zitadel";

export const URL_SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const ACTION_CADASTRO = "cadastro";

/** Cloudflare fora do ar ou resposta ilegível: o cadastro responde 503 (nunca aceita sem verificar). */
export class TurnstileIndisponivel extends Error {
  constructor(motivo: string) { super(`turnstile indisponível: ${motivo}`); this.name = "TurnstileIndisponivel"; }
}

export type ResultadoTurnstile = { ok: true } | { ok: false; motivo: "recusado" | "hostname" | "action" };

export interface OpcoesTurnstile { secret: string; hostname: string; fetch?: Fetch; tempoLimiteMs?: number }

export function criarVerificadorTurnstile({ secret, hostname, fetch: f = fetch, tempoLimiteMs = 5_000 }: OpcoesTurnstile) {
  return async function verificar(token: string, ip: string): Promise<ResultadoTurnstile> {
    let r: Response;
    try {
      r = await f(URL_SITEVERIFY, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ secret, response: token, remoteip: ip }).toString(),
        signal: AbortSignal.timeout(tempoLimiteMs),
      });
    } catch (e) {
      throw new TurnstileIndisponivel(e instanceof Error ? e.name : "rede");
    }
    if (!r.ok) throw new TurnstileIndisponivel(`HTTP ${r.status}`);
    let corpo: { success?: unknown; hostname?: unknown; action?: unknown };
    try { corpo = (await r.json()) as typeof corpo; } catch { throw new TurnstileIndisponivel("resposta não-JSON"); }
    if (corpo.success !== true) return { ok: false, motivo: "recusado" };
    if (corpo.hostname !== hostname) return { ok: false, motivo: "hostname" };
    if (corpo.action !== ACTION_CADASTRO) return { ok: false, motivo: "action" };
    return { ok: true };
  };
}

export type VerificadorTurnstile = ReturnType<typeof criarVerificadorTurnstile>;

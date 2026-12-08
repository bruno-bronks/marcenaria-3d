// E-mail transacional pela API HTTPS do Brevo (ADR-0032 §2), com o fetch nativo. Uma mensagem por destinatário: nunca
// vários endereços no mesmo "to". O corpo de erro do Brevo pode ecoar o endereço: é descartado sem ler, e o erro leva só
// o status. A chave só vai no cabeçalho api-key, e um redirecionamento é recusado para ela não seguir para outro lugar.
const URL_BREVO = "https://api.brevo.com/v3/smtp/email";

export interface Remetente { nome: string; email: string }
export interface Mensagem { assunto: string; texto: string; html: string }
/** Resolve = aceito pelo provedor. */
export type EnviarEmail = (para: string, m: Mensagem) => Promise<void>;

/** `status` 0 = sem resposta (rede ou tempo limite). */
export class ErroBrevo extends Error {
  constructor(readonly status: number) { super(`brevo: HTTP ${status}`); this.name = "ErroBrevo"; }
}

export function criarEnviadorBrevo({ chave, remetente, fetch: f = fetch, tempoLimiteMs = 10_000 }: {
  chave: string; remetente: Remetente; fetch?: typeof fetch; tempoLimiteMs?: number;
}): EnviarEmail {
  return async (para, m) => {
    let r: Response;
    try {
      r = await f(URL_BREVO, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(tempoLimiteMs),
        headers: { "api-key": chave, accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({
          sender: { name: remetente.nome, email: remetente.email }, to: [{ email: para }],
          subject: m.assunto, textContent: m.texto, htmlContent: m.html,
        }),
      });
    } catch { throw new ErroBrevo(0); }
    await r.body?.cancel().catch(() => undefined);
    if (!r.ok) throw new ErroBrevo(r.status);
  };
}

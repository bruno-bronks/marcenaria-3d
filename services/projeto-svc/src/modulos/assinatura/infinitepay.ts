// Checkout da InfinitePay (ADR-0021 §6; documentação lida em 2026-11-12: https://www.infinitepay.io/checkout-documentacao).
//   POST https://api.checkout.infinitepay.io/links          { handle, items[{quantity, price, description}], order_nsu, redirect_url, webhook_url }
//   POST https://api.checkout.infinitepay.io/payment_check  { handle, order_nsu, transaction_nsu, slug }
//        → { success, paid, amount, paid_amount, installments, capture_method } (sempre HTTP 200; divergência = false)
// Só o `handle` (InfiniteTag, público): nenhuma chave de API, nenhum segredo. Nenhum dado do cliente vai no link.
// A documentação NÃO dá o nome do campo da URL na resposta da criação: aceitamos os nomes prováveis, só https e
// só em domínio da InfinitePay. Isso é conferido no primeiro teste real (compra de R$ 1,00, estornada no app).

export type Fetch = typeof fetch;
export const API_CHECKOUT = "https://api.checkout.infinitepay.io";
const TEMPO_LIMITE_MS = 5_000;

export class InfinitePayIndisponivel extends Error {
  constructor(readonly operacao: string, readonly status: number) { super(`infinitepay ${operacao}: HTTP ${status}`); this.name = "InfinitePayIndisponivel"; }
}

export interface PedidoLink { orderNsu: string; valor: number; descricao: string; redirectUrl: string; webhookUrl: string }
export interface Verificacao { success: boolean; paid: boolean; amount: number | null; paidAmount: number | null; installments: number | null; captureMethod: string | null }

const CAMPOS_URL = ["url", "link", "checkout_url", "payment_url", "link_url"] as const;
/** Link de checkout aceito: https em domínio da InfinitePay (nada de redirecionar o dono para outro lugar). */
export function urlDoCheckout(corpo: unknown): string | null {
  const c = corpo as Record<string, unknown> | null;
  const candidatos = [...CAMPOS_URL.map((k) => c?.[k]), ...CAMPOS_URL.map((k) => (c?.data as Record<string, unknown> | undefined)?.[k])];
  for (const v of candidatos) {
    if (typeof v !== "string" || v.length > 500) continue;
    try {
      const u = new URL(v);
      if (u.protocol === "https:" && (u.hostname === "infinitepay.io" || u.hostname.endsWith(".infinitepay.io"))) return u.toString();
    } catch { /* não é URL */ }
  }
  return null;
}

const inteiroOuNulo = (v: unknown) => (Number.isInteger(v) ? (v as number) : null);

export function criarInfinitePay({ handle, fetch: f = fetch, base = API_CHECKOUT }: { handle: string; fetch?: Fetch; base?: string }) {
  async function post(operacao: string, caminho: string, corpo: unknown): Promise<unknown> {
    let r: Response;
    try {
      r = await f(`${base}${caminho}`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(corpo), signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
      });
    } catch { throw new InfinitePayIndisponivel(operacao, 0); }
    if (!r.ok) throw new InfinitePayIndisponivel(operacao, r.status);
    try { return await r.json(); } catch { throw new InfinitePayIndisponivel(operacao, r.status); }
  }

  return {
    handle,
    async criarLink(p: PedidoLink): Promise<string> {
      const corpo = await post("criar-link", "/links", {
        handle,
        items: [{ quantity: 1, price: p.valor, description: p.descricao }],
        order_nsu: p.orderNsu,
        redirect_url: p.redirectUrl,
        webhook_url: p.webhookUrl,
      });
      const url = urlDoCheckout(corpo);
      if (!url) throw new InfinitePayIndisponivel("criar-link-sem-url", 200);
      return url;
    },
    async verificar(orderNsu: string, transactionNsu: string, slug: string): Promise<Verificacao> {
      const c = (await post("payment_check", "/payment_check", { handle, order_nsu: orderNsu, transaction_nsu: transactionNsu, slug })) as Record<string, unknown>;
      return {
        success: c?.success === true, paid: c?.paid === true,
        amount: inteiroOuNulo(c?.amount), paidAmount: inteiroOuNulo(c?.paid_amount), installments: inteiroOuNulo(c?.installments),
        captureMethod: typeof c?.capture_method === "string" ? c.capture_method.slice(0, 40) : null,
      };
    },
  };
}

export type InfinitePay = ReturnType<typeof criarInfinitePay>;

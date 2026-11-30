// Plano e limites da empresa (F3.5a, SPEC-007 R9–R11, contrato 1.12.0). O servidor calcula o plano efetivo (Z29);
// aqui só mostramos e tratamos o 402 de limite. Arquivar/desarquivar projetos libera ou ocupa vagas (R9c).

export type PlanoId = "inicial" | "oficina" | "industria";
export type Situacao = "cortesia" | "ativa" | "carencia" | "teste" | "gratuita";
export interface Plano { id: PlanoId; nome: string; mensal: number; anual: number | null; usuarios: number | null; projetosAtivos: number | null; creditosIa: number }
export interface Assinatura {
  plano: PlanoId;
  situacao: Situacao;
  planoPago: PlanoId | null;
  fimTeste: string;
  fimPago: string | null;
  fimCarencia: string | null;
  limites: { usuarios: number | null; projetosAtivos: number | null };
  uso: { projetosAtivos: number };
  aviso: { tipo: "teste_acabando" | "vencimento_proximo" | "carencia"; ate: string } | null;
  planos?: Plano[];
  cobrancaHabilitada: boolean;
  cobrancaPendente?: Cobranca | null;
}
export type Ciclo = "mensal" | "anual";
export interface Cobranca { id: string; plano: PlanoId; ciclo: Ciclo; valor: number; url: string; criadaEm: string }
export type ResultadoConfirmacao = "creditada" | "ja_creditada" | "nao_confirmada" | "transacao_reutilizada";
export interface ResumoArquivado { id: string; nome: string; qtdModulos: number; atualizadoEm: string }

export const NOME_PLANO: Record<PlanoId, string> = { inicial: "Inicial", oficina: "Oficina", industria: "Indústria" };
export const ROTULO_SITUACAO: Record<Situacao, string> = {
  cortesia: "Cortesia", ativa: "Assinatura em dia", carencia: "Pagamento atrasado", teste: "Período de teste", gratuita: "Plano gratuito",
};

/** "R$ 149,00"; 0 = "Grátis". */
export const preco = (centavos: number) => (centavos === 0 ? "Grátis" : (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
export const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
export const limite = (n: number | null, um: string, varios: string) => (n === null ? `${varios} sem limite` : `${n} ${n === 1 ? um : varios}`);

/** Dias de calendário (no fuso do navegador) até `iso`: 0 = hoje, 1 = amanhã; nunca negativo. */
export function diasAte(iso: string, agora = Date.now()): number {
  const meiaNoite = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  return Math.max(0, Math.round((meiaNoite(Date.parse(iso)) - meiaNoite(agora)) / 86_400_000));
}

/** Texto da faixa de aviso (R11). */
export function textoDoAviso(a: Assinatura, agora = Date.now()): string | null {
  if (!a.aviso) return null;
  const d = diasAte(a.aviso.ate, agora);
  const quando = d === 0 ? "hoje" : d === 1 ? "amanhã" : `em ${d} dias`;
  if (a.aviso.tipo === "teste_acabando") return `O período de teste termina ${quando} (${data(a.aviso.ate)}). Depois, a empresa passa ao plano Inicial: nada é apagado, mas o limite de projetos e de pessoas diminui.`;
  if (a.aviso.tipo === "vencimento_proximo") return `O plano ${NOME_PLANO[a.plano]} vence ${quando} (${data(a.aviso.ate)}).`;
  return `O pagamento do plano ${NOME_PLANO[a.plano]} está atrasado. A empresa passa ao plano Inicial ${quando} (${data(a.aviso.ate)}), se não houver pagamento.`;
}

/** Explica uma situação do plano em uma frase, para o painel. */
export function resumoDaSituacao(a: Assinatura): string {
  switch (a.situacao) {
    case "cortesia": return "Plano Indústria sem vencimento.";
    case "teste": return `Teste do plano Oficina até ${data(a.fimTeste)}.`;
    case "ativa": return `Plano ${NOME_PLANO[a.plano]} pago até ${data(a.fimPago!)}.`;
    case "carencia": return `Plano ${NOME_PLANO[a.plano]} venceu em ${data(a.fimPago!)}; continua valendo até ${data(a.fimCarencia!)}.`;
    case "gratuita": return "Plano Inicial, gratuito.";
  }
}

/** Parâmetros que a InfinitePay acrescenta ao redirect_url (ADR-0021): o necessário para confirmar no servidor. */
export interface RetornoPagamento { cobranca: string; slug: string; transacao: string }
export function lerRetornoPagamento(busca: string): RetornoPagamento | null {
  const q = new URLSearchParams(busca);
  if (q.get("retorno") !== "pagamento") return null;
  const cobranca = q.get("cobranca") ?? q.get("order_nsu"), slug = q.get("slug"), transacao = q.get("transaction_nsu");
  if (!cobranca || !/^[0-9a-f-]{36}$/i.test(cobranca) || !slug || !transacao) return null;
  return { cobranca, slug, transacao };
}
/** Remove da barra de endereço os parâmetros do retorno (o recarregar não repete a confirmação). */
export function urlSemRetorno(href: string): string {
  const u = new URL(href);
  for (const k of ["retorno", "cobranca", "order_nsu", "slug", "transaction_nsu", "receipt_url", "capture_method"]) u.searchParams.delete(k);
  return u.pathname + (u.search === "?" ? "" : u.search) + u.hash;
}
export const MENSAGEM_CONFIRMACAO: Record<ResultadoConfirmacao, string> = {
  creditada: "Pagamento confirmado. Obrigado! O plano já está valendo.",
  ja_creditada: "Este pagamento já estava confirmado.",
  nao_confirmada: "O pagamento ainda não foi confirmado pela InfinitePay. Se você pagou, a confirmação chega em alguns minutos.",
  transacao_reutilizada: "Este comprovante já foi usado em outra cobrança. Fale com o suporte.",
};

export type Falha = { ok: false; mensagem: string; codigo?: string };
const SEM_CONEXAO: Falha = { ok: false, mensagem: "Sem conexão com o servidor agora." };

async function falha(r: Response): Promise<Falha> {
  const p = (await r.json().catch(() => ({}))) as { codigo?: string; title?: string; detail?: string };
  if (r.status === 401) return { ok: false, mensagem: "Sua sessão expirou. Entre de novo para continuar.", codigo: p.codigo };
  if (r.status === 402) return { ok: false, mensagem: [p.title, p.detail].filter(Boolean).join(". "), codigo: p.codigo };
  if (r.status === 403) return { ok: false, mensagem: "Seu papel não permite esta ação.", codigo: p.codigo };
  if (r.status === 404) return { ok: false, mensagem: "Projeto não encontrado na nuvem.", codigo: p.codigo };
  return { ok: false, mensagem: "Não foi possível concluir agora. Tente de novo.", codigo: p.codigo };
}

export function criarAssinaturaApi(f: typeof fetch = (...a) => fetch(...a)) {
  const chamar = (url: string, init: RequestInit = {}) => f(url, { credentials: "same-origin", headers: { accept: "application/json" }, ...init });
  const acao = async (id: string, qual: "arquivar" | "desarquivar"): Promise<{ ok: true } | Falha> => {
    let r: Response;
    try { r = await chamar(`/v1/projetos/${encodeURIComponent(id)}/${qual}`, { method: "POST" }); } catch { return SEM_CONEXAO; }
    return r.status === 204 ? { ok: true } : falha(r);
  };
  return {
    async obter(): Promise<{ ok: true; assinatura: Assinatura } | Falha> {
      let r: Response;
      try { r = await chamar("/v1/assinatura"); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, assinatura: (await r.json()) as Assinatura } : falha(r);
    },
    async arquivados(): Promise<{ ok: true; itens: ResumoArquivado[] } | Falha> {
      let r: Response;
      try { r = await chamar("/v1/projetos?arquivados=true&limite=100"); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, itens: ((await r.json()) as { itens: ResumoArquivado[] }).itens } : falha(r);
    },
    async pedirCobranca(plano: Exclude<PlanoId, "inicial">, ciclo: Ciclo): Promise<{ ok: true; cobranca: Cobranca } | Falha> {
      let r: Response;
      try { r = await chamar("/v1/assinatura/cobrancas", { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ plano, ciclo }) }); }
      catch { return SEM_CONEXAO; }
      if (r.status === 201) return { ok: true, cobranca: (await r.json()) as Cobranca };
      if (r.status === 409) return { ok: false, mensagem: "A assinatura pelo app ainda não está aberta.", codigo: "COBRANCA_DESABILITADA" };
      return falha(r);
    },
    async confirmar(c: RetornoPagamento): Promise<{ ok: true; resultado: ResultadoConfirmacao } | Falha> {
      let r: Response;
      try {
        r = await chamar(`/v1/assinatura/cobrancas/${encodeURIComponent(c.cobranca)}/confirmar`, {
          method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ slug: c.slug, transactionNsu: c.transacao }),
        });
      } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, resultado: ((await r.json()) as { resultado: ResultadoConfirmacao }).resultado } : falha(r);
    },
    arquivar: (id: string) => acao(id, "arquivar"),
    desarquivar: (id: string) => acao(id, "desarquivar"),
  };
}

export type AssinaturaApi = ReturnType<typeof criarAssinaturaApi>;

// Plano e limites da empresa (SPEC-007 R9–R11a v1.5, contrato 1.28.0). O servidor calcula o plano efetivo (Z29);
// aqui só mostramos e tratamos os 402 (limite do mês, PLANO_EXPIRADO). Arquivar e desarquivar não mexem na vaga (Z48).

export type PlanoId = "bronze" | "prata" | "ouro";
export type Situacao = "cortesia" | "ativa" | "carencia" | "teste" | "expirada";
export interface Plano { id: PlanoId; nome: string; mensal: number; anual: number | null; usuarios: number | null; projetosNoMes: number | null; creditosIa: number }
export interface Assinatura {
  /** null = situação expirada (sem plano): só leitura. */
  plano: PlanoId | null;
  situacao: Situacao;
  planoPago: PlanoId | null;
  fimTeste: string;
  fimPago: string | null;
  fimCarencia: string | null;
  limites: { usuarios: number | null; projetosNoMes: number | null; consultasIa: number };
  uso: { projetosNoMes: number; consultasIa: number | null; renovaEm: string };
  aviso: { tipo: "teste_acabando" | "vencimento_proximo" | "carencia"; ate: string } | null;
  /** R11a (F8.2): quando a conta de teste nunca paga será apagada; null/ausente = a regra não vale para ela. */
  exclusaoEm?: string | null;
  planos?: Plano[];
  cobrancaHabilitada: boolean;
  cobrancaPendente?: Cobranca | null;
}
export type Ciclo = "mensal" | "anual";
export interface Cobranca { id: string; plano: PlanoId; ciclo: Ciclo; valor: number; url: string; criadaEm: string }
export type ResultadoConfirmacao = "creditada" | "ja_creditada" | "nao_confirmada" | "transacao_reutilizada";
export interface ResumoArquivado { id: string; nome: string; qtdModulos: number; atualizadoEm: string }

export const NOME_PLANO: Record<PlanoId, string> = { bronze: "Bronze", prata: "Prata", ouro: "Ouro" };
/** Nome do plano para a tela; id desconhecido (cache antigo) aparece como "—". */
export const nomePlano = (id: string | null | undefined) => (id && id in NOME_PLANO ? NOME_PLANO[id as PlanoId] : "—");
export const ROTULO_SITUACAO: Record<Situacao, string> = {
  cortesia: "Cortesia", ativa: "Assinatura em dia", carencia: "Pagamento atrasado", teste: "Período de teste", expirada: "Sem plano ativo",
};

/** "R$ 297,00". */
export const preco = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const data = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
export const limite = (n: number | null, um: string, varios: string) => (n === null ? `${varios} sem limite` : `${n} ${n === 1 ? um : varios}`);
/** "2 de 3" ou "2 (sem limite)". */
export const usoDe = (usado: number, max: number | null) => (max === null ? `${usado} (sem limite)` : `${usado} de ${max}`);

/** Dias de calendário (no fuso do navegador) até `iso`: 0 = hoje, 1 = amanhã; nunca negativo. */
export function diasAte(iso: string, agora = Date.now()): number {
  const meiaNoite = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  return Math.max(0, Math.round((meiaNoite(Date.parse(iso)) - meiaNoite(agora)) / 86_400_000));
}

const SO_LEITURA = "Depois, a conta fica só para leitura: nada é apagado, mas não dá para criar projetos, convidar pessoas nem usar a IA.";

const FORMATO_BRASILIA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
/** "13/12/2026 às 14:30" no fuso de Brasília (o mesmo para todos, em qualquer fuso do navegador). */
export function dataHoraBrasilia(iso: string): string {
  const p = Object.fromEntries(FORMATO_BRASILIA.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute}`;
}

/** Texto da faixa de aviso (R11), para o dono. Conta que será apagada (R11a): fala do fim do teste e pede a assinatura. */
export function textoDoAviso(a: Assinatura, agora = Date.now()): string | null {
  if (!a.aviso) return null;
  if (a.aviso.tipo === "teste_acabando" && a.exclusaoEm) {
    return `Seu teste termina em ${dataHoraBrasilia(a.aviso.ate)} (horário de Brasília). Assine um plano para manter seus projetos.`;
  }
  const d = diasAte(a.aviso.ate, agora);
  const quando = d === 0 ? "hoje" : d === 1 ? "amanhã" : `em ${d} dias`;
  if (a.aviso.tipo === "teste_acabando") return `O período de teste termina ${quando} (${data(a.aviso.ate)}). ${SO_LEITURA}`;
  if (a.aviso.tipo === "vencimento_proximo") return `O plano ${nomePlano(a.plano)} vence ${quando} (${data(a.aviso.ate)}).`;
  return `O pagamento do plano ${nomePlano(a.plano)} está atrasado. A carência termina ${quando} (${data(a.aviso.ate)}). ${SO_LEITURA}`;
}

/**
 * Faixa fixa das últimas 24 h antes da exclusão (R11a, F8.2): o teste acabou e a conta será apagada. O dono vê o botão
 * "Assinar"; os outros papéis são orientados a falar com o dono (sem botão). Vale para todos os papéis.
 */
export function textoDaExclusao(a: Assinatura, dono: boolean, agora = Date.now()): string | null {
  if (a.situacao !== "expirada" || !a.exclusaoEm) return null;
  const quando = Date.parse(a.exclusaoEm) > agora ? `em ${dataHoraBrasilia(a.exclusaoEm)} (horário de Brasília)` : "a qualquer momento";
  return dono ? `Sua conta e todos os dados serão apagados ${quando}. Assine agora para mantê-los.`
    : `A conta da empresa e todos os dados serão apagados ${quando}. Fale com o dono da empresa para assinar um plano e mantê-los.`;
}

/** Faixa fixa da situação expirada (R9c), para todos os papéis: o dono assina; os outros pedem ao dono. */
export function textoDaExpirada(a: Assinatura, dono: boolean): string | null {
  if (a.situacao !== "expirada") return null;
  const inicio = a.planoPago === null ? "Seu teste acabou." : `O plano ${nomePlano(a.planoPago)} venceu e a carência de 7 dias acabou.`;
  return dono ? `${inicio} Assine um plano para continuar criando projetos.`
    : `${inicio} Peça ao dono da empresa para assinar um plano e continuar criando projetos.`;
}

/** Explica uma situação do plano em uma frase, para o painel. */
export function resumoDaSituacao(a: Assinatura): string {
  switch (a.situacao) {
    case "cortesia": return "Plano Ouro sem vencimento.";
    case "teste": return `Teste do plano Bronze até ${data(a.fimTeste)}.`;
    case "ativa": return `Plano ${nomePlano(a.plano)} pago até ${data(a.fimPago!)}.`;
    case "carencia": return `Plano ${nomePlano(a.plano)} venceu em ${data(a.fimPago!)}; continua valendo até ${data(a.fimCarencia!)}.`;
    case "expirada": return "Sem plano ativo: os projetos continuam abertos para ler, editar e exportar, mas nada novo é criado.";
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

async function falha(r: Response, naoEncontrado = "Não encontramos o plano da sua empresa. Tente de novo em alguns minutos."): Promise<Falha> {
  const p = (await r.json().catch(() => ({}))) as { codigo?: string; title?: string; detail?: string };
  if (r.status === 401) return { ok: false, mensagem: "Sua sessão expirou. Entre de novo para continuar.", codigo: p.codigo };
  if (r.status === 402) return { ok: false, mensagem: p.detail || p.title || "O plano não permite esta ação.", codigo: p.codigo };
  if (r.status === 403) return { ok: false, mensagem: "Seu papel não permite esta ação.", codigo: p.codigo };
  if (r.status === 404) return { ok: false, mensagem: naoEncontrado, codigo: p.codigo };
  return { ok: false, mensagem: "Não foi possível concluir agora. Tente de novo.", codigo: p.codigo };
}

export function criarAssinaturaApi(f: typeof fetch = (...a) => fetch(...a)) {
  const chamar = (url: string, init: RequestInit = {}) => f(url, { credentials: "same-origin", headers: { accept: "application/json" }, ...init });
  const acao = async (id: string, qual: "arquivar" | "desarquivar"): Promise<{ ok: true } | Falha> => {
    let r: Response;
    try { r = await chamar(`/v1/projetos/${encodeURIComponent(id)}/${qual}`, { method: "POST" }); } catch { return SEM_CONEXAO; }
    return r.status === 204 ? { ok: true } : falha(r, "Projeto não encontrado na nuvem.");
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
    async pedirCobranca(plano: PlanoId, ciclo: Ciclo): Promise<{ ok: true; cobranca: Cobranca } | Falha> {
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
      return r.status === 200 ? { ok: true, resultado: ((await r.json()) as { resultado: ResultadoConfirmacao }).resultado } : falha(r, "Cobrança não encontrada. Confira o pagamento no painel Plano.");
    },
    arquivar: (id: string) => acao(id, "arquivar"),
    desarquivar: (id: string) => acao(id, "desarquivar"),
  };
}

export type AssinaturaApi = ReturnType<typeof criarAssinaturaApi>;

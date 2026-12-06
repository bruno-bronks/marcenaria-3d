// Orçamentos emitidos (F3.1, SPEC-003 v1.2): emitir congela o projeto salvo na nuvem na revisão que está na tela.
import type { SituacaoSync } from "./sincronizador.svelte";
import { CODIGO_MEDIDAS_ESTIMADAS, MENSAGEM_MEDIDAS_ESTIMADAS } from "./medidas-estimadas";

export type StatusOrcamento = "emitido" | "enviado" | "aprovado" | "ajuste_pedido" | "cancelado" | "expirado" | "substituido";
export interface ResumoOrcamento {
  id: string; projetoId: string; versao: number; projetoRev: number; status: StatusOrcamento;
  /** centavos */
  total: number; emitidoEm: string; validoAte: string;
}

export const ROTULO_STATUS: Record<StatusOrcamento, string> = {
  emitido: "Emitido", enviado: "Enviado ao cliente", aprovado: "Aprovado", ajuste_pedido: "Ajuste pedido",
  cancelado: "Cancelado", expirado: "Expirado", substituido: "Substituído",
};

export type Falha = { ok: false; mensagem: string; refs?: string[]; codigo?: string };
type Preparar = () => Promise<{ projetoId: string; rev: number } | { erro: SituacaoSync }>;

const MOTIVO_SYNC: Partial<Record<SituacaoSync, string>> = {
  desligado: "Entre na sua conta para emitir orçamentos.",
  pendente: "Sem conexão com o servidor agora. O orçamento é emitido a partir do projeto salvo na nuvem.",
  "sessao-expirada": "Sua sessão expirou. Entre de novo para emitir.",
  "outra-conta": "Este projeto pertence a outra conta neste navegador.",
  "limite-do-plano": "Este projeto ainda não está na nuvem porque os projetos novos do mês no plano da empresa já foram usados, e o orçamento sai do projeto salvo na nuvem. Ele vai para a nuvem quando houver vaga (no dia 1 ou ao mudar de plano).",
  "plano-expirado": "Este projeto ainda não está na nuvem porque a empresa está sem plano ativo, e o orçamento sai do projeto salvo na nuvem. Assine um plano para enviá-lo.",
  "somente-leitura": "Seu papel não permite emitir orçamentos.",
  enviando: "Ainda salvando na nuvem. Tente de novo em instantes.",
};

const erroHttp = async (r: Response): Promise<Falha> => {
  const p = (await r.json().catch(() => ({}))) as { codigo?: string; refs?: string[]; pecas?: string[] };
  if (r.status === 422 && p.codigo === "ORC_PLANO_COM_SOBRA")
    return { ok: false, mensagem: "Há peças maiores que a chapa (veja o Plano de corte). Ajuste as medidas antes de emitir.", refs: p.pecas };
  if (r.status === 422 && p.codigo === "ORC_ITEM_SEM_PRECO")
    return { ok: false, mensagem: "Há itens sem preço no catálogo. Cadastre os preços antes de emitir.", refs: p.refs };
  // F5.7 (SPEC-003 R13, Z44): a nuvem tem a marca de medidas estimadas por fotos ainda não conferidas.
  if (r.status === 422 && p.codigo === CODIGO_MEDIDAS_ESTIMADAS) return { ok: false, mensagem: MENSAGEM_MEDIDAS_ESTIMADAS, codigo: CODIGO_MEDIDAS_ESTIMADAS };
  if (r.status === 401) return { ok: false, mensagem: MOTIVO_SYNC["sessao-expirada"]! };
  if (r.status === 403) return { ok: false, mensagem: "Seu papel não permite ver ou emitir orçamentos." };
  return { ok: false, mensagem: "Não foi possível concluir agora. Tente de novo." };
};

export function criarOrcamentos(f: typeof fetch = (...a) => fetch(...a)) {
  const chamar = (url: string, init: RequestInit = {}) =>
    f(url, { credentials: "same-origin", headers: { accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}) }, ...init });

  return {
    /** Sincroniza e emite a próxima versão; refaz uma vez se o projeto mudou no meio (409). */
    async emitir(preparar: Preparar): Promise<{ ok: true; orcamento: ResumoOrcamento } | Falha> {
      for (let tentativa = 0; tentativa < 2; tentativa++) {
        const ref = await preparar();
        if ("erro" in ref) return { ok: false, mensagem: MOTIVO_SYNC[ref.erro] ?? "Não foi possível preparar o projeto agora." };
        let r: Response;
        try { r = await chamar("/v1/orcamentos", { method: "POST", body: JSON.stringify({ projetoId: ref.projetoId, rev: ref.rev }) }); }
        catch { return { ok: false, mensagem: "Sem conexão com o servidor agora." }; }
        if (r.status === 409 && tentativa === 0) continue;
        if (r.status === 201) return { ok: true, orcamento: (await r.json()) as ResumoOrcamento };
        return erroHttp(r);
      }
      return { ok: false, mensagem: "O projeto continua mudando. Aguarde salvar na nuvem e tente de novo." };
    },

    async listar(projetoId: string): Promise<{ ok: true; itens: ResumoOrcamento[] } | Falha> {
      let r: Response;
      try { r = await chamar(`/v1/projetos/${encodeURIComponent(projetoId)}/orcamentos`); }
      catch { return { ok: false, mensagem: "Sem conexão com o servidor agora." }; }
      if (r.status === 200) return { ok: true, itens: ((await r.json()) as { itens: ResumoOrcamento[] }).itens };
      if (r.status === 404) return { ok: true, itens: [] };   // projeto ainda não está na nuvem
      return erroHttp(r);
    },

    urlProposta: (id: string) => `/v1/exportacoes/proposta?orcamentoId=${encodeURIComponent(id)}`,

    /** Link público para o cliente (ADR-0018). Gerar de novo REVOGA o anterior. */
    async gerarLink(id: string, origem: string = location.origin): Promise<{ ok: true; url: string } | Falha> {
      let r: Response;
      try { r = await chamar(`/v1/orcamentos/${encodeURIComponent(id)}/link`, { method: "POST" }); }
      catch { return { ok: false, mensagem: "Sem conexão com o servidor agora." }; }
      if (r.status === 201) return { ok: true, url: origem + ((await r.json()) as { caminho: string }).caminho };
      if (r.status === 409) {
        const p = (await r.json().catch(() => ({}))) as { title?: string };
        return { ok: false, mensagem: p.title ?? "Esta versão não pode mais ser enviada." };
      }
      return erroHttp(r);
    },

    async whatsapp(id: string): Promise<{ ok: true; texto: string } | Falha> {
      let r: Response;
      try { r = await chamar(`/v1/exportacoes/whatsapp?orcamentoId=${encodeURIComponent(id)}`); }
      catch { return { ok: false, mensagem: "Sem conexão com o servidor agora." }; }
      return r.ok ? { ok: true, texto: await r.text() } : erroHttp(r);
    },
  };
}

export type Orcamentos = ReturnType<typeof criarOrcamentos>;

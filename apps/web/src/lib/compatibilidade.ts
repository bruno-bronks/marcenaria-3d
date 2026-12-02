// Mapa de compatibilidade da empresa (F5.4, SPEC-006 R8): REST do projeto-svc para as arestas curadas (substitui,
// incompativel_com e exige). A validação é a do core (`validarAresta`), igual à do servidor; aqui ficam o cliente, as
// mensagens em pt-BR e os textos de apresentação das arestas. Sem login ou em modo local não há arestas.
import { LIMITES_COMPATIBILIDADE, type Aresta, type NovaAresta, type RequisitoFerragem } from "@esquadro/core";

/** Máximo de arestas por empresa (R8); o servidor devolve o valor vigente em `limite`. */
export const LIMITE_ARESTAS = LIMITES_COMPATIBILIDADE.arestasPorEmpresa;

export interface ListaArestas { arestas: Aresta[]; limite: number }

export type FalhaCompatibilidade = { ok: false; mensagem: string; codigo?: string; status?: number };
type Resultado<T> = ({ ok: true } & T) | FalhaCompatibilidade;
type Acao = "listar" | "criar" | "remover";
interface Problema { codigo?: string; detail?: string }

const SEM_CONEXAO: FalhaCompatibilidade = { ok: false, mensagem: "Sem conexão com o servidor agora. Tente de novo quando a rede voltar." };
const FORMATO_INESPERADO: FalhaCompatibilidade = { ok: false, mensagem: "A resposta do servidor veio num formato inesperado. Tente de novo em instantes." };

/** Mensagem em pt-BR para uma resposta de erro (RFC 9457) das rotas de compatibilidade. `detalhe` = `detail` do problema. */
export function mensagemCompatibilidade(status: number, codigo: string | undefined, acao: Acao, detalhe?: string): string {
  if (status === 401) return "Sua sessão expirou. Entre de novo para continuar.";
  if (status === 403) {
    return acao === "listar"
      ? "Seu papel não permite ver o mapa de compatibilidade da empresa."
      : "Só o dono e os projetistas cadastram e removem regras de compatibilidade.";
  }
  if (codigo === "COMPAT_INVALIDA" || (status === 422 && acao === "criar")) {
    const motivo = detalhe?.trim();
    return `O servidor não aceitou esta regra${motivo ? `: ${motivo}${/[.!?]$/.test(motivo) ? "" : "."}` : "."}`;
  }
  if (codigo === "COMPAT_DUPLICADA") return "Essa regra de compatibilidade já está cadastrada.";
  if (codigo === "COMPAT_LIMITE") return `A empresa já tem ${LIMITE_ARESTAS} regras de compatibilidade. Remova alguma que não usa mais para cadastrar outra.`;
  if (status === 409 && acao === "criar") return "Essa regra de compatibilidade já está cadastrada ou a empresa chegou ao limite de regras.";
  if (status === 404 && acao === "remover") return "Essa regra não existe mais. A lista foi atualizada.";
  if (status === 503) return "O servidor do catálogo está indisponível no momento. Tente de novo em alguns minutos.";
  return acao === "listar" ? "Não foi possível carregar a compatibilidade do catálogo agora. Tente de novo em instantes."
    : acao === "criar" ? "Não foi possível guardar a regra agora. Tente de novo em instantes."
      : "Não foi possível remover a regra agora. Tente de novo em instantes.";
}

async function falha(r: Response, acao: Acao): Promise<FalhaCompatibilidade> {
  const problema = (await r.json().catch(() => null)) as Problema | null;
  const codigo = typeof problema?.codigo === "string" ? problema.codigo : undefined;
  const detalhe = typeof problema?.detail === "string" ? problema.detail : undefined;
  return { ok: false, mensagem: mensagemCompatibilidade(r.status, codigo, acao, detalhe), codigo, status: r.status };
}

const TIPOS = ["substitui", "incompativel_com", "exige"];
const ehTexto = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** Confere só a forma (a validade contra o catálogo é do core): o que a tela precisa para desenhar a aresta com segurança. */
export function arestaDoServidor(a: unknown): a is Aresta {
  const o = a as Partial<Record<keyof Aresta, unknown>> | null;
  if (!o || typeof o !== "object" || !ehTexto(o.id, 80) || !TIPOS.includes(o.tipo as string) || !ehTexto(o.de, 200)) return false;
  if (o.tipo === "exige") {
    const r = o.requisito as { tipo?: unknown; min?: unknown; max?: unknown; valores?: unknown } | undefined;
    const ok = r?.tipo === "espessura_porta" ? Number.isInteger(r.min) && Number.isInteger(r.max)
      : r?.tipo === "comprimentos_corredica" ? Array.isArray(r.valores) && r.valores.every((v) => Number.isInteger(v)) : false;
    if (!ok) return false;
  } else if (!ehTexto(o.para, 200)) return false;
  return (o.nota === undefined || typeof o.nota === "string") && typeof o.criadoEm === "string" && typeof o.criadoPor === "string";
}

export function criarCompatibilidadeApi(f: typeof fetch = (...a) => fetch(...a)) {
  return {
    /** GET /v1/catalogo/compatibilidade: as arestas da empresa, na ordem de cadastro. */
    async listar(): Promise<Resultado<ListaArestas>> {
      let r: Response;
      try { r = await f("/v1/catalogo/compatibilidade", { credentials: "same-origin", headers: { accept: "application/json" } }); } catch { return SEM_CONEXAO; }
      if (!r.ok) return falha(r, "listar");
      const j = (await r.json().catch(() => null)) as Partial<ListaArestas> | null;
      if (!j || !Array.isArray(j.arestas) || !j.arestas.every(arestaDoServidor)) return FORMATO_INESPERADO;
      return { ok: true, arestas: j.arestas, limite: Number.isInteger(j.limite) && (j.limite as number) > 0 ? (j.limite as number) : LIMITE_ARESTAS };
    },

    /** POST /v1/catalogo/compatibilidade: grava a aresta (já normalizada pelo core) e devolve a gravada (201). */
    async criar(nova: NovaAresta): Promise<Resultado<{ aresta: Aresta }>> {
      let r: Response;
      try {
        r = await f("/v1/catalogo/compatibilidade", {
          method: "POST", credentials: "same-origin",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify(nova),
        });
      } catch { return SEM_CONEXAO; }
      if (!r.ok) return falha(r, "criar");
      const a = (await r.json().catch(() => null)) as unknown;
      return arestaDoServidor(a) ? { ok: true, aresta: a } : FORMATO_INESPERADO;
    },

    /** DELETE /v1/catalogo/compatibilidade/{id}: remove a aresta (204). */
    async remover(id: string): Promise<Resultado<object>> {
      let r: Response;
      try { r = await f(`/v1/catalogo/compatibilidade/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin", headers: { accept: "application/json" } }); } catch { return SEM_CONEXAO; }
      if (!r.ok) return falha(r, "remover");
      return { ok: true };
    },
  };
}

export type CompatibilidadeApi = ReturnType<typeof criarCompatibilidadeApi>;

/** "porta de 15 a 19 mm" / "porta de 18 mm" / "comprimentos 300, 400, 500 mm". */
export function textoRequisito(r: RequisitoFerragem): string {
  if (r.tipo === "espessura_porta") return r.min === r.max ? `porta de ${r.min} mm` : `porta de ${r.min} a ${r.max} mm`;
  return `comprimentos ${r.valores.join(", ")} mm`;
}

/** Aceita "300, 400,500" → [300, 400, 500]; texto que não é número vira NaN (o core recusa com o motivo). */
export function lerComprimentos(texto: string): number[] {
  return texto.split(/[,;]/).map((s) => s.trim()).filter(Boolean).map((s) => (/^\d+$/.test(s) ? Number(s) : Number.NaN));
}

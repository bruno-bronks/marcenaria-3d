// Equipe da empresa (F3.4d, SPEC-007 R23–R23d): convidar, mudar papéis, reenviar convite e remover. Só o dono.
// A validação aqui só adianta a mensagem; quem decide (inclusive a regra do último dono, Z23) é o servidor.

export const PAPEIS_EQUIPE = ["dono", "projetista", "producao", "leitura"] as const;
export type PapelEquipe = (typeof PAPEIS_EQUIPE)[number];
export type Situacao = "ativo" | "pendente" | "inativo";

export interface Membro { id: string; nome: string; email: string; papeis: PapelEquipe[]; situacao: Situacao; voce: boolean }

export const ROTULO_PAPEL: Record<PapelEquipe, string> = { dono: "Dono", projetista: "Projetista", producao: "Produção", leitura: "Leitura" };
export const DESCRICAO_PAPEL: Record<PapelEquipe, string> = {
  dono: "tudo, inclusive empresa, equipe e preços",
  projetista: "projetos, catálogo e orçamentos",
  producao: "ordens de produção e arquivos da oficina",
  leitura: "só consulta",
};
export const ROTULO_SITUACAO: Record<Situacao, string> = { ativo: "Ativo", pendente: "Convite pendente", inativo: "Inativo" };

type Papeis = readonly string[] | undefined | null;
export const podeGerirEquipe = (papeis: Papeis) => !!papeis?.includes("dono");

/** Papéis na ordem canônica, sem repetição. */
export const ordenarPapeis = (ps: readonly string[]): PapelEquipe[] => PAPEIS_EQUIPE.filter((p) => ps.includes(p));

/** Liga/desliga um papel na lista. */
export const alternarPapel = (ps: readonly PapelEquipe[], p: PapelEquipe): PapelEquipe[] => ordenarPapeis(ps.includes(p) ? ps.filter((x) => x !== p) : [...ps, p]);

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface RascunhoConvite { nome: string; email: string; papeis: PapelEquipe[] }

/** Mensagens por campo; vazio = pode enviar. */
export function validarConvite(r: RascunhoConvite): Record<string, string> {
  const e: Record<string, string> = {};
  const nome = r.nome.trim().replace(/\s+/g, " ");
  if (nome.length < 2 || nome.length > 80) e.nome = "Informe o nome, com 2 a 80 caracteres.";
  const email = r.email.trim();
  if (!EMAIL.test(email) || email.length > 120) e.email = "Informe um e-mail válido.";
  if (r.papeis.length === 0) e.papeis = "Escolha pelo menos um papel.";
  return e;
}

/** Quantos donos ativos há: o cliente usa só para avisar antes; o servidor confere de novo (Z23). */
export const donosAtivos = (ms: readonly Membro[]) => ms.filter((m) => m.situacao === "ativo" && m.papeis.includes("dono")).length;

/** A ação deixaria a empresa sem dono ativo? (o alvo é dono ativo, deixa de ser, e não há outro) */
export function tiraUltimoDono(ms: readonly Membro[], alvo: Membro, papeisDepois: readonly string[] | null): boolean {
  const eDonoAtivo = alvo.situacao === "ativo" && alvo.papeis.includes("dono");
  const continua = papeisDepois?.includes("dono") ?? false;
  return eDonoAtivo && !continua && donosAtivos(ms) <= 1;
}

export type Falha = { ok: false; mensagem: string; codigo?: string };
const SEM_CONEXAO: Falha = { ok: false, mensagem: "Sem conexão com o servidor agora." };

interface Problema { codigo?: string; title?: string; detail?: string }

export async function erroHttp(r: Response): Promise<Falha> {
  const p = (await r.json().catch(() => ({}))) as Problema;
  const texto = [p.title, p.detail].filter(Boolean).join(". ");
  if (r.status === 401) return { ok: false, mensagem: "Sua sessão expirou. Entre de novo para continuar.", codigo: p.codigo };
  if (r.status === 403) return { ok: false, mensagem: "Só o dono da empresa gerencia a equipe.", codigo: p.codigo };
  if (r.status === 404) return { ok: false, mensagem: "Esse membro não está mais na equipe. A lista foi atualizada.", codigo: p.codigo };
  if (r.status === 402 || r.status === 409 || r.status === 429) return { ok: false, mensagem: texto || "Não foi possível concluir.", codigo: p.codigo };
  if (r.status === 422) return { ok: false, mensagem: p.detail || "Confira os dados do convite.", codigo: p.codigo };
  return { ok: false, mensagem: "Não foi possível concluir agora. Tente de novo em alguns minutos.", codigo: p.codigo };
}

export function criarEquipeApi(f: typeof fetch = (...a) => fetch(...a)) {
  const chamar = async (url: string, init: RequestInit & { json?: unknown } = {}) => {
    const { json, ...resto } = init;
    return f(url, {
      credentials: "same-origin",
      headers: { accept: "application/json", ...(json !== undefined ? { "content-type": "application/json" } : {}) },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
      ...resto,
    });
  };
  const url = (id: string, sufixo = "") => `/v1/equipe/${encodeURIComponent(id)}${sufixo}`;

  return {
    async listar(): Promise<{ ok: true; membros: Membro[] } | Falha> {
      let r: Response;
      try { r = await chamar("/v1/equipe"); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, membros: ((await r.json()) as { membros: Membro[] }).membros } : erroHttp(r);
    },
    async convidar(c: RascunhoConvite): Promise<{ ok: true; membro: Membro; convite: "enviado" | "falhou" } | Falha> {
      let r: Response;
      const json = { nome: c.nome.trim().replace(/\s+/g, " "), email: c.email.trim().toLowerCase(), papeis: ordenarPapeis(c.papeis) };
      try { r = await chamar("/v1/equipe/convites", { method: "POST", json }); } catch { return SEM_CONEXAO; }
      if (r.status !== 201) return erroHttp(r);
      const corpo = (await r.json()) as { membro: Membro; convite: "enviado" | "falhou" };
      return { ok: true, ...corpo };
    },
    async reenviar(id: string): Promise<{ ok: true } | Falha> {
      let r: Response;
      try { r = await chamar(url(id, "/convite"), { method: "POST" }); } catch { return SEM_CONEXAO; }
      return r.status === 202 ? { ok: true } : erroHttp(r);
    },
    async alterarPapeis(id: string, papeis: PapelEquipe[]): Promise<{ ok: true; membro: Membro } | Falha> {
      let r: Response;
      try { r = await chamar(url(id, "/papeis"), { method: "PUT", json: { papeis: ordenarPapeis(papeis) } }); } catch { return SEM_CONEXAO; }
      return r.status === 200 ? { ok: true, membro: (await r.json()) as Membro } : erroHttp(r);
    },
    async remover(id: string): Promise<{ ok: true } | Falha> {
      let r: Response;
      try { r = await chamar(url(id), { method: "DELETE" }); } catch { return SEM_CONEXAO; }
      return r.status === 204 ? { ok: true } : erroHttp(r);
    },
  };
}

export type EquipeApi = ReturnType<typeof criarEquipeApi>;

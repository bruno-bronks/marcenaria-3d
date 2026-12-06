// Cliente da API de projetos (contrato OpenAPI 1.2.0) pelo BFF: mesma origem, cookie de sessão, sem tokens no navegador.
import type { Comando, ProjetoEditor } from "@esquadro/editor-estado";

export interface RegistroRemoto { id: string; rev: number; projeto: ProjetoEditor; criadoEm: string; atualizadoEm: string }
export interface ResumoRemoto { id: string; nome: string; rev: number; qtdModulos: number; atualizadoEm: string }
export interface ResultadoOperacoes { rev: number; aplicadas: number; ignoradas: number; rejeitadas: { seq: number }[] }

/** O motivo decide o que a sincronização faz: tentar de novo, pedir login, recriar, sobrescrever… */
export class ErroNuvem extends Error {
  constructor(
    readonly motivo: "sem-rede" | "nao-autenticado" | "sem-permissao" | "nao-encontrado" | "conflito" | "ja-existe" | "limite-do-plano" | "plano-expirado" | "servidor",
    readonly status = 0,
    /** Texto do servidor no 402 ("Você já criou os 3 projetos do mês no plano Bronze…"). */
    readonly detalhe: string | null = null,
  ) {
    super(motivo);
  }
}

export interface ApiProjetos {
  listar(): Promise<ResumoRemoto[]>;
  obter(id: string): Promise<RegistroRemoto>;
  criar(p: ProjetoEditor): Promise<RegistroRemoto>;
  salvar(p: ProjetoEditor, revEsperada: number): Promise<RegistroRemoto>;
  enviarOperacoes(id: string, dispositivoId: string, operacoes: { seq: number; comando: Comando }[]): Promise<ResultadoOperacoes>;
}

export function criarApiProjetos(f: typeof fetch = (...a) => fetch(...a)): ApiProjetos {
  async function chamar<T>(metodo: string, caminho: string, corpo?: unknown, cabecalhos: Record<string, string> = {}): Promise<T> {
    let r: Response;
    try {
      r = await f(caminho, {
        method: metodo,
        credentials: "same-origin",
        headers: { accept: "application/json", ...(corpo !== undefined ? { "content-type": "application/json" } : {}), ...cabecalhos },
        body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
      });
    } catch {
      throw new ErroNuvem("sem-rede");
    }
    if (r.ok) return (await r.json()) as T;
    const p = await r.json().then((j: { codigo?: string; detail?: string }) => j ?? {}, () => ({} as { codigo?: string; detail?: string }));
    const codigo = p.codigo;
    if (r.status === 401) throw new ErroNuvem("nao-autenticado", 401);
    // R9c (v1.5): projetos novos do mês esgotados (PLANO_LIMITE_PROJETOS) ou sem plano (PLANO_EXPIRADO).
    if (r.status === 402) throw new ErroNuvem(codigo === "PLANO_EXPIRADO" ? "plano-expirado" : "limite-do-plano", 402, typeof p.detail === "string" ? p.detail : null);
    if (r.status === 403) throw new ErroNuvem("sem-permissao", 403);
    if (r.status === 404) throw new ErroNuvem("nao-encontrado", 404);
    if (r.status === 409) throw new ErroNuvem(codigo === "PROJETO_JA_EXISTE" ? "ja-existe" : "conflito", 409);
    throw new ErroNuvem(r.status >= 500 || r.status === 429 ? "sem-rede" : "servidor", r.status);   // 5xx/429: transitório
  }
  const caminho = (id: string) => `/v1/projetos/${encodeURIComponent(id)}`;
  return {
    listar: async () => (await chamar<{ itens: ResumoRemoto[] }>("GET", "/v1/projetos?limite=100")).itens,
    obter: (id) => chamar("GET", caminho(id)),
    criar: (p) => chamar("POST", "/v1/projetos", { projeto: p }),
    salvar: (p, rev) => chamar("PUT", caminho(p.id), { projeto: p }, { "if-match": `"${rev}"` }),
    enviarOperacoes: (id, dispositivoId, operacoes) => chamar("POST", `${caminho(id)}/operacoes`, { dispositivoId, operacoes }),
  };
}

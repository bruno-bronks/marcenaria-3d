// Sessão do usuário pelo BFF (ADR-0016). O navegador nunca vê tokens: só pergunta "quem sou eu" e navega para entrar/sair.
export interface EstadoSessao {
  autenticado: boolean;
  usuario?: { id?: string; nome?: string; email?: string };
  organizacao?: string | null;
  papeis?: string[];
}

export interface ServicoSessao {
  /** `null` = servidor inacessível (offline ou BFF fora): o editor segue funcionando localmente. */
  obter(): Promise<EstadoSessao | null>;
  entrar(retorno?: string): void;
  sair(): Promise<void>;
}

export function criarServicoSessao(f: typeof fetch = (...a) => fetch(...a), navegar: (url: string) => void = (u) => location.assign(u)): ServicoSessao {
  return {
    async obter() {
      try {
        const r = await f("/auth/sessao", { credentials: "same-origin", headers: { accept: "application/json" } });
        if (!r.ok) return null;
        const j = (await r.json()) as EstadoSessao;
        return typeof j?.autenticado === "boolean" ? j : null;
      } catch {
        return null;
      }
    },
    entrar(retorno = "/") {
      navegar(`/auth/login?retorno=${encodeURIComponent(retorno)}`);
    },
    async sair() {
      let destino = "/";
      try {
        const r = await f("/auth/logout", { method: "POST", credentials: "same-origin" });
        const j = (await r.json()) as { redirecionar?: unknown };
        if (typeof j.redirecionar === "string" && /^https:\/\//.test(j.redirecionar)) destino = j.redirecionar;
      } catch { /* sem rede: o cookie expira sozinho; volta ao editor */ }
      navegar(destino);
    },
  };
}

const NOMES_PAPEIS: Record<string, string> = { dono: "Dono", projetista: "Projetista", producao: "Produção", leitura: "Leitura" };
export const nomePapel = (p: string) => NOMES_PAPEIS[p] ?? p;

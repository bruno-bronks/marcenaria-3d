// Carregamento e uso do widget Cloudflare Turnstile (render explícito). O script vem de challenges.cloudflare.com,
// liberado só na CSP da página /cadastro (nginx.conf); o editor não carrega nada de fora.
import { ACAO_TURNSTILE, TURNSTILE_SITE_KEY } from "./cadastro";

export const URL_TURNSTILE = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface OpcoesWidget {
  sitekey: string;
  action: string;
  theme: "auto" | "light" | "dark";
  language: string;
  /** "flexible" ocupa a largura da caixa (mínimo de 300 px); "compact" tem 150 px. */
  size: "flexible" | "compact";
  callback: (token: string) => void;
  "error-callback": (codigo?: string) => void;
  "expired-callback": () => void;
}

export interface TurnstileGlobal {
  render(alvo: HTMLElement, opcoes: OpcoesWidget): string;
  reset(id: string): void;
  remove(id: string): void;
}

declare global { interface Window { turnstile?: TurnstileGlobal } }

export type CarregarTurnstile = () => Promise<TurnstileGlobal>;

let promessa: Promise<TurnstileGlobal> | null = null;

/** Injeta o script uma única vez; em falha, a próxima chamada tenta de novo. */
export const carregarTurnstile: CarregarTurnstile = () => {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  promessa ??= new Promise<TurnstileGlobal>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = URL_TURNSTILE;
    s.async = true;
    s.defer = true;
    s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile não disponível após o carregamento.")));
    s.onerror = () => { s.remove(); reject(new Error("Não foi possível carregar o Turnstile.")); };
    document.head.append(s);
  }).catch((e: unknown) => { promessa = null; throw e; });
  return promessa;
};

export interface Widget {
  /** Descarta o token usado e pede uma nova verificação. */
  reiniciar(): void;
  remover(): void;
}

export interface AoMudarToken {
  token: (token: string | null) => void;
  erro: (codigo?: string) => void;
}

export function criarWidget(ts: TurnstileGlobal, alvo: HTMLElement, aoMudar: AoMudarToken): Widget {
  const id = ts.render(alvo, {
    sitekey: TURNSTILE_SITE_KEY,
    action: ACAO_TURNSTILE,
    theme: "auto",
    language: "pt-br",
    size: alvo.clientWidth > 0 && alvo.clientWidth < 300 ? "compact" : "flexible",   // em 320 px, o tamanho comum vazaria da tela
    callback: (t) => aoMudar.token(t),
    "error-callback": (c) => { aoMudar.token(null); aoMudar.erro(c); },
    "expired-callback": () => aoMudar.token(null),
  });
  return {
    reiniciar() { aoMudar.token(null); ts.reset(id); },
    remover() { ts.remove(id); },
  };
}

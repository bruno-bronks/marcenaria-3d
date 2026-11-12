// Limites de taxa em memória, por janela deslizante (ADR-0020: válidos porque o serviço roda com UMA réplica;
// com mais réplicas, vão para o Valkey). Genérico para a F3.4d reaproveitar (20 convites por empresa por dia).
//
// Janela deslizante em vez de dia de calendário: "no máximo N em quaisquer 24 h" implica "no máximo N em cada dia
// de calendário", então o teto de 200/dia fica abaixo da cota do Brevo (300/dia) em qualquer fuso.

export interface Regra { chave: (contexto: string) => string; maximo: number; janelaMs: number }

export type Veredito = { ok: true } | { ok: false; retryAfterS: number };

export const HORA_MS = 3_600_000;
export const DIA_MS = 24 * HORA_MS;

export function criarLimitador(regras: Regra[], agora: () => number) {
  const registros = new Map<string, number[]>();

  const vivos = (chave: string, janelaMs: number, t: number) => {
    const lista = (registros.get(chave) ?? []).filter((x) => x > t - janelaMs);
    if (lista.length) registros.set(chave, lista); else registros.delete(chave);
    return lista;
  };

  function verificar(contexto: string): Veredito {
    const t = agora();
    let espera = 0;
    for (const r of regras) {
      const lista = vivos(r.chave(contexto), r.janelaMs, t);
      if (lista.length >= r.maximo) {
        // Libera quando o registro mais antigo que ainda conta sair da janela.
        const liberaEm = lista[lista.length - r.maximo]! + r.janelaMs;
        espera = Math.max(espera, liberaEm - t);
      }
    }
    return espera > 0 ? { ok: false, retryAfterS: Math.max(1, Math.ceil(espera / 1000)) } : { ok: true };
  }

  return {
    verificar,
    /** Verifica e, se couber, registra na mesma volta do laço de eventos (sem corrida entre requisições). */
    consumir(contexto: string): Veredito {
      const v = verificar(contexto);
      if (!v.ok) return v;
      const t = agora();
      for (const r of regras) {
        const k = r.chave(contexto);
        registros.set(k, [...(registros.get(k) ?? []), t]);
      }
      return v;
    },
    /** Quantas chaves estão em memória (teste de que a limpeza acontece). */
    tamanho: () => registros.size,
  };
}

export type Limitador = ReturnType<typeof criarLimitador>;

/** R21: 5 por IP por hora, 20 por IP por dia, 200 por dia no total. */
export function limitesDoCadastro(agora: () => number): Limitador {
  return criarLimitador([
    { chave: (ip) => `ip-hora:${ip}`, maximo: 5, janelaMs: HORA_MS },
    { chave: (ip) => `ip-dia:${ip}`, maximo: 20, janelaMs: DIA_MS },
    { chave: () => "total-dia", maximo: 200, janelaMs: DIA_MS },
  ], agora);
}

/**
 * Equipe (SPEC-007 R23, F3.4d): 20 convites (novos ou reenviados) por organização em 24 h e 80 no total em 24 h.
 * Com os 200 do autocadastro, o teto de e-mails fica em 280/dia, abaixo da cota do Brevo (300/dia).
 */
export function limitesDosConvites(agora: () => number): Limitador {
  return criarLimitador([
    { chave: (org) => `convites-org:${org}`, maximo: 20, janelaMs: DIA_MS },
    { chave: () => "convites-total", maximo: 80, janelaMs: DIA_MS },
  ], agora);
}

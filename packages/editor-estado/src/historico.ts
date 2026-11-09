import type { Violacao } from "@esquadro/core";
import { aplicar } from "./comandos";
import type { Comando, EntradaLog, ProjetoEditor } from "./tipos";

interface Passo { comando: Comando; inverso: Comando }

export interface Historico {
  readonly projeto: ProjetoEditor;
  readonly passado: readonly Passo[];
  readonly futuro: readonly Passo[];
  /** Tudo o que foi aplicado, na ordem; reproduzir(projetoInicial, log) = projeto. */
  readonly log: readonly EntradaLog[];
  readonly limite: number;
  readonly podeDesfazer: boolean;
  readonly podeRefazer: boolean;
}

function montar(projeto: ProjetoEditor, passado: readonly Passo[], futuro: readonly Passo[], log: readonly EntradaLog[], limite: number): Historico {
  return { projeto, passado, futuro, log, limite, podeDesfazer: passado.length > 0, podeRefazer: futuro.length > 0 };
}

const registrar = (log: readonly EntradaLog[], comando: Comando): EntradaLog[] =>
  [...log, { seq: (log[log.length - 1]?.seq ?? 0) + 1, comando }];

export function criarHistorico(projeto: ProjetoEditor, opts: { limite?: number } = {}): Historico {
  return montar(projeto, [], [], [], opts.limite ?? 200);
}

export type ResultadoExecucao = { ok: true; historico: Historico } | { ok: false; historico: Historico; violacoes: Violacao[] };

/** Executa um comando novo: valida, empilha para desfazer, descarta o futuro e registra no log. */
export function executar(h: Historico, comando: Comando): ResultadoExecucao {
  const r = aplicar(h.projeto, comando);
  if (!r.ok) return { ok: false, historico: h, violacoes: r.violacoes };
  const passado = [...h.passado, { comando, inverso: r.inverso }].slice(-h.limite);
  return { ok: true, historico: montar(r.projeto, passado, [], registrar(h.log, comando), h.limite) };
}

export function desfazer(h: Historico): Historico {
  const passo = h.passado[h.passado.length - 1];
  if (!passo) return h;
  const r = aplicar(h.projeto, passo.inverso, { validar: false });
  /* c8 ignore next */ if (!r.ok) return h; // inverso de um estado já aplicado não falha
  return montar(r.projeto, h.passado.slice(0, -1), [passo, ...h.futuro], registrar(h.log, passo.inverso), h.limite);
}

export function refazer(h: Historico): Historico {
  const passo = h.futuro[0];
  if (!passo) return h;
  const r = aplicar(h.projeto, passo.comando, { validar: false });
  /* c8 ignore next */ if (!r.ok) return h;
  return montar(r.projeto, [...h.passado, { comando: passo.comando, inverso: r.inverso }], h.futuro.slice(1), registrar(h.log, passo.comando), h.limite);
}

/** Reaplica o op-log sobre o projeto inicial (persistência e, na F2.2, sincronização). */
export function reproduzir(inicial: ProjetoEditor, log: readonly EntradaLog[]): ProjetoEditor {
  let p = inicial;
  for (const e of log) {
    const r = aplicar(p, e.comando, { validar: false });
    if (r.ok) p = r.projeto;
  }
  return p;
}

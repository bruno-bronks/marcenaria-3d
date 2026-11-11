// Travas em memória por chave (uma réplica — ADR-0020).
//  - `juntar`: quem chega com a mesma chave enquanto há uma execução em curso recebe o MESMO resultado, sem executar de
//    novo (cadastro: dois envios do mesmo e-mail não criam duas organizações).
//  - `serializar`: executa uma de cada vez, em ordem de chegada (F3.4d: mudanças de equipe por empresa, Z23).

export function criarTravaPorChave() {
  const emCurso = new Map<string, Promise<unknown>>();
  const filas = new Map<string, Promise<unknown>>();

  return {
    juntar<T>(chave: string, fn: () => Promise<T>): Promise<T> {
      const atual = emCurso.get(chave) as Promise<T> | undefined;
      if (atual) return atual;
      const p = fn().finally(() => emCurso.delete(chave));
      emCurso.set(chave, p);
      return p;
    },

    serializar<T>(chave: string, fn: () => Promise<T>): Promise<T> {
      const anterior = filas.get(chave) ?? Promise.resolve();
      const p = anterior.then(fn, fn);
      const cauda = p.catch(() => undefined);
      filas.set(chave, cauda);
      void cauda.then(() => { if (filas.get(chave) === cauda) filas.delete(chave); });
      return p;
    },

    /** Execuções em curso (drenagem no encerramento e testes). */
    pendentes: () => [...emCurso.values(), ...filas.values()],
  };
}

export type TravaPorChave = ReturnType<typeof criarTravaPorChave>;

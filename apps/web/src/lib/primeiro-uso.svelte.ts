// Orientação do primeiro uso (SPEC-009 D20): aparece uma vez por navegador, sem rede, e some para sempre ao ser dispensada ou na
// primeira mudança do projeto. Quem já usava o editor antes dela (tem um projeto aberto guardado) nunca a vê.
import type { Armazem } from "./persistencia";

const PREF = "primeiroUso";

/** Chame ANTES de editor.iniciar(), que grava o projeto atual. */
export async function criarPrimeiroUso(armazem: Pick<Armazem, "lerPreferencia" | "gravarPreferencia">) {
  let estado = await armazem.lerPreferencia<"pendente" | "visto">(PREF);
  if (!estado) {
    estado = (await armazem.lerPreferencia("projetoAtual")) ? "visto" : "pendente";
    await armazem.gravarPreferencia(PREF, estado).catch(() => {});   // sem armazenamento, o editor abre do mesmo jeito
  }
  let mostrar = $state(estado === "pendente");
  return {
    get mostrar() { return mostrar; },
    dispensar() {
      if (!mostrar) return;
      mostrar = false;
      void armazem.gravarPreferencia(PREF, "visto").catch(() => {});   // sem armazenamento: some só nesta visita
    },
  };
}
export type PrimeiroUso = Awaited<ReturnType<typeof criarPrimeiroUso>>;

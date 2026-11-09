// Estado da conta compartilhado pela barra, pela faixa de demonstração e pelas ações que pedem login.
import { criarServicoSessao, type EstadoSessao, type ServicoSessao } from "./sessao";

export function criarConta(servico: ServicoSessao = criarServicoSessao()) {
  let estado = $state<EstadoSessao | null | "carregando">("carregando");
  return {
    /** "carregando" | null (servidor inacessível) | resposta do BFF */
    get estado() { return estado; },
    get autenticado() { return estado !== "carregando" && !!estado?.autenticado; },
    /**
     * Modo demonstração: o servidor respondeu e NÃO há sessão. Offline não conta como demonstração
     * (local-first, RNF-053): sem rede, o editor segue completo com os dados deste navegador.
     */
    get demonstracao() { return estado !== "carregando" && estado !== null && !estado.autenticado; },
    async carregar() { estado = await servico.obter(); },
    entrar: (retorno = location.pathname) => servico.entrar(retorno),
    sair: () => servico.sair(),
  };
}

export type Conta = ReturnType<typeof criarConta>;

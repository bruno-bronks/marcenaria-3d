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
    /**
     * Sem resposta do servidor (estado null, ex.: 502 passageiro num deploy), tenta de novo sozinho: em 5 s, 10 s,
     * 20 s… até 60 s entre tentativas, e na hora quando a rede volta ou a aba fica visível. Para quando o servidor
     * responde. Devolve a função que desliga tudo (chamar ao desmontar).
     */
    vigiar(): () => void {
      let espera = 5_000, timer: ReturnType<typeof setTimeout> | undefined, ativo = true, tentando = false;
      const tentar = async () => {
        if (!ativo || tentando || estado !== null) return;
        tentando = true;
        try { estado = await servico.obter(); } finally { tentando = false; }
        if (estado === null) agendar();
      };
      const agendar = () => {
        clearTimeout(timer);
        if (!ativo || estado !== null) return;
        timer = setTimeout(() => { espera = Math.min(espera * 2, 60_000); void tentar(); }, espera);
      };
      const naRede = () => void tentar();
      const naAba = () => { if (document.visibilityState === "visible") void tentar(); };
      window.addEventListener("online", naRede);
      document.addEventListener("visibilitychange", naAba);
      agendar();
      return () => {
        ativo = false; clearTimeout(timer);
        window.removeEventListener("online", naRede);
        document.removeEventListener("visibilitychange", naAba);
      };
    },
    entrar: (retorno = location.pathname) => servico.entrar(retorno),
    sair: () => servico.sair(),
  };
}

export type Conta = ReturnType<typeof criarConta>;

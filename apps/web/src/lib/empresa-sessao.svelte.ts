// Empresa da sessão: cópia em memória (sem persistência no navegador) lida depois do login.
// Projetos novos usam o padrão comercial dela; sem rede ou na demonstração, vale o padrão do sistema.
import type { ConfigProjeto } from "@esquadro/core";
import { criarEmpresa, type Empresa, type EmpresaApi, type Falha } from "./empresa";

export function criarEmpresaSessao(api: EmpresaApi = criarEmpresa()) {
  let atual = $state.raw<Empresa | null>(null);
  let carregando = $state(false);
  let pendente: Promise<{ ok: true; empresa: Empresa } | Falha> | null = null;
  let geracao = 0;   // limpar() invalida leituras em andamento (troca de conta, logout)

  return {
    api,
    get atual() { return atual; },
    get carregando() { return carregando; },
    /** Padrão comercial dos projetos novos; null enquanto a empresa não foi carregada. */
    get configPadrao(): ConfigProjeto | null { return atual?.configComercial ?? null; },
    definir(e: Empresa) { atual = e; },
    limpar() { geracao++; atual = null; carregando = false; pendente = null; },
    /** Lê a empresa no servidor (uma leitura por vez). Em caso de falha, mantém o que já estava em memória. */
    carregar() {
      if (pendente) return pendente;
      const minha = geracao;
      carregando = true;
      const p = api.obter().then((r) => {
        if (minha === geracao) { if (r.ok) atual = r.empresa; carregando = false; pendente = null; }
        return r;
      });
      pendente = p;
      return p;
    },
  };
}

export type EmpresaSessao = ReturnType<typeof criarEmpresaSessao>;

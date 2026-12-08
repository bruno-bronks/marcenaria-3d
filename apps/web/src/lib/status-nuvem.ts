// Situação da nuvem em palavras (SPEC-009 R4): usada pela pílula da barra e, com a explicação inteira, pela gaveta do menu.
import type { Conta } from "./conta.svelte";
import type { Sincronizador } from "./sincronizador.svelte";

export interface InfoNuvem { texto: string; dica: string; tom: "ok" | "neutro" | "atencao"; acao?: "entrar" }

export function infoNuvem(conta: Conta, sync: Sincronizador): InfoNuvem | null {
  if (conta.estado === "carregando") return null;
  if (conta.estado === null) return { texto: "Salvo neste navegador", dica: "Sem conexão com o servidor. Quando a conexão voltar, o envio continua sozinho.", tom: "neutro" };
  if (!conta.autenticado) return { texto: "Só neste navegador", dica: "Entre na sua conta para guardar seus projetos na nuvem.", tom: "neutro", acao: "entrar" };
  switch (sync.situacao) {
    case "enviando": return { texto: "Salvando na nuvem…", dica: "Enviando suas alterações.", tom: "neutro" };
    case "sincronizado": return { texto: "Salvo na nuvem", dica: "Este projeto está guardado na sua conta e abre em outros computadores.", tom: "ok" };
    case "pendente": return { texto: "Aguardando conexão", dica: "Suas alterações estão salvas neste navegador e serão enviadas quando a conexão voltar.", tom: "atencao" };
    case "sessao-expirada": return { texto: "Sessão expirada", dica: "Entre de novo para continuar salvando na nuvem. Nada se perdeu: está tudo neste navegador.", tom: "atencao", acao: "entrar" };
    case "outra-conta": return { texto: "De outra conta", dica: "Este projeto foi salvo por outra conta neste navegador e não será enviado para a sua.", tom: "atencao" };
    case "limite-do-plano": return { texto: "Só neste navegador (limite do plano)", dica: `${sync.detalhePlano ?? "Os projetos novos do mês no plano da empresa já foram usados."} Este projeto fica neste navegador e vai para a nuvem quando houver vaga. Nada se perdeu.`, tom: "atencao" };
    case "plano-expirado": return { texto: "Só neste navegador (sem plano)", dica: `${sync.detalhePlano ?? "A empresa está sem plano ativo. Assine um plano para continuar criando projetos."} Este projeto fica neste navegador e vai para a nuvem depois da assinatura. Nada se perdeu.`, tom: "atencao" };
    case "somente-leitura": return { texto: "Somente leitura", dica: "Seu papel permite ver os projetos da nuvem, mas não alterá-los. Alterações ficam só neste navegador.", tom: "neutro" };
    default: return null;
  }
}

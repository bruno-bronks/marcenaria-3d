<script lang="ts">
  import type { Conta } from "../lib/conta.svelte";
  import type { Sincronizador } from "../lib/sincronizador.svelte";

  let { conta, sync }: { conta: Conta; sync: Sincronizador } = $props();

  type Tom = "ok" | "neutro" | "atencao";
  const info = $derived.by((): { texto: string; dica: string; tom: Tom; acao?: "entrar" } | null => {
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
  });
</script>

{#if info}
  {#if info.acao === "entrar"}
    <button type="button" class="nuvem {info.tom}" title={info.dica} onclick={() => conta.entrar()}>
      <span class="ponto" aria-hidden="true"></span>{info.texto}
    </button>
  {:else}
    <span class="nuvem {info.tom}" role="status" title={info.dica}><span class="ponto" aria-hidden="true"></span>{info.texto}</span>
  {/if}
{/if}

<style>
  .nuvem { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); white-space: nowrap;
    border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; background: transparent; font: inherit; font-size: 12px; }
  button.nuvem { cursor: pointer; }
  button.nuvem:hover { color: var(--ink); }
  .ponto { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
  .ok .ponto { background: var(--ok); }
  .atencao { color: var(--ink); }
  .atencao .ponto { background: var(--pencil); }
</style>

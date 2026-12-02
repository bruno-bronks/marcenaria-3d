<script lang="ts">
  // Lista de achados da revisão (F5.2), agrupada por severidade. Usada pela revisão técnica grátis (só regras) e pela revisão
  // da IA (regra + IA, com o selo de origem). O módulo citado é um botão que o seleciona no editor.
  import type { AchadoRevisao } from "@esquadro/core";
  import { ROTULO_CATEGORIA, ROTULO_MOTIVO_SUBSTITUTO, ROTULO_ORIGEM, ROTULO_SEVERIDADE, agruparPorSeveridade, moduloDoAchado } from "../lib/revisao";

  let { achados, modulos, mostrarOrigem = false, idsEnviados, aoSelecionar, aoTrocar, rotulo }: {
    achados: readonly AchadoRevisao[];
    /** Módulos atuais do projeto (id e nome), para achar o módulo citado. */
    modulos: readonly { id: string; nome: string }[];
    mostrarOrigem?: boolean;
    /** Ids na ordem em que os módulos foram enviados à IA (resolve o índice mesmo que o projeto tenha mudado). */
    idsEnviados?: readonly string[];
    aoSelecionar: (moduloId: string) => void;
    /** Troca sugerida (F5.4, R23): sem ela, a lista só informa. Só os achados de regra têm `troca`; a IA nunca. */
    aoTrocar?: (achado: AchadoRevisao, ref: string) => void;
    rotulo: string;
  } = $props();

  const grupos = $derived(agruparPorSeveridade(achados));
  const nomeDe = (id: string) => modulos.find((m) => m.id === id)?.nome ?? "módulo";
</script>

{#snippet icone(sev: AchadoRevisao["severidade"])}
  <svg class="ic" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    {#if sev === "alta"}
      <polygon points="5,1 11,1 15,5 15,11 11,15 5,15 1,11 1,5" fill="currentColor" /><path d="M5.5 5.5l5 5m0-5l-5 5" stroke="var(--surface)" stroke-width="1.8" stroke-linecap="round" />
    {:else if sev === "media"}
      <path d="M8 1.5L15 14H1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /><path d="M8 6v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /><circle cx="8" cy="12" r="1" fill="currentColor" />
    {:else}
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /><circle cx="8" cy="4.8" r="1" fill="currentColor" />
    {/if}
  </svg>
{/snippet}

<div class="achados" role="group" aria-label={rotulo}>
  {#each grupos as g (g.severidade)}
    <section class="grupo {g.severidade}" aria-label="{g.titulo}: {g.achados.length}" data-testid="achados-{g.severidade}">
      <h5 class="sev">{@render icone(g.severidade)}<span>{g.titulo} ({g.achados.length})</span></h5>
      <ul>
        {#each g.achados as a (a.id)}
          {@const alvo = moduloDoAchado(a, modulos, idsEnviados)}
          <li class="achado" data-testid="achado" data-origem={a.origem} data-codigo={a.codigo}>
            <p class="topo">
              {#if mostrarOrigem}<span class="selo {a.origem}" data-testid="achado-origem">{ROTULO_ORIGEM[a.origem]}</span>{/if}
              <span class="cat">{ROTULO_CATEGORIA[a.categoria]}</span>
              {#if alvo}
                <button type="button" class="mod" onclick={() => aoSelecionar(alvo)} aria-label="Selecionar o módulo {nomeDe(alvo)}">{nomeDe(alvo)}</button>
              {:else if a.modulo === null}
                <span class="cat">Projeto inteiro</span>
              {/if}
            </p>
            <p class="msg">{a.mensagem}</p>
            {#if a.sugestao}<p class="sug"><b>Sugestão:</b> {a.sugestao}</p>{/if}
            {#if a.origem === "regra" && a.troca && aoTrocar}
              {@const troca = a.troca}
              <div class="troca" data-testid="achado-troca">
                <p class="sug"><b>Substitutos</b></p>
                <ul class="subs" aria-label="Substitutos sugeridos">
                  {#each troca.substitutos as s (s.ref)}
                    <li data-testid="substituto" data-ref={s.ref}>
                      <span class="snome">{s.nome}</span>
                      <span class="cat">{ROTULO_MOTIVO_SUBSTITUTO[s.motivo]}</span>
                      <button type="button" class="btn sm" onclick={() => aoTrocar(a, s.ref)}>Trocar por {s.nome}</button>
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>

<style>
  .achados { display: grid; gap: 10px; }
  .grupo ul { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 6px; }
  .sev { margin: 0; font-size: 13px; display: flex; align-items: center; gap: 6px; }
  .grupo.alta .sev { color: var(--danger); }
  .ic { flex: none; }
  .achado { border-left: 4px solid var(--line); background: var(--surface2); padding: 6px 10px; font-size: 13px; }
  .alta .achado { border-left-color: var(--danger); }
  .media .achado { border-left-color: var(--pencil); }
  .achado p { margin: 2px 0; }
  .troca { margin-top: 4px; }
  .subs { list-style: none; margin: 2px 0 0; padding: 0; display: grid; gap: 4px; }
  .subs li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; border: 0; padding: 0; background: none; }
  .snome { font-weight: 600; }
  .topo { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .cat { color: var(--muted); font-size: 12px; }
  .selo { font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--line); }
  .selo.ia { border-color: var(--pencil); }
  .selo.regra { color: var(--muted); }
  .mod { background: none; border: 0; padding: 0; font: inherit; font-size: 12px; font-weight: 600; color: inherit; text-decoration: underline; cursor: pointer; }
  .mod:focus-visible { outline: 2px solid var(--pencil); outline-offset: 2px; }
</style>

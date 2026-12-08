<script lang="ts">
  // Primeiro uso: três frases sobre o pé da cena, que não prendem o foco nem cobrem botão (SPEC-009 D20).
  import { faixa } from "../lib/faixa.svelte";

  let { aoDispensar, aoNovo }: { aoDispensar: () => void; aoNovo: () => void } = $props();
</script>

<section class="orientacao" aria-labelledby="orientacao-titulo">
  <h2 id="orientacao-titulo">Este projeto é um exemplo</h2>
  <ul>
    <li>{faixa.ampla ? "Clique" : "Toque"} num móvel para mudar medidas e cores.</li>
    <li>Para adicionar outro, use {faixa.ampla ? "Módulos, à esquerda" : "Montar"}.</li>
    <li>O preço sai sozinho em Documentos.</li>
  </ul>
  <div>
    <button class="btn pri" type="button" onclick={aoDispensar}>Entendi</button>
    <button class="btn" type="button" onclick={aoNovo}>Começar o meu</button>
  </div>
</section>

<style>
  .orientacao { align-self: flex-start; width: min(340px, 100%); padding: 12px 14px; background: var(--surface); border: 1px solid var(--line); border-left: 4px solid var(--pencil); border-radius: 8px; box-shadow: 0 4px 16px rgba(10, 15, 16, .18); }
  h2 { font-size: 18px; }
  ul { margin: 4px 0 10px; padding-left: 1.2em; font-size: 14px; }
  div { display: flex; gap: 8px; }
  /* Só os botões recebem o toque: arrastar por cima do quadro continua girando a cena. */
  .btn { pointer-events: auto; }
  /* Pouca altura (celular deitado): a cena vale mais que a dica. */
  @media (max-height: 480px) { .orientacao { display: none; } }
</style>

<script lang="ts">
  // Ícone de traço, sempre decorativo: quem dá o nome é o texto ou o aria-label do botão.
  import { ICONES_UI, type NomeIcone } from "../lib/icones-ui";
  let { nome, tamanho = 18 }: { nome: NomeIcone; tamanho?: number } = $props();
</script>

<svg class="icone" viewBox="0 0 24 24" width={tamanho} height={tamanho} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">{@html ICONES_UI[nome]}</svg>

<style>
  .icone { flex: none; display: block; }
</style>

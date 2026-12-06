<script lang="ts">
  // Diálogo falso do "Móvel na foto" para os testes dos botões (Palco e proposta): só mostra o que recebeu por props.
  import type { Modulo } from "@esquadro/core";

  let { modulos, cor, moduloId, medidasEstimadas = false, nomeMarcenaria, aoFechar }: {
    modulos: Modulo[];
    cor: (ref: string) => { cor: string; tex?: string } | undefined;
    moduloId?: string;
    medidasEstimadas?: boolean;
    nomeMarcenaria?: string | null;
    aoFechar: () => void;
  } = $props();
</script>

<div role="dialog" aria-label="Móvel na foto (falso)">
  <p data-testid="props-falso">{JSON.stringify({ modulos: modulos.length, moduloId: moduloId ?? null, medidasEstimadas, nomeMarcenaria: nomeMarcenaria ?? null, corBranco: cor("DTX-BRD") ?? null, corDesconhecida: cor("nao-existe") ?? null })}</p>
  <button type="button" onclick={aoFechar}>Fechar falso</button>
</div>

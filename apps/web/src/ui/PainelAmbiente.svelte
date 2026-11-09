<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import CampoNumero from "./CampoNumero.svelte";

  let { editor }: { editor: Editor } = $props();
  const r = $derived(editor.projeto.room);
  const c = $derived(editor.projeto.client);
</script>

<div class="sec">
  <h3>Planta do ambiente</h3>
  <div class="row3">
    <CampoNumero rotulo="Largura" valor={r.w} aoAlterar={(w) => editor.alterarAmbiente({ w })} />
    <CampoNumero rotulo="Profundidade" valor={r.d} aoAlterar={(d) => editor.alterarAmbiente({ d })} />
    <CampoNumero rotulo="Pé-direito" valor={r.h} aoAlterar={(h) => editor.alterarAmbiente({ h })} />
  </div>
  <div class="field">
    <label for="paredeDir">Parede direita</label>
    <input id="paredeDir" type="checkbox" checked={r.wallR} onchange={(e) => editor.alterarAmbiente({ wallR: e.currentTarget.checked })} />
  </div>
  <div class="field">
    <label for="piso">Piso</label>
    <select id="piso" value={r.floor} onchange={(e) => editor.alterarAmbiente({ floor: e.currentTarget.value })}>
      <option value="madeira">Madeira</option><option value="cimento">Cimento queimado</option><option value="claro">Porcelanato claro</option>
    </select>
  </div>
</div>

<div class="sec">
  <h3>Cliente</h3>
  <div class="stack">
    <div><label class="lab" for="cliNome">Nome</label><input id="cliNome" class="inp" autocomplete="off" value={c.name} onchange={(e) => editor.alterarCliente({ name: e.currentTarget.value })} /></div>
    <div><label class="lab" for="cliTel">Telefone</label><input id="cliTel" class="inp" type="tel" autocomplete="off" value={c.phone} onchange={(e) => editor.alterarCliente({ phone: e.currentTarget.value })} /></div>
    <div><label class="lab" for="cliEnd">Endereço</label><input id="cliEnd" class="inp" autocomplete="off" value={c.addr} onchange={(e) => editor.alterarCliente({ addr: e.currentTarget.value })} /></div>
    <p class="hint">Dados pessoais ficam só neste navegador até a sincronização com o servidor (LGPD — SPEC-007 R15).</p>
  </div>
</div>

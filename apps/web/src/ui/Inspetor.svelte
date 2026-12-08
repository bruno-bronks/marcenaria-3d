<script lang="ts">
  import { TIPOS_MODULO, buscarItem, type ItemCatalogo, type Modulo } from "@esquadro/core";
  import type { CamposModulo } from "@esquadro/editor-estado";
  import type { Editor } from "../lib/editor.svelte";
  import { brl, medidas } from "../lib/formato";
  import CampoNumero from "./CampoNumero.svelte";
  import Icone from "./Icone.svelte";
  import Contador from "./Contador.svelte";
  import AvisosEstruturais from "./AvisosEstruturais.svelte";
  import { camposDeUso, opcoesUso, temUso } from "../lib/estrutura";

  let { editor }: { editor: Editor } = $props();

  const catalogo = $derived(editor.catalogo);
  const m = $derived(editor.projeto.modules.find((x) => x.id === editor.selecao.moduloId) ?? null);
  const pecas = $derived(m ? (editor.resultado?.pecas ?? []).filter((p) => p.mod === m.id) : []);
  const peca = $derived(pecas.find((p) => p.key === editor.selecao.pecaKey) ?? null);
  const valorModulo = $derived(m ? editor.resultado?.perMod.find((x) => x.moduloId === m.id)?.value ?? 0 : 0);
  const caixa = $derived(m && !m.panel && !m.top);
  const doTipo = (tipos: string[]) => catalogo.filter((i: ItemCatalogo) => tipos.includes(String(i.tipo)));

  const alterar = (campos: CamposModulo) => m && editor.alterarModulo(m.id, campos);
  const BORDAS = ["C1", "C2", "L1", "L2"] as const;
</script>

{#if m}
  <div class="sec cab-modulo">
    <label class="sr" for="nomeMod">Nome do módulo</label>
    <input id="nomeMod" class="nome-modulo" value={m.nome} onchange={(e) => alterar({ nome: e.currentTarget.value })} />
    <p class="hint">{TIPOS_MODULO[m.type].nome} · {medidas(m.w, m.h, m.d)}</p>
    <p class="valor">{brl(valorModulo)}</p>
  </div>
{:else}
  <div class="sem-selecao">
    <span class="desenho"><Icone nome="selecionar" tamanho={40} /></span>
    <h3>Nenhum módulo selecionado</h3>
    <p>Selecione um módulo na cena ou na lista para editar medidas, composição, materiais e peças.</p>
    {#if editor.projeto.modules.length && editor.resultado}
      <dl class="resumo">
        <div><dt>Módulos</dt><dd>{editor.projeto.modules.length}</dd></div>
        <div><dt>Peças</dt><dd>{editor.resultado.pecas.length}</dd></div>
        <div><dt>Preço de venda</dt><dd>{brl(editor.resultado.total)}</dd></div>
      </dl>
    {/if}
  </div>
{/if}

{#if m}
  <div class="sec">
    <h3>Medidas</h3>
    <div class="row3">
      <CampoNumero rotulo="Largura" valor={m.w} aoAlterar={(w) => alterar({ w })} />
      <CampoNumero rotulo="Altura" valor={m.h} aoAlterar={(h) => alterar({ h })} />
      <CampoNumero rotulo="Profund." valor={m.d} aoAlterar={(d) => alterar({ d })} />
      <CampoNumero rotulo="Posição X" valor={m.x} aoAlterar={(x) => alterar({ x })} />
      <CampoNumero rotulo="Do piso" valor={m.y} aoAlterar={(y) => alterar({ y })} />
      <CampoNumero rotulo="Da parede" valor={m.z} aoAlterar={(z) => alterar({ z })} />
    </div>
    <div class="row2">
      <div><label class="lab" for="rot">Rotação</label>
        <select id="rot" value={String(m.rot)} onchange={(e) => alterar({ rot: Number(e.currentTarget.value) })}>
          {#each [0, 90, 180, 270] as g (g)}<option value={String(g)}>{g}°</option>{/each}
        </select></div>
      <div><label class="lab" for="esp">Espessura</label>
        <select id="esp" value={String(m.t)} onchange={(e) => alterar({ t: Number(e.currentTarget.value) })}>
          {#each [15, 18, 25] as t (t)}<option value={String(t)}>{t} mm</option>{/each}
        </select></div>
    </div>
  </div>

  {#if caixa}
    <div class="sec">
      <h3>Composição</h3>
      <Contador rotulo="Portas" valor={m.doors} max={4} aoAlterar={(doors) => alterar({ doors })} />
      <Contador rotulo="Gavetas" valor={m.drawers} max={8} aoAlterar={(drawers) => alterar({ drawers })} />
      <Contador rotulo="Prateleiras" valor={m.shelves} max={10} aoAlterar={(shelves) => alterar({ shelves })} />
      <Contador rotulo="Divisórias" valor={m.div} max={5} aoAlterar={(div) => alterar({ div })} />
      <div class="field"><label for="gavPos">Gavetas</label>
        <select id="gavPos" value={m.drawerPos} onchange={(e) => alterar({ drawerPos: e.currentTarget.value as Modulo["drawerPos"] })}>
          <option value="topo">em cima</option><option value="base">embaixo</option>
        </select></div>
      <div class="field"><label for="pes">Pés reguláveis</label>
        <input id="pes" type="checkbox" checked={m.feet} onchange={(e) => alterar({ feet: e.currentTarget.checked })} /></div>
      <div class="field"><label for="s32">Sistema 32 (furos das prateleiras)</label>
        <input id="s32" type="checkbox" checked={!!m.s32} onchange={(e) => alterar({ s32: e.currentTarget.checked })} /></div>
      <div class="field"><label for="minifix">Furação de minifix</label>
        <input id="minifix" type="checkbox" checked={!!m.minifix} onchange={(e) => alterar({ minifix: e.currentTarget.checked })} /></div>
      {#if temUso(m.type)}
        <div class="field"><label for="uso">Uso das prateleiras</label>
          <select id="uso" value={m.uso ?? ""} onchange={(e) => alterar(camposDeUso(e.currentTarget.value))}>
            {#each opcoesUso(m.type) as o (o.valor)}<option value={o.valor}>{o.rotulo}</option>{/each}
          </select></div>
      {/if}
    </div>
  {/if}

  <AvisosEstruturais {editor} moduloId={m.id} />

  <div class="sec">
    <h3>Materiais</h3>
    <div class="stack">
      {#if caixa}
        <div><label class="lab" for="matCaixa">Caixa</label>
          <select id="matCaixa" value={m.mat} onchange={(e) => alterar({ mat: e.currentTarget.value })}>
            {#each doTipo(["chapa"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
          </select></div>
      {/if}
      <div><label class="lab" for="matFrente">{caixa ? "Frentes" : "Material"}</label>
        <select id="matFrente" value={m.matF} onchange={(e) => alterar({ matF: e.currentTarget.value })}>
          {#each doTipo(["chapa"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
        </select></div>
      {#if caixa}
        <div><label class="lab" for="matFundo">Fundo</label>
          <select id="matFundo" value={m.matB} onchange={(e) => alterar({ matB: e.currentTarget.value })}>
            {#each doTipo(["fundo"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
          </select></div>
      {/if}
    </div>
  </div>

  {#if caixa}
    <div class="sec">
      <h3>Ferragens</h3>
      <div class="stack">
        <div><label class="lab" for="dob">Dobradiça</label>
          <select id="dob" value={m.hinge} onchange={(e) => alterar({ hinge: e.currentTarget.value })}>
            {#each doTipo(["dobradica"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
          </select></div>
        <div><label class="lab" for="corr">Corrediça</label>
          <select id="corr" value={m.slide} onchange={(e) => alterar({ slide: e.currentTarget.value })}>
            {#each doTipo(["corredica"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
          </select></div>
        <div><label class="lab" for="pux">Puxador</label>
          <select id="pux" value={m.handle} onchange={(e) => alterar({ handle: e.currentTarget.value })}>
            {#each doTipo(["puxador"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
          </select></div>
      </div>
    </div>
  {/if}

  <div class="sec">
    <h3>Peças ({pecas.length})</h3>
    <ul class="parts" aria-label="Peças do módulo">
      {#each pecas as p (p.key)}
        <li>
          <button type="button" class="item" aria-current={peca?.key === p.key ? "true" : undefined} onclick={() => editor.selecionar(m.id, p.key)}>
            <span class="pswatch" style:background={buscarItem(catalogo, p.mat)?.cor ?? "#ccc"}></span>
            <span>{p.code} · {p.nome}</span><span class="d">{p.L}×{p.W}×{p.t}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if peca}
      <div class="edge-ed" aria-label="Edição da peça {peca.nome}">
        <span class="lab">Fita de borda — {peca.nome}</span>
        <div class="chips" role="group" aria-label="Bordas com fita">
          {#each BORDAS as b, i (b)}
            <button type="button" class="chip" aria-pressed={!!peca.edges[i]} onclick={() => editor.alternarFita(m.id, peca.key, i as 0 | 1 | 2 | 3)}>{b}</button>
          {/each}
        </div>
        <label class="lab" for="matPeca">Material desta peça</label>
        <select id="matPeca" value={m.ov[peca.key]?.mat ?? ""} onchange={(e) => editor.trocarMaterialPeca(m.id, peca.key, e.currentTarget.value || null)}>
          <option value="">Igual ao módulo</option>
          {#each doTipo(peca.role === "fundo" ? ["fundo"] : ["chapa"]) as i (i.ref)}<option value={i.ref}>{i.nome}</option>{/each}
        </select>
        <p class="hint">C1 é a borda frontal. Operações: {peca.ops.length ? peca.ops.map((o) => (o.k === "furo" ? `furo Ø${o.d}` : "rasgo")).join(", ") : "nenhuma"}.</p>
      </div>
    {/if}
  </div>

  <div class="sec">
    <button type="button" class="btn danger" onclick={() => editor.removerModulo(m.id)}>Remover módulo</button>
  </div>
{/if}

<style>
  .cab-modulo { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 8px; align-items: baseline; }
  .cab-modulo .hint { margin: 0 0 0 5px; }
  .nome-modulo { grid-column: 1 / -1; width: calc(100% + 5px); margin-left: -1px; padding: 3px 5px; border: 1px solid transparent; border-radius: 4px; background: transparent; font-family: "Barlow Condensed", sans-serif; font-size: 21px; font-weight: 600; text-overflow: ellipsis; }
  .nome-modulo:hover, .nome-modulo:focus { border-color: var(--line); background: var(--surface2); }
  .valor { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
  .sem-selecao { padding: 28px 20px; text-align: center; color: var(--muted); }
  .sem-selecao h3 { color: var(--ink); font-size: 19px; margin: 8px 0 4px; }
  .sem-selecao p { margin: 0 auto; max-width: 32ch; font-size: 14px; }
  .desenho { display: inline-block; }
  .resumo { margin: 24px 0 0; border-top: 1px solid var(--line); text-align: left; }
  .resumo div { display: flex; justify-content: space-between; padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 14px; }
  .resumo dd { margin: 0; color: var(--ink); font-weight: 600; font-variant-numeric: tabular-nums; }
  .parts { list-style: none; margin: 0; padding: 0; }
  @media (min-width: 1200px) { .parts { max-height: 32vh; overflow: auto; } }
  .parts li { display: block; padding: 0; }   /* a grade global de .parts li espremia o botão na coluna de 12 px */
  .item { display: flex; align-items: center; gap: 8px; width: 100%; background: none; border: 0; padding: 4px; cursor: pointer; text-align: left; color: inherit; font-size: 13px; }
  .item .d { margin-left: auto; color: var(--muted); opacity: 1; font-variant-numeric: tabular-nums; }   /* sobrepõe .parts li .d { opacity: .8 }, que reprovava o contraste (axe) */
  .item[aria-current="true"] { background: var(--surface2); font-weight: 600; }
  .chip[aria-pressed="true"] { background: var(--pencil); color: var(--pencil-ink); border-color: var(--pencil); }
  .edge-ed { margin-top: 10px; display: grid; gap: 6px; }
</style>

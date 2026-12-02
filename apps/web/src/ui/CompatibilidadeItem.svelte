<script lang="ts">
  // Compatibilidade de um item do catálogo (F5.4, SPEC-006 R8): a camada derivada (fita e furação, calculada do catálogo) e as
  // arestas que a empresa cadastrou (substitui, incompatível com, exige), com formulário para dono e projetistas. Sem `item`,
  // lista as regras cujos dois itens saíram do catálogo (R8: ficam ignoradas pelos usos e só dá para removê-las).
  import { LIMITES_COMPATIBILIDADE, chaveAresta, grafoDerivado, validarAresta, type Aresta, type ItemCatalogo, type NovaAresta, type TipoAresta } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { lerComprimentos, textoRequisito, type CompatibilidadeApi } from "../lib/compatibilidade";
  import { brl } from "../lib/formato";

  let { editor, item = null, api, gestor, avisar = () => {} }: {
    editor: Editor;
    item?: ItemCatalogo | null;
    api?: CompatibilidadeApi;
    /** Dono e projetista cadastram e removem regras (R8). */
    gestor: boolean;
    avisar?: (m: string) => void;
  } = $props();

  const ROTULO_TIPO: Record<TipoAresta, string> = { substitui: "Substituído por", incompativel_com: "Incompatível com", exige: "Exige" };
  const ROTULO_ORFA: Record<TipoAresta, string> = { substitui: "Substituição", incompativel_com: "Incompatibilidade", exige: "Exigência" };
  const COM_REQUISITO = ["dobradica", "corredica"];

  const refsCatalogo = $derived(new Set(editor.catalogo.map((i) => i.ref)));
  const nomeDe = (ref: string) => editor.catalogo.find((i) => i.ref === ref)?.nome ?? ref;
  const arestas = $derived(editor.compatibilidade);
  const limite = $derived(editor.limiteCompatibilidade);
  const doItem = $derived(item ? arestas.filter((a) => a.de === item.ref || a.para === item.ref) : []);
  const orfas = $derived(arestas.filter((a) => !refsCatalogo.has(a.de) && !(a.para && refsCatalogo.has(a.para))));
  const linhas = $derived(item ? doItem : orfas);
  const derivado = $derived(item ? grafoDerivado(editor.catalogo) : null);
  const fita = $derived(item?.tipo === "chapa" ? derivado?.temFita.find((x) => x.chapa === item.ref) ?? null : null);
  const furacao = $derived(item ? derivado?.exigeFuracao.find((x) => x.ferragem === item.ref) ?? null : null);

  // Formulário
  let tipo = $state<TipoAresta>("substitui");
  let destino = $state("");
  let espMin = $state("");
  let espMax = $state("");
  let comprimentos = $state("");
  let nota = $state("");
  let erro = $state<string | null>(null);
  let enviando = $state(false);
  let confirmando = $state<string | null>(null);
  let removendo = $state<string | null>(null);

  const podeExigir = $derived(!!item && COM_REQUISITO.includes(item.tipo));
  const candidatos = $derived(!item ? [] : editor.catalogo.filter((i) => i.ref !== item.ref && (tipo !== "substitui" || i.tipo === item.tipo)));
  const cheio = $derived(arestas.length >= limite);
  // O tipo "exige" não existe para o item atual: volta para o primeiro tipo possível.
  $effect(() => { if (tipo === "exige" && !podeExigir) tipo = "substitui"; });
  // Trocar o tipo muda a lista de destinos: um destino que não vale mais é limpo.
  $effect(() => { if (destino && !candidatos.some((i) => i.ref === destino)) destino = ""; });

  /** Valida no navegador (mesma regra do servidor) antes de enviar; mostra o motivo. */
  async function adicionar() {
    if (!item || !api || enviando) return;
    erro = null;
    const txt = nota.trim() || undefined;
    const nova: NovaAresta = tipo === "exige"
      ? {
        tipo, de: item.ref, nota: txt,
        requisito: item.tipo === "dobradica"
          ? { tipo: "espessura_porta", min: Number(espMin), max: Number(espMax) }
          : { tipo: "comprimentos_corredica", valores: lerComprimentos(comprimentos) },
      }
      : { tipo, de: item.ref, para: destino, nota: txt };
    const v = validarAresta(nova, editor.catalogo);
    if (!v.ok) { erro = v.motivo; return; }
    const chave = chaveAresta(v.aresta);
    if (arestas.some((a) => chaveAresta(a) === chave)) {
      erro = tipo === "exige" ? "Esse item já tem uma exigência desse tipo. Remova a anterior para cadastrar outra." : "Essa regra já está cadastrada.";
      return;
    }
    if (cheio) { erro = `A empresa já tem ${limite} regras de compatibilidade. Remova alguma para cadastrar outra.`; return; }
    enviando = true;
    try {
      const r = await api.criar(v.aresta);
      if (!r.ok) { erro = r.mensagem; return; }
      editor.definirCompatibilidade([...editor.compatibilidade, r.aresta]);
      destino = ""; espMin = ""; espMax = ""; comprimentos = ""; nota = "";
      avisar("Regra de compatibilidade cadastrada.");
    } finally { enviando = false; }
  }

  async function remover(a: Aresta) {
    if (!api || removendo) return;
    erro = null; removendo = a.id;
    try {
      const r = await api.remover(a.id);
      if (!r.ok && r.status !== 404) { erro = r.mensagem; return; }
      editor.definirCompatibilidade(editor.compatibilidade.filter((x) => x.id !== a.id));
      confirmando = null;
      avisar(r.ok ? "Regra de compatibilidade removida." : r.mensagem);
    } finally { removendo = null; }
  }

  /** Texto da regra do ponto de vista do item (ou, sem item, com os dois lados). */
  function descrever(a: Aresta): { rotulo: string; textos: string[] } {
    const req = a.requisito ? [textoRequisito(a.requisito)] : [];
    if (!item) return { rotulo: ROTULO_ORFA[a.tipo], textos: [nomeDe(a.de), ...(a.para ? [nomeDe(a.para)] : []), ...req] };
    if (a.tipo === "exige") return { rotulo: ROTULO_TIPO.exige, textos: req };
    if (a.tipo === "substitui" && a.para === item.ref) return { rotulo: "← Substitui", textos: [nomeDe(a.de)] };
    if (a.tipo === "substitui") return { rotulo: "→ Substituído por", textos: [nomeDe(a.para!)] };
    return { rotulo: ROTULO_TIPO.incompativel_com, textos: [nomeDe(a.de === item.ref ? a.para! : a.de)] };
  }
  /** Por que a regra não está valendo agora, se não estiver (R8): item fora do catálogo ou de outro tipo. */
  function situacao(a: Aresta): string | null {
    if ([a.de, ...(a.para ? [a.para] : [])].some((r) => !refsCatalogo.has(r))) return "item fora do catálogo";
    return validarAresta(a, editor.catalogo).ok ? null : "regra não vale mais: os itens mudaram de tipo";
  }
</script>

<section class="compat" aria-label={item ? `Compatibilidade de ${item.nome}` : "Regras com item fora do catálogo"} data-testid={item ? "compat" : "compat-orfas"}>
  {#if item}
    <h4>Compatibilidade</h4>
    <ul class="derivada" aria-label="Derivado do catálogo" data-testid="compat-derivada">
      {#if item.tipo === "chapa"}
        <li data-testid="compat-fita">{fita ? `Tem fita de borda (${brl(fita.fita)} / m)` : "Sem fita de borda: o orçamento sai sem a fita nas peças que levam fita."}</li>
      {/if}
      {#if furacao}
        <li data-testid="compat-furacao">Furação exigida: {furacao.furos.map((f) => f.descricao).join("; ")}</li>
      {/if}
    </ul>
  {:else}
    <h4>Regras com item fora do catálogo</h4>
    <p class="hint">Os dois itens dessas regras saíram do catálogo, então elas são ignoradas. Remova as que não servem mais.</p>
  {/if}

  {#if linhas.length}
    <ul class="arestas" aria-label={item ? "Regras cadastradas pela empresa" : "Regras fora do catálogo"} data-testid="compat-arestas">
      {#each linhas as a (a.id)}
        {@const d = descrever(a)}
        {@const sit = situacao(a)}
        <li data-testid="compat-aresta" data-tipo={a.tipo} class:fora={!!sit}>
          <div class="txt">
            <span class="rot">{d.rotulo}</span>
            <b>{d.textos.join(" · ")}</b>
            {#if sit}<span class="aviso" data-testid="compat-fora">{sit}</span>{/if}
            {#if a.nota}<small class="nota">{a.nota}</small>{/if}
          </div>
          {#if gestor && api}
            {#if confirmando !== a.id}
              <button class="btn ghost sm" type="button" disabled={!!removendo} aria-label="Remover a regra: {d.rotulo} {d.textos.join(' e ')}" onclick={() => (confirmando = a.id)}>Remover</button>
            {:else}
              <span class="confirma" role="group" aria-label="Confirmar a remoção">
                <button class="btn sm perigo" type="button" disabled={removendo === a.id} onclick={() => remover(a)}>Sim, remover</button>
                <button class="btn sm" type="button" disabled={removendo === a.id} onclick={() => (confirmando = null)}>Cancelar</button>
              </span>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {:else if item}
    <p class="hint" data-testid="compat-vazio">Nenhuma regra cadastrada para este item.</p>
  {/if}

  {#if item}
    <p class="contador" data-testid="compat-contador" aria-live="polite">{arestas.length} de {limite} regras da empresa</p>
    {#if gestor && api}
      <form class="novo" aria-label="Nova regra de compatibilidade" data-testid="compat-form" onsubmit={(e) => { e.preventDefault(); void adicionar(); }}>
        <label class="lab" for="compat-tipo">Tipo da regra</label>
        <select id="compat-tipo" bind:value={tipo} disabled={enviando}>
          <option value="substitui">Pode ser substituído por</option>
          <option value="incompativel_com">Incompatível com</option>
          {#if podeExigir}<option value="exige">Exige</option>{/if}
        </select>

        {#if tipo !== "exige"}
          <label class="lab" for="compat-destino">{tipo === "substitui" ? "Item substituto (do mesmo tipo)" : "Item incompatível"}</label>
          <select id="compat-destino" bind:value={destino} disabled={enviando}>
            <option value="">Escolha um item…</option>
            {#each candidatos as c (c.ref)}<option value={c.ref}>{c.nome} · {c.ref}</option>{/each}
          </select>
        {:else if item.tipo === "dobradica"}
          <div class="par">
            <div><label class="lab" for="compat-min">Espessura mínima da porta (mm)</label><input id="compat-min" class="inp" type="text" inputmode="numeric" bind:value={espMin} disabled={enviando} autocomplete="off" /></div>
            <div><label class="lab" for="compat-max">Espessura máxima da porta (mm)</label><input id="compat-max" class="inp" type="text" inputmode="numeric" bind:value={espMax} disabled={enviando} autocomplete="off" /></div>
          </div>
        {:else}
          <label class="lab" for="compat-comp">Comprimentos disponíveis (mm, separados por vírgula)</label>
          <input id="compat-comp" class="inp" type="text" placeholder="Ex.: 300, 400, 500" bind:value={comprimentos} disabled={enviando} autocomplete="off" />
        {/if}

        <label class="lab" for="compat-nota">Nota (opcional, até {LIMITES_COMPATIBILIDADE.nota} caracteres)</label>
        <input id="compat-nota" class="inp" type="text" maxlength={LIMITES_COMPATIBILIDADE.nota} bind:value={nota} disabled={enviando} autocomplete="off" />

        {#if cheio}<p class="hint" data-testid="compat-cheio">A empresa chegou ao limite de {limite} regras. Remova alguma para cadastrar outra.</p>{/if}
        {#if erro}<p class="erro" role="alert" data-testid="compat-erro">{erro}</p>{/if}
        <div><button class="btn pri sm" type="submit" disabled={enviando || cheio}>{enviando ? "Guardando…" : "Adicionar regra"}</button></div>
      </form>
    {:else}
      <p class="hint" data-testid="compat-leitura">Só o dono e os projetistas cadastram regras de compatibilidade.{#if !api} Entre na sua conta para consultar as regras da empresa.{/if}</p>
    {/if}
  {:else}
    {#if erro}<p class="erro" role="alert" data-testid="compat-erro">{erro}</p>{/if}
  {/if}
</section>

<style>
  .compat { display: grid; gap: 6px; padding: 8px 10px; border: 1px dashed var(--line); border-radius: 6px; background: var(--surface); }
  h4 { margin: 0; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .derivada li { font-size: 13px; }
  .arestas li { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 13px; padding: 4px 0; border-top: 1px solid var(--line); }
  .txt { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; min-width: 0; }
  .rot { color: var(--muted); }
  .nota { flex-basis: 100%; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .aviso { font-size: 12px; font-weight: 600; color: var(--danger); }
  .fora b { text-decoration: line-through; text-decoration-thickness: 1px; }
  .contador { margin: 0; font-size: 13px; font-variant-numeric: tabular-nums; font-weight: 600; }
  .novo { display: grid; gap: 4px; }
  .par { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .erro { color: var(--danger); margin: 2px 0; font-size: 13px; }
  .confirma { display: inline-flex; gap: 6px; }
  .perigo { border-color: var(--danger); color: var(--danger); }
</style>

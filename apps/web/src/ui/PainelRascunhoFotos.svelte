<script lang="ts">
  // "Rascunho por fotos" (F5.7, SPEC-006 R27; ADR-0028; Z44): fotos ou um vídeo curto → ambiente e módulos estimados.
  // As imagens são preparadas aqui no navegador (até 1280 px, JPEG, sem EXIF) e o vídeo nunca é enviado. O rascunho NÃO altera
  // o projeto: o usuário confere o diff e clica em "Aplicar rascunho" (R4), que grava `room.medidasEstimadas = true`.
  // Quem monta o painel (PainelIa) só o mostra para dono e projetista logados.
  import { onDestroy, tick } from "svelte";
  import { TIPOS_MODULO } from "@esquadro/core";
  import type { Editor } from "../lib/editor.svelte";
  import { consultas, dataRenovacao, sobreposicoes, type CreditosIa } from "../lib/ia";
  import {
    LEGENDA_MAX, MAX_IMAGENS, VIDEO_MAX_SEGUNDOS, ehArquivoVideo, extrairQuadros, navegadorFotosReal, navegadorVideoReal, prepararFoto, vagas,
    type ImagemPreparada, type NavegadorFotos, type NavegadorVideo, type Fonte, type VideoAberto,
  } from "../lib/imagens-ambiente";
  import {
    AVISO_LGPD, CUSTO_RASCUNHO, DESCRICAO_RASCUNHO_MAX, REFERENCIA_DESCRICAO_MAX, REFERENCIA_MM_MAX, REFERENCIA_MM_MIN, ROTULO_ABERTURA,
    ROTULO_CONFIANCA, ROTULO_ETAPA_RASCUNHO, ROTULO_PONTO, ROTULO_REFERENCIA, gerarRascunho, problemaDaEntrada,
    type ProgressoRascunho, type RascunhoFotos, type TipoReferencia,
  } from "../lib/rascunho-fotos";
  import { rolavel } from "../lib/rolavel";
  import { brl, medidas } from "../lib/formato";

  let { editor, creditos = null, disponivel = true, bloqueado = false, ocupado = $bindable(false), aoTerminar, avisar, f,
    navFotos = navegadorFotosReal as NavegadorFotos<Fonte>, navVideo = navegadorVideoReal as NavegadorVideo<VideoAberto> }: {
    editor: Editor;
    creditos?: CreditosIa | null;
    /** A IA está disponível (plano, consultas e provedor); indisponível: o botão fica desabilitado com a dica (R12). */
    disponivel?: boolean;
    /** Outra ação da IA em andamento: não dispara uma segunda ao mesmo tempo. */
    bloqueado?: boolean;
    ocupado?: boolean;
    /** Chamado ao fim de cada pedido: o saldo pode ter mudado. */
    aoTerminar?: () => void;
    avisar?: (m: string) => void;
    f?: typeof fetch;
    /** Navegador real por padrão; injetável nos testes. */
    navFotos?: NavegadorFotos<Fonte>;
    navVideo?: NavegadorVideo<VideoAberto>;
  } = $props();

  type Fase = "form" | "enviando" | "conferencia" | "aplicado";
  let fase = $state<Fase>("form");
  let imagens = $state<ImagemPreparada[]>([]);
  let preparando = $state<string | null>(null);
  let problemasArquivos = $state<string[]>([]);
  let refTipo = $state<TipoReferencia | "">("");
  let refMm = $state<number | null>(null);
  let refDescricao = $state("");
  let descricao = $state("");
  let progresso = $state<ProgressoRascunho | null>(null);
  let rascunho = $state.raw<RascunhoFotos | null>(null);
  let erro = $state<string | null>(null);
  let info = $state<string | null>(null);
  let aplicados = $state({ passos: 0, alvo: 0 });
  let controle: AbortController | undefined;
  let titulo = $state<HTMLElement>();
  let botao = $state<HTMLButtonElement>();
  let seq = 0;
  let nFotos = 0;
  const novoId = () => `img-${++seq}`;

  const semCreditos = $derived(!!creditos && creditos.restantes < CUSTO_RASCUNHO);
  const cheio = $derived(imagens.length >= MAX_IMAGENS);
  const referencia = $derived(refTipo ? { tipo: refTipo, mm: Number(refMm), ...(refDescricao.trim() ? { descricao: refDescricao.trim() } : {}) } : null);
  const refInvalida = $derived(!!refTipo && !(Number.isInteger(refMm) && (refMm as number) >= REFERENCIA_MM_MIN && (refMm as number) <= REFERENCIA_MM_MAX));
  const podeEnviar = $derived(disponivel && fase === "form" && !bloqueado && !preparando && !semCreditos && imagens.length > 0 && !refInvalida);
  const colisoes = $derived(rascunho ? sobreposicoes(rascunho.modulos, editor.projeto.modules).filter((c) => c.existente) : []);
  const valido = $derived(!rascunho || rascunho.validacao.valido);
  const podeDesfazerTudo = $derived(fase === "aplicado" && editor.historico.passado.length === aplicados.alvo);
  const num = (v: number) => new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(v);
  const mm = (v: number) => v.toLocaleString("pt-BR");

  $effect(() => { ocupado = fase === "enviando" || !!preparando; });
  onDestroy(() => controle?.abort());

  async function escolherFotos(e: Event & { currentTarget: HTMLInputElement }) {
    const arquivos = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = "";   // o mesmo arquivo pode ser escolhido de novo depois de removido
    if (!arquivos.length) return;
    erro = null; info = null; problemasArquivos = [];
    const cabem = vagas(imagens.length);
    const problemas: string[] = [];
    if (arquivos.length > cabem) problemas.push(`Cabem ${MAX_IMAGENS} imagens no total; ${arquivos.length - cabem} ${arquivos.length - cabem === 1 ? "ficou" : "ficaram"} de fora.`);
    const escolhidos = arquivos.slice(0, cabem);
    for (const [i, a] of escolhidos.entries()) {
      preparando = `Preparando a foto ${i + 1} de ${escolhidos.length}…`;
      const r = await prepararFoto(a, navFotos, novoId(), `Foto ${nFotos + 1}`);
      if (r.ok) { nFotos++; imagens.push(r.imagem); } else problemas.push(r.mensagem);
    }
    preparando = null; problemasArquivos = problemas;
  }

  async function escolherVideo(e: Event & { currentTarget: HTMLInputElement }) {
    const a = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (!a) return;
    erro = null; info = null; problemasArquivos = [];
    if (!ehArquivoVideo(a)) { problemasArquivos = ["O arquivo escolhido não é um vídeo. Use MP4, MOV ou WebM."]; return; }
    preparando = "Extraindo quadros do vídeo…";
    const r = await extrairQuadros(a, navVideo, vagas(imagens.length), novoId);
    preparando = null;
    if (r.ok) { imagens.push(...r.imagens); info = `${r.imagens.length} ${r.imagens.length === 1 ? "quadro extraído" : "quadros extraídos"} do vídeo. O vídeo não é enviado.`; }
    else problemasArquivos = [r.mensagem];
  }

  function remover(id: string) {
    imagens = imagens.filter((i) => i.id !== id);
    if (!imagens.length) nFotos = 0;
  }

  async function enviar() {
    if (!podeEnviar) return;
    const entrada = { imagens: $state.snapshot(imagens), referencia, descricao };
    const problema = problemaDaEntrada(entrada);
    if (problema) { erro = problema; return; }
    erro = null; info = null; rascunho = null; progresso = null;
    controle = new AbortController();
    fase = "enviando";
    const r = await gerarRascunho(entrada, { signal: controle.signal, renovaEm: creditos?.renovaEm, f, onProgresso: (p) => (progresso = p) });
    controle = undefined;
    if (r.ok) {
      rascunho = r.rascunho; fase = "conferencia";
      await tick(); titulo?.focus();
    } else {
      fase = "form";
      if (r.cancelado) info = r.mensagem; else erro = r.mensagem;
      await tick(); botao?.focus();
    }
    aoTerminar?.();
  }

  function cancelar() { controle?.abort(); }

  async function descartar() {
    rascunho = null; fase = "form"; erro = null; info = "Rascunho descartado. Nada foi alterado no projeto.";
    await tick(); botao?.focus();
  }

  function aplicar() {
    if (!rascunho || !valido) return;
    const r = editor.aplicarRascunho(rascunho.ambiente, rascunho.modulos);
    if (!r.ok) { erro = r.erro; return; }
    aplicados = { passos: r.passos, alvo: editor.historico.passado.length };
    const msg = `Rascunho aplicado: ambiente estimado e ${r.adicionados} ${r.adicionados === 1 ? "módulo adicionado" : "módulos adicionados"}. Confira as medidas na obra antes de orçar ou produzir.`;
    avisar?.(msg);
    info = msg; erro = null; rascunho = null; fase = "aplicado";
    imagens = []; nFotos = 0; problemasArquivos = [];   // as fotos não ficam guardadas: saem da memória da página também
  }

  function desfazerTudo() {
    editor.desfazerUltimos(aplicados.passos);
    info = "O rascunho foi desfeito. O projeto voltou ao que era antes."; fase = "form";
  }

  function outro() { info = null; fase = "form"; descricao = ""; }

  const posicao = (m: RascunhoFotos["modulos"][number]) => `x ${m.x} · z ${m.z}${m.y != null ? ` · y ${m.y}` : ""} mm${m.rot ? ` · ${m.rot}°` : ""}`;
</script>

<section class="ia" aria-labelledby="rf-titulo" data-testid="rascunho-fotos">
  <h3 id="rf-titulo">Rascunho por fotos</h3>
  <p class="hint">
    Envie fotos do ambiente (ou um vídeo curto, de até {VIDEO_MAX_SEGUNDOS} segundos). O assistente <b>estima</b> as medidas, as portas, as janelas
    e os pontos de água e luz, e propõe os módulos. Nada muda no projeto até você clicar em "Aplicar rascunho".
  </p>

  {#if fase === "form" || fase === "enviando"}
    <form class="form" onsubmit={(e) => { e.preventDefault(); void enviar(); }} aria-busy={fase === "enviando" || !!preparando}>
      <fieldset disabled={fase === "enviando"}>
        <legend>Imagens ({imagens.length} de {MAX_IMAGENS})</legend>
        <div class="escolher">
          <input id="rf-fotos" class="sr" type="file" accept="image/*" multiple disabled={cheio || !!preparando} onchange={escolherFotos} />
          <label class="btn" class:inativo={cheio || !!preparando} for="rf-fotos">Escolher fotos</label>
          <input id="rf-video" class="sr" type="file" accept="video/*" disabled={cheio || !!preparando} onchange={escolherVideo} />
          <label class="btn" class:inativo={cheio || !!preparando} for="rf-video">Escolher um vídeo</label>
        </div>
        <p class="hint">
          Até {MAX_IMAGENS} imagens. Cada foto é reduzida e convertida aqui no navegador, sem os dados de localização do celular. Do vídeo, o editor tira
          até {MAX_IMAGENS} quadros, e o vídeo não é enviado.
        </p>
        <p class="progresso" role="status" aria-live="polite" data-testid="rf-preparo">{preparando ?? ""}</p>
        {#if problemasArquivos.length}
          <div class="msg aviso" role="alert" data-testid="rf-problemas"><ul>{#each problemasArquivos as p, i (i)}<li>{p}</li>{/each}</ul></div>
        {/if}

        {#if imagens.length}
          <ul class="miniaturas" aria-label="Imagens escolhidas">
            {#each imagens as img, i (img.id)}
              <li data-testid="rf-imagem">
                <img src={`data:image/jpeg;base64,${img.dados}`} alt={img.rotulo} width={img.largura} height={img.altura} />
                <div class="mini-dados">
                  <span class="mini-rotulo">{img.rotulo} <small>{img.largura}×{img.altura} px</small></span>
                  <label class="lab" for="rf-legenda-{img.id}">Legenda (opcional)</label>
                  <input id="rf-legenda-{img.id}" class="inp" maxlength={LEGENDA_MAX} bind:value={imagens[i]!.legenda} placeholder="Ex.: parede da pia" />
                  <button class="btn sm ghost" type="button" onclick={() => remover(img.id)} aria-label="Remover {img.rotulo}">Remover</button>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </fieldset>

      <fieldset disabled={fase === "enviando"}>
        <legend>Medida de referência</legend>
        <p class="hint" id="rf-ref-dica">
          Uma foto não tem escala: <b>sem uma medida conhecida, o rascunho fica impreciso</b>. Meça uma coisa na trena, por exemplo a largura de uma parede.
        </p>
        <div class="ref">
          <div>
            <label class="lab" for="rf-ref-tipo">O que foi medido</label>
            <select id="rf-ref-tipo" class="inp" bind:value={refTipo} aria-describedby="rf-ref-dica">
              <option value="">Sem medida de referência</option>
              {#each Object.entries(ROTULO_REFERENCIA) as [v, r] (v)}<option value={v}>{r}</option>{/each}
            </select>
          </div>
          {#if refTipo}
            <div>
              <label class="lab" for="rf-ref-mm">Medida (mm)</label>
              <input id="rf-ref-mm" class="inp" type="number" inputmode="numeric" min={REFERENCIA_MM_MIN} max={REFERENCIA_MM_MAX} step="1" bind:value={refMm}
                aria-invalid={refInvalida} aria-describedby="rf-ref-mm-dica" />
            </div>
            <div class="ref-desc">
              <label class="lab" for="rf-ref-desc">Onde está essa medida? (opcional)</label>
              <input id="rf-ref-desc" class="inp" maxlength={REFERENCIA_DESCRICAO_MAX} bind:value={refDescricao} placeholder="Ex.: parede da pia, de canto a canto" />
            </div>
          {/if}
        </div>
        {#if refTipo}<p class="hint" id="rf-ref-mm-dica">De {mm(REFERENCIA_MM_MIN)} a {mm(REFERENCIA_MM_MAX)} mm.</p>{/if}
      </fieldset>

      <label class="lab" for="rf-descricao">Descrição (opcional)</label>
      <textarea id="rf-descricao" class="inp" rows="3" maxlength={DESCRICAO_RASCUNHO_MAX} bind:value={descricao} disabled={fase === "enviando"}
        placeholder="Ex.: cozinha; quero balcão na parede da pia e aéreos em cima"></textarea>

      <p class="msg lgpd" role="note" data-testid="rf-lgpd">{AVISO_LGPD}</p>
      <p class="creditos" data-testid="rf-custo">
        Cada rascunho usa <b>{consultas(CUSTO_RASCUNHO)}</b>; se falhar, a consulta volta.{#if creditos}{" "}Restam <b>{num(creditos.restantes)}</b> de {num(creditos.limite)} neste mês.{#if dataRenovacao(creditos.renovaEm)}{" "}Renovam em {dataRenovacao(creditos.renovaEm)}.{/if}{/if}
      </p>
      <div class="acoes">
        {#if fase === "enviando"}
          <button class="btn" type="button" onclick={cancelar}>Cancelar</button>
        {:else}
          <button class="btn pri" type="submit" bind:this={botao} disabled={!podeEnviar}>Gerar rascunho ({consultas(CUSTO_RASCUNHO)})</button>
        {/if}
      </div>
      {#if !disponivel}<p class="hint" data-testid="rf-dica">O assistente de IA está indisponível no momento. O restante do editor segue funcionando.</p>
      {:else if semCreditos}<p class="hint" data-testid="rf-dica">{creditos?.plano === null ? "Sem plano ativo: assine um plano para usar a IA." : "Sem consultas de IA neste mês."}</p>
      {:else if !imagens.length}<p class="hint" data-testid="rf-dica">Escolha pelo menos uma foto ou um vídeo.</p>
      {:else if refInvalida}<p class="hint" data-testid="rf-dica">Informe a medida de referência em milímetros, de {mm(REFERENCIA_MM_MIN)} a {mm(REFERENCIA_MM_MAX)}, ou escolha "Sem medida de referência".</p>{/if}
    </form>
    <p class="progresso" role="status" aria-live="polite" data-testid="rf-progresso">
      {#if fase === "enviando"}{progresso ? `${ROTULO_ETAPA_RASCUNHO[progresso.etapa]}${progresso.tentativa > 1 ? ` (tentativa ${progresso.tentativa})` : ""}…` : "Enviando as imagens…"}{/if}
    </p>
  {/if}

  {#if rascunho}
    {@const r = rascunho}
    {@const atual = editor.projeto.room}
    <div class="proposta" data-testid="rf-rascunho">
      <h4 id="rf-rascunho-titulo" tabindex="-1" bind:this={titulo}>Rascunho do assistente</h4>
      <p class="confianca" data-testid="rf-confianca">Confiança da estimativa: <b>{ROTULO_CONFIANCA[r.confianca]}</b>.{#if !referencia} Sem medida de referência, ela fica no máximo baixa.{/if}</p>
      {#if r.observacoes}<p class="obs">{r.observacoes}</p>{/if}
      {#if r.avisos.length}
        <div class="msg aviso" role="note" aria-label="Avisos do assistente">
          <b>Avisos</b>
          <ul>{#each r.avisos as a, i (i)}<li>{a}</li>{/each}</ul>
        </div>
      {/if}
      {#if !valido}
        <div class="msg erro" role="alert">
          <b>O rascunho tem problemas de engenharia e não pode ser aplicado.</b>
          <ul>{#each r.validacao.violacoes as v, i (i)}<li>{v.mensagem}</li>{/each}</ul>
        </div>
      {/if}

      <h4 class="diff-titulo">O que muda no projeto</h4>
      <div class="rolavel" use:rolavel={"Ambiente: atual e estimado"}>
        <table aria-label="Ambiente: atual e estimado">
          <thead><tr><th scope="col">Medida</th><th scope="col">Atual (mm)</th><th scope="col">Estimado (mm)</th></tr></thead>
          <tbody>
            {#each [["Largura", atual.w, r.ambiente.w], ["Profundidade", atual.d, r.ambiente.d], ["Pé-direito", atual.h, r.ambiente.h]] as [rot, a, e] (rot)}
              <tr data-testid="rf-ambiente"><th scope="row">{rot}</th><td class="num">{mm(a as number)}</td><td class="num"><b>{mm(e as number)}</b> <span class="selo">estimado</span></td></tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="hint" data-testid="rf-diff-resumo">
        O ambiente passa a ter as medidas estimadas, marcadas como <b>não conferidas</b>, e serão <b>adicionados {r.modulos.length} {r.modulos.length === 1 ? "módulo" : "módulos"}</b>
        aos {editor.projeto.modules.length} que o projeto já tem. Nenhum módulo existente é alterado ou removido.
      </p>
      {#if colisoes.length}
        <div class="msg aviso" role="alert" data-testid="rf-sobreposicao">
          <b>Atenção: há sobreposição com módulos que já estão no projeto.</b> Um rascunho por fotos funciona melhor num projeto novo.
          <ul>{#each colisoes as c (c.proposto + c.com)}<li>"{c.proposto}" ocupa o mesmo espaço de "{c.com}".</li>{/each}</ul>
        </div>
      {/if}
      <dl class="resumo" aria-label="Resumo do rascunho">
        <div><dt>Módulos</dt><dd>{r.validacao.resumo.modulos}</dd></div>
        <div><dt>Peças</dt><dd>{r.validacao.resumo.pecas}</dd></div>
        <div><dt>Chapas</dt><dd>{r.validacao.resumo.chapas}</dd></div>
        <div><dt>Valor estimado</dt><dd>{brl(r.validacao.resumo.totalCentavos / 100)}</dd></div>
      </dl>
      <div class="rolavel" use:rolavel={"Módulos do rascunho"}>
        <table aria-label="Módulos do rascunho">
          <thead><tr><th scope="col">Tipo</th><th scope="col">Nome</th><th scope="col">Medidas (L×A×P, mm)</th><th scope="col">Posição</th></tr></thead>
          <tbody>
            {#each r.modulos as m, i (i)}
              <tr data-testid="rf-modulo"><td><span class="mais" aria-hidden="true">+</span> {TIPOS_MODULO[m.type].nome}</td><td>{m.nome}</td><td class="num">{medidas(m.w, m.h, m.d)}</td><td>{posicao(m)}</td></tr>
            {/each}
          </tbody>
        </table>
      </div>

      <h4 class="diff-titulo">Aberturas e pontos estimados</h4>
      <p class="hint">Portas, janelas e pontos de água, esgoto, luz e gás <b>não entram no projeto</b> nesta versão: use a lista para conferir na obra. A posição é medida do canto esquerdo da parede, olhando para ela.</p>
      {#if r.aberturas.length}
        <div class="rolavel" use:rolavel={"Aberturas estimadas"}>
          <table aria-label="Aberturas estimadas">
            <thead><tr><th scope="col">Tipo</th><th scope="col">Parede</th><th scope="col">Posição (mm)</th><th scope="col">Largura × altura (mm)</th><th scope="col">Peitoril (mm)</th></tr></thead>
            <tbody>
              {#each r.aberturas as a, i (i)}
                <tr data-testid="rf-abertura">
                  <td>{ROTULO_ABERTURA[a.tipo]} <span class="selo">estimado</span></td><td>{a.parede}</td><td class="num">{mm(a.x)}</td>
                  <td class="num">{mm(a.largura)} × {mm(a.altura)}</td><td class="num">{a.peitoril != null ? mm(a.peitoril) : "—"}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}<p class="hint" data-testid="rf-sem-aberturas">Nenhuma porta, janela ou passagem identificada.</p>{/if}
      {#if r.pontos.length}
        <div class="rolavel" use:rolavel={"Pontos estimados"}>
          <table aria-label="Pontos estimados">
            <thead><tr><th scope="col">Tipo</th><th scope="col">Parede</th><th scope="col">Posição (mm)</th><th scope="col">Altura do chão (mm)</th></tr></thead>
            <tbody>
              {#each r.pontos as p, i (i)}
                <tr data-testid="rf-ponto"><td>{ROTULO_PONTO[p.tipo]} <span class="selo">estimado</span></td><td>{p.parede}</td><td class="num">{mm(p.x)}</td><td class="num">{mm(p.altura)}</td></tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}<p class="hint">Nenhum ponto de água, esgoto, luz ou gás identificado.</p>{/if}

      <p class="msg aviso" role="note">Ao aplicar, o projeto fica marcado com <b>medidas estimadas</b>: o orçamento não é emitido e a proposta e os arquivos de produção não são gerados até alguém conferir as medidas na obra.</p>
      <p class="hint">Gerado pelo modelo {r.modelo}.</p>
      <div class="acoes">
        <button class="btn pri" type="button" disabled={!valido} onclick={aplicar}>Aplicar rascunho</button>
        <button class="btn" type="button" onclick={descartar}>Descartar</button>
      </div>
    </div>
  {/if}

  {#if fase === "aplicado"}
    <div class="acoes">
      {#if podeDesfazerTudo}<button class="btn" type="button" onclick={desfazerTudo}>Desfazer o rascunho</button>{/if}
      <button class="btn" type="button" onclick={outro}>Novo rascunho</button>
    </div>
  {/if}

  {#if erro}<p class="msg erro" role="alert" data-testid="rf-erro">{erro}</p>{/if}
  {#if info}<p class="msg" role="status" data-testid="rf-info">{info}</p>{/if}
</section>

<style>
  .ia { display: grid; gap: 10px; align-content: start; padding: 18px; border: 1px solid var(--line); border-radius: 8px; min-width: 0; }
  h3 { margin: 0; }
  h4 { margin: 0; font-size: 17px; }
  h4:focus { outline: none; }
  .form { display: grid; gap: 8px; }
  fieldset { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; margin: 0; display: grid; gap: 6px; min-width: 0; }
  legend { font-weight: 600; padding: 0 4px; }
  .escolher { display: flex; gap: 8px; flex-wrap: wrap; }
  .escolher .inativo { opacity: .5; cursor: not-allowed; }
  .escolher input:focus-visible + label { outline: 2px solid var(--pencil); outline-offset: 2px; }
  .miniaturas { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
  .miniaturas li { display: grid; grid-template-columns: 88px 1fr; gap: 8px; align-items: start; border: 1px solid var(--line); border-radius: 6px; padding: 6px; }
  .miniaturas img { width: 88px; height: 88px; object-fit: cover; border-radius: 4px; background: var(--surface2); }
  .mini-dados { display: grid; gap: 4px; min-width: 0; }
  .mini-rotulo { font-size: 13px; font-weight: 600; }
  .mini-rotulo small { color: var(--muted); font-weight: 400; }
  .mini-dados .btn { justify-self: start; }
  .ref { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px; }
  textarea { width: 100%; resize: vertical; box-sizing: border-box; font: inherit; }
  .inp { box-sizing: border-box; width: 100%; }
  .creditos { margin: 0; font-size: 13px; color: var(--muted); }
  .lgpd { font-size: 13px; }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .progresso { margin: 0; min-height: 1.4em; font-size: 14px; }
  .proposta { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .confianca { margin: 0; }
  .obs { margin: 0; white-space: pre-wrap; }
  .resumo { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; margin: 0; }
  .resumo div { padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; }
  .resumo dt { font-size: 12px; color: var(--muted); }
  .resumo dd { margin: 0; font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .diff-titulo { margin-top: 4px; }
  .rolavel { overflow-x: auto; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  thead th { color: var(--muted); font-weight: 600; font-size: 12px; }
  td.num { font-variant-numeric: tabular-nums; }
  .selo { font-size: 11px; padding: 0 6px; border-radius: 999px; border: 1px solid var(--pencil); margin-left: 4px; }
  .mais { color: var(--ok); font-weight: 700; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 0; }
  .msg ul { margin: 4px 0 0; padding-left: 18px; }
  .aviso { border-color: var(--pencil); }
  .erro { border-color: var(--danger); color: var(--danger); }
  @media (max-width: 640px) { .acoes .btn { flex: 1 1 100%; justify-content: center; } }
</style>

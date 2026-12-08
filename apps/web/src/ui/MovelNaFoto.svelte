<script lang="ts">
  // Diálogo de tela cheia "Móvel na foto" (F7.3b, SPEC-008 R17–R25, ADR-0030).
  // Passos: (1) foto ou vídeo, (2) quadro do vídeo, (3) os 4 cantos do retângulo no chão e as medidas, (4) o móvel sobre a foto.
  // Tudo acontece no navegador: a foto, a marcação e a imagem final nunca vão ao servidor. Este componente e o desenho
  // (three.js, carregado em seguida) formam um chunk à parte, baixado só no clique do botão.
  import { onMount, tick, untrack } from "svelte";
  import { cameraParaThree, cenaAr, toqueParaChao, type CalibracaoFoto, type CenaAr, type Modulo, type Ponto2 } from "@esquadro/core";
  import {
    base64ParaBytes, ehArquivoVideo, extrairQuadros, navegadorFotosReal, navegadorVideoReal, prepararFoto,
    type ImagemPreparada, type NavegadorFotos, type NavegadorVideo,
  } from "../lib/imagens-ambiente";
  import {
    ALVO_TOQUE_PX, BASE64_MAX_FOTO, CANTOS, FINALIDADE_PREPARO, INSTRUCAO_MARCACAO, LADO_MAX_FOTO, MENSAGEM_FALHA_CARREGAR,
    MENSAGEM_FALHA_COMPARTILHAR, MENSAGEM_FALHA_IMAGEM, MENSAGEM_SEM_WEBGL, NOME_ARQUIVO_IMAGEM, QUADROS_MAX, ROTULO_MOVEL_NA_FOTO,
    baixarArquivo, calcularMarcacao, compartilharImagem, deslocarNaTela, desfazerCanto, girarPose, limitarPose, linhasDoCanto, marcarCanto,
    moverPonto, moverPorArrasto, paraPixelsDaFoto, podeCompartilhar, poseInicial, statusDaMarcacao,
    type PoseMovel,
  } from "../lib/movel-na-foto";
  import { AVISO_MEDIDAS_ESTIMADAS_AR, MENSAGEM_FALHA_GERAR, MENSAGEM_PROJETO_VAZIO, type CorDoItem } from "../lib/ver-no-espaco";
  import type { Composicao, CriarComposicao } from "../lib/movel-na-foto-render";

  type Passo = "foto" | "quadros" | "marcar" | "compor";
  interface FotoEscolhida { url: string; largura: number; altura: number; rotulo: string }

  let {
    modulos, cor, moduloId, medidasEstimadas = false, nomeMarcenaria, aoFechar,
    navegadorFotos = navegadorFotosReal,
    navegadorVideo = navegadorVideoReal,
    carregarComposicao = () => import("../lib/movel-na-foto-render"),
    compartilhar = typeof navigator === "undefined" ? undefined : navigator,
  }: {
    modulos: Modulo[];
    cor: CorDoItem;
    /** Só este módulo; ausente = o projeto inteiro (R11, R24). */
    moduloId?: string;
    /** `room.medidasEstimadas` (R15, R23). */
    medidasEstimadas?: boolean;
    /** Nome da marcenaria, escrito no canto da imagem (R23). */
    nomeMarcenaria?: string | null;
    aoFechar: () => void;
    /** Injetáveis para os testes (jsdom não decodifica imagens nem tem WebGL). */
    navegadorFotos?: NavegadorFotos<any>;
    navegadorVideo?: NavegadorVideo<any>;
    carregarComposicao?: () => Promise<{ criarComposicao: CriarComposicao }>;
    /** O `navigator` (Web Share API); injetável. */
    compartilhar?: Pick<Navigator, "canShare" | "share"> | undefined;
  } = $props();

  let dialogo = $state<HTMLDialogElement>();
  let botaoFechar = $state<HTMLButtonElement>();
  let titulo = $state<HTMLHeadingElement>();
  let moldura = $state<HTMLDivElement>();
  let canvasGl = $state<HTMLCanvasElement>();
  let imgFoto = $state<HTMLImageElement>();

  let passo = $state<Passo>("foto");
  let ocupado = $state<string | null>(null);
  let erro = $state<string | null>(null);
  let erroMedida = $state<"largura" | "profundidade" | null>(null);
  let aviso = $state<string | null>(null);
  let cena = $state.raw<CenaAr | null>(null);

  let foto = $state.raw<FotoEscolhida | null>(null);
  let quadros = $state.raw<{ imagem: ImagemPreparada; url: string }[]>([]);
  let pontos = $state.raw<Ponto2[]>([]);
  let larguraTexto = $state("");
  let profundidadeTexto = $state("");
  let calibracao = $state.raw<CalibracaoFoto | null>(null);
  let pose = $state.raw<PoseMovel>({ xMm: 0, zMm: 0, giroGraus: 0 });
  let composicao = $state.raw<Composicao | null>(null);
  let salvando = $state(false);
  const podeCompart = podeCompartilhar(untrack(() => compartilhar));

  // URLs blob: criadas aqui. Lista simples (sem $state), como no VerNoEspaco: a limpeza ao destruir enxerga o valor certo.
  let urlsCriadas: string[] = [];
  function criarUrl(bytes: Uint8Array): string {
    const u = URL.createObjectURL(new Blob([bytes.slice()], { type: "image/jpeg" }));
    urlsCriadas.push(u);
    return u;
  }
  function revogar(u: string) {
    URL.revokeObjectURL(u);
    urlsCriadas = urlsCriadas.filter((x) => x !== u);
  }
  function revogarTodas() {
    for (const u of urlsCriadas) URL.revokeObjectURL(u);
    urlsCriadas = [];
  }

  function fechar() {
    revogarTodas();
    if (dialogo?.open) dialogo.close();   // devolve o foco a quem abriu
    aoFechar();
  }

  // O desenho (three.js) começa a baixar quando o diálogo abre: ele já foi pedido pelo clique. Quando o usuário chega ao
  // passo 4, normalmente já está pronto.
  let promessaComposicao: Promise<{ criarComposicao: CriarComposicao }> | null = null;
  const carregarDesenho = () => (promessaComposicao ??= carregarComposicao());

  onMount(() => {
    dialogo?.showModal();
    botaoFechar?.focus();
    try {
      const r = cenaAr({ modulos, cor }, moduloId === undefined ? {} : { moduloId });
      if (r.ok) { cena = r.cena; carregarDesenho().catch(() => { promessaComposicao = null; }); }
      else erro = r.erro === "AR_PROJETO_VAZIO" ? MENSAGEM_PROJETO_VAZIO : r.mensagem;
    } catch { erro = MENSAGEM_FALHA_GERAR; }
    return () => {
      revogarTodas();
      if (dialogo?.open) dialogo.close();
    };
  });

  async function irPara(p: Passo) {
    passo = p;
    await tick();
    titulo?.focus();
  }

  // ---------- 1. foto ou vídeo ----------

  let seqId = 0;
  const novoId = () => `q${++seqId}`;
  const opcoes = { ladoMax: LADO_MAX_FOTO, base64Max: BASE64_MAX_FOTO, finalidade: FINALIDADE_PREPARO };

  function usarImagem(img: ImagemPreparada, url: string) {
    foto = { url, largura: img.largura, altura: img.altura, rotulo: img.rotulo };
    pontos = [];
    calibracao = null;
    aviso = null;
    erroMedida = null;
  }

  async function escolherArquivo(e: Event & { currentTarget: HTMLInputElement }) {
    const entrada = e.currentTarget;
    const arquivo = entrada.files?.[0];
    entrada.value = "";   // permite escolher o mesmo arquivo de novo
    if (!arquivo || !cena) return;
    erro = null;
    const video = ehArquivoVideo(arquivo);
    ocupado = video ? "Extraindo quadros do vídeo…" : "Preparando a foto…";
    try {
      if (video) {
        const r = await extrairQuadros(arquivo, navegadorVideo, QUADROS_MAX, novoId, opcoes);
        if (!r.ok) { erro = r.mensagem; return; }
        quadros = r.imagens.map((imagem) => ({ imagem, url: criarUrl(base64ParaBytes(imagem.dados)) }));
        await irPara("quadros");
      } else {
        const r = await prepararFoto(arquivo, navegadorFotos, novoId(), "Foto", opcoes);
        if (!r.ok) { erro = r.mensagem; return; }
        usarImagem(r.imagem, criarUrl(base64ParaBytes(r.imagem.dados)));
        await irPara("marcar");
      }
    } catch {
      erro = "Não foi possível abrir o arquivo. Tente outra foto.";
    } finally { ocupado = null; }
  }

  async function escolherQuadro(q: { imagem: ImagemPreparada; url: string }) {
    for (const outro of quadros) if (outro !== q) revogar(outro.url);
    quadros = [];
    usarImagem(q.imagem, q.url);
    await irPara("marcar");
  }

  async function trocarFoto() {
    if (foto) revogar(foto.url);
    for (const q of quadros) revogar(q.url);
    foto = null;
    quadros = [];
    pontos = [];
    calibracao = null;
    erro = null;
    await irPara("foto");
  }

  // ---------- 3. marcação dos cantos ----------

  interface Lupa { x: number; y: number; fundoX: number; fundoY: number; fundoL: number; fundoA: number }
  const ZOOM_LUPA = 3;
  const LADO_LUPA = 104;
  let arrastando = $state<{ indice: number; desvio: [number, number] } | null>(null);
  let lupa = $state<Lupa | null>(null);

  const pixelDoEvento = (e: PointerEvent): Ponto2 | null => {
    if (!moldura || !foto) return null;
    return paraPixelsDaFoto({ x: e.clientX, y: e.clientY }, moldura.getBoundingClientRect(), foto);
  };

  function atualizarLupa(p: Ponto2) {
    if (!moldura || !foto) return;
    const r = moldura.getBoundingClientRect();
    const x = (p[0] / foto.largura) * r.width;
    const y = (p[1] / foto.altura) * r.height;
    // A lupa fica acima do dedo; perto do topo, abaixo dele.
    const acima = y > LADO_LUPA + 56;
    lupa = {
      x: Math.min(r.width - LADO_LUPA / 2, Math.max(LADO_LUPA / 2, x)),
      y: acima ? y - LADO_LUPA / 2 - 44 : y + LADO_LUPA / 2 + 44,
      fundoX: -(x * ZOOM_LUPA - LADO_LUPA / 2), fundoY: -(y * ZOOM_LUPA - LADO_LUPA / 2),
      fundoL: r.width * ZOOM_LUPA, fundoA: r.height * ZOOM_LUPA,
    };
  }

  function aoPressionarFoto(e: PointerEvent) {
    if (passo !== "marcar" || !foto || e.button > 0) return;
    const p = pixelDoEvento(e);
    if (!p) return;
    erro = null;
    const alvo = (e.target as HTMLElement).closest<HTMLElement>("[data-canto]");
    if (alvo) {
      // Pegou um canto já marcado: ele acompanha o dedo sem pular para o centro dele.
      const i = Number(alvo.dataset["canto"]);
      const atual = pontos[i];
      if (!atual) return;
      arrastando = { indice: i, desvio: [atual[0] - p[0], atual[1] - p[1]] };
    } else {
      const r = marcarCanto(pontos, p, foto);
      pontos = r.pontos;
      arrastando = { indice: r.indice, desvio: [0, 0] };
    }
    moldura?.setPointerCapture(e.pointerId);
    const a = arrastando;
    if (a && pontos[a.indice]) atualizarLupa(pontos[a.indice]!);
    e.preventDefault();
  }

  function aoMoverFoto(e: PointerEvent) {
    if (!arrastando || !foto) return;
    const p = pixelDoEvento(e);
    if (!p) return;
    pontos = moverPonto(pontos, arrastando.indice, [p[0] + arrastando.desvio[0], p[1] + arrastando.desvio[1]], foto);
    const atual = pontos[arrastando.indice];
    if (atual) atualizarLupa(atual);
  }

  function aoSoltarFoto(e: PointerEvent) {
    if (!arrastando) return;
    if (moldura?.hasPointerCapture(e.pointerId)) moldura.releasePointerCapture(e.pointerId);
    arrastando = null;
    lupa = null;
  }

  /** Teclado: setas movem o canto focado em 1 px (Shift: 10 px); Delete tira o último canto. */
  function aoTeclarCanto(e: KeyboardEvent, i: number) {
    if (!foto) return;
    const salto = e.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = { ArrowLeft: [-salto, 0], ArrowRight: [salto, 0], ArrowUp: [0, -salto], ArrowDown: [0, salto] };
    const v = d[e.key];
    const atual = pontos[i];
    if (!v || !atual) return;
    e.preventDefault();
    pontos = moverPonto(pontos, i, [atual[0] + v[0], atual[1] + v[1]], foto);
  }

  const pct = (valor: number, total: number) => `${(valor / total) * 100}%`;

  async function calcular() {
    if (!foto) return;
    erro = null;
    erroMedida = null;
    const r = calcularMarcacao(foto, pontos, larguraTexto, profundidadeTexto);
    if (!r.ok) { erro = r.mensagem; erroMedida = r.campo ?? null; return; }
    calibracao = r.calibracao;
    aviso = r.aviso;
    pose = poseInicial(r.calibracao);
    await irPara("compor");
  }

  async function refazer() {
    calibracao = null;
    composicao = null;
    aviso = null;
    erro = null;
    await irPara("marcar");
  }

  // ---------- 4. composição ----------

  let erroDesenho = $state<string | null>(null);

  $effect(() => {
    const el = canvasGl;
    const cal = calibracao;
    const c = cena;
    const f = foto;
    if (!el || !cal || !c || !f || passo !== "compor") return;
    let vivo = true;
    let criada: Composicao | null = null;
    erroDesenho = null;
    carregarDesenho().then(
      ({ criarComposicao }) => {
        if (!vivo) return;
        try {
          criada = criarComposicao(el, { cena: c, camera: cameraParaThree(cal.camera, f), largura: f.largura, altura: f.altura });
          criada.definirPose(untrack(() => pose));
          composicao = criada;
        } catch { erroDesenho = MENSAGEM_SEM_WEBGL; }
      },
      () => { promessaComposicao = null; if (vivo) erroDesenho = MENSAGEM_FALHA_CARREGAR; },
    );
    return () => {
      vivo = false;
      criada?.destruir();
      if (composicao === criada) composicao = null;
    };
  });

  $effect(() => { composicao?.definirPose(pose); });

  const mudarPose = (nova: PoseMovel) => { pose = calibracao ? limitarPose(nova, poseInicial(calibracao)) : nova; };

  let arraste: { inicio: Ponto2; pose: PoseMovel } | null = null;

  function aoPressionarMovel(e: PointerEvent) {
    if (!calibracao || !foto || e.button > 0) return;
    const p = pixelDoEvento(e);
    const chao = p && toqueParaChao(calibracao.camera, p);
    if (!chao) return;   // acima do horizonte: não há chão ali
    arraste = { inicio: chao, pose };
    canvasGl?.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function aoMoverMovel(e: PointerEvent) {
    if (!arraste || !calibracao) return;
    const p = pixelDoEvento(e);
    const chao = p && toqueParaChao(calibracao.camera, p);
    if (!chao) return;
    mudarPose(moverPorArrasto(arraste.pose, arraste.inicio, chao));
  }
  function aoSoltarMovel(e: PointerEvent) {
    if (!arraste) return;
    if (canvasGl?.hasPointerCapture(e.pointerId)) canvasGl.releasePointerCapture(e.pointerId);
    arraste = null;
  }
  function aoTeclarMovel(e: KeyboardEvent) {
    if (!calibracao) return;
    const salto = e.shiftKey ? 40 : 10;
    const d: Record<string, [number, number]> = { ArrowLeft: [-salto, 0], ArrowRight: [salto, 0], ArrowUp: [0, -salto], ArrowDown: [0, salto] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    const nova = deslocarNaTela(calibracao.camera, pose, v[0], v[1]);
    if (nova) mudarPose(nova);
  }

  // ---------- 5. imagem final ----------

  async function gerarImagem(): Promise<Blob | null> {
    if (!composicao || !imgFoto) return null;
    return composicao.gerarPng(imgFoto, linhasDoCanto(nomeMarcenaria, medidasEstimadas));
  }

  async function salvar() {
    if (salvando) return;
    salvando = true;
    erro = null;
    try {
      const png = await gerarImagem();
      if (!png) erro = MENSAGEM_FALHA_IMAGEM;
      else baixarArquivo(png);
    } catch { erro = MENSAGEM_FALHA_IMAGEM; }
    finally { salvando = false; }
  }

  async function compartilharImagemFinal() {
    if (salvando) return;
    salvando = true;
    erro = null;
    try {
      const png = await gerarImagem();
      if (!png) { erro = MENSAGEM_FALHA_IMAGEM; return; }
      const r = await compartilharImagem(png, compartilhar);
      if (r === "falhou" || r === "indisponivel") erro = MENSAGEM_FALHA_COMPARTILHAR;
    } catch { erro = MENSAGEM_FALHA_IMAGEM; }
    finally { salvando = false; }
  }

  const escopo = $derived(moduloId === undefined ? "Projeto inteiro" : "Só o módulo escolhido");
  const medidasPreenchidas = $derived(larguraTexto.trim() !== "" && profundidadeTexto.trim() !== "");
  const caixa = $derived(foto ? `${foto.largura} / ${foto.altura}` : "4 / 3");
</script>

<dialog
  bind:this={dialogo}
  class="mnf"
  aria-labelledby="mnf-titulo"
  aria-describedby="mnf-descricao"
  data-testid="dialogo-movel-na-foto"
  oncancel={(e) => { e.preventDefault(); fechar(); }}
>
  <header class="mnf-cab">
    <div>
      <h2 id="mnf-titulo">{ROTULO_MOVEL_NA_FOTO}</h2>
      <p id="mnf-descricao">{escopo}. A foto fica só neste aparelho: nada é enviado.</p>
    </div>
    <button type="button" class="btn" bind:this={botaoFechar} onclick={fechar}>Fechar</button>
  </header>

  {#if medidasEstimadas}
    <p class="mnf-aviso" role="note" data-testid="aviso-medidas-estimadas-foto">{AVISO_MEDIDAS_ESTIMADAS_AR}</p>
  {/if}
  {#if erro}
    <p class="mnf-aviso erro" role="alert" data-testid="erro-movel-na-foto">{erro}</p>
  {/if}

  <div class="mnf-corpo">
    {#if passo === "foto"}
      <section class="mnf-passo" aria-labelledby="mnf-passo-foto">
        <h3 id="mnf-passo-foto" tabindex="-1" bind:this={titulo}>1. Escolha a foto</h3>
        <p>Escolha uma foto do ambiente em que o chão apareça, ou um vídeo curto (até 60 segundos) para escolher um quadro dele.</p>
        <label class="mnf-campo">
          <span>Foto ou vídeo do ambiente</span>
          <input type="file" accept="image/*,video/*" data-testid="entrada-foto-movel" disabled={!cena || ocupado !== null} onchange={escolherArquivo} />
        </label>
        {#if ocupado}<p role="status" class="mnf-ocupado">{ocupado}</p>{/if}
      </section>
    {:else if passo === "quadros"}
      <section class="mnf-passo" aria-labelledby="mnf-passo-quadros">
        <h3 id="mnf-passo-quadros" tabindex="-1" bind:this={titulo}>1. Escolha um quadro do vídeo</h3>
        <p>Escolha o quadro em que o chão aparece melhor.</p>
        <ul class="mnf-quadros">
          {#each quadros as q (q.imagem.id)}
            <li>
              <button type="button" class="mnf-quadro" onclick={() => escolherQuadro(q)}>
                <img src={q.url} alt="" />
                <span>{q.imagem.rotulo}</span>
              </button>
            </li>
          {/each}
        </ul>
        <button type="button" class="btn" onclick={trocarFoto}>Escolher outro arquivo</button>
      </section>
    {:else if foto && passo === "marcar"}
      <section class="mnf-passo mnf-passo-foto" aria-labelledby="mnf-passo-marcar">
        <h3 id="mnf-passo-marcar" tabindex="-1" bind:this={titulo}>2. Marque os 4 cantos no chão</h3>
        <p class="mnf-instrucao">{INSTRUCAO_MARCACAO}</p>
        <div class="mnf-estagio">
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="mnf-moldura marcando"
            bind:this={moldura}
            data-testid="foto-marcacao"
            style:aspect-ratio={caixa}
            style:--ar={foto.largura / foto.altura}
            style:--alvo="{ALVO_TOQUE_PX}px"
            onpointerdown={aoPressionarFoto}
            onpointermove={aoMoverFoto}
            onpointerup={aoSoltarFoto}
            onpointercancel={aoSoltarFoto}
          >
            <img src={foto.url} alt="Foto escolhida. Toque nela para marcar os cantos do retângulo no chão." draggable="false" />
            <svg class="mnf-linhas" viewBox="0 0 {foto.largura} {foto.altura}" preserveAspectRatio="none" aria-hidden="true">
              {#if pontos.length > 1}
                <polyline points={pontos.map((p) => p.join(",")).join(" ") + (pontos.length === CANTOS ? ` ${pontos[0]!.join(",")}` : "")} />
              {/if}
            </svg>
            {#each pontos as p, i (i)}
              <button
                type="button"
                class="mnf-canto"
                data-canto={i}
                style:left={pct(p[0], foto.largura)}
                style:top={pct(p[1], foto.altura)}
                aria-label="Canto {i + 1}. Arraste ou use as setas para ajustar."
                onkeydown={(e) => aoTeclarCanto(e, i)}
              >{i + 1}</button>
            {/each}
            {#if lupa}
              <div
                class="mnf-lupa"
                aria-hidden="true"
                style:left="{lupa.x}px"
                style:top="{lupa.y}px"
                style:width="{LADO_LUPA}px"
                style:height="{LADO_LUPA}px"
                style:background-image="url({foto.url})"
                style:background-size="{lupa.fundoL}px {lupa.fundoA}px"
                style:background-position="{lupa.fundoX}px {lupa.fundoY}px"
              ></div>
            {/if}
          </div>
        </div>
        <p role="status" class="mnf-status">{statusDaMarcacao(pontos.length)}</p>
        <div class="mnf-form">
          <label class="mnf-campo">
            <span>Largura, do canto 1 ao 2 (mm)</span>
            <input type="text" inputmode="numeric" autocomplete="off" bind:value={larguraTexto} aria-invalid={erroMedida === "largura" ? "true" : undefined} placeholder="ex.: 2000" />
          </label>
          <label class="mnf-campo">
            <span>Profundidade, do canto 2 ao 3 (mm)</span>
            <input type="text" inputmode="numeric" autocomplete="off" bind:value={profundidadeTexto} aria-invalid={erroMedida === "profundidade" ? "true" : undefined} placeholder="ex.: 1000" />
          </label>
          <div class="mnf-acoes">
            <button type="button" class="btn acc" onclick={calcular} disabled={pontos.length < CANTOS || !medidasPreenchidas}>Calcular</button>
            <button type="button" class="btn" onclick={() => (pontos = desfazerCanto(pontos))} disabled={!pontos.length}>Desfazer último canto</button>
            <button type="button" class="btn" onclick={() => (pontos = [])} disabled={!pontos.length}>Limpar cantos</button>
            <button type="button" class="btn" onclick={trocarFoto}>Trocar foto</button>
          </div>
        </div>
      </section>
    {:else if foto && passo === "compor"}
      <section class="mnf-passo mnf-passo-foto" aria-labelledby="mnf-passo-compor">
        <h3 id="mnf-passo-compor" tabindex="-1" bind:this={titulo}>3. Posicione o móvel</h3>
        {#if aviso}<p class="mnf-aviso interno" role="status" data-testid="aviso-marcacao-imprecisa">{aviso}</p>{/if}
        {#if erroDesenho}<p class="mnf-aviso erro interno" role="alert">{erroDesenho}</p>{/if}
        <p class="mnf-instrucao">Arraste o móvel pelo chão e gire pelos botões. Com o teclado, use as setas na imagem.</p>
        <div class="mnf-estagio">
          <div class="mnf-moldura" bind:this={moldura} data-testid="foto-composicao" style:aspect-ratio={caixa} style:--ar={foto.largura / foto.altura}>
            <img bind:this={imgFoto} src={foto.url} alt="Foto do ambiente, com o móvel desenhado por cima." draggable="false" />
            <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
            <canvas
              bind:this={canvasGl}
              class="mnf-gl"
              data-testid="canvas-movel-na-foto"
              width={foto.largura}
              height={foto.altura}
              tabindex="0"
              aria-label="Móvel sobre a foto. Arraste para movê-lo pelo chão ou use as setas do teclado."
              onpointerdown={aoPressionarMovel}
              onpointermove={aoMoverMovel}
              onpointerup={aoSoltarMovel}
              onpointercancel={aoSoltarMovel}
              onkeydown={aoTeclarMovel}
            ></canvas>
          </div>
        </div>
        <div class="mnf-barra" role="group" aria-label="Girar o móvel">
          <button type="button" class="btn" aria-label="Girar 90 graus para a esquerda" onclick={() => mudarPose(girarPose(pose, 90))}>⟲ 90°</button>
          <button type="button" class="btn" aria-label="Girar 5 graus para a esquerda" onclick={() => mudarPose(girarPose(pose, 5))}>⟲ 5°</button>
          <button type="button" class="btn" aria-label="Girar 5 graus para a direita" onclick={() => mudarPose(girarPose(pose, -5))}>5° ⟳</button>
          <button type="button" class="btn" aria-label="Girar 90 graus para a direita" onclick={() => mudarPose(girarPose(pose, -90))}>90° ⟳</button>
        </div>
        <div class="mnf-acoes">
          <button type="button" class="btn acc" onclick={salvar} disabled={!composicao || salvando}>Salvar imagem</button>
          {#if podeCompart}
            <button type="button" class="btn" onclick={compartilharImagemFinal} disabled={!composicao || salvando}>Compartilhar</button>
          {/if}
          <button type="button" class="btn" onclick={refazer}>Refazer marcação</button>
        </div>
        <p class="mnf-nota">A imagem sai como {NOME_ARQUIVO_IMAGEM}, com a frase da simulação no canto.</p>
      </section>
    {/if}
  </div>
</dialog>

<style>
  dialog.mnf { position: fixed; inset: var(--topo-legal, 0px) 0 0; width: 100vw; max-width: none; height: calc(100dvh - var(--topo-legal, 0px)); max-height: none; margin: 0; padding: 0; border: 0;
    background: var(--bg); color: var(--ink); }
  dialog.mnf[open] { display: flex; flex-direction: column; }
  dialog.mnf::backdrop { background: rgba(0, 0, 0, .6); }
  .mnf-cab { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; background: var(--surface); border-bottom: 1px solid var(--line); }
  .mnf-cab h2 { margin: 0; font-size: 18px; }
  .mnf-cab p { margin: 2px 0 0; font-size: 13px; color: var(--muted); }
  .mnf-aviso { margin: 0; padding: 8px 14px; font-size: 14px; background: var(--surface); border-bottom: 1px solid var(--line); border-left: 5px solid var(--pencil); }
  .mnf-aviso.interno { border: 0; border-left: 5px solid var(--pencil); margin: 0 0 8px; }
  .mnf-aviso.erro { border-left-color: var(--danger); color: var(--danger); font-weight: 600; }
  .mnf-corpo { flex: 1; min-height: 0; overflow: auto; padding: 12px 14px; display: flex; flex-direction: column; }
  .mnf-passo { display: flex; flex-direction: column; gap: 10px; max-width: 980px; width: 100%; margin: 0 auto; }
  .mnf-passo-foto { flex: 1; min-height: 0; }
  .mnf-passo h3 { margin: 0; font-size: 17px; }
  .mnf-passo h3:focus { outline: none; }
  .mnf-passo p { margin: 0; font-size: 14px; }
  .mnf-instrucao { color: var(--muted); }
  .mnf-ocupado { color: var(--muted); }
  .mnf-status { font-weight: 600; }
  .mnf-nota { font-size: 12px; color: var(--muted); }
  .mnf-campo { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; }
  .mnf-campo input[type="text"] { min-height: 44px; padding: 8px 10px; font-size: 16px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink); }
  .mnf-campo input[aria-invalid="true"] { border-color: var(--danger); }
  .mnf-campo input[type="file"] { font-size: 15px; font-weight: 400; }
  .mnf-form { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: end; }
  .mnf-form .mnf-acoes { grid-column: 1 / -1; }
  .mnf-acoes, .mnf-barra { display: flex; flex-wrap: wrap; gap: 8px; }
  .mnf-acoes :global(.btn), .mnf-barra :global(.btn) { min-height: 44px; }

  /* A foto cabe inteira no espaço que sobra, mantendo a proporção: largura limitada pela altura disponível. */
  .mnf-estagio { display: flex; justify-content: center; background: var(--stage); border-radius: 6px; padding: 6px; }
  .mnf-moldura { position: relative; width: min(100%, calc((100dvh - 330px) * var(--ar))); min-width: 160px; touch-action: none; user-select: none; -webkit-user-select: none; }
  .mnf-moldura img { display: block; width: 100%; height: auto; pointer-events: none; }
  .mnf-moldura.marcando { cursor: crosshair; }
  .mnf-linhas { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
  .mnf-linhas polyline { fill: rgba(255, 200, 0, .18); stroke: #ffd60a; stroke-width: 3; vector-effect: non-scaling-stroke; }
  .mnf-canto { position: absolute; width: var(--alvo, 44px); height: var(--alvo, 44px); transform: translate(-50%, -50%); border-radius: 50%; padding: 0;
    border: 3px solid #ffd60a; background: rgba(0, 0, 0, .55); color: #fff; font-weight: 700; font-size: 16px; cursor: grab; touch-action: none; }
  .mnf-canto:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
  .mnf-lupa { position: absolute; transform: translate(-50%, -50%); border-radius: 50%; border: 3px solid #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, .5);
    background-repeat: no-repeat; pointer-events: none; z-index: 3; }
  .mnf-lupa::after { content: ""; position: absolute; left: 50%; top: 50%; width: 14px; height: 14px; transform: translate(-50%, -50%);
    background: linear-gradient(#ffd60a, #ffd60a) center / 2px 100% no-repeat, linear-gradient(#ffd60a, #ffd60a) center / 100% 2px no-repeat; }
  .mnf-gl { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; }
  .mnf-gl:focus-visible { outline: 3px solid var(--pencil); outline-offset: -3px; }

  .mnf-quadros { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
  .mnf-quadro { display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 6px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--ink); cursor: pointer; font-size: 13px; }
  .mnf-quadro img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 4px; }
  @media (max-width: 640px) { .mnf-form { grid-template-columns: 1fr; } }
</style>

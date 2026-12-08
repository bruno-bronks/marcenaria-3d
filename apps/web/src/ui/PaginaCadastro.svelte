<script lang="ts">
  // Página pública de cadastro da marcenaria (F3.4c, ADR-0020 itens 9–10, SPEC-007 R18–R21).
  // Sem senha: o provedor de identidade manda o convite por e-mail. Antirrobô: Cloudflare Turnstile + campo-isca `site`.
  import { onMount, tick } from "svelte";
  import { criarServicoSessao } from "../lib/sessao";
  import {
    enviarCadastro, LIMITES, montarCorpo, ORDEM_CAMPOS, validarCadastro,
    type CampoCadastro, type ErrosCampos, type ResultadoCadastro,
  } from "../lib/cadastro";
  import { carregarTurnstile, criarWidget, type CarregarTurnstile, type Widget } from "../lib/turnstile";

  let { enviar = enviarCadastro, carregarWidget = carregarTurnstile, entrar = () => criarServicoSessao().entrar("/") }: {
    enviar?: typeof enviarCadastro;
    /** Injetável nos testes (o script real vem da Cloudflare). */
    carregarWidget?: CarregarTurnstile;
    entrar?: () => void;
  } = $props();

  let empresa = $state("");
  let nome = $state("");
  let email = $state("");
  let aceito = $state(false);
  let site = $state("");                       // campo-isca
  let token = $state<string | null>(null);
  let erros = $state<ErrosCampos>({});
  let tentou = $state(false);
  let enviando = $state(false);
  let erroGeral = $state<string | null>(null);
  let aceitoMensagem = $state<string | null>(null);
  let falhaWidget = $state<string | null>(null);

  let alvoWidget = $state<HTMLElement>();
  let tituloSucesso = $state<HTMLElement>();
  const campos = $state<Partial<Record<CampoCadastro, HTMLElement>>>({});
  let widget: Widget | null = null;

  const dados = () => ({ empresa, nome, email, aceito, token });
  const descrito = (c: CampoCadastro, dica = false) => [dica ? `cd-${c}-dica` : "", erros[c] ? `cd-${c}-erro` : ""].filter(Boolean).join(" ") || undefined;

  async function montarWidget() {
    falhaWidget = null;
    try {
      const ts = await carregarWidget();
      if (!alvoWidget) return;
      widget?.remover();
      widget = criarWidget(ts, alvoWidget, {
        token: (t) => { token = t; if (t) revalidar("turnstile"); },
        erro: () => { falhaWidget = "A verificação antirrobô não funcionou. Tente de novo."; },
      });
    } catch {
      falhaWidget = "Não foi possível carregar a verificação antirrobô. Verifique sua conexão e se algum bloqueador de conteúdo está ativo.";
    }
  }

  onMount(() => {
    document.title = "Criar conta da marcenaria — Esquadro 3D";
    void montarWidget();
    return () => widget?.remover();
  });

  /** Depois da primeira tentativa, cada campo é revalidado ao mudar (o erro some assim que o valor presta). */
  function revalidar(c: CampoCadastro) {
    if (!tentou) return;
    const novo = validarCadastro(dados())[c];
    if (novo) erros[c] = novo; else delete erros[c];
  }

  async function focarPrimeiroErro() {
    await tick();
    const primeiro = ORDEM_CAMPOS.find((c) => erros[c]);
    if (primeiro) campos[primeiro]?.focus();
  }

  function reiniciarVerificacao() { token = null; if (widget) widget.reiniciar(); else void montarWidget(); }

  async function submeter(e: SubmitEvent) {
    e.preventDefault();
    if (enviando) return;
    tentou = true;
    erroGeral = null;
    erros = validarCadastro(dados());
    if (Object.keys(erros).length) { await focarPrimeiroErro(); return; }

    enviando = true;
    let r: ResultadoCadastro;
    try { r = await enviar(montarCorpo(dados(), site)); } finally { enviando = false; }

    if (r.tipo === "aceito") {
      widget?.remover();
      widget = null;
      aceitoMensagem = r.mensagem;
      await tick();
      tituloSucesso?.focus();
      return;
    }
    // O token do Turnstile vale para uma única verificação: depois de qualquer recusa, pede-se outro.
    reiniciarVerificacao();
    if (r.tipo === "invalido" && Object.keys(r.campos).length) {
      erros = r.campos;
      erroGeral = r.mensagem;
      await focarPrimeiroErro();
    } else {
      erroGeral = r.mensagem;
    }
  }
</script>

<div class="cd">
  <header class="cd-topo">
    <a class="cd-marca" href="/" aria-label="Esquadro 3D — abrir o editor">
      <svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3 3h6v14h14v6H3z" fill="var(--pencil)"/><path d="M3 3h6v14h14v6H3z" fill="none" stroke="var(--ink)" stroke-width="1.4"/><path d="M5 7h2M5 10h2M5 13h2M12 19v2M15 19v2M18 19v2" stroke="var(--ink)" stroke-width="1.2"/></svg>
      Esquadro
    </a>
    <p class="cd-ja"><span class="cd-ja-texto">Já tem conta?</span> <button class="btn" type="button" onclick={() => entrar()}>Entrar</button></p>
  </header>

  <main class="cd-main">
    {#if aceitoMensagem !== null}
      <section class="cd-cartao" aria-labelledby="cd-sucesso">
        <h1 id="cd-sucesso" tabindex="-1" bind:this={tituloSucesso}>Confira o seu e-mail</h1>
        <p class="cd-ok" role="status">{aceitoMensagem}</p>
        <ol class="cd-passos">
          <li>Abra a mensagem e siga o link para criar a sua senha.</li>
          <li>Entre no Esquadro com o seu e-mail e a senha nova.</li>
        </ol>
        <p>Não chegou em alguns minutos? <span>Verifique também a caixa de spam.</span></p>
        <p class="cd-acoes"><a class="btn pri" href="/">Abrir o editor</a> <a class="btn" href="/cadastro">Corrigir os dados</a></p>
      </section>
    {:else}
      <section class="cd-cartao" aria-labelledby="cd-titulo">
        <h1 id="cd-titulo">Criar conta da marcenaria</h1>
        <p class="cd-lead"><span>Você vai receber um e-mail para confirmar o endereço e criar sua senha.</span> <span>O teste dura 7 dias.</span></p>

        <form novalidate onsubmit={submeter} aria-busy={enviando}>
          <div class="cd-campo">
            <label for="cd-empresa">Nome da marcenaria</label>
            <input id="cd-empresa" name="empresa" bind:this={campos.empresa} bind:value={empresa} oninput={() => revalidar("empresa")}
              autocomplete="organization" enterkeyhint="next" maxlength={LIMITES.empresa.max} required aria-required="true"
              aria-invalid={erros.empresa ? "true" : undefined} aria-describedby={descrito("empresa")} disabled={enviando} />
            {#if erros.empresa}<p class="cd-erro" id="cd-empresa-erro">{erros.empresa}</p>{/if}
          </div>

          <div class="cd-campo">
            <label for="cd-nome">Seu nome</label>
            <input id="cd-nome" name="nome" bind:this={campos.nome} bind:value={nome} oninput={() => revalidar("nome")}
              autocomplete="name" enterkeyhint="next" maxlength={LIMITES.nome.max} required aria-required="true"
              aria-invalid={erros.nome ? "true" : undefined} aria-describedby={descrito("nome")} disabled={enviando} />
            {#if erros.nome}<p class="cd-erro" id="cd-nome-erro">{erros.nome}</p>{/if}
          </div>

          <div class="cd-campo">
            <label for="cd-email">E-mail</label>
            <input id="cd-email" name="email" type="email" inputmode="email" bind:this={campos.email} bind:value={email} oninput={() => revalidar("email")}
              autocomplete="email" autocapitalize="none" spellcheck="false" maxlength={LIMITES.email.max} required aria-required="true"
              aria-invalid={erros.email ? "true" : undefined} aria-describedby={descrito("email", true)} disabled={enviando} />
            <p class="cd-dica" id="cd-email-dica">Enviaremos o convite para este endereço.</p>
            {#if erros.email}<p class="cd-erro" id="cd-email-erro">{erros.email}</p>{/if}
          </div>

          <!-- Campo-isca: fora da tela e fora da navegação por teclado e por leitor de tela. Pessoas não o veem; robôs costumam preenchê-lo. -->
          <div class="cd-isca" aria-hidden="true">
            <label for="cd-site">Não preencha este campo</label>
            <input id="cd-site" name="site" type="text" tabindex="-1" autocomplete="off" bind:value={site} />
          </div>

          <div class="cd-campo cd-aceite">
            <input id="cd-aceite" name="aceite" type="checkbox" bind:this={campos.aceite} bind:checked={aceito} onchange={() => revalidar("aceite")}
              required aria-required="true" aria-invalid={erros.aceite ? "true" : undefined} aria-describedby={descrito("aceite")} disabled={enviando} />
            <label for="cd-aceite">Li e aceito os
              <a href="/termos" target="_blank" rel="noopener">Termos de Uso<span class="sr"> (abre em nova aba)</span></a> e a
              <a href="/privacidade" target="_blank" rel="noopener">Política de Privacidade<span class="sr"> (abre em nova aba)</span></a></label>
            {#if erros.aceite}<p class="cd-erro cd-largo" id="cd-aceite-erro">{erros.aceite}</p>{/if}
          </div>

          <div class="cd-campo">
            <div class="cd-verificacao" bind:this={campos.turnstile} tabindex="-1" role="group" aria-label="Verificação antirrobô" aria-describedby={descrito("turnstile")}>
              <div bind:this={alvoWidget}></div>
            </div>
            {#if falhaWidget}
              <p class="cd-erro" role="alert">{falhaWidget} <button class="cd-link" type="button" onclick={() => void montarWidget()}>Tentar de novo</button></p>
            {/if}
            {#if erros.turnstile}<p class="cd-erro" id="cd-turnstile-erro">{erros.turnstile}</p>{/if}
          </div>

          {#if erroGeral}<p class="cd-erro cd-geral" role="alert">{erroGeral}</p>{/if}

          <button class="btn pri cd-enviar" type="submit" disabled={enviando}>{enviando ? "Enviando…" : "Criar conta"}</button>
        </form>
        <p class="cd-demo">Só quer conhecer? <a href="/">Experimente sem conta</a></p>
      </section>
    {/if}
  </main>

  <footer class="cd-rodape">
    <a href="/termos">Termos de Uso</a> <a href="/privacidade">Política de Privacidade</a> <a href="/ajuda">Ajuda</a>
  </footer>
</div>

<style>
  .cd { min-height: 100vh; min-height: 100dvh; display: flex; flex-direction: column; background: var(--bg); color: var(--ink); }
  .cd-topo { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 56px; padding: 4px 14px; background: var(--surface); border-bottom: 1px solid var(--line); }
  .cd-marca { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; color: var(--ink); text-decoration: none; font-family: "Barlow Condensed", sans-serif; font-weight: 700; font-size: 22px; letter-spacing: .02em; }
  .cd-marca svg { width: 26px; height: 26px; }
  .cd-ja { margin: 0; display: flex; align-items: center; gap: 10px; }
  .cd-ja-texto { display: none; }
  /* Compacta: o formulário usa a largura toda. Em 320 px sobram os 300 px que a verificação antirrobô pede. */
  .cd-main { flex: 1; width: 100%; max-width: 520px; margin: 0 auto; }
  .cd-cartao { height: 100%; background: var(--surface); padding: 20px 16px 24px; }
  .cd-cartao h1 { font-size: 28px; line-height: 1.1; }
  .cd-cartao h1:focus { outline: none; }
  .cd-cartao h1:focus-visible { outline: 2px solid var(--pencil); outline-offset: 4px; }
  .cd-lead { margin: 8px 0 18px; color: var(--muted); font-size: 16px; }
  .cd-ok { font-size: 17px; font-weight: 600; }
  .cd-passos { margin: 0; padding-left: 1.3em; display: grid; gap: 6px; }
  .cd-acoes { display: flex; flex-wrap: wrap; gap: 10px; margin: 20px 0 0; }
  .cd .btn { min-height: 44px; text-decoration: none; }
  .cd .btn:not(.pri) { color: inherit; }
  form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .cd-campo { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .cd-campo > label { font-weight: 600; }
  .cd-campo input:not([type="checkbox"]) { width: 100%; min-height: 48px; padding: 8px 10px; border: 1px solid var(--muted); border-radius: 6px; background: var(--surface); font-size: 16px; }
  .cd-campo input[aria-invalid="true"] { border-color: var(--danger); border-width: 2px; }
  .cd-campo input:disabled { opacity: .7; }
  .cd-dica { margin: 0; font-size: 14px; color: var(--muted); }
  .cd-erro { margin: 0; color: var(--danger); font-weight: 600; font-size: 14px; }
  .cd-geral { padding: 10px 12px; border: 1px solid var(--danger); border-left-width: 5px; border-radius: 6px; font-size: 15px; }
  .cd-aceite { grid-template-columns: 24px minmax(0, 1fr); align-items: start; column-gap: 12px; }
  .cd-aceite > label { font-weight: 400; line-height: 1.75; }
  .cd-aceite input[type="checkbox"] { width: 24px; height: 24px; margin: 1px 0 0; accent-color: var(--blue); }
  .cd-aceite a, .cd-demo a { color: var(--blue); text-underline-offset: 3px; }
  .cd-largo { grid-column: 1 / -1; }
  .cd-verificacao { min-height: 65px; }
  .cd-verificacao:focus { outline: none; }
  .cd-verificacao:focus-visible { outline: 2px solid var(--pencil); outline-offset: 2px; }
  .cd-link { border: 0; background: none; padding: 0; min-height: 24px; color: var(--blue); text-decoration: underline; cursor: pointer; font-weight: 600; }
  .cd .cd-enviar { justify-content: center; min-height: 48px; font-size: 16px; font-weight: 600; }
  .cd-demo { margin: 18px 0 0; text-align: center; }
  .cd-demo a, .cd-rodape a { display: inline-flex; align-items: center; min-height: 44px; }
  .cd-rodape { display: flex; flex-wrap: wrap; justify-content: center; gap: 0 20px; padding: 8px 14px 20px; color: var(--muted); font-size: 14px; }
  .cd-rodape a { color: var(--ink); text-underline-offset: 3px; }
  /* Fora da tela (não display:none, que alguns robôs ignoram); fora do teclado (tabindex -1) e dos leitores de tela (aria-hidden). */
  .cd-isca { position: absolute; left: -10000px; top: auto; width: 1px; height: 1px; overflow: hidden; }
  @media (max-width: 339.98px) { .cd-cartao { padding-inline: 10px; } }   /* 320 px: os 300 px da verificação */
  @media (min-width: 768px) {
    .cd-main { padding: 28px 14px 32px; }
    .cd-ja-texto { display: inline; }
    .cd-cartao { height: auto; padding: 26px 28px; border: 1px solid var(--line); border-radius: 8px; box-shadow: var(--shadow); }
    .cd-cartao h1 { font-size: 32px; }
  }
</style>

<script lang="ts">
  // Empresa (F3.4, SPEC-007 R24–R26): identidade que sai na proposta e padrão comercial dos projetos novos.
  // Todos os papéis veem; só o dono edita (os outros recebem os campos em modo leitura).
  import { onMount, untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import type { EmpresaSessao } from "../lib/empresa-sessao.svelte";
  import {
    COR_HEX, GRUPOS_CONFIG, LIMITE_LOGO_BYTES, LIMITES_PERFIL, MODOS_COBRANCA, corTemContraste, formatarDocumento,
    podeEditarEmpresa, rascunhoDoPerfil, rotuloContraste, urlLogo, validarConfig, validarLogo, validarPerfil,
    type Empresa,
  } from "../lib/empresa";
  import { navegadorReal, prepararLogo, type Navegador } from "../lib/preparar-logo";

  import PainelLateral from "./PainelLateral.svelte";

  let { conta, empresa, avisar = () => {}, aoFechar, aoAlterar, navegadorLogo = navegadorReal as Navegador }: {
    conta: Conta; empresa: EmpresaSessao; avisar?: (m: string) => void; aoFechar?: () => void;
    /** Há dados digitados e ainda não salvos (o App confirma antes de fechar ou trocar de painel). */
    aoAlterar?: (alterado: boolean) => void;
    /** Testes: substitui o navegador (abrir/desenhar/codificar a imagem). */
    navegadorLogo?: Navegador;
  } = $props();

  type Salvando = "perfil" | "config" | "logo" | null;
  const vazioPerfil = rascunhoDoPerfil({ nome: "", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: null });

  let perfil = $state({ ...vazioPerfil });
  let cfg = $state<Record<string, number | string | null | undefined>>({});
  let errosPerfil = $state<Record<string, string>>({});
  let errosCfg = $state<Record<string, string>>({});
  let erroPerfil = $state<string | null>(null);   // falha sem campo (rede, sessão, 403…)
  let erroCfg = $state<string | null>(null);
  let erroLogo = $state<string | null>(null);
  let erroCarga = $state<string | null>(null);
  let salvando = $state<Salvando>(null);
  let iniciado = false;
  let arquivoEl = $state<HTMLInputElement>();

  const papeis = $derived(conta.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado.papeis ?? [] : []);
  const edita = $derived(podeEditarEmpresa(papeis));
  const atual = $derived(empresa.atual);
  const logo = $derived(atual?.logo ?? null);

  function preencherPerfil(e: Empresa) { perfil = { ...rascunhoDoPerfil(e.perfil) }; errosPerfil = {}; erroPerfil = null; }
  function preencherConfig(e: Empresa) { cfg = { ...e.configComercial }; errosCfg = {}; erroCfg = null; }

  async function carregar() {
    erroCarga = null;
    const r = await empresa.carregar();
    if (!r.ok) erroCarga = r.mensagem;
  }
  onMount(() => { if (!empresa.atual) void carregar(); });
  // Os campos recebem os dados uma vez (quando chegam); depois só o que o próprio usuário salva ou o "Atualizar" os refaz.
  $effect(() => {
    const e = empresa.atual;
    if (e && !iniciado) untrack(() => { iniciado = true; preencherPerfil(e); preencherConfig(e); });
  });
  const mudouPerfil = $derived(!!atual && edita && JSON.stringify(perfil) !== JSON.stringify(rascunhoDoPerfil(atual.perfil)));
  const mudouCfg = $derived.by(() => {
    const salvo = atual?.configComercial as Record<string, unknown> | undefined;
    return !!salvo && edita && Object.keys(cfg).some((k) => (cfg[k] ?? null) !== (salvo[k] ?? null));
  });
  $effect(() => aoAlterar?.(mudouPerfil || mudouCfg));
  async function atualizar() {
    if ((mudouPerfil || mudouCfg) && !confirm("Atualizar descarta o que você mudou e ainda não salvou. Continuar?")) return;
    await carregar();
    const e = empresa.atual;
    if (e && !erroCarga) { preencherPerfil(e); preencherConfig(e); erroLogo = null; avisar("Dados da empresa atualizados."); }
  }

  // ---------- cor ----------
  const corTexto = $derived((perfil.cor ?? "").trim());
  const corValida = $derived(COR_HEX.test(corTexto));
  const corLegivel = $derived(corTemContraste(corTexto));
  const erroCorVivo = $derived(corTexto ? validarPerfil({ nome: "x", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: corTexto }).cor : undefined);
  const erroCor = $derived(errosPerfil.cor ?? erroCorVivo);
  const mensagemCor = $derived(
    erroCor ?? (corValida ? `Contraste com texto branco: ${rotuloContraste(corTexto)} (mínimo 4,5:1).` : "Opcional. Cor de destaque na proposta, em #RRGGBB."),
  );
  const seletorCor = $derived(corValida ? corTexto.toLowerCase() : "#1f4e79");
  const completarHash = () => { if (/^[0-9a-fA-F]{6}$/.test(corTexto)) perfil.cor = `#${corTexto}`; };

  const foco = (id: string) => document.getElementById(id)?.focus();

  // ---------- salvar ----------
  async function salvarPerfil(ev: SubmitEvent) {
    ev.preventDefault();
    if (!edita || salvando) return;
    erroPerfil = null;
    const antes = validarPerfil(perfil);
    errosPerfil = antes;
    if (Object.keys(antes).length) { foco(`emp-${Object.keys(antes)[0]}`); return; }
    salvando = "perfil";
    try {
      const r = await empresa.api.salvarPerfil(perfil);
      if (!r.ok) {
        errosPerfil = r.erros ?? {};
        if (r.campo) foco(`emp-${r.campo}`); else erroPerfil = r.mensagem;
        return;
      }
      empresa.definir(r.empresa);
      preencherPerfil(r.empresa);
      avisar("Perfil da empresa salvo.");
    } finally { salvando = null; }
  }

  async function salvarConfig(ev: SubmitEvent) {
    ev.preventDefault();
    if (!edita || salvando) return;
    erroCfg = null;
    const antes = validarConfig(cfg);
    errosCfg = antes;
    if (Object.keys(antes).length) { foco(`emp-cfg-${Object.keys(antes)[0]}`); return; }
    salvando = "config";
    try {
      const r = await empresa.api.salvarConfig(cfg);
      if (!r.ok) {
        errosCfg = r.erros ?? {};
        if (r.campo) foco(`emp-cfg-${r.campo}`); else erroCfg = r.mensagem;
        return;
      }
      empresa.definir(r.empresa);
      preencherConfig(r.empresa);
      avisar("Padrão comercial salvo. Vale para projetos novos.");
    } finally { salvando = null; }
  }

  async function escolherLogo(ev: Event) {
    const el = ev.currentTarget as HTMLInputElement;
    const arquivo = el.files?.[0];
    el.value = "";
    if (!arquivo || !edita || salvando) return;
    erroLogo = null; salvando = "logo";
    try {
      // Qualquer imagem comum (inclusive SVG) é ajustada aqui para PNG/WebP/JPEG de até 1024 px e 256 KB.
      const p = await prepararLogo(arquivo, navegadorLogo);
      if (!p.ok) { erroLogo = p.mensagem; return; }
      const problema = validarLogo({ type: p.tipo, size: p.arquivo.size });
      if (problema) { erroLogo = problema; return; }
      const r = await empresa.api.enviarLogo(p.arquivo);
      if (!r.ok) { erroLogo = r.mensagem; return; }
      empresa.definir(r.empresa);
      avisar(p.reduzida ? `Logo ajustada para ${p.largura} × ${p.altura} px (${kb(p.arquivo.size)}) e salva.` : "Logo atualizada.");
    } finally { salvando = null; }
  }

  async function removerLogo() {
    if (!edita || salvando || !atual?.logo) return;
    if (!confirm("Remover a logo da empresa? As propostas passam a sair sem logo.")) return;
    erroLogo = null; salvando = "logo";
    try {
      const r = await empresa.api.removerLogo();
      if (!r.ok) { erroLogo = r.mensagem; return; }
      empresa.definir({ ...atual, logo: null });
      avisar("Logo removida.");
    } finally { salvando = null; }
  }

  const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const CAMPOS_PERFIL = [
    { id: "nome", rotulo: "Nome da empresa", dica: "Aparece na proposta.", obrigatorio: true, max: LIMITES_PERFIL.nome },
    { id: "razaoSocial", rotulo: "Razão social", max: LIMITES_PERFIL.razaoSocial },
    { id: "telefone", rotulo: "Telefone", tipo: "tel", max: LIMITES_PERFIL.telefone },
    { id: "email", rotulo: "E-mail comercial", tipo: "email", max: LIMITES_PERFIL.email },
    { id: "endereco", rotulo: "Endereço", max: LIMITES_PERFIL.endereco, largo: true },
  ] as const;
</script>

<PainelLateral id="empresa" titulo="Dados da empresa" {atualizar} atualizando={empresa.carregando} podeAtualizar={!salvando} {aoFechar}>
    {#if !atual}
      {#if erroCarga}
        <div class="falha"><p class="msg erro" role="alert">{erroCarga}</p>
        <button class="btn" type="button" onclick={carregar}>Tentar de novo</button></div>
      {:else}
        <p class="hint" role="status">Carregando os dados da empresa…</p>
      {/if}
    {:else}
      {#if !edita}<p class="hint">Você pode consultar os dados da empresa. Só o dono altera.</p>{/if}
      {#if erroCarga}<p class="msg erro" role="alert">{erroCarga}</p>{/if}

      <form class="bloco" aria-labelledby="emp-id-tit" novalidate onsubmit={salvarPerfil}>
        <h3 class="sub" id="emp-id-tit">Identidade</h3>
        <p class="hint">Aparece na proposta e na página que o cliente abre.</p>
        <div class="grade">
          {#each CAMPOS_PERFIL as c (c.id)}
            {@const erro = errosPerfil[c.id]}
            <div class="campo" class:largo={"largo" in c}>
              <label class="lab" for="emp-{c.id}">{"obrigatorio" in c ? `${c.rotulo} (obrigatório)` : c.rotulo}</label>
              <input
                id="emp-{c.id}" class="inp" type={"tipo" in c ? c.tipo : "text"} value={perfil[c.id]} oninput={(e) => { perfil[c.id] = e.currentTarget.value; }} maxlength={c.max} readonly={!edita}
                aria-required={"obrigatorio" in c ? "true" : undefined} aria-invalid={erro ? "true" : undefined}
                aria-describedby={erro ? `emp-${c.id}-erro` : "dica" in c ? `emp-${c.id}-dica` : undefined}
              />
              {#if "dica" in c && !erro}<p class="hint" id="emp-{c.id}-dica">{c.dica}</p>{/if}
              {#if erro}<p class="erro-campo" id="emp-{c.id}-erro" role="alert">{erro}</p>{/if}
            </div>
          {/each}

          <div class="campo">
            <label class="lab" for="emp-documento">CPF ou CNPJ</label>
            <input
              id="emp-documento" class="inp" inputmode="numeric" placeholder="00.000.000/0000-00" maxlength="18" readonly={!edita}
              value={perfil.documento}
              oninput={(e) => { const f = formatarDocumento(e.currentTarget.value); perfil.documento = f; e.currentTarget.value = f; }}
              aria-invalid={errosPerfil.documento ? "true" : undefined}
              aria-describedby={errosPerfil.documento ? "emp-documento-erro" : "emp-documento-dica"}
            />
            {#if errosPerfil.documento}<p class="erro-campo" id="emp-documento-erro" role="alert">{errosPerfil.documento}</p>
            {:else}<p class="hint" id="emp-documento-dica">Opcional. Pode digitar com ou sem pontos e traço.</p>{/if}
          </div>

          <div class="campo">
            <label class="lab" for="emp-cor">Cor principal</label>
            <div class="cor">
              <input
                type="color" class="seletor" value={seletorCor} disabled={!edita} aria-label="Escolher a cor principal no seletor"
                oninput={(e) => { perfil.cor = e.currentTarget.value; }}
              />
              <input
                id="emp-cor" class="inp hex" bind:value={perfil.cor} maxlength="7" spellcheck="false" autocomplete="off" placeholder="#1F4E79" readonly={!edita}
                onchange={completarHash} aria-invalid={erroCor ? "true" : undefined} aria-describedby="emp-cor-msg"
              />
              <span class="amostra" style:--emp-amostra={corValida ? corTexto : null} aria-hidden="true">{#if corLegivel}Aa{/if}</span>
              {#if edita && perfil.cor}<button class="btn sm ghost" type="button" onclick={() => { perfil.cor = ""; }}>Limpar cor</button>{/if}
            </div>
            <p id="emp-cor-msg" class={erroCor ? "erro-campo" : "hint"} aria-live="polite">{mensagemCor}</p>
          </div>
        </div>

        <div class="logo" role="group" aria-labelledby="emp-logo-tit">
          <span class="lab" id="emp-logo-tit">Logo</span>
          <div class="logo-linha">
            {#if logo}
              <img class="logo-prev" src={urlLogo(logo)} alt="Logo atual da empresa" width={logo.largura} height={logo.altura} />
              <small class="meta">{logo.tipo.replace("image/", "").toUpperCase()} · {logo.largura}×{logo.altura} px · {kb(logo.bytes)}</small>
            {:else}
              <p class="hint">Nenhuma logo enviada.</p>
            {/if}
          </div>
          {#if edita}
            <div class="acoes">
              <button class="btn sm" id="emp-logo" type="button" disabled={salvando === "logo"} aria-describedby="emp-logo-dica" onclick={() => arquivoEl?.click()}>
                {salvando === "logo" ? "Preparando e enviando…" : logo ? "Trocar logo" : "Enviar logo"}
              </button>
              {#if logo}<button class="btn sm danger" type="button" disabled={salvando === "logo"} onclick={removerLogo}>Remover logo</button>{/if}
              <input bind:this={arquivoEl} type="file" hidden accept="image/*,.svg" data-testid="empresa-logo-arquivo" onchange={escolherLogo} tabindex="-1" />
            </div>
          {/if}
          <p class="hint" id="emp-logo-dica">PNG, JPEG, WebP ou SVG. Imagens grandes são reduzidas automaticamente (até 1024 px e {LIMITE_LOGO_BYTES / 1024} KB).</p>
          {#if erroLogo}<p class="erro-campo" role="alert">{erroLogo}</p>{/if}
        </div>

        {#if erroPerfil}<p class="msg erro" role="alert">{erroPerfil}</p>{/if}
        {#if edita}
          <div class="acoes salvar" class:pendente={mudouPerfil}><button class="btn pri" type="submit" disabled={salvando === "perfil"}>{salvando === "perfil" ? "Salvando…" : "Salvar identidade"}</button>{#if mudouPerfil}<span class="hint">Há mudanças não salvas.</span>{/if}</div>
        {/if}
      </form>

      <form class="bloco" aria-labelledby="emp-cfg-tit" novalidate onsubmit={salvarConfig}>
        <h3 class="sub" id="emp-cfg-tit">Padrão comercial</h3>
        <p class="hint">Vale para projetos novos; projetos existentes não mudam.</p>
        {#each GRUPOS_CONFIG as g (g.id)}
          <fieldset class="grupo">
            <legend>{g.titulo}</legend>
            <div class="grade num-grade">
              {#each g.campos as c (c.chave)}
                {@const erro = errosCfg[c.chave]}
                <div class="campo">
                  <label class="lab" for="emp-cfg-{c.chave}">{c.rotulo}</label>
                  <div class="num">
                    <input
                      id="emp-cfg-{c.chave}" type="number" bind:value={cfg[c.chave]} step={c.passo} min={c.min} max={c.max} readonly={!edita}
                      aria-invalid={erro ? "true" : undefined} aria-describedby={erro ? `emp-cfg-${c.chave}-erro` : undefined}
                    />
                    <span aria-hidden="true">{c.unidade}</span>
                  </div>
                  {#if erro}<p class="erro-campo" id="emp-cfg-{c.chave}-erro" role="alert">{erro}</p>{/if}
                </div>
              {/each}
              {#if g.id === "chapa"}
                {@const erro = errosCfg.chargeMode}
                <div class="campo">
                  <label class="lab" for="emp-cfg-chargeMode">Cobrança da chapa</label>
                  <select id="emp-cfg-chargeMode" bind:value={cfg.chargeMode} disabled={!edita} aria-invalid={erro ? "true" : undefined} aria-describedby={erro ? "emp-cfg-chargeMode-erro" : undefined}>
                    {#each MODOS_COBRANCA as m (m.valor)}<option value={m.valor}>{m.rotulo}</option>{/each}
                  </select>
                  {#if erro}<p class="erro-campo" id="emp-cfg-chargeMode-erro" role="alert">{erro}</p>{/if}
                </div>
              {/if}
            </div>
          </fieldset>
        {/each}
        {#if erroCfg}<p class="msg erro" role="alert">{erroCfg}</p>{/if}
        {#if edita}
          <div class="acoes salvar" class:pendente={mudouCfg}><button class="btn pri" type="submit" disabled={salvando === "config"}>{salvando === "config" ? "Salvando…" : "Salvar padrão"}</button>{#if mudouCfg}<span class="hint">Há mudanças não salvas.</span>{/if}</div>
        {/if}
      </form>
    {/if}
</PainelLateral>

<style>
  .bloco + .bloco { margin-top: 28px; padding-top: 20px; border-top: 1px solid var(--line); }
  .sub { margin: 0 0 2px; font-size: 20px; }
  .grade { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 12px 16px; margin-top: 10px; }
  .num-grade { grid-template-columns: repeat(auto-fill, minmax(125px, 1fr)); align-items: end; }
  .campo.largo { grid-column: 1 / -1; }
  .grupo { border: 1px solid var(--line); border-radius: 6px; margin: 12px 0 0; padding: 4px 12px 12px; }
  .grupo legend { padding: 0 6px; font-size: 13px; font-weight: 600; color: var(--muted); }
  .cor { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .seletor { width: 40px; height: 32px; padding: 0; border: 1px solid var(--line); border-radius: 4px; background: var(--surface2); cursor: pointer; }
  .seletor:disabled { cursor: not-allowed; }
  .hex { width: 110px; font-variant-numeric: tabular-nums; }
  .amostra { display: inline-grid; place-items: center; width: 40px; height: 32px; border-radius: 4px; border: 1px solid var(--line); background: var(--emp-amostra, transparent); color: #fff; font-weight: 700; }
  .logo { margin-top: 14px; }
  .logo-linha { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; min-height: 24px; }
  .logo-prev { max-width: 240px; max-height: 96px; width: auto; height: auto; object-fit: contain; background: #fff; border: 1px solid var(--line); border-radius: 4px; padding: 6px; }
  .meta { color: var(--muted); font-size: 12px; }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
  /* Com mudança pendente, o Salvar do bloco fica preso ao pé do painel: não é preciso rolar o formulário (nem fechar o teclado). */
  .salvar { align-items: center; margin-top: 16px; }
  .salvar.pendente { position: sticky; bottom: -32px; margin-inline: -16px; padding: 10px 16px; background: var(--surface); border-top: 1px solid var(--line); }
  @container (min-width: 520px) { .salvar.pendente { bottom: -40px; margin-inline: -24px; padding-inline: 24px; } }
  .salvar .hint { margin: 0; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 10px 0 0; }
  .erro, .erro-campo { color: var(--danger); }
  .erro { border-color: var(--danger); }
  .erro-campo { font-size: 13px; margin: 4px 0 0; }
  input[aria-invalid="true"], .num:has(input[aria-invalid="true"]), select[aria-invalid="true"] { border-color: var(--danger); }
  input[readonly] { color: var(--ink); }
  .num:focus-within { outline: 2px solid var(--pencil); outline-offset: 1px; }
  .num input:focus-visible { outline: none; }
</style>

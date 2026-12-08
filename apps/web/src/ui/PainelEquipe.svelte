<script lang="ts">
  import { untrack } from "svelte";
  import type { Conta } from "../lib/conta.svelte";
  import {
    DESCRICAO_PAPEL, PAPEIS_EQUIPE, ROTULO_PAPEL, ROTULO_SITUACAO, alternarPapel, criarEquipeApi, ordenarPapeis, podeGerirEquipe, tiraUltimoDono, validarConvite,
    type Membro, type PapelEquipe, type RascunhoConvite,
  } from "../lib/equipe";

  import PainelLateral from "./PainelLateral.svelte";

  let { conta, avisar = () => {}, api = criarEquipeApi(), aoFechar, aoAlterar }: {
    /** Há convite digitado ou papéis mudados e ainda não salvos (o App confirma antes de fechar ou trocar de painel). */
    aoAlterar?: (alterado: boolean) => void;
    conta: Conta; avisar?: (m: string) => void; api?: ReturnType<typeof criarEquipeApi>; aoFechar?: () => void;
  } = $props();

  let membros = $state<Membro[]>([]);
  let carregando = $state(false);
  let carregou = $state(false);
  let erro = $state<string | null>(null);
  let erroAcao = $state<string | null>(null);
  let ocupado = $state<string | null>(null);
  /** Papéis em edição por membro (só os que mudaram em relação ao servidor). */
  let edicao = $state<Record<string, PapelEquipe[]>>({});

  let rascunho = $state<RascunhoConvite>({ nome: "", email: "", papeis: ["projetista"] });
  let errosConvite = $state<Record<string, string>>({});
  let convidando = $state(false);

  const papeis = $derived(conta.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado.papeis ?? [] : []);
  const pode = $derived(podeGerirEquipe(papeis));

  async function carregar() {
    if (!pode || carregando) return;
    carregando = true;
    const r = await api.listar();
    carregando = false;
    if (r.ok) { membros = r.membros; erro = null; carregou = true; edicao = {}; } else erro = r.mensagem;
  }
  $effect(() => { if (pode) untrack(() => void carregar()); });

  const papeisDe = (m: Membro) => edicao[m.id] ?? m.papeis;
  const mudou = (m: Membro) => !!edicao[m.id] && edicao[m.id]!.join() !== m.papeis.join();

  const papeisPendentes = $derived(membros.some(mudou));
  const convitePendente = $derived(!!rascunho.nome.trim() || !!rascunho.email.trim() || rascunho.papeis.join() !== "projetista");
  $effect(() => aoAlterar?.(pode && (papeisPendentes || convitePendente)));
  function atualizar() {
    if (papeisPendentes && !confirm("Atualizar descarta os papéis que você mudou e ainda não salvou. Continuar?")) return;
    return carregar();
  }

  function alternar(m: Membro, p: PapelEquipe, caixa: HTMLInputElement) {
    const novos = alternarPapel(papeisDe(m), p);
    // Pelo menos um papel; para tirar o acesso, use Remover. O estado não muda, então a caixa é remarcada à mão.
    if (novos.length === 0) { caixa.checked = true; avisar("Cada membro precisa de pelo menos um papel. Para tirar o acesso, use Remover."); return; }
    edicao = { ...edicao, [m.id]: novos };
  }

  async function salvarPapeis(m: Membro) {
    const novos = ordenarPapeis(papeisDe(m));
    erroAcao = null;
    if (tiraUltimoDono(membros, m, novos)) { erroAcao = "A empresa precisa de pelo menos um dono ativo. Antes, dê o papel de dono a outra pessoa que já tenha entrado no Esquadro."; return; }
    ocupado = m.id;
    try {
      const r = await api.alterarPapeis(m.id, novos);
      if (!r.ok) { erroAcao = r.mensagem; if (r.codigo === "EQUIPE_MEMBRO_NAO_ENCONTRADO") await carregar(); return; }
      membros = membros.map((x) => (x.id === m.id ? r.membro : x));
      const { [m.id]: _, ...resto } = edicao; edicao = resto;
      avisar(`Papéis de ${m.nome} atualizados. Valem no próximo acesso (em até 15 minutos).`);
    } finally { ocupado = null; }
  }

  async function reenviar(m: Membro) {
    erroAcao = null; ocupado = m.id;
    try {
      const r = await api.reenviar(m.id);
      if (!r.ok) { erroAcao = r.mensagem; return; }
      avisar(`Convite reenviado para ${m.email}.`);
    } finally { ocupado = null; }
  }

  async function remover(m: Membro) {
    erroAcao = null;
    if (tiraUltimoDono(membros, m, null)) { erroAcao = "Você é o único dono ativo: a empresa não pode ficar sem dono. Dê o papel de dono a outra pessoa antes."; return; }
    const quem = m.voce ? "você mesmo" : m.nome;
    if (!confirm(`Remover ${quem} da equipe? O acesso ao Esquadro termina em até 15 minutos.${m.voce ? " Você vai perder o acesso a esta empresa." : ""}`)) return;
    ocupado = m.id;
    try {
      const r = await api.remover(m.id);
      if (!r.ok) { erroAcao = r.mensagem; return; }
      membros = membros.filter((x) => x.id !== m.id);
      avisar(`${m.nome} saiu da equipe.`);
    } finally { ocupado = null; }
  }

  async function convidar(e: SubmitEvent) {
    e.preventDefault();
    erroAcao = null;
    errosConvite = validarConvite(rascunho);
    if (Object.keys(errosConvite).length) return;
    convidando = true;
    try {
      const r = await api.convidar(rascunho);
      if (!r.ok) {
        if (r.codigo === "EQUIPE_EMAIL_EM_USO") errosConvite = { email: r.mensagem }; else erroAcao = r.mensagem;
        return;
      }
      membros = [...membros, r.membro].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      rascunho = { nome: "", email: "", papeis: ["projetista"] };
      avisar(r.convite === "enviado"
        ? `Convite enviado para ${r.membro.email}.`
        : `${r.membro.nome} foi adicionado, mas o e-mail não saiu. Use "Reenviar convite".`);
    } finally { convidando = false; }
  }
</script>

<PainelLateral id="equipe" titulo="Equipe" {atualizar} atualizando={carregando} podeAtualizar={pode} {aoFechar}>
    {#if !pode}
      <p class="vazio"><span>Só o dono da empresa gerencia a equipe.</span> Fale com ele para convidar alguém ou mudar o seu papel.</p>
    {:else}
      <p class="hint">Mudanças de papel e remoções valem no próximo acesso da pessoa, em até 15 minutos. A empresa sempre precisa de pelo menos um dono ativo.</p>
      {#if erro}<div class="falha"><p class="msg erro" role="alert">{erro}</p><button class="btn" type="button" disabled={carregando} onclick={carregar}>Tentar de novo</button></div>{/if}
      {#if erroAcao}<p class="msg erro" role="alert">{erroAcao}</p>{/if}

      <form class="bloco convite" onsubmit={convidar} novalidate aria-labelledby="equipe-convidar">
        <h3 class="sub" id="equipe-convidar">Convidar pessoa</h3>
        <p class="hint">A pessoa recebe um e-mail para definir a senha. Cada e-mail participa de uma empresa só.</p>
        <div class="grade">
          <div class="campo">
            <label class="lab" for="eq-nome">Nome</label>
            <input id="eq-nome" class="inp" type="text" maxlength="80" autocomplete="off" bind:value={rascunho.nome} aria-invalid={!!errosConvite.nome} aria-describedby={errosConvite.nome ? "eq-nome-erro" : undefined} />
            {#if errosConvite.nome}<p class="erro-campo" id="eq-nome-erro">{errosConvite.nome}</p>{/if}
          </div>
          <div class="campo">
            <label class="lab" for="eq-email">E-mail</label>
            <input id="eq-email" class="inp" type="email" maxlength="120" autocomplete="off" bind:value={rascunho.email} aria-invalid={!!errosConvite.email} aria-describedby={errosConvite.email ? "eq-email-erro" : undefined} />
            {#if errosConvite.email}<p class="erro-campo" id="eq-email-erro">{errosConvite.email}</p>{/if}
          </div>
        </div>
        <fieldset class="papeis" aria-describedby={errosConvite.papeis ? "eq-papeis-erro" : undefined}>
          <legend>Papéis</legend>
          {#each PAPEIS_EQUIPE as p (p)}
            <label class="papel" title={DESCRICAO_PAPEL[p]}>
              <input type="checkbox" checked={rascunho.papeis.includes(p)} onchange={() => (rascunho.papeis = alternarPapel(rascunho.papeis, p))} />
              <span>{ROTULO_PAPEL[p]} <small>— {DESCRICAO_PAPEL[p]}</small></span>
            </label>
          {/each}
          {#if errosConvite.papeis}<p class="erro-campo" id="eq-papeis-erro">{errosConvite.papeis}</p>{/if}
        </fieldset>
        <div class="acoes"><button class="btn pri" type="submit" disabled={convidando}>{convidando ? "Enviando…" : "Enviar convite"}</button></div>
      </form>

      <div class="bloco">
        <h3 class="sub">Membros{#if carregou}{" "}({membros.length}){/if}</h3>
        {#if carregando && !carregou}
          <p class="hint" role="status">Carregando a equipe…</p>
        {:else if membros.length}
          <ul class="lista" aria-label="Membros da equipe">
            {#each membros as m (m.id)}
              <li class="cartao" data-testid="membro">
                <div class="info">
                  <b>{m.nome || m.email}</b>{#if m.voce}{" "}<span class="selo">você</span>{/if}
                  <span class="selo situacao {m.situacao}">{ROTULO_SITUACAO[m.situacao]}</span>
                  <small>{m.email}</small>
                </div>
                <fieldset class="papeis linha" disabled={ocupado === m.id}>
                  <legend class="vh">Papéis de {m.nome || m.email}</legend>
                  {#each PAPEIS_EQUIPE as p (p)}
                    <label class="papel" title={DESCRICAO_PAPEL[p]}>
                      <input type="checkbox" checked={papeisDe(m).includes(p)} onchange={(e) => alternar(m, p, e.currentTarget)} />
                      {ROTULO_PAPEL[p]}
                    </label>
                  {/each}
                </fieldset>
                <div class="acoes">
                  {#if mudou(m)}
                    <button class="btn sm pri" type="button" disabled={ocupado === m.id} onclick={() => salvarPapeis(m)}>Salvar papéis</button>
                    <button class="btn sm ghost" type="button" disabled={ocupado === m.id} onclick={() => { const { [m.id]: _, ...r } = edicao; edicao = r; }}>Desfazer</button>
                  {/if}
                  {#if m.situacao === "pendente"}
                    <button class="btn sm" type="button" disabled={ocupado === m.id} onclick={() => reenviar(m)}>Reenviar convite</button>
                  {/if}
                  <button class="btn sm danger" type="button" disabled={ocupado === m.id} onclick={() => remover(m)}>Remover</button>
                </div>
              </li>
            {/each}
          </ul>
        {:else if carregou}
          <p class="vazio">Nenhum membro ainda. Use “Convidar pessoa” para chamar alguém.</p>
        {/if}
      </div>
    {/if}
</PainelLateral>

<style>
  .bloco { margin-top: 20px; }
  .bloco + .bloco { margin-top: 28px; padding-top: 20px; border-top: 1px solid var(--line); }
  .sub { margin: 0 0 2px; font-size: 20px; }
  .grade { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr)); gap: 12px 16px; margin-top: 10px; }
  .papeis { border: 1px solid var(--line); border-radius: 6px; margin: 12px 0 0; padding: 4px 12px 10px; display: flex; flex-wrap: wrap; gap: 6px 16px; }
  .papeis legend { padding: 0 6px; font-size: 13px; font-weight: 600; color: var(--muted); }
  .papeis.linha { border: 0; padding: 0; margin: 0; min-width: 0; }
  .papel { display: inline-flex; align-items: center; gap: 8px; min-height: 32px; font-size: 14px; }
  .papel input { flex: none; }
  @media (max-width: 767.98px), (pointer: coarse) { .papel { min-height: 44px; } }
  .papel small { color: var(--muted); }
  .lista { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 8px; }
  .convite .papeis { display: grid; gap: 4px; }
  .cartao { display: grid; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); }
  .info small { display: block; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .selo { font-size: 11px; padding: 1px 7px; margin-left: 4px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
  .situacao.pendente { border-color: var(--pencil); color: var(--ink); }
  .situacao.inativo { border-color: var(--danger); color: var(--danger); }
  .acoes { display: flex; gap: 8px; flex-wrap: wrap; }
  .convite .acoes { margin-top: 14px; }
  .msg { padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); margin: 10px 0 0; }
  .erro, .erro-campo { color: var(--danger); }
  .erro { border-color: var(--danger); }
  .erro-campo { font-size: 13px; margin: 4px 0 0; width: 100%; }
  input[aria-invalid="true"] { border-color: var(--danger); }
  .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>

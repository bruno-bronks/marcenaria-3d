<script lang="ts">
  import type { Editor } from "../lib/editor.svelte";
  import type { ResumoProjeto } from "../lib/persistencia";
  import { slug } from "../lib/formato";
  import Conta from "./Conta.svelte";
  import AvisoDemonstracao from "./AvisoDemonstracao.svelte";
  import type { Conta as EstadoConta } from "../lib/conta.svelte";

  let { editor, tema, aoTrocarTema, avisar, conta }: {
    editor: Editor; tema: "light" | "dark"; aoTrocarTema: () => void; avisar: (msg: string) => void; conta: EstadoConta;
  } = $props();
  let dlgEntrar: HTMLDialogElement;

  let dlgNovo: HTMLDialogElement;
  let dlgProjetos: HTMLDialogElement;
  let projetos = $state<ResumoProjeto[]>([]);
  let novoNome = $state("");
  let novoBase = $state<"vazio" | "exemplo">("vazio");

  async function abrirLista() { projetos = await editor.listarProjetos(); dlgProjetos.showModal(); }
  async function abrirNovo() { novoNome = `Projeto ${(await editor.listarProjetos()).length + 1}`; dlgNovo.showModal(); }
  function criar() { editor.novoProjeto({ nome: novoNome.trim() || "Projeto", base: novoBase }); dlgNovo.close(); avisar("Projeto criado"); }

  function exportar() {
    if (conta.demonstracao) { dlgEntrar.showModal(); return; }   // meio-termo: exportar pede login (offline segue liberado)
    const blob = new Blob([editor.exportar()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${slug(editor.projeto.name)}.esquadro.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function importar(e: Event) {
    const el = e.currentTarget as HTMLInputElement;
    const f = el.files?.[0]; el.value = "";
    if (!f) return;
    const r = await editor.importarArquivo(await f.text());
    avisar(r.ok ? "Projeto importado" : r.erro);
  }
  const data = (t: number) => new Date(t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
</script>

<header class="top">
  <div class="brand" aria-label="Esquadro 3D">
    <svg viewBox="0 0 26 26" aria-hidden="true"><path d="M3 3h6v14h14v6H3z" fill="var(--pencil)"/><path d="M3 3h6v14h14v6H3z" fill="none" stroke="var(--ink)" stroke-width="1.4"/><path d="M5 7h2M5 10h2M5 13h2M12 19v2M15 19v2M18 19v2" stroke="var(--ink)" stroke-width="1.2"/></svg>
    Esquadro
  </div>
  <label class="sr" for="nomeProjeto">Nome do projeto</label>
  <input id="nomeProjeto" class="projname" value={editor.projeto.name} onchange={(e) => editor.renomear(e.currentTarget.value)} />
  <button class="btn ghost" type="button" disabled={!editor.podeDesfazer} onclick={() => editor.desfazer()} title="Desfazer (Ctrl+Z)" aria-label="Desfazer">↶</button>
  <button class="btn ghost" type="button" disabled={!editor.podeRefazer} onclick={() => editor.refazer()} title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer">↷</button>
  <span class="sp"></span>
  <button class="btn" type="button" onclick={abrirNovo}>Novo</button>
  <button class="btn" type="button" onclick={abrirLista}>Projetos</button>
  <button class="btn" type="button" onclick={exportar}>Exportar projeto</button>
  <label class="btn" for="importarArquivo">Importar projeto<input id="importarArquivo" class="sr" type="file" accept=".json,application/json" onchange={importar} /></label>
  <button class="btn ghost" type="button" onclick={aoTrocarTema} aria-label="Alternar tema claro ou escuro" aria-pressed={tema === "dark"}>◐</button>
  <Conta {conta} {avisar} />
  <AvisoDemonstracao {conta} />
</header>

<dialog bind:this={dlgEntrar} aria-labelledby="tituloEntrar">
  <div class="dh"><h2 id="tituloEntrar">Entre para exportar</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgEntrar.close()}>✕</button></div>
  <div class="db"><p>Exportar o projeto é para quem tem conta no Esquadro. Entre para exportar e guardar seus projetos na nuvem. O que você fez até agora continua salvo neste navegador.</p></div>
  <div class="df">
    <button class="btn" type="button" onclick={() => dlgEntrar.close()}>Agora não</button>
    <button class="btn pri" type="button" onclick={() => conta.entrar()}>Entrar</button>
  </div>
</dialog>

<dialog bind:this={dlgNovo} aria-labelledby="tituloNovo">
  <div class="dh"><h2 id="tituloNovo">Novo projeto</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgNovo.close()}>✕</button></div>
  <div class="db stack">
    <div><label class="lab" for="npNome">Nome</label><input id="npNome" class="inp" bind:value={novoNome} /></div>
    <div><label class="lab" for="npBase">Começar com</label>
      <select id="npBase" bind:value={novoBase}><option value="vazio">Ambiente vazio</option><option value="exemplo">Cozinha de exemplo</option></select></div>
  </div>
  <div class="df"><button class="btn pri" type="button" onclick={criar}>Criar projeto</button></div>
</dialog>

<dialog bind:this={dlgProjetos} aria-labelledby="tituloProjetos">
  <div class="dh"><h2 id="tituloProjetos">Projetos neste navegador</h2><button class="btn ghost" type="button" aria-label="Fechar" onclick={() => dlgProjetos.close()}>✕</button></div>
  <div class="db">
    <ul class="lista">
      {#each projetos as p (p.id)}
        <li>
          <div><b>{p.nome}</b><small>{p.qtdModulos} módulos · alterado em {data(p.atualizado)}</small></div>
          <button class="btn sm" type="button" disabled={p.id === editor.projeto.id} onclick={async () => { await editor.abrir(p.id); dlgProjetos.close(); }}>Abrir</button>
          <button class="btn sm danger" type="button" onclick={async () => { if (confirm(`Excluir "${p.nome}"? Não é possível desfazer.`)) { await editor.excluir(p.id); projetos = await editor.listarProjetos(); } }}>Excluir</button>
        </li>
      {/each}
    </ul>
  </div>
  <div class="df"><button class="btn" type="button" onclick={async () => { await editor.duplicar(); dlgProjetos.close(); avisar("Cópia criada"); }}>Duplicar o projeto aberto</button></div>
</dialog>

<style>
  .lista { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .lista li { display: grid; grid-template-columns: 1fr auto auto; gap: 8px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--line); }
  .lista small { display: block; color: var(--muted); font-size: 12px; }
  dialog { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink); padding: 0; width: min(560px, 94vw); }
  dialog::backdrop { background: rgba(0, 0, 0, .35); }
  .dh, .df { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; }
  .db { padding: 6px 14px 12px; max-height: 60vh; overflow: auto; }
  .df { justify-content: flex-end; border-top: 1px solid var(--line); }
</style>

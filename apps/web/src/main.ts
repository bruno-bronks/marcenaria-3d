import { mount } from "svelte";
import App from "./App.svelte";
// Fontes empacotadas pelo Vite na mesma origem (a CSP exige font-src 'self'): só os pesos que o CSS usa,
// subconjunto latin, com font-display: swap (o texto aparece na fonte de fallback até a carga terminar).
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow/latin-700.css";
import "@fontsource/barlow-condensed/latin-600.css";
import "@fontsource/barlow-condensed/latin-700.css";
import "./app.css";
import { criarCalculadoraWorker } from "./lib/calculo";
import { criarEditor } from "./lib/editor.svelte";
import { abrirArmazem } from "./lib/persistencia";
import { criarPrimeiroUso } from "./lib/primeiro-uso.svelte";
import { criarConta } from "./lib/conta.svelte";
import { criarApiProjetos } from "./lib/nuvem";
import { criarSincronizador } from "./lib/sincronizador.svelte";
import { criarCatalogoNuvem } from "./lib/catalogo-nuvem";
import { criarCompatibilidadeApi } from "./lib/compatibilidade";
import { CHAVES_PROTOTIPO } from "@esquadro/editor-estado";
import PaginaProposta from "./ui/PaginaProposta.svelte";
import { tokenDaRota } from "./lib/proposta-publica";

const gerarId = () => crypto.randomUUID();

async function iniciar() {
  const armazem = await abrirArmazem();
  const primeiroUso = await criarPrimeiroUso(armazem);   // antes de abrir o projeto: depois, todo navegador já tem um
  let aoGravar: (projetoId: string) => void = () => {};
  const editor = criarEditor({ armazem, calcular: await criarCalculadoraWorker(), gerarId, agora: () => Date.now(), aoGravar: (id) => aoGravar(id) });
  await editor.iniciar();

  // Nuvem (F2.2 tarefa 5): identificador permanente deste navegador para a idempotência das operações.
  let dispositivoId = await armazem.lerPreferencia<string>("dispositivoId");
  if (!dispositivoId) { dispositivoId = gerarId(); await armazem.gravarPreferencia("dispositivoId", dispositivoId); }
  const conta = criarConta();
  const sessao = () => (conta.estado && conta.estado !== "carregando" && conta.estado.autenticado ? conta.estado : null);
  const sync = criarSincronizador({
    armazem, editor, dispositivoId, api: criarApiProjetos(),
    usuario: () => sessao()?.usuario?.id ?? null,
    podeEscrever: () => !!sessao()?.papeis?.some((p) => p === "dono" || p === "projetista"),
    avisar: (msg) => dispatchEvent(new CustomEvent("esquadro:aviso", { detail: msg })),
  });
  aoGravar = () => sync.agendar();
  addEventListener("online", () => sync.agendar(0));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void sync.verificarRemoto(); });
  setInterval(() => { if (document.visibilityState === "visible") void sync.verificarRemoto(); }, 60_000);

  // Mesma origem do protótipo? Importa os projetos dele uma única vez (RF-081).
  try {
    const storage: Record<string, string | null> = {};
    for (const k of Object.values(CHAVES_PROTOTIPO)) storage[k] = localStorage.getItem(k);
    if (storage[CHAVES_PROTOTIPO.projetos]) await editor.importarDoPrototipo(storage);
  } catch { /* localStorage indisponível (modo privado): segue sem importar */ }

  // Offline após o primeiro acesso (RNF-053).
  if ("serviceWorker" in navigator && import.meta.env.PROD) void navigator.serviceWorker.register("/sw.js").catch(() => {});

  // Grava o que estiver pendente ao esconder a aba ou fechar a página.
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void editor.aguardarGravacao(); });

  const preferido = (await armazem.lerPreferencia<"light" | "dark">("tema")) ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  document.getElementById("carregando")?.remove();
  mount(App, {
    target: document.getElementById("app")!,
    props: { editor, conta, sync, primeiroUso, catalogoNuvem: criarCatalogoNuvem(armazem), compatibilidadeApi: criarCompatibilidadeApi(), temaInicial: preferido, aoTrocarTema: (t) => void armazem.gravarPreferencia("tema", t) },
  });
}

/** Link público da proposta (F3.2, ADR-0018): só a página do cliente — sem editor, IndexedDB, sincronização, conta
 *  nem service worker. Tema claro fixo (o cliente final não tem preferência gravada). */
function iniciarProposta(token: string) {
  document.documentElement.dataset.theme = "light";
  document.getElementById("carregando")?.remove();
  mount(PaginaProposta, { target: document.getElementById("app")!, props: { token } });
}

const tokenProposta = tokenDaRota(location.pathname);
if (tokenProposta) iniciarProposta(tokenProposta);
else iniciar().catch((e) => {
  console.error(e);
  const el = document.getElementById("carregando");
  if (el) el.textContent = "Não foi possível abrir o editor neste navegador (armazenamento local indisponível).";
});

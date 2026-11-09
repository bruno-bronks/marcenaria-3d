import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import { criarCalculadoraWorker } from "./lib/calculo";
import { criarEditor } from "./lib/editor.svelte";
import { abrirArmazem } from "./lib/persistencia";
import { CHAVES_PROTOTIPO } from "@esquadro/editor-estado";

const gerarId = () => crypto.randomUUID();

async function iniciar() {
  const armazem = await abrirArmazem();
  const editor = criarEditor({ armazem, calcular: await criarCalculadoraWorker(), gerarId, agora: () => Date.now() });
  await editor.iniciar();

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
    props: { editor, temaInicial: preferido, aoTrocarTema: (t) => void armazem.gravarPreferencia("tema", t) },
  });
}

iniciar().catch((e) => {
  console.error(e);
  const el = document.getElementById("carregando");
  if (el) el.textContent = "Não foi possível abrir o editor neste navegador (armazenamento local indisponível).";
});

// Adaptador do pdf.js para a interface `LeitorPdf` (F5.3, ADR-0024 §3). É a ÚNICA porta de entrada do `pdfjs-dist` no app:
// o import é dinâmico, então o pdf.js (e o worker, um arquivo à parte emitido pelo Vite) só são baixados quando o usuário escolhe
// um PDF. Sem CDN: tudo sai do próprio build e cabe na CSP `script-src 'self'; worker-src 'self'`.
// Usa a build "legacy" do pdf.js, que roda também em navegadores um pouco mais antigos (a moderna exige APIs bem recentes).
import { montarTextoPagina, type LeitorPdf } from "./ficha-pdf";

let carregado: Promise<LeitorPdf> | undefined;

/** Carrega o pdf.js uma vez (e só quando chamado). Se o download falhar, a próxima chamada tenta de novo. */
export function carregarLeitorPdfjs(): Promise<LeitorPdf> {
  carregado ??= montar().catch((e) => { carregado = undefined; throw e; });
  return carregado;
}

async function montar(): Promise<LeitorPdf> {
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return {
    async abrir(dados) {
      // Só texto: sem fontes embutidas na página, sem WebAssembly (decodificador de imagens) e sem buscar recursos fora do pacote.
      const tarefa = pdfjs.getDocument({ data: dados, disableFontFace: true, useWasm: false, useWorkerFetch: false });
      const pdf = await tarefa.promise;
      return {
        numPaginas: pdf.numPages,
        async textoDaPagina(numero) {
          const pagina = await pdf.getPage(numero);
          try { return montarTextoPagina((await pagina.getTextContent()).items); } finally { pagina.cleanup(); }
        },
        async encerrar() { await tarefa.destroy(); },
      };
    },
  };
}

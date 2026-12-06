// Exportações pelo producao-svc (SPEC-005 v1.1, ADR-0017): sempre da revisão da nuvem igual ao que está na tela.
import type { SituacaoSync } from "./sincronizador.svelte";
import { CODIGO_MEDIDAS_ESTIMADAS, MENSAGEM_MEDIDAS_ESTIMADAS } from "./medidas-estimadas";

export type TipoExportacao = "csv" | "dxf" | "dxf-pecas" | "etiquetas" | "book" | "cortecloud" | "proposta" | "whatsapp";
export interface OpcoesExportacao { agrupar?: boolean; formato?: "a4" | "termica" }

export type ResultadoExportacao =
  | { ok: true; tipo: "arquivo"; nome: string; blob: Blob }
  | { ok: true; tipo: "pagina"; url: string }
  | { ok: true; tipo: "texto"; texto: string }
  | { ok: false; mensagem: string; pecas?: string[]; codigo?: string };

export interface DependenciasExportacao {
  preparar: () => Promise<{ projetoId: string; rev: number } | { erro: SituacaoSync }>;
  f?: typeof fetch;
}

const MOTIVO_SYNC: Partial<Record<SituacaoSync, string>> = {
  desligado: "Entre na sua conta para gerar arquivos de produção.",
  pendente: "Sem conexão com o servidor agora. Os arquivos são gerados a partir do projeto salvo na nuvem.",
  "sessao-expirada": "Sua sessão expirou. Entre de novo para gerar arquivos.",
  "outra-conta": "Este projeto pertence a outra conta neste navegador.",
  "limite-do-plano": "Este projeto ainda não está na nuvem porque os projetos novos do mês no plano da empresa já foram usados, e os arquivos de produção saem do projeto salvo na nuvem. Ele vai para a nuvem quando houver vaga (no dia 1 ou ao mudar de plano).",
  "plano-expirado": "Este projeto ainda não está na nuvem porque a empresa está sem plano ativo, e os arquivos de produção saem do projeto salvo na nuvem. Assine um plano para enviá-lo.",
  enviando: "Ainda salvando na nuvem. Tente de novo em instantes.",
};

const nomeDoCabecalho = (cd: string | null, padrao: string) => /filename="([^"]+)"/.exec(cd ?? "")?.[1] ?? padrao;

export function url(tipo: TipoExportacao, projetoId: string, rev: number, o: OpcoesExportacao = {}) {
  const q = new URLSearchParams({ projetoId, rev: String(rev) });
  if (tipo === "csv" && o.agrupar) q.set("agrupar", "true");
  if (tipo === "etiquetas" && o.formato) q.set("formato", o.formato);
  return `/v1/exportacoes/${tipo}?${q}`;
}

export async function exportar(tipo: TipoExportacao, o: OpcoesExportacao, d: DependenciasExportacao): Promise<ResultadoExportacao> {
  const f = d.f ?? ((...a) => fetch(...a));
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const ref = await d.preparar();
    if ("erro" in ref) return { ok: false, mensagem: MOTIVO_SYNC[ref.erro] ?? "Não foi possível preparar o projeto agora." };
    const endereco = url(tipo, ref.projetoId, ref.rev, o);
    let r: Response;
    try {
      r = await f(endereco, { credentials: "same-origin" });
    } catch {
      return { ok: false, mensagem: "Sem conexão com o servidor agora." };
    }
    if (r.status === 409 && tentativa === 0) continue;   // mudou entre sincronizar e gerar: sincroniza e tenta de novo
    if (!r.ok) {
      const p = (await r.json().catch(() => ({}))) as { codigo?: string; pecas?: string[] };
      if (r.status === 422 && p.codigo === "PRODUCAO_PLANO_COM_SOBRA") {
        return { ok: false, mensagem: "Há peças maiores que a chapa. Ajuste as medidas (ou o tamanho da chapa) antes de gerar arquivos de produção.", pecas: p.pecas };
      }
      // F5.7 (SPEC-005 R1, Z44): arquivo de produção de projeto com medidas estimadas por fotos ainda não conferidas.
      if (r.status === 422 && p.codigo === CODIGO_MEDIDAS_ESTIMADAS) return { ok: false, mensagem: MENSAGEM_MEDIDAS_ESTIMADAS, codigo: CODIGO_MEDIDAS_ESTIMADAS };
      if (r.status === 401) return { ok: false, mensagem: MOTIVO_SYNC["sessao-expirada"]! };
      if (r.status === 403) return { ok: false, mensagem: "Seu papel não permite gerar este arquivo." };
      return { ok: false, mensagem: "Não foi possível gerar o arquivo agora. Tente de novo." };
    }
    if (tipo === "etiquetas" || tipo === "book" || tipo === "proposta") return { ok: true, tipo: "pagina", url: endereco };
    if (tipo === "whatsapp" || tipo === "cortecloud") return { ok: true, tipo: "texto", texto: await r.text() };
    return { ok: true, tipo: "arquivo", nome: nomeDoCabecalho(r.headers.get("content-disposition"), tipo === "dxf-pecas" ? "projeto-pecas.zip" : `projeto.${tipo}`), blob: await r.blob() };
  }
  return { ok: false, mensagem: "O projeto continua mudando. Aguarde salvar na nuvem e tente de novo." };
}

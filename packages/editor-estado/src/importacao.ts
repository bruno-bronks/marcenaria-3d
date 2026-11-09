import { ehTipoModulo, normalizarProjeto, type GeradorId, type ItemCatalogo, type Projeto } from "@esquadro/core";
import type { ProjetoEditor } from "./tipos";

/** Chaves do localStorage do protótipo (esquadro.html). */
export const CHAVES_PROTOTIPO = {
  projetos: "esquadro:v1:projetos",
  atual: "esquadro:v1:atual",
  catalogo: "esquadro:v1:catalogo",
  conectores: "esquadro:v1:conectores",
} as const;

const lerJson = (texto: string | null | undefined): { ok: true; valor: unknown } | { ok: false } => {
  if (texto == null) return { ok: false };
  try { return { ok: true, valor: JSON.parse(texto) }; } catch { return { ok: false }; }
};

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function itensCatalogo(v: unknown): ItemCatalogo[] {
  return Array.isArray(v) ? v.filter((i): i is ItemCatalogo => ehObjeto(i) && typeof i.ref === "string" && typeof i.nome === "string") : [];
}

/** Normaliza um projeto bruto e registra avisos sobre módulos descartados. */
function normalizarComAvisos(bruto: Record<string, unknown>, gerarId: GeradorId, avisos: string[]): ProjetoEditor {
  const mods = Array.isArray(bruto.modules) ? (bruto.modules as { type?: unknown }[]) : [];
  const desconhecidos = mods.filter((m) => !ehTipoModulo(m?.type)).map((m) => String(m?.type));
  if (desconhecidos.length)
    avisos.push(`Projeto "${String(bruto.name ?? "")}": ${desconhecidos.length} módulo(s) de tipo desconhecido descartado(s): ${[...new Set(desconhecidos)].join(", ")}.`);
  return normalizarProjeto(bruto as unknown as Projeto, gerarId);
}

export interface ImportacaoPrototipo {
  projetos: ProjetoEditor[];
  catalogo: ItemCatalogo[];
  atual: string | null;
  avisos: string[];
}

/**
 * Lê o localStorage do protótipo (RF-081). Preserva ids de projeto e de módulo.
 * Conectores NÃO são importados: guardavam chaves de API de fornecedor no navegador (RSK-01);
 * na nova arquitetura eles vivem no catalogo-svc (SPEC-004 R5).
 */
export function importarDoPrototipo(storage: Readonly<Record<string, string | null | undefined>>, gerarId: GeradorId): ImportacaoPrototipo {
  const avisos: string[] = [];
  const projetos: ProjetoEditor[] = [];

  const brutoProjetos = storage[CHAVES_PROTOTIPO.projetos];
  const lidos = lerJson(brutoProjetos);
  if (brutoProjetos != null && (!lidos.ok || !ehObjeto(lidos.valor))) {
    avisos.push("Os projetos salvos no protótipo estão corrompidos ou em formato inválido e não puderam ser lidos.");
  } else if (lidos.ok && ehObjeto(lidos.valor)) {
    for (const [id, p] of Object.entries(lidos.valor)) {
      if (ehObjeto(p) && Array.isArray(p.modules)) projetos.push(normalizarComAvisos({ ...p, id: typeof p.id === "string" ? p.id : id }, gerarId, avisos));
    }
  }

  const atual = lerJson(storage[CHAVES_PROTOTIPO.atual]);
  const cat = lerJson(storage[CHAVES_PROTOTIPO.catalogo]);
  if (storage[CHAVES_PROTOTIPO.conectores] != null)
    avisos.push("Conectores de fornecedor não foram importados: eles guardavam chaves de API no navegador. Configure-os de novo no servidor quando o catálogo estiver disponível.");

  return {
    projetos,
    catalogo: cat.ok ? itensCatalogo(cat.valor) : [],
    atual: atual.ok && typeof atual.valor === "string" ? atual.valor : null,
    avisos,
  };
}

/** Formato do botão "Exportar projeto" do protótipo, mantido para compatibilidade. */
export function exportarArquivo(projeto: ProjetoEditor, catalogo: readonly ItemCatalogo[] = []): string {
  return JSON.stringify({ app: "esquadro", v: 1, project: projeto, catalogo }, null, 1);
}

export type ResultadoImportacaoArquivo =
  | { ok: true; projeto: ProjetoEditor; catalogo: ItemCatalogo[]; avisos: string[] }
  | { ok: false; erro: string };

/** Importa um .esquadro.json (com envelope) ou um projeto puro; gera id novo, como o protótipo. */
export function importarArquivo(texto: string, gerarId: GeradorId): ResultadoImportacaoArquivo {
  const j = lerJson(texto);
  if (!j.ok || !ehObjeto(j.valor)) return { ok: false, erro: "Arquivo de projeto inválido." };
  const p = ehObjeto(j.valor.project) ? j.valor.project : j.valor;
  if (!Array.isArray(p.modules)) return { ok: false, erro: "Arquivo de projeto inválido." };
  const avisos: string[] = [];
  const projeto = normalizarComAvisos({ ...p, id: gerarId() }, gerarId, avisos);
  return { ok: true, projeto, catalogo: itensCatalogo(j.valor.catalogo), avisos };
}

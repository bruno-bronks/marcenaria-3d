// Utilidades dos exportadores: nada aqui depende de data/hora (SPEC-005 R5 — mesmo projeto e revisão → mesmo arquivo).
import type { ConfigProjeto, ItemCatalogo, PecaConsolidada, ProjetoNormalizado, ResultadoProjeto } from "@esquadro/core";

/** Tipos de imagem aceitos para a logo (contrato `Empresa.logo.tipo`; SVG fica de fora de propósito). */
export const TIPOS_LOGO = ["image/png", "image/jpeg", "image/webp"] as const;
/** Tamanho máximo da logo, em bytes (contrato: 256 KB). */
export const LOGO_BYTES_MAX = 262144;
/** Cor principal da empresa: só entra em CSS se casar exatamente com isto (nada de injeção de CSS). */
export const COR_EMPRESA = /^#[0-9a-fA-F]{6}$/;

/** Identidade da empresa na proposta (SPEC-007 R26): apresentação, vem do perfil atual. Os textos chegam crus; quem monta HTML escapa. */
export interface IdentidadeEmpresa {
  nome: string;
  /** Só dígitos: 11 = CPF, 14 = CNPJ. */
  documento: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
  /** `#RRGGBB` ou null. */
  cor: string | null;
  logo: { tipo: string; base64: string } | null;
}

export interface Contexto {
  projeto: ProjetoNormalizado;
  rev: number;
  resultado: ResultadoProjeto;
  item: (ref: string) => ItemCatalogo | null;
  /** Origem pública do editor, usada nas URLs dos QR codes. */
  appUrl: string;
  /** Presente quando o arquivo sai de uma versão de orçamento emitida (F3.1): datas e versão vêm da foto, não do relógio. */
  orcamento?: { versao: number; emitidoEm: Date; validoAte: Date };
  /** Presente quando o arquivo sai de uma ordem de produção (F3.3, ADR-0019): o código aparece no arquivo. */
  ordem?: { codigo: string };
  /** Identidade da empresa (proposta e WhatsApp). Ausente = arquivo sem identidade, idêntico ao de antes da F3.4b. */
  empresa?: IdentidadeEmpresa;
}

export interface Arquivo { conteudo: string | Uint8Array; tipoMime: string; extensao: string; /** inline = abre no navegador para imprimir */ inline?: boolean }
/** Arquivo de texto (CSV, DXF, HTML): a maioria dos exportadores. */
export type ArquivoTexto = Arquivo & { conteudo: string };

export const BORDAS = ["C1", "C2", "L1", "L2"] as const;

/** Nome de arquivo (SPEC-005 R4): slug(projeto)-<tipo>-r<rev>.<ext> */
export function nomeArquivo(projeto: string, tipo: string, rev: number, ext: string) {
  return `${slug(projeto)}-${tipo}-r${rev}.${ext}`;
}

export function slug(s: string): string {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "projeto";
}

/** Só ASCII imprimível (DXF R12, CNC): acentos transliterados, o resto removido. */
export function ascii(s: string): string {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7E]/g, "");
}

const MAPA_HTML: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => MAPA_HTML[c]!);

const fmtBrl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const brl = (v: number) => fmtBrl.format(v).replace(/ /g, " ");

export const mm = (n: number) => String(n).replace(".", ",");

export const veio = (ctx: Contexto, p: PecaConsolidada) => (ctx.item(p.mat)?.tex === "madeira" && p.grain ? "comprimento" : "livre");

export const fitasDaPeca = (p: PecaConsolidada) => BORDAS.filter((_, i) => p.edges[i]);

export const config = (ctx: Contexto): ConfigProjeto => ctx.resultado.config;

/** URL do QR de uma peça (SPEC-005 §5, v1.1): sem dado pessoal; abre a ficha com login da empresa. */
export const urlPeca = (ctx: Contexto, codigo: string) =>
  `${ctx.appUrl}/p/${encodeURIComponent(ctx.projeto.id)}/${encodeURIComponent(codigo)}?r=${ctx.rev}`;

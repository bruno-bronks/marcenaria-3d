// Porta de identidade (SPEC-007): quem chama, de qual empresa (tenant) e com quais papéis.
import { createHash } from "node:crypto";

export const PAPEIS = ["dono", "projetista", "producao", "leitura"] as const;
export type Papel = (typeof PAPEIS)[number];

export interface Identidade {
  /** UUID usado no RLS (app.tenant_id). */
  tenant: string;
  /** Identificador estável do usuário no provedor (claim `sub`); vai para a autoria das revisões. */
  sujeito: string;
  papeis: Papel[];
  /** Id numérico da organização no Zitadel (claim `urn:zitadel:iam:user:resourceowner:id`); o cadastro-svc usa para a equipe. */
  organizacao?: string;
}

/** Lê a identidade de uma requisição; `null` = não autenticado. Lança `TokenInvalido` para token presente e ruim. */
export type Autenticador = (cabecalhoAuthorization: string | undefined) => Promise<Identidade | null>;

export class TokenInvalido extends Error {}

/** SPEC-007 R5: quem pode alterar projetos. `producao` e `leitura` só leem. */
export const podeEscreverProjetos = (id: Identidade) => id.papeis.includes("dono") || id.papeis.includes("projetista");
export const podeLerProjetos = (id: Identidade) => id.papeis.length > 0;

// Namespace fixo do Esquadro para UUIDv5 (RFC 9562). Não mudar: mudaria o tenant de todos os dados.
const NAMESPACE_TENANT = "6f2b1c7e-3d4a-5b8c-9e0f-1a2b3c4d5e6f";

/** Tenant determinístico a partir do id da organização no Zitadel (numérico) → UUIDv5. */
export function tenantDaOrganizacao(orgId: string): string {
  const ns = Buffer.from(NAMESPACE_TENANT.replace(/-/g, ""), "hex");
  const h = createHash("sha1").update(ns).update(`zitadel-org:${orgId}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;   // versão 5
  h[8] = (h[8]! & 0x3f) | 0x80;   // variante RFC
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

/** Desenvolvimento e testes: um tenant fixo, usuário "dono" (nunca em produção — ver config). */
export function autenticadorFixo(tenant: string): Autenticador {
  const id: Identidade = { tenant, sujeito: "dono", papeis: ["dono"] };
  return async () => id;
}

/** SPEC-005 R4a: arquivos de produção (CSV, DXF, etiquetas). */
export const podeExportarProducao = (id: Identidade) => id.papeis.some((p) => p === "dono" || p === "projetista" || p === "producao");
/** SPEC-005 R4a: arquivos comerciais, com dados pessoais do cliente (proposta, WhatsApp) — minimização (LGPD). */
export const podeExportarComercial = (id: Identidade) => id.papeis.some((p) => p === "dono" || p === "projetista");
/** SPEC-007 R5: catálogo e preços da empresa — dono e projetista alteram; os demais papéis só consultam. */
export const podeEditarCatalogo = (id: Identidade) => id.papeis.includes("dono") || id.papeis.includes("projetista");
/** ADR-0019: ordens de produção — dono, projetista e produção veem; só dono e produção mudam o status. */
export const podeVerOrdens = (id: Identidade) => podeExportarProducao(id);
export const podeAtualizarOrdem = (id: Identidade) => id.papeis.includes("dono") || id.papeis.includes("producao");

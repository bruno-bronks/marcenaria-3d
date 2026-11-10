// Módulo empresa (F3.4b, SPEC-007 R24–R26, ADR-0020 §8): perfil, configuração comercial padrão e logo.
// Uma linha por empresa em `empresa.perfil` (RLS); sem linha, a leitura devolve o padrão (criação preguiçosa no 1º PUT).
import type pg from "pg";
import { CONFIG_PADRAO, type ConfigProjeto, type EmpresaNaProposta, type TipoImagem } from "@esquadro/core";
import { comTenant } from "../../adapters/out/db/pool";

export interface PerfilEmpresa {
  nome: string;
  razaoSocial: string | null;
  documento: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
  cor: string | null;
}
export interface InfoLogo { tipo: TipoImagem; bytes: number; largura: number; altura: number; hash: string }
/** Schema `Empresa` do contrato 1.8.0. */
export interface Empresa { perfil: PerfilEmpresa; configComercial: ConfigProjeto; logo: InfoLogo | null; atualizadaEm: string | null }
export interface ArquivoLogo { conteudo: Uint8Array; tipo: TipoImagem; hash: string }

export interface RepositorioEmpresa {
  obter(tenant: string): Promise<Empresa>;
  salvarPerfil(tenant: string, perfil: PerfilEmpresa): Promise<Empresa>;
  salvarConfig(tenant: string, config: ConfigProjeto): Promise<Empresa>;
  salvarLogo(tenant: string, logo: { conteudo: Uint8Array; tipo: TipoImagem; hash: string; largura: number; altura: number }): Promise<Empresa>;
  removerLogo(tenant: string): Promise<void>;
  lerLogo(tenant: string): Promise<ArquivoLogo | null>;
}

const PERFIL_VAZIO: PerfilEmpresa = { nome: "", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: null };

/** Só as chaves conhecidas, completando com o padrão do sistema (uma chave antiga no jsonb não vaza). */
export function configCompleta(c: Partial<ConfigProjeto> | null | undefined): ConfigProjeto {
  const r = { ...CONFIG_PADRAO } as ConfigProjeto;
  for (const k of Object.keys(CONFIG_PADRAO) as (keyof ConfigProjeto)[]) {
    const v = c?.[k];
    if (v !== undefined && v !== null) (r as unknown as Record<string, unknown>)[k] = v;
  }
  return r;
}

interface Linha {
  nome: string; razao_social: string | null; documento: string | null; telefone: string | null; email: string | null; endereco: string | null;
  cor: string | null; config: Partial<ConfigProjeto> | null; logo_tipo: TipoImagem | null; logo_bytes: number | null; logo_hash: string | null;
  logo_largura: number | null; logo_altura: number | null; atualizada_em: Date;
}
// Nunca traz os bytes da logo: só o tamanho.
const SELECAO = `SELECT nome, razao_social, documento, telefone, email, endereco, cor, config, logo_tipo, octet_length(logo) AS logo_bytes,
  logo_hash, logo_largura, logo_altura, atualizada_em FROM empresa.perfil`;

const daLinha = (l: Linha | undefined): Empresa => !l
  ? { perfil: { ...PERFIL_VAZIO }, configComercial: configCompleta(null), logo: null, atualizadaEm: null }
  : {
    perfil: { nome: l.nome, razaoSocial: l.razao_social, documento: l.documento, telefone: l.telefone, email: l.email, endereco: l.endereco, cor: l.cor },
    configComercial: configCompleta(l.config),
    logo: l.logo_tipo ? { tipo: l.logo_tipo, bytes: l.logo_bytes!, largura: l.logo_largura!, altura: l.logo_altura!, hash: l.logo_hash! } : null,
    atualizadaEm: l.atualizada_em.toISOString(),
  };

/** Lê a empresa na transação `c`, já sob o RLS da empresa (inclusive no acesso anônimo pelo link público). */
export async function lerEmpresa(c: pg.PoolClient): Promise<Empresa> {
  return daLinha((await c.query<Linha>(SELECAO)).rows[0]);
}

/** O que a página pública mostra (R26): o perfil ATUAL, não o da época da emissão. */
export async function empresaNaProposta(c: pg.PoolClient): Promise<EmpresaNaProposta> {
  const e = await lerEmpresa(c);
  return { nome: e.perfil.nome, telefone: e.perfil.telefone, email: e.perfil.email, documento: e.perfil.documento, cor: e.perfil.cor, logo: e.logo !== null };
}

export async function lerLogoDaEmpresa(c: pg.PoolClient): Promise<ArquivoLogo | null> {
  const l = (await c.query<{ logo: Buffer; logo_tipo: TipoImagem; logo_hash: string }>(
    "SELECT logo, logo_tipo, logo_hash FROM empresa.perfil WHERE logo IS NOT NULL")).rows[0];
  return l ? { conteudo: l.logo, tipo: l.logo_tipo, hash: l.logo_hash } : null;
}

export function criarRepositorioEmpresa(pool: pg.Pool): RepositorioEmpresa {
  return {
    obter: (tenant) => comTenant(pool, tenant, lerEmpresa),

    // Upsert por coluna: salvar o perfil não mexe na configuração nem na logo (e vice-versa), mesmo em paralelo.
    salvarPerfil: (tenant, p) => comTenant(pool, tenant, async (c) => {
      await c.query(
        `INSERT INTO empresa.perfil (tenant_id, nome, razao_social, documento, telefone, email, endereco, cor)
         VALUES (public.tenant_atual(), $1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (tenant_id) DO UPDATE SET nome = EXCLUDED.nome, razao_social = EXCLUDED.razao_social, documento = EXCLUDED.documento,
           telefone = EXCLUDED.telefone, email = EXCLUDED.email, endereco = EXCLUDED.endereco, cor = EXCLUDED.cor, atualizada_em = now()`,
        [p.nome, p.razaoSocial, p.documento, p.telefone, p.email, p.endereco, p.cor]);
      return lerEmpresa(c);
    }),

    salvarConfig: (tenant, config) => comTenant(pool, tenant, async (c) => {
      await c.query(
        `INSERT INTO empresa.perfil (tenant_id, config) VALUES (public.tenant_atual(), $1)
         ON CONFLICT (tenant_id) DO UPDATE SET config = EXCLUDED.config, atualizada_em = now()`, [configCompleta(config)]);
      return lerEmpresa(c);
    }),

    salvarLogo: (tenant, l) => comTenant(pool, tenant, async (c) => {
      await c.query(
        `INSERT INTO empresa.perfil (tenant_id, logo, logo_tipo, logo_hash, logo_largura, logo_altura) VALUES (public.tenant_atual(), $1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id) DO UPDATE SET logo = EXCLUDED.logo, logo_tipo = EXCLUDED.logo_tipo, logo_hash = EXCLUDED.logo_hash,
           logo_largura = EXCLUDED.logo_largura, logo_altura = EXCLUDED.logo_altura, atualizada_em = now()`,
        [Buffer.from(l.conteudo.buffer, l.conteudo.byteOffset, l.conteudo.byteLength), l.tipo, l.hash, l.largura, l.altura]);
      return lerEmpresa(c);
    }),

    removerLogo: (tenant) => comTenant(pool, tenant, async (c) => {
      await c.query(`UPDATE empresa.perfil SET logo = NULL, logo_tipo = NULL, logo_hash = NULL, logo_largura = NULL, logo_altura = NULL,
        atualizada_em = now() WHERE tenant_id = public.tenant_atual() AND logo IS NOT NULL`);
    }),

    lerLogo: (tenant) => comTenant(pool, tenant, lerLogoDaEmpresa),
  };
}

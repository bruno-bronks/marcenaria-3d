// Empresa (F3.4, SPEC-007 R24–R26): perfil, logo e configuração comercial padrão dos projetos novos.
// A validação do cliente espelha a do servidor (mensagem antes de enviar); quem decide é sempre o servidor.
import {
  CONFIG_PADRAO, CONTRASTE_MINIMO as CONTRASTE_MINIMO_CORE, LOGO_MAX_BYTES, contrasteComBranco as contrasteCore, validarDocumento, type ConfigProjeto,
} from "@esquadro/core";

/** Configuração comercial: os mesmos campos do projeto (ConfigComercial no contrato). */
export type ConfigComercial = ConfigProjeto;

export interface PerfilEmpresa {
  nome: string;
  razaoSocial: string | null;
  /** Só dígitos (CPF com 11, CNPJ com 14). */
  documento: string | null;
  telefone: string | null;
  email: string | null;
  endereco: string | null;
  cor: string | null;
}
export interface LogoEmpresa { tipo: TipoLogo; bytes: number; largura: number; altura: number; hash: string }
export interface Empresa {
  perfil: PerfilEmpresa;
  configComercial: ConfigComercial;
  logo: LogoEmpresa | null;
  atualizadaEm: string | null;
}
/** O que o formulário digita: textos livres (o documento pode vir com máscara). */
export type RascunhoPerfil = { [K in keyof PerfilEmpresa]: string | null };

export type Falha = { ok: false; mensagem: string; campo?: string; erros?: Record<string, string> };
const SEM_CONEXAO: Falha = { ok: false, mensagem: "Sem conexão com o servidor agora." };

// ---------- limites (iguais ao contrato) ----------
export const LIMITE_LOGO_BYTES = LOGO_MAX_BYTES;   // 256 KB
export const TIPOS_LOGO = ["image/png", "image/jpeg", "image/webp"] as const;
export type TipoLogo = (typeof TIPOS_LOGO)[number];
export const CONTRASTE_MINIMO = CONTRASTE_MINIMO_CORE;
export const LIMITES_PERFIL = { nome: 80, razaoSocial: 120, telefone: 30, email: 120, endereco: 200 } as const;
export const COR_HEX = /^#[0-9a-fA-F]{6}$/;

type Papeis = readonly string[] | undefined | null;
/** Todos os papéis leem a empresa; só o dono altera. */
export const podeEditarEmpresa = (papeis: Papeis) => !!papeis?.includes("dono");

// ---------- CPF / CNPJ ----------
export const soDigitos = (t: string) => t.replace(/\D/g, "");

/** CPF (11 dígitos) ou CNPJ (14), com dígitos verificadores. Aceita máscara. */
export const documentoValido = (texto: string): boolean => validarDocumento(soDigitos(texto));
export const cpfValido = (texto: string): boolean => soDigitos(texto).length === 11 && documentoValido(texto);
export const cnpjValido = (texto: string): boolean => soDigitos(texto).length === 14 && documentoValido(texto);

/** Máscara progressiva: até 11 dígitos como CPF, de 12 a 14 como CNPJ. Ignora o que não for dígito e o excesso. */
export function formatarDocumento(texto: string): string {
  const d = soDigitos(texto).slice(0, 14);
  // Cada máscara é uma lista de tamanhos de grupo; os separadores entram entre os grupos preenchidos.
  const [grupos, separadores] = d.length <= 11 ? [[3, 3, 3, 2], [".", ".", "-"]] as const : [[2, 3, 3, 4, 2], [".", ".", "/", "-"]] as const;
  let saida = "", i = 0;
  for (let g = 0; g < grupos.length && i < d.length; g++) {
    if (g > 0) saida += separadores[g - 1];
    saida += d.slice(i, i + grupos[g]!);
    i += grupos[g]!;
  }
  return saida;
}

// ---------- cor e contraste ----------
/** Razão de contraste da cor com texto branco (de 1 a 21); a mesma conta do servidor (@esquadro/core). */
export const contrasteComBranco = (hex: string): number => contrasteCore(hex) ?? 0;
export const corTemContraste = (hex: string) => COR_HEX.test(hex) && contrasteComBranco(hex) >= CONTRASTE_MINIMO;
/** "7,2:1", para mostrar na tela. */
export const rotuloContraste = (hex: string) => `${contrasteComBranco(hex).toFixed(1).replace(".", ",")}:1`;

// ---------- perfil ----------
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const vazio = (t: string | null | undefined) => !t || !t.trim();

/** Mensagens por campo; vazio = tudo certo. */
export function validarPerfil(r: RascunhoPerfil): Record<string, string> {
  const e: Record<string, string> = {};
  const nome = (r.nome ?? "").trim();
  if (!nome) e.nome = "Informe o nome da empresa: ele aparece na proposta.";
  else if (nome.length > LIMITES_PERFIL.nome) e.nome = `O nome pode ter até ${LIMITES_PERFIL.nome} caracteres.`;
  for (const [campo, rotulo] of [["razaoSocial", "A razão social"], ["telefone", "O telefone"], ["endereco", "O endereço"]] as const) {
    if ((r[campo] ?? "").trim().length > LIMITES_PERFIL[campo]) e[campo] = `${rotulo} pode ter até ${LIMITES_PERFIL[campo]} caracteres.`;
  }
  if (!vazio(r.email)) {
    const m = r.email!.trim();
    if (m.length > LIMITES_PERFIL.email) e.email = `O e-mail pode ter até ${LIMITES_PERFIL.email} caracteres.`;
    else if (!EMAIL.test(m)) e.email = "Informe um e-mail válido, como contato@suaempresa.com.br.";
  }
  if (!vazio(r.documento) && !documentoValido(r.documento!)) {
    const n = soDigitos(r.documento!).length;
    e.documento = n === 11 || n === 14 ? "CPF ou CNPJ inválido: confira os números." : "O CPF tem 11 dígitos e o CNPJ tem 14.";
  }
  if (!vazio(r.cor)) {
    const c = r.cor!.trim();
    if (!COR_HEX.test(c)) e.cor = "Use o formato #RRGGBB, por exemplo #1F4E79.";
    else if (!corTemContraste(c)) e.cor = `Contraste insuficiente com texto branco (${rotuloContraste(c)}). O mínimo é 4,5:1: escolha uma cor mais escura.`;
  }
  return e;
}

/** Corpo do PUT: textos aparados, vazio vira null e o documento segue só com dígitos. */
export function montarPerfil(r: RascunhoPerfil): PerfilEmpresa {
  const opc = (t: string | null) => (vazio(t) ? null : t!.trim());
  return {
    nome: (r.nome ?? "").trim(),
    razaoSocial: opc(r.razaoSocial),
    documento: vazio(r.documento) ? null : soDigitos(r.documento!),
    telefone: opc(r.telefone),
    email: opc(r.email),
    endereco: opc(r.endereco),
    cor: opc(r.cor),
  };
}

/** Rascunho do formulário a partir do perfil salvo (documento com máscara). */
export const rascunhoDoPerfil = (p: PerfilEmpresa): { [K in keyof PerfilEmpresa]: string } => ({
  nome: p.nome, razaoSocial: p.razaoSocial ?? "", documento: p.documento ? formatarDocumento(p.documento) : "",
  telefone: p.telefone ?? "", email: p.email ?? "", endereco: p.endereco ?? "", cor: p.cor ?? "",
});

// ---------- logo ----------
/** Confere tipo e tamanho antes de enviar (o servidor confere de novo, pelo conteúdo e pelas dimensões). Devolve a mensagem ou null. */
export function validarLogo(arquivo: { type: string; size: number; name?: string }): string | null {
  const tipo = arquivo.type.toLowerCase();
  if (tipo === "image/svg+xml" || /\.svgz?$/i.test(arquivo.name ?? "")) return "SVG não é aceito, porque pode carregar scripts. Envie a logo em PNG, JPEG ou WebP.";
  if (!(TIPOS_LOGO as readonly string[]).includes(tipo)) return "Tipo de arquivo não aceito. Envie a logo em PNG, JPEG ou WebP.";
  if (arquivo.size <= 0) return "O arquivo está vazio.";
  if (arquivo.size > LIMITE_LOGO_BYTES) return `A logo tem ${Math.ceil(arquivo.size / 1024)} KB e o limite é ${LIMITE_LOGO_BYTES / 1024} KB. Reduza o arquivo e envie de novo.`;
  return null;
}

export const urlLogo = (logo: Pick<LogoEmpresa, "hash">) => `/v1/empresa/logo?v=${encodeURIComponent(logo.hash)}`;

// ---------- configuração comercial ----------
export type ChaveConfig = keyof ConfigComercial;
interface CampoConfig { chave: ChaveConfig; rotulo: string; unidade: string; passo: number; inteiro?: boolean; min: number; max?: number }
export interface GrupoConfig { id: string; titulo: string; campos: CampoConfig[] }

/** Agrupado como o orçamento do editor (custos, preço, condições) mais a chapa e a serra do plano de corte. */
export const GRUPOS_CONFIG: readonly GrupoConfig[] = [
  { id: "custos", titulo: "Custos", campos: [
    { chave: "moM2", rotulo: "Mão de obra", unidade: "R$/m²", passo: 1, min: 0 },
    { chave: "instalacao", rotulo: "Instalação", unidade: "R$", passo: 10, min: 0 },
    { chave: "frete", rotulo: "Frete", unidade: "R$", passo: 10, min: 0 },
    { chave: "perdaFita", rotulo: "Perda de fita", unidade: "%", passo: 1, min: 0 },
  ] },
  { id: "preco", titulo: "Preço", campos: [
    { chave: "margem", rotulo: "Margem de lucro", unidade: "%", passo: 1, min: 0 },
    { chave: "impostos", rotulo: "Impostos", unidade: "%", passo: 0.5, min: 0, max: 100 },
    { chave: "descontoVista", rotulo: "Desconto à vista", unidade: "%", passo: 0.5, min: 0, max: 100 },
    { chave: "parcelas", rotulo: "Parcelas", unidade: "x", passo: 1, inteiro: true, min: 1 },
  ] },
  { id: "condicoes", titulo: "Condições da proposta", campos: [
    { chave: "prazo", rotulo: "Prazo de entrega", unidade: "dias", passo: 1, inteiro: true, min: 0 },
    { chave: "validade", rotulo: "Validade da proposta", unidade: "dias", passo: 1, inteiro: true, min: 0 },
    { chave: "garantia", rotulo: "Garantia", unidade: "meses", passo: 1, inteiro: true, min: 0 },
  ] },
  { id: "chapa", titulo: "Chapa e serra", campos: [
    { chave: "sheetL", rotulo: "Chapa · comprimento", unidade: "mm", passo: 10, inteiro: true, min: 1 },
    { chave: "sheetW", rotulo: "Chapa · largura", unidade: "mm", passo: 10, inteiro: true, min: 1 },
    { chave: "kerf", rotulo: "Espessura da serra", unidade: "mm", passo: 1, inteiro: true, min: 0 },
    { chave: "trim", rotulo: "Refilo por lado", unidade: "mm", passo: 1, inteiro: true, min: 0 },
  ] },
];
export const MODOS_COBRANCA: readonly { valor: "inteira" | "area"; rotulo: string }[] = [
  { valor: "inteira", rotulo: "Chapa inteira" }, { valor: "area", rotulo: "Por área utilizada" },
];
const CHAVES_CONFIG = Object.keys(CONFIG_PADRAO) as ChaveConfig[];

/** Completa o que faltar com o padrão do sistema e descarta o que não for da configuração. */
export function completarConfig(c: Partial<Record<string, unknown>> | null | undefined): ConfigComercial {
  const out: Record<string, unknown> = { ...CONFIG_PADRAO };
  for (const k of CHAVES_CONFIG) {
    const v = c?.[k];
    if (k === "chargeMode" ? v === "inteira" || v === "area" : typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out as unknown as ConfigComercial;
}

/** Mensagens por campo da configuração (campos vazios contam como inválidos). */
export function validarConfig(c: Partial<Record<ChaveConfig, number | string | null>>): Record<string, string> {
  const e: Record<string, string> = {};
  for (const g of GRUPOS_CONFIG) {
    for (const f of g.campos) {
      const v = c[f.chave];
      const rotulo = f.rotulo;
      if (v === null || v === undefined || v === "" || typeof v !== "number" || !Number.isFinite(v)) e[f.chave] = `${rotulo}: informe um número.`;
      else if (f.inteiro && !Number.isInteger(v)) e[f.chave] = `${rotulo}: use um número inteiro.`;
      else if (v < f.min) e[f.chave] = f.min === 0 ? `${rotulo}: não pode ser negativo.` : `${rotulo}: o mínimo é ${f.min}.`;
      else if (f.max !== undefined && v > f.max) e[f.chave] = `${rotulo}: o máximo é ${f.max}.`;
    }
  }
  if (c.chargeMode !== "inteira" && c.chargeMode !== "area") e.chargeMode = "Escolha como cobrar a chapa.";
  return e;
}

/**
 * Aplica o padrão da empresa às configurações de um projeto novo (ou de um projeto que opta por ele).
 * Só entram campos conhecidos e válidos; o resto segue o que o projeto já tem.
 */
export function aplicarPadraoEmpresa<T extends Partial<ConfigProjeto>>(settings: T, padrao: Partial<ConfigProjeto> | null | undefined): T & Partial<ConfigProjeto> {
  if (!padrao) return settings;
  return { ...settings, ...camposDoPadrao(padrao) };
}

/** Os campos do padrão que valem (números finitos; modo de cobrança conhecido). */
export function camposDoPadrao(padrao: Partial<ConfigProjeto>): Partial<ConfigProjeto> {
  const out: Record<string, unknown> = {};
  for (const k of CHAVES_CONFIG) {
    const v = (padrao as Record<string, unknown>)[k];
    if (k === "chargeMode" ? v === "inteira" || v === "area" : typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out as Partial<ConfigProjeto>;
}

// ---------- API ----------
interface Problema { codigo?: string; title?: string; detail?: string; erros?: { campo?: string; mensagem?: string }[] }
type Contexto = "leitura" | "perfil" | "config" | "logo";

/** Mensagem legível a partir de uma resposta de erro (problem+json), pelo status e pelo código do servidor. */
export async function erroHttp(r: Response, contexto: Contexto = "leitura"): Promise<Falha> {
  const p = (await r.json().catch(() => ({}))) as Problema;
  const falha = (mensagem: string, campo?: string): Falha => ({ ok: false, mensagem, ...(campo ? { campo, erros: { [campo]: mensagem } } : {}) });
  if (r.status === 401) return falha("Sua sessão expirou. Entre de novo para continuar.");
  if (r.status === 403) return falha(contexto === "leitura" ? "Seu papel não permite ver os dados da empresa." : "Só o dono da empresa pode alterar o perfil, a logo e o padrão comercial.");
  if (r.status === 413) return falha(`A logo passa de ${LIMITE_LOGO_BYTES / 1024} KB. Reduza o arquivo e envie de novo.`, "logo");
  if (r.status === 415) return falha("Tipo de arquivo não aceito. Envie a logo em PNG, JPEG ou WebP (SVG não é aceito).", "logo");
  if (r.status === 422) {
    if (p.codigo === "EMPRESA_DOCUMENTO_INVALIDO") return falha("CPF ou CNPJ inválido: confira os números.", "documento");
    if (p.codigo === "EMPRESA_COR_SEM_CONTRASTE") return falha("Esta cor não tem contraste suficiente com texto branco (o mínimo é 4,5:1). Escolha uma cor mais escura.", "cor");
    if (p.codigo === "EMPRESA_LOGO_INVALIDA") return falha("O conteúdo do arquivo não confere com o tipo da imagem, ou ela passa de 1024 px no maior lado.", "logo");
    const primeiro = p.erros?.find((x) => x.mensagem);
    if (primeiro) return falha(primeiro.mensagem!, primeiro.campo);
    return falha("Algum campo está inválido. Confira os dados e tente de novo.");
  }
  return falha("Não foi possível concluir agora. Tente de novo.");
}

const texto = (v: unknown) => (typeof v === "string" ? v : null);
/** Resposta do servidor → Empresa completa (campos ausentes ganham o padrão). */
function lerEmpresa(j: unknown): Empresa {
  const o = (j ?? {}) as { perfil?: Record<string, unknown>; configComercial?: Record<string, unknown>; logo?: LogoEmpresa | null; atualizadaEm?: string | null };
  const p = o.perfil ?? {};
  return {
    perfil: { nome: texto(p.nome) ?? "", razaoSocial: texto(p.razaoSocial), documento: texto(p.documento), telefone: texto(p.telefone), email: texto(p.email), endereco: texto(p.endereco), cor: texto(p.cor) },
    configComercial: completarConfig(o.configComercial),
    logo: o.logo ?? null,
    atualizadaEm: o.atualizadaEm ?? null,
  };
}

export function criarEmpresa(f: typeof fetch = (...a) => fetch(...a)) {
  const chamar = (url: string, init: RequestInit & { json?: unknown } = {}) => {
    const { json, ...resto } = init;
    return f(url, {
      credentials: "same-origin",
      ...resto,
      headers: { accept: "application/json", ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(resto.headers as Record<string, string> | undefined) },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
    });
  };
  type Resultado = { ok: true; empresa: Empresa } | Falha;
  async function enviar(url: string, init: RequestInit & { json?: unknown }, contexto: Contexto): Promise<Resultado> {
    let r: Response;
    try { r = await chamar(url, init); } catch { return SEM_CONEXAO; }
    if (r.status !== 200) return erroHttp(r, contexto);
    try { return { ok: true, empresa: lerEmpresa(await r.json()) }; } catch { return erroHttp(new Response(null, { status: 500 }), contexto); }
  }

  return {
    obter: () => enviar("/v1/empresa", {}, "leitura"),

    /** Valida (como o servidor) e salva o perfil. Sem rede, nada é enviado quando há campo inválido. */
    async salvarPerfil(rascunho: RascunhoPerfil): Promise<Resultado> {
      const erros = validarPerfil(rascunho);
      const [campo, mensagem] = Object.entries(erros)[0] ?? [];
      if (campo) return { ok: false, mensagem: mensagem!, campo, erros };
      return enviar("/v1/empresa", { method: "PUT", json: montarPerfil(rascunho) }, "perfil");
    },

    /** Salva o padrão comercial dos projetos novos (projetos existentes não mudam). */
    async salvarConfig(config: Partial<Record<ChaveConfig, number | string | null>>): Promise<Resultado> {
      const erros = validarConfig(config);
      const [campo, mensagem] = Object.entries(erros)[0] ?? [];
      if (campo) return { ok: false, mensagem: mensagem!, campo, erros };
      return enviar("/v1/empresa/config-comercial", { method: "PUT", json: camposDoPadrao(config as Partial<ConfigProjeto>) }, "config");
    },

    /** PUT binário com o content-type do próprio arquivo. */
    async enviarLogo(arquivo: Blob & { name?: string }): Promise<Resultado> {
      const erro = validarLogo(arquivo);
      if (erro) return { ok: false, mensagem: erro, campo: "logo", erros: { logo: erro } };
      return enviar("/v1/empresa/logo", { method: "PUT", headers: { "content-type": arquivo.type.toLowerCase() }, body: arquivo }, "logo");
    },

    async removerLogo(): Promise<{ ok: true } | Falha> {
      let r: Response;
      try { r = await chamar("/v1/empresa/logo", { method: "DELETE" }); } catch { return SEM_CONEXAO; }
      return r.status === 204 || r.status === 200 ? { ok: true } : erroHttp(r, "logo");
    },
  };
}

export type EmpresaApi = ReturnType<typeof criarEmpresa>;

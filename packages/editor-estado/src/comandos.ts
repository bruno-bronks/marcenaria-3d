import { ESTRATEGIAS_CORTE, validarModulo, type Modulo, type OverridePeca, type Violacao } from "@esquadro/core";
import { CAMPOS_REMOVIVEIS, type CamposModulo, type Comando, type ProjetoEditor, type ResultadoAplicacao } from "./tipos";

export interface OpcoesAplicar {
  /** false em desfazer/refazer/reproduzir: o estado-alvo já foi válido antes. */
  validar?: boolean;
}

const falha = (codigo: string, mensagem: string, campo?: string): ResultadoAplicacao =>
  ({ ok: false, violacoes: [{ codigo, mensagem, ...(campo ? { campo } : {}) }] });

const naoEncontrado = (id: string) => falha("MODULO_NAO_ENCONTRADO", `Módulo ${id} não existe neste projeto.`);

/** Valores numéricos devem ser finitos e não negativos; dimensões do ambiente, positivas. */
function numerosValidos(campos: Record<string, unknown>, positivo: boolean): Violacao[] {
  const out: Violacao[] = [];
  for (const [campo, v] of Object.entries(campos)) {
    if (typeof v !== "number") continue;
    if (!Number.isFinite(v) || v < 0 || (positivo && v === 0))
      out.push({ campo, codigo: "VALOR_INVALIDO", mensagem: `O valor de ${campo} precisa ser um número ${positivo ? "positivo" : "não negativo"}.` });
  }
  return out;
}

/** Guarda os valores antigos exatamente das chaves alteradas (para o comando inverso). */
function anteriores<T extends object>(alvo: T, campos: Partial<T>): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(campos) as (keyof T)[]) out[k] = alvo[k];
  return out;
}

/** Inverso de `modulo.alterar`: campo removível que não existia volta como `null` (remoção), que sobrevive ao JSON. */
function anterioresDoModulo(antes: Modulo, campos: CamposModulo): CamposModulo {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(campos)) {
    const tinha = Object.prototype.hasOwnProperty.call(antes, k) && (antes as unknown as Record<string, unknown>)[k] !== undefined;
    out[k] = tinha ? (antes as unknown as Record<string, unknown>)[k] : (CAMPOS_REMOVIVEIS as readonly string[]).includes(k) ? null : undefined;
  }
  return out as CamposModulo;
}

/** Aplica os campos; `null` remove (só nos removíveis). Devolve null se pedirem para remover um campo obrigatório. */
function comCampos(antes: Modulo, campos: CamposModulo): Modulo | null {
  const depois: Record<string, unknown> = { ...antes };
  for (const [k, v] of Object.entries(campos)) {
    if (v === null || v === undefined) {
      if (!(CAMPOS_REMOVIVEIS as readonly string[]).includes(k)) { if (v === null) return null; continue; }
      delete depois[k];
    } else depois[k] = v;
  }
  return depois as unknown as Modulo;
}

/**
 * Bloqueia só violações NOVAS ou nos campos alterados: um módulo herdado inválido do protótipo
 * continua editável (o usuário pode corrigi-lo aos poucos), mas nenhuma edição piora o módulo.
 */
function violacoesIntroduzidas(antes: Modulo, depois: Modulo, campos: CamposModulo): Violacao[] {
  const vAntes = new Set(validarModulo(antes).map((v) => `${v.campo}|${v.mensagem}`));
  const alterados = new Set(Object.keys(campos));
  return validarModulo(depois).filter((v) => (v.campo && alterados.has(v.campo)) || !vAntes.has(`${v.campo}|${v.mensagem}`));
}

function comOverride(m: Modulo, chave: string, ov: OverridePeca | null): Modulo {
  const novo = { ...m.ov };
  if (ov === null) delete novo[chave]; else novo[chave] = ov;
  return { ...m, ov: novo };
}

/** Aplica um comando de forma pura e devolve o novo projeto e o comando inverso. */
export function aplicar(p: ProjetoEditor, c: Comando, opts: OpcoesAplicar = {}): ResultadoAplicacao {
  const validar = opts.validar !== false;
  switch (c.t) {
    case "projeto.renomear": {
      if (validar && !c.nome.trim()) return falha("VALOR_INVALIDO", "O nome do projeto não pode ficar vazio.", "name");
      return { ok: true, projeto: { ...p, name: c.nome }, inverso: { t: "projeto.renomear", nome: p.name } };
    }
    case "ambiente.alterar": {
      const v = validar ? numerosValidos(c.campos, true) : [];
      // Medidas estimadas por fotos (SPEC-006 R27, Z44): só booleano; "true" em texto não pode escapar do bloqueio.
      if (validar && "medidasEstimadas" in c.campos && typeof c.campos.medidasEstimadas !== "boolean")
        v.push({ campo: "medidasEstimadas", codigo: "VALOR_INVALIDO", mensagem: "O valor de medidasEstimadas precisa ser verdadeiro ou falso." });
      if (v.length) return { ok: false, violacoes: v };
      const inverso = anteriores(p.room, c.campos);
      // Ausente vale false; o inverso leva false (e não undefined, que some no JSON e deixaria a marca ligada no servidor).
      if ("medidasEstimadas" in c.campos && inverso.medidasEstimadas === undefined) inverso.medidasEstimadas = false;
      return { ok: true, projeto: { ...p, room: { ...p.room, ...c.campos } }, inverso: { t: "ambiente.alterar", campos: inverso } };
    }
    case "cliente.alterar":
      return { ok: true, projeto: { ...p, client: { ...p.client, ...c.campos } }, inverso: { t: "cliente.alterar", campos: anteriores(p.client, c.campos) } };
    case "config.alterar": {
      const v = validar ? numerosValidos(c.campos, false) : [];
      if (validar && "corte" in c.campos && !(ESTRATEGIAS_CORTE as readonly unknown[]).includes(c.campos.corte))
        v.push({ campo: "corte", codigo: "VALOR_INVALIDO", mensagem: `Estratégia de corte desconhecida. Use ${ESTRATEGIAS_CORTE.join(" ou ")}.` });
      if (v.length) return { ok: false, violacoes: v };
      return { ok: true, projeto: { ...p, settings: { ...p.settings, ...c.campos } }, inverso: { t: "config.alterar", campos: anteriores(p.settings, c.campos) } };
    }
    case "modulo.adicionar": {
      if (p.modules.some((m) => m.id === c.modulo.id)) return falha("MODULO_ID_DUPLICADO", "Já existe um módulo com este identificador.", "id");
      if (validar) { const v = validarModulo(c.modulo); if (v.length) return { ok: false, violacoes: v }; }
      const i = c.indice === undefined ? p.modules.length : Math.max(0, Math.min(c.indice, p.modules.length));
      const modules = [...p.modules.slice(0, i), c.modulo, ...p.modules.slice(i)];
      return { ok: true, projeto: { ...p, modules }, inverso: { t: "modulo.remover", id: c.modulo.id } };
    }
    case "modulo.remover": {
      const i = p.modules.findIndex((m) => m.id === c.id);
      if (i < 0) return naoEncontrado(c.id);
      return { ok: true, projeto: { ...p, modules: p.modules.filter((m) => m.id !== c.id) }, inverso: { t: "modulo.adicionar", modulo: p.modules[i]!, indice: i } };
    }
    case "modulo.alterar": {
      const i = p.modules.findIndex((m) => m.id === c.id);
      if (i < 0) return naoEncontrado(c.id);
      const antes = p.modules[i]!;
      const depois = comCampos(antes, c.campos);
      if (!depois) return { ok: false, violacoes: [{ campo: Object.keys(c.campos).find((k) => (c.campos as Record<string, unknown>)[k] === null), codigo: "MODULO_PARAMETRO_INVALIDO", mensagem: "Este campo do módulo não pode ser removido." }] };
      if (validar) { const v = violacoesIntroduzidas(antes, depois, c.campos); if (v.length) return { ok: false, violacoes: v }; }
      const modules = p.modules.map((m, j) => (j === i ? depois : m));
      return { ok: true, projeto: { ...p, modules }, inverso: { t: "modulo.alterar", id: c.id, campos: anterioresDoModulo(antes, c.campos) } };
    }
    case "peca.override": {
      const i = p.modules.findIndex((m) => m.id === c.moduloId);
      if (i < 0) return naoEncontrado(c.moduloId);
      const m = p.modules[i]!;
      const anterior = Object.prototype.hasOwnProperty.call(m.ov, c.chave) ? m.ov[c.chave]! : null;
      const modules = p.modules.map((x, j) => (j === i ? comOverride(m, c.chave, c.override) : x));
      return { ok: true, projeto: { ...p, modules }, inverso: { t: "peca.override", moduloId: c.moduloId, chave: c.chave, override: anterior } };
    }
  }
}

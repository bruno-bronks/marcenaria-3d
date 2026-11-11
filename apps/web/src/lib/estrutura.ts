// Texto dos avisos de validação estrutural (RF-014, SPEC-001 R20–R25): sem jargão no texto principal ("envergar"),
// com o termo técnico ("flecha") só no detalhe. Números com vírgula decimal.
import { CARGA_USO, USOS, USO_PADRAO, type AvisoEstrutural, type OrigemE, type TipoModulo, type UsoModulo } from "@esquadro/core";
import { n1 } from "./formato";

/** Como o uso aparece no meio de uma frase ("com livros"). */
export const USO_NA_FRASE: Readonly<Record<UsoModulo, string>> = { livros: "livros", louca: "louça", roupas: "roupas", decoracao: "objetos de decoração" };
/** Como o uso aparece no seletor. */
export const USO_ROTULO: Readonly<Record<UsoModulo, string>> = { livros: "Livros", louca: "Louça e mantimentos", roupas: "Roupas", decoracao: "Decoração" };

export const NIVEL_ROTULO: Readonly<Record<AvisoEstrutural["nivel"], string>> = { atencao: "Atenção", critico: "Crítico" };

const kgM = (uso: UsoModulo) => `${CARGA_USO[uso]} kg/m`;

/** Opções do seletor "Uso das prateleiras"; a primeira ("") remove o campo e vale o padrão do tipo. */
export function opcoesUso(tipo: TipoModulo): { valor: "" | UsoModulo; rotulo: string }[] {
  const padrao = USO_PADRAO[tipo];
  return [
    { valor: "", rotulo: `Padrão do tipo (${padrao ? USO_ROTULO[padrao].toLowerCase() : "sem prateleira"})` },
    ...USOS.map((u) => ({ valor: u, rotulo: `${USO_ROTULO[u]} (${kgM(u)})` })),
  ];
}

/** Tipos sem prateleira (painel e tampo) não têm o seletor. */
export const temUso = (tipo: TipoModulo) => USO_PADRAO[tipo] !== null;

/** Campos do comando `modulo.alterar` para o valor do seletor: "" (padrão) remove o campo com `null`, que sobrevive ao JSON da sincronização. */
export const camposDeUso = (valor: string): { uso: UsoModulo | null } => ({ uso: (USOS as readonly string[]).includes(valor) ? (valor as UsoModulo) : null });

/** "Prateleira 1 do Estante: deve envergar 6,8 mm com livros (50 kg/m) — limite 2,6 mm." */
export function mensagemAviso(a: AvisoEstrutural, nomeModulo: string): string {
  return `${a.nomePeca} do ${nomeModulo}: deve envergar ${n1(a.flecha)} mm com ${USO_NA_FRASE[a.uso]} (${kgM(a.uso)}) — limite ${n1(a.limiteAtencao)} mm.`;
}

export const ORIGEM_E_ROTULO: Readonly<Record<OrigemE, string>> = {
  catalogo: "ficha do catálogo", MDF: "padrão do MDF", MDP: "padrão do MDP", desconhecido: "substrato desconhecido, considerado MDP",
};

/** Frases de sugestão: "Use chapa de 25 mm" e/ou "divida o vão para até 590 mm" (sem espessura quando nenhuma atende). */
export function sugestoes(a: AvisoEstrutural): string[] {
  const vao = `divida o vão para até ${n1(a.sugestao.vaoMaximo)} mm`;
  if (a.sugestao.espessura === null) return [`${vao[0]!.toUpperCase()}${vao.slice(1)}.`];
  return [`Use chapa de ${n1(a.sugestao.espessura)} mm`, `ou ${vao}.`];
}

/** Texto único da sugestão, para leitores de tela e testes: "Use chapa de 25 mm ou divida o vão para até 590 mm." */
export const sugestaoTexto = (a: AvisoEstrutural) => sugestoes(a).join(" ");

/** Linhas de detalhe do aviso (módulo selecionado). */
export function detalhesAviso(a: AvisoEstrutural, nomeMaterial: string = a.material): { rotulo: string; valor: string }[] {
  return [
    { rotulo: "Vão", valor: `${n1(a.vao)} mm (profundidade ${n1(a.profundidade)} mm)` },
    { rotulo: "Espessura", valor: `${n1(a.espessura)} mm` },
    { rotulo: "Material", valor: nomeMaterial },
    { rotulo: "Rigidez (E)", valor: `${n1(a.E)} MPa — ${ORIGEM_E_ROTULO[a.origemE]}` },
    { rotulo: "Envergamento (flecha)", valor: `${n1(a.flecha)} mm agora; com o tempo, até ${n1(a.flechaLongoPrazo)} mm` },
    { rotulo: "Limites", valor: `atenção acima de ${n1(a.limiteAtencao)} mm; crítico acima de ${n1(a.limiteCritico)} mm` },
  ];
}

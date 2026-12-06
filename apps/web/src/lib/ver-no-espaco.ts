// "Ver no meu espaço" (F7.2, SPEC-008 R11–R16, ADR-0029): o projeto vira GLB (Android, WebXR) e USDZ (iPhone, AR Quick Look)
// no próprio navegador, pelo core. Nada vai ao servidor; o diálogo cria URLs blob: e as revoga ao fechar.
import { buscarItem, cenaAr, escreverGlb, escreverUsdz, type EntradaAr, type ItemCatalogo, type Modulo } from "@esquadro/core";

export const TIPO_GLB = "model/gltf-binary";
export const TIPO_USDZ = "model/vnd.usdz+zip";

export const ROTULO_VER_NO_ESPACO = "Ver no meu espaço";
/** Botão ao lado do anterior (F7.3b, SPEC-008 R24). Fica aqui, e não em `movel-na-foto.ts`, para os botões não puxarem o diálogo para o chunk principal. */
export const ROTULO_MOVEL_NA_FOTO = "Móvel na foto";
/** R14: aparelho sem realidade aumentada pelo navegador. */
export const MENSAGEM_SEM_AR = "Este aparelho não abre a realidade aumentada pelo navegador. No celular, use o Chrome no Android ou o Safari no iPhone.";
/** R15: projeto com `room.medidasEstimadas`. */
export const AVISO_MEDIDAS_ESTIMADAS_AR = "As medidas deste projeto ainda são estimadas por fotos.";
export const MENSAGEM_PROJETO_VAZIO = "Adicione um módulo ao projeto para vê-lo no seu espaço.";
export const MENSAGEM_FALHA_GERAR = "Não foi possível preparar o modelo para a realidade aumentada. Tente novamente.";
export const MENSAGEM_FALHA_VISUALIZADOR = "Não foi possível carregar o visualizador agora. Verifique a conexão e tente novamente.";

export interface ArquivosAr { glb: Blob; usdz: Blob }
export type ResultadoVerNoEspaco = ({ ok: true } & ArquivosAr) | { ok: false; mensagem: string };

export type CorDoItem = EntradaAr["cor"];

/** Cor do item do catálogo efetivo do editor (ref sem item vira `undefined`: o core usa a cor neutra). */
export function corDoCatalogo(catalogo: readonly ItemCatalogo[]): CorDoItem {
  return (ref) => {
    const item = buscarItem(catalogo, ref);
    return item ? { cor: item.cor, tex: item.tex } : undefined;
  };
}

/** Cor a partir de `cena.materiais` da proposta pública (referência → `{ cor, tex }`). */
export function corDosMateriais(materiais: Readonly<Record<string, { cor: string; tex?: string }>>): CorDoItem {
  return (ref) => (Object.hasOwn(materiais, ref) ? { cor: materiais[ref]!.cor, tex: materiais[ref]!.tex } : undefined);
}

/**
 * Gera o GLB e o USDZ do projeto inteiro ou, com `moduloId`, de um módulo só.
 * Puro (o core não usa relógio nem acaso); os Blobs nascem aqui para o diálogo só cuidar das URLs.
 */
export function gerarArquivosAr(entrada: { modulos: Modulo[]; cor: CorDoItem }, moduloId?: string): ResultadoVerNoEspaco {
  try {
    const r = cenaAr(entrada, moduloId === undefined ? {} : { moduloId });
    if (!r.ok) return { ok: false, mensagem: r.erro === "AR_PROJETO_VAZIO" ? MENSAGEM_PROJETO_VAZIO : r.mensagem };
    // Uint8Array → Blob: copia para um ArrayBuffer próprio (o TypeScript 5.7 distingue ArrayBufferLike).
    const glb = new Blob([escreverGlb(r.cena).slice()], { type: TIPO_GLB });
    const usdz = new Blob([escreverUsdz(r.cena).slice()], { type: TIPO_USDZ });
    return { ok: true, glb, usdz };
  } catch {
    // Módulo com dados fora do esperado (por exemplo, uma proposta antiga): o cliente vê a mensagem, não uma tela quebrada.
    return { ok: false, mensagem: MENSAGEM_FALHA_GERAR };
  }
}

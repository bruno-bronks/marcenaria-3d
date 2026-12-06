// "Móvel na foto" (F7.3b, SPEC-008 R17–R25, ADR-0030): a lógica pura da tela. O usuário marca os 4 cantos de um retângulo no chão
// da foto e informa as duas medidas; o core (`calibrarFoto`, Z46) estima a câmera; o móvel é desenhado por cima da foto e
// arrastado pelo chão. Aqui ficam a marcação, as mensagens, a posição do móvel, a transformação das malhas e os textos da
// imagem final. O desenho (three.js) fica em `movel-na-foto-render.ts`; a tela, em `ui/MovelNaFoto.svelte`.
import {
  MEDIDA_FOTO_MAX_MM, MEDIDA_FOTO_MIN_MM, calibrarFoto, projetar, toqueParaChao,
  type CalibracaoFoto, type CameraFoto, type MalhaAr, type Ponto2,
} from "@esquadro/core";
import { ROTULO_MOVEL_NA_FOTO } from "./ver-no-espaco";

export { ROTULO_MOVEL_NA_FOTO };

/** R23: o arquivo não leva nome de cliente. */
export const NOME_ARQUIVO_IMAGEM = "movel-na-foto.png";
export const TIPO_IMAGEM = "image/png";

/** R17: mesmo preparo da SPEC-006 R27, mas com até 2048 px no lado maior (a foto fica no aparelho). */
export const LADO_MAX_FOTO = 2048;
/** A foto não vai ao servidor: o limite só protege a memória (JPEG de ~6 MB). */
export const BASE64_MAX_FOTO = 8_000_000;
export const FINALIDADE_PREPARO = "a marcação";
export const QUADROS_MAX = 6;

export const CANTOS = 4;
/** Alvo de toque mínimo dos cantos, em px (acessibilidade). */
export const ALVO_TOQUE_PX = 44;

export const INSTRUCAO_MARCACAO =
  "Toque nos 4 cantos de um retângulo no chão, em volta: 1, 2, 3 e 4, sem pular nem cruzar. Serve um tapete, um conjunto de pisos ou um retângulo de fita crepe. " +
  "Do canto 1 ao 2 é a largura; do canto 2 ao 3, a profundidade. Arraste um canto para ajustar.";
export const MENSAGEM_DEGENERADA = "Não foi possível calcular a câmera. Fotografe o chão mais de lado e confira as medidas.";
export const MENSAGEM_IMPRECISA = "A marcação parece imprecisa. Confira os cantos e as medidas.";
export const MENSAGEM_PONTOS = "Os 4 cantos não formam um retângulo visível. Marque-os em ordem, dentro da foto, sem alinhar três deles.";
export const MENSAGEM_CANTOS_FALTAM = "Marque os 4 cantos do retângulo na foto.";
export const MENSAGEM_SEM_WEBGL = "Este navegador não conseguiu desenhar o móvel na foto (WebGL). Tente em outro navegador ou aparelho.";
export const MENSAGEM_FALHA_CARREGAR = "Não foi possível carregar o desenho agora. Verifique a conexão e tente novamente.";
export const MENSAGEM_FALHA_IMAGEM = "Não foi possível gerar a imagem. Tente novamente.";
export const MENSAGEM_FALHA_COMPARTILHAR = "Não foi possível compartilhar a imagem. Use “Salvar imagem”.";

/** R23. */
export const FRASE_SIMULACAO = "Simulação. Medidas conferidas na obra.";
export const FRASE_SIMULACAO_ESTIMADA = "Simulação com medidas estimadas por fotos.";

const MM_MIN_TEXTO = String(MEDIDA_FOTO_MIN_MM);
const MM_MAX_TEXTO = MEDIDA_FOTO_MAX_MM.toLocaleString("pt-BR");   // "20.000"

export interface TamanhoFoto { largura: number; altura: number }

// ---------- marcação dos cantos ----------

/** Mantém o ponto dentro da foto (de 0 a largura e de 0 a altura). */
export const limitarAoQuadro = ([u, v]: Ponto2, img: TamanhoFoto): Ponto2 =>
  [Math.min(img.largura, Math.max(0, u)), Math.min(img.altura, Math.max(0, v))];

/** Posição de um toque da tela (px do cliente) em pixels da foto, dada a caixa em que a foto está desenhada. */
export function paraPixelsDaFoto(cliente: { x: number; y: number }, caixa: { left: number; top: number; width: number; height: number }, img: TamanhoFoto): Ponto2 {
  if (!(caixa.width > 0 && caixa.height > 0)) return [0, 0];
  return limitarAoQuadro([((cliente.x - caixa.left) / caixa.width) * img.largura, ((cliente.y - caixa.top) / caixa.height) * img.altura], img);
}

/** Índice do ponto mais próximo de `toque` (−1 sem pontos). Empate: o primeiro. */
export function pontoMaisProximo(pontos: readonly Ponto2[], toque: Ponto2): number {
  let melhor = -1;
  let dMelhor = Infinity;
  pontos.forEach((p, i) => {
    const d = Math.hypot(p[0] - toque[0], p[1] - toque[1]);
    if (d < dMelhor) { dMelhor = d; melhor = i; }
  });
  return melhor;
}

/** Substitui o ponto `indice` por `para` (limitado à foto). Índice fora da lista: nada muda. */
export function moverPonto(pontos: readonly Ponto2[], indice: number, para: Ponto2, img: TamanhoFoto): Ponto2[] {
  if (!(indice >= 0 && indice < pontos.length)) return [...pontos];
  return pontos.map((p, i) => (i === indice ? limitarAoQuadro(para, img) : p));
}

/**
 * Toque na foto: até 4 cantos, em ordem. Com os 4 já marcados, o toque move o canto mais próximo.
 * Devolve a nova lista e o índice do canto tocado (para continuar arrastando).
 */
export function marcarCanto(pontos: readonly Ponto2[], toque: Ponto2, img: TamanhoFoto): { pontos: Ponto2[]; indice: number } {
  const t = limitarAoQuadro(toque, img);
  if (pontos.length < CANTOS) return { pontos: [...pontos, t], indice: pontos.length };
  const i = pontoMaisProximo(pontos, t);
  return { pontos: moverPonto(pontos, i, t, img), indice: i };
}

/** Desfaz o último canto marcado. */
export const desfazerCanto = (pontos: readonly Ponto2[]): Ponto2[] => pontos.slice(0, -1);

/** "Canto 2 de 4" / "Os 4 cantos estão marcados." */
export const statusDaMarcacao = (n: number): string => (n >= CANTOS ? "Os 4 cantos estão marcados. Informe as medidas e calcule." : `Marque o canto ${n + 1} de ${CANTOS}.`);

// ---------- medidas ----------

/**
 * Lê uma medida digitada em mm: "1200", "1 200", "1.200" (milhar) ou "1200,5". Vazio ou texto que não é número: `null`.
 */
export function lerMedidaMm(texto: string): number | null {
  const t = texto.replace(/\s+/g, "");
  if (!t) return null;
  const normal = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(normal)) return null;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}

export type CampoMedida = "largura" | "profundidade";
export type ResultadoMedidas = { ok: true; a: number; b: number } | { ok: false; campo: CampoMedida; mensagem: string };

/** R18: de 200 a 20 000 mm, as duas. Mensagem por campo (o primeiro com problema). */
export function validarMedidas(larguraTexto: string, profundidadeTexto: string): ResultadoMedidas {
  const confere = (texto: string, campo: CampoMedida, rotulo: string): ResultadoMedidas | number => {
    const n = lerMedidaMm(texto);
    if (n === null) return { ok: false, campo, mensagem: `Informe a ${rotulo} em milímetros.` };
    if (n < MEDIDA_FOTO_MIN_MM || n > MEDIDA_FOTO_MAX_MM)
      return { ok: false, campo, mensagem: `A ${rotulo} deve ficar entre ${MM_MIN_TEXTO} mm e ${MM_MAX_TEXTO} mm.` };
    return n;
  };
  const a = confere(larguraTexto, "largura", "largura");
  if (typeof a !== "number") return a;
  const b = confere(profundidadeTexto, "profundidade", "profundidade");
  if (typeof b !== "number") return b;
  return { ok: true, a, b };
}

// ---------- calibração ----------

export type ResultadoMarcacao =
  | { ok: true; calibracao: CalibracaoFoto; /** R20: câmera estimada com erro acima de 1% da diagonal. */ aviso: string | null }
  | { ok: false; mensagem: string; campo?: CampoMedida };

/** Valida, calibra pelo core (R19) e traduz cada recusa do R20 numa orientação. */
export function calcularMarcacao(img: TamanhoFoto, pontos: readonly Ponto2[], larguraTexto: string, profundidadeTexto: string): ResultadoMarcacao {
  if (pontos.length < CANTOS) return { ok: false, mensagem: MENSAGEM_CANTOS_FALTAM };
  const m = validarMedidas(larguraTexto, profundidadeTexto);
  if (!m.ok) return { ok: false, mensagem: m.mensagem, campo: m.campo };
  const r = calibrarFoto(img, pontos, { a: m.a, b: m.b });
  if (!r.ok) {
    if (r.erro === "FOTO_PONTOS_INVALIDOS") return { ok: false, mensagem: MENSAGEM_PONTOS };
    if (r.erro === "FOTO_MEDIDAS_INVALIDAS") return { ok: false, mensagem: `A largura e a profundidade devem ficar entre ${MM_MIN_TEXTO} mm e ${MM_MAX_TEXTO} mm.` };
    return { ok: false, mensagem: MENSAGEM_DEGENERADA };
  }
  return { ok: true, calibracao: r, aviso: r.imprecisa ? MENSAGEM_IMPRECISA : null };
}

// ---------- posição do móvel (R22) ----------

/** Onde está o centro do conjunto (X = Z = 0 na `cenaAr`) no mundo, em mm, e o giro em torno de Y, em graus. */
export interface PoseMovel { xMm: number; zMm: number; giroGraus: number }

/** Quanto o móvel pode se afastar do centro do retângulo marcado, em mm (evita arrastar para o horizonte). */
export const AFASTAMENTO_MAX_MM = 60_000;

export const PASSOS_GIRO = [90, 5] as const;

/** R22: o móvel começa centrado no retângulo marcado. */
export function poseInicial(c: Pick<CalibracaoFoto, "retanguloChao">): PoseMovel {
  const q = c.retanguloChao;
  return { xMm: q.reduce((s, p) => s + p[0], 0) / q.length, zMm: q.reduce((s, p) => s + p[1], 0) / q.length, giroGraus: 0 };
}

const normalizarGraus = (g: number): number => {
  let r = ((g + 180) % 360 + 360) % 360 - 180;   // (−180, 180]
  if (r === -180) r = 180;
  return Math.round(r * 1e6) / 1e6 + 0;
};

/**
 * Gira o móvel `graus` em torno de Y (positivo = anti-horário visto de cima, o `rotation.y` do three.js; o mundo é destro, então
 * isso vale também para a foto). O giro fica em (−180°, 180°].
 */
export const girarPose = (p: PoseMovel, graus: number): PoseMovel => ({ ...p, giroGraus: normalizarGraus(p.giroGraus + graus) });

/** Mantém a posição a até `AFASTAMENTO_MAX_MM` do centro do retângulo marcado. */
export function limitarPose(p: PoseMovel, centro: Pick<PoseMovel, "xMm" | "zMm">): PoseMovel {
  const dx = p.xMm - centro.xMm;
  const dz = p.zMm - centro.zMm;
  const d = Math.hypot(dx, dz);
  if (!(d > AFASTAMENTO_MAX_MM)) return p;
  const k = AFASTAMENTO_MAX_MM / d;
  return { ...p, xMm: centro.xMm + dx * k, zMm: centro.zMm + dz * k };
}

/** Arraste pelo chão: o móvel acompanha o deslocamento do ponto do chão sob o dedo (`inicio` → `atual`, em mm). */
export function moverPorArrasto(inicial: PoseMovel, inicio: Ponto2, atual: Ponto2): PoseMovel {
  return { ...inicial, xMm: inicial.xMm + (atual[0] - inicio[0]), zMm: inicial.zMm + (atual[1] - inicio[1]) };
}

/**
 * Teclado: empurra o móvel `du`, `dv` pixels na tela (a partir de onde o centro dele aparece) e devolve a nova pose.
 * `null` se o ponto novo não toca o chão.
 */
export function deslocarNaTela(camera: CameraFoto, pose: PoseMovel, du: number, dv: number): PoseMovel | null {
  const [u, v] = projetar(camera, [pose.xMm, 0, pose.zMm]);
  const alvo = toqueParaChao(camera, [u + du, v + dv]);
  return alvo === null ? null : { ...pose, xMm: alvo[0], zMm: alvo[1] };
}

/** Giro em Y igual ao do three.js (`rotation.y = θ`), em torno da origem do móvel. */
function girarY(x: number, z: number, c: number, s: number): [number, number] { return [x * c + z * s, -x * s + z * c]; }

/**
 * R21/R22: posiciona uma malha da `cenaAr` (centrada em X = Z = 0, em metros) na pose: gira em Y e translada (mm → m).
 * As normais só giram. Devolve arrays novos.
 */
export function aplicarPose(malha: Pick<MalhaAr, "posicoes" | "normais">, pose: PoseMovel): { posicoes: number[]; normais: number[] } {
  const rad = (pose.giroGraus * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const tx = pose.xMm / 1000;
  const tz = pose.zMm / 1000;
  const posicoes: number[] = [];
  const normais: number[] = [];
  for (let i = 0; i + 2 < malha.posicoes.length; i += 3) {
    const [x, z] = girarY(malha.posicoes[i]!, malha.posicoes[i + 2]!, c, s);
    posicoes.push(x + tx, malha.posicoes[i + 1]!, z + tz);
  }
  for (let i = 0; i + 2 < malha.normais.length; i += 3) {
    const [x, z] = girarY(malha.normais[i]!, malha.normais[i + 2]!, c, s);
    normais.push(x, malha.normais[i + 1]!, z);
  }
  return { posicoes, normais };
}

export interface Pegada { minX: number; maxX: number; minZ: number; maxZ: number }
/** Altura (m) até a qual uma peça ainda "toca" o chão para a sombra de contato (pés, rodapés, base). */
export const ALTURA_CONTATO_M = 0.2;

/**
 * Caixa em X e Z (m) das malhas que encostam no chão: é onde cabe a sombra de contato. Um aéreo sozinho não tem sombra no chão
 * (`null`).
 */
export function pegadaNoChao(malhas: readonly Pick<MalhaAr, "posicoes">[]): Pegada | null {
  let r: Pegada | null = null;
  for (const m of malhas) {
    let minY = Infinity;
    for (let i = 1; i < m.posicoes.length; i += 3) minY = Math.min(minY, m.posicoes[i]!);
    if (!(minY < ALTURA_CONTATO_M)) continue;
    for (let i = 0; i + 2 < m.posicoes.length; i += 3) {
      const x = m.posicoes[i]!;
      const z = m.posicoes[i + 2]!;
      r = r === null ? { minX: x, maxX: x, minZ: z, maxZ: z } : { minX: Math.min(r.minX, x), maxX: Math.max(r.maxX, x), minZ: Math.min(r.minZ, z), maxZ: Math.max(r.maxZ, z) };
    }
  }
  return r;
}

// ---------- imagem final (R23) ----------

/** Linhas do canto da imagem: o nome da marcenaria (quando há) e a frase da simulação (R23). Sem nome de cliente. */
export function linhasDoCanto(nomeMarcenaria: string | null | undefined, medidasEstimadas: boolean): string[] {
  const frase = medidasEstimadas ? FRASE_SIMULACAO_ESTIMADA : FRASE_SIMULACAO;
  const nome = (nomeMarcenaria ?? "").trim();
  return nome ? [nome, frase] : [frase];
}

// ---------- arquivo e compartilhamento ----------

type NavegadorCompartilha = { canShare?: (dados: ShareData) => boolean; share?: (dados: ShareData) => Promise<void> };

/** O aparelho abre o compartilhamento de arquivos de imagem (Web Share API nível 2)? */
export function podeCompartilhar(nav: NavegadorCompartilha | undefined): boolean {
  if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
  try { return nav.canShare({ files: [new File([new Uint8Array(1)], NOME_ARQUIVO_IMAGEM, { type: TIPO_IMAGEM })] }); }
  catch { return false; }
}

export type ResultadoCompartilhar = "compartilhado" | "cancelado" | "indisponivel" | "falhou";

/** `navigator.share({ files })` com o PNG; o usuário fechar a folha de compartilhamento não é erro. */
export async function compartilharImagem(png: Blob, nav: NavegadorCompartilha | undefined): Promise<ResultadoCompartilhar> {
  const arquivo = new File([png], NOME_ARQUIVO_IMAGEM, { type: TIPO_IMAGEM });
  if (!nav || typeof nav.share !== "function" || !nav.canShare?.({ files: [arquivo] })) return "indisponivel";
  try {
    await nav.share({ files: [arquivo], title: ROTULO_MOVEL_NA_FOTO });
    return "compartilhado";
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError" ? "cancelado" : "falhou";
  }
}

/** Baixa o Blob como `nome` por um link temporário; a URL é revogada logo depois. */
export function baixarArquivo(blob: Blob, nome: string = NOME_ARQUIVO_IMAGEM): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  a.rel = "noopener";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

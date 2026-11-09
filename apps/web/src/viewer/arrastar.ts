// Arrastar módulos no piso (F2.1, acabamento). Lógica pura em mm — a cena só converte o ponteiro em ponto no piso.
// O módulo é posicionado pelo canto (x, z); o layout gira em torno do centro (x + w/2, z + d/2). Girado 90°/270°,
// a pegada no piso troca largura por profundidade — os limites do ambiente consideram isso.

export interface ModuloArrastavel { id: string; x: number; z: number; w: number; d: number; rot: number }
export interface Sala { w: number; d: number }
export interface PontoPiso { x: number; z: number }

export const PASSO_MM = 10;

/** Extensão da pegada no piso (mm) ao longo de X e de Z, considerando a rotação. */
export function pegada(m: Pick<ModuloArrastavel, "w" | "d" | "rot">): { ex: number; ez: number } {
  const girado = ((Math.round(m.rot / 90) % 2) + 2) % 2 === 1;
  return girado ? { ex: m.d, ez: m.w } : { ex: m.w, ez: m.d };
}

const limitar = (v: number, min: number, max: number) => (min > max ? (min + max) / 2 : Math.min(max, Math.max(min, v)));

/**
 * Posição (canto x, z em mm inteiros) depois de arrastar de `ancora` até `atual`, mantendo a pegada dentro do
 * ambiente e alinhada à grade. Se o módulo for maior que o ambiente, fica centralizado naquele eixo.
 */
export function posicaoArrastada(m: ModuloArrastavel, ancora: PontoPiso, atual: PontoPiso, sala: Sala, passo = PASSO_MM): { x: number; z: number } {
  const { ex, ez } = pegada(m);
  const cx = m.x + m.w / 2 + (atual.x - ancora.x);
  const cz = m.z + m.d / 2 + (atual.z - ancora.z);
  const centroX = limitar(cx, ex / 2, sala.w - ex / 2);
  const centroZ = limitar(cz, ez / 2, sala.d - ez / 2);
  const grade = (v: number) => Math.round(v / passo) * passo;
  // alinha o canto à grade e reaplica o limite (o arredondamento não pode empurrar para fora)
  const x = limitar(grade(centroX - m.w / 2), ex / 2 - m.w / 2, sala.w - ex / 2 - m.w / 2);
  const z = limitar(grade(centroZ - m.d / 2), ez / 2 - m.d / 2, sala.d - ez / 2 - m.d / 2);
  return { x: Math.round(x), z: Math.round(z) };
}

/** Estado de um arraste: começa, acompanha o ponteiro e termina com no máximo UMA alteração (um passo de desfazer). */
export class ControleArraste {
  private ativo: { m: ModuloArrastavel; ancora: PontoPiso; ultima: { x: number; z: number } } | null = null;

  get arrastando() { return this.ativo !== null; }
  get moduloId() { return this.ativo?.m.id ?? null; }
  get modulo() { return this.ativo?.m ?? null; }

  iniciar(m: ModuloArrastavel, ancora: PontoPiso) {
    this.ativo = { m, ancora, ultima: { x: m.x, z: m.z } };
  }

  /** Nova posição para desenhar enquanto arrasta (nada é gravado ainda). */
  mover(atual: PontoPiso, sala: Sala): { x: number; z: number } | null {
    if (!this.ativo) return null;
    this.ativo.ultima = posicaoArrastada(this.ativo.m, this.ativo.ancora, atual, sala);
    return this.ativo.ultima;
  }

  /** Solta: devolve a alteração a gravar, ou null se o módulo não saiu do lugar. */
  terminar(): { id: string; x: number; z: number } | null {
    const a = this.ativo;
    this.ativo = null;
    if (!a || (a.ultima.x === a.m.x && a.ultima.z === a.m.z)) return null;
    return { id: a.m.id, x: a.ultima.x, z: a.ultima.z };
  }

  /** Esc ou perda do ponteiro: volta à posição original, sem gravar nada. */
  cancelar(): ModuloArrastavel | null {
    const m = this.ativo?.m ?? null;
    this.ativo = null;
    return m;
  }
}

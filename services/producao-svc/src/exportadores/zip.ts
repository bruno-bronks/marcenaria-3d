// ZIP mínimo, sem compressão (método 0, "store"), determinístico (SPEC-005 R5): data fixa 1980-01-01 00:00,
// ordem das entradas a do chamador, nomes em UTF-8 (bit 11). Sem dependências: é pouco código e fica auditável.

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = TABELA_CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DATA_DOS = (0 << 9) | (1 << 5) | 1;   // 1980-01-01
const UTF8 = 0x0800;

export interface EntradaZip { nome: string; dados: Uint8Array }

export function criarZip(entradas: readonly EntradaZip[]): Uint8Array {
  const enc = new TextEncoder();
  const partes: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entradas) {
    const nome = enc.encode(e.nome), crc = crc32(e.dados), tam = e.dados.length;
    const local = new Uint8Array(30 + nome.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, UTF8, true); lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true); lv.setUint16(12, DATA_DOS, true); lv.setUint32(14, crc, true); lv.setUint32(18, tam, true);
    lv.setUint32(22, tam, true); lv.setUint16(26, nome.length, true); lv.setUint16(28, 0, true);
    local.set(nome, 30);
    const c = new Uint8Array(46 + nome.length), cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, UTF8, true);
    cv.setUint16(10, 0, true); cv.setUint16(12, 0, true); cv.setUint16(14, DATA_DOS, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, tam, true); cv.setUint32(24, tam, true); cv.setUint16(28, nome.length, true);
    cv.setUint32(42, offset, true);
    c.set(nome, 46);
    partes.push(local, e.dados); central.push(c);
    offset += local.length + tam;
  }
  const tamCentral = central.reduce((a, c) => a + c.length, 0);
  const fim = new Uint8Array(22), fv = new DataView(fim.buffer);
  fv.setUint32(0, 0x06054b50, true); fv.setUint16(8, entradas.length, true); fv.setUint16(10, entradas.length, true);
  fv.setUint32(12, tamCentral, true); fv.setUint32(16, offset, true);
  const todas = [...partes, ...central, fim], out = new Uint8Array(todas.reduce((a, p) => a + p.length, 0));
  let p = 0;
  for (const x of todas) { out.set(x, p); p += x.length; }
  return out;
}

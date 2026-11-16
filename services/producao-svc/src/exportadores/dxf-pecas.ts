// DXF por peça (SPEC-005 v1.4 §4, RF-056): um DXF R12 por peça, no plano da própria peça visto pela face A
// (SPEC-001 R27), com uma camada por ferramenta, profundidade e face; tudo num ZIP determinístico.
import type { Operacao, PecaConsolidada } from "@esquadro/core";
import { ascii, slug, type Arquivo, type Contexto } from "./comum";
import { criarZip } from "./zip";

/** Número estável (sem -0, até 3 casas, sem zeros à direita). */
const n = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return (Object.is(r, -0) ? 0 : r).toString();
};
/** Medida no nome da camada: o R12 não aceita ponto, então 13.5 vira 13_5. */
const med = (v: number) => n(v).replace(".", "_");

export function camadaDe(o: Operacao): string {
  const face = o.face ?? "A", prof = o.prof !== undefined ? `_P${med(o.prof)}` : "";
  const base = o.k === "furo" ? `FURO_${med(o.d)}${prof}` : `RASGO_${med(o.wid)}${prof}`;
  if (face === "A") return base;
  if (face === "B") return `${base}_B`;
  return `TOPO_${face}_${base}`;
}

export const nomeDaEntrada = (p: PecaConsolidada) => `${p.code}-${slug(p.nome)}.dxf`;

export function dxfDaPeca(ctx: Contexto, p: PecaConsolidada): string {
  const e: string[] = [];
  const camadas = new Set<string>(["CONTORNO", "TEXTO"]);
  const par = (c: number | string, v: string | number) => e.push(String(c), String(v));
  const linha = (c: string, x1: number, y1: number, x2: number, y2: number) => {
    camadas.add(c); par(0, "LINE"); par(8, c); par(10, n(x1)); par(20, n(y1)); par(30, 0); par(11, n(x2)); par(21, n(y2)); par(31, 0);
  };
  const retangulo = (c: string, x: number, y: number, w: number, h: number) => {
    linha(c, x, y, x + w, y); linha(c, x + w, y, x + w, y + h); linha(c, x + w, y + h, x, y + h); linha(c, x, y + h, x, y);
  };
  const texto = (x: number, y: number, alt: number, s: string) => {
    par(0, "TEXT"); par(8, "TEXTO"); par(10, n(x)); par(20, n(y)); par(30, 0); par(40, n(alt)); par(1, ascii(s).slice(0, 250));
  };

  retangulo("CONTORNO", 0, 0, p.L, p.W);
  for (const o of p.ops) {
    const c = camadaDe(o), face = o.face ?? "A";
    if (o.k === "furo" && (face === "A" || face === "B")) {
      camadas.add(c); par(0, "CIRCLE"); par(8, c); par(10, n(o.x)); par(20, n(o.y)); par(30, 0); par(40, n(o.d / 2));
    } else if (o.k === "furo") {
      // Topo: linha da borda para dentro, com o comprimento da profundidade.
      const prof = o.prof ?? 0;
      if (face === "L1") linha(c, 0, o.y, prof, o.y);
      else if (face === "L2") linha(c, p.L, o.y, p.L - prof, o.y);
      else if (face === "C1") linha(c, o.x, 0, o.x, prof);
      else linha(c, o.x, p.W, o.x, p.W - prof);
    } else {
      const aoLongo = o.dir !== "W", w = aoLongo ? o.len : o.wid, h = aoLongo ? o.wid : o.len;
      retangulo(c, o.x - w / 2, o.y - h / 2, w, h);
    }
  }
  const material = ctx.item(p.mat)?.nome ?? p.mat;
  texto(0, p.W + 20, 25, `${p.code} ${p.nome} - ${p.L}x${p.W}x${p.t}mm`);
  texto(0, p.W + 55, 18, `${material} - ${p.modName} - vista pela face A`);

  const cab: string[] = [];
  const c = (codigo: number | string, valor: string | number) => cab.push(String(codigo), String(valor));
  c(0, "SECTION"); c(2, "HEADER"); c(9, "$ACADVER"); c(1, "AC1009"); c(9, "$INSUNITS"); c(70, 4); c(0, "ENDSEC");
  c(0, "SECTION"); c(2, "TABLES");
  c(0, "TABLE"); c(2, "LTYPE"); c(70, 1);
  c(0, "LTYPE"); c(2, "CONTINUOUS"); c(70, 0); c(3, "Solid line"); c(72, 65); c(73, 0); c(40, 0);
  c(0, "ENDTAB");
  const lista = ["0", ...[...camadas].sort()];
  c(0, "TABLE"); c(2, "LAYER"); c(70, lista.length);
  lista.forEach((nome, i) => { c(0, "LAYER"); c(2, nome); c(70, 0); c(62, (i % 7) + 1); c(6, "CONTINUOUS"); });
  c(0, "ENDTAB"); c(0, "ENDSEC");
  c(0, "SECTION"); c(2, "ENTITIES");
  return [...cab, ...e, "0", "ENDSEC", "0", "EOF"].join("\r\n") + "\r\n";
}

export function exportarDxfPecas(ctx: Contexto): Arquivo {
  const enc = new TextEncoder();
  const conteudo = criarZip(ctx.resultado.parts.map((p) => ({ nome: nomeDaEntrada(p), dados: enc.encode(dxfDaPeca(ctx, p)) })));
  return { conteudo, tipoMime: "application/zip", extensao: "zip" };
}

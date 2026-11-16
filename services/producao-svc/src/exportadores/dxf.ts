// Plano de corte em DXF R12 ASCII (SPEC-005 §4, RF-051): unidades em mm, camadas CHAPA, CORTE, FURO, RASGO, TEXTO
// e RETALHO (v1.2: sobras reaproveitáveis da última chapa, SPEC-002 R12).
// Chapas lado a lado com 300 mm entre elas; origem da peça = refilo + colocação; usinagens seguem a rotação da peça.
import type { Operacao } from "@esquadro/core";
import { ascii, config, type ArquivoTexto, type Contexto } from "./comum";

export const CAMADAS = [
  { nome: "CHAPA", cor: 8 }, { nome: "CORTE", cor: 7 }, { nome: "FURO", cor: 1 }, { nome: "RASGO", cor: 5 }, { nome: "TEXTO", cor: 3 },
  { nome: "RETALHO", cor: 4 }, { nome: "FURO_B", cor: 6 },
] as const;
type Camada = (typeof CAMADAS)[number]["nome"];
const ESPACO_ENTRE_CHAPAS = 300;

/** Número estável (sem -0, até 3 casas, sem zeros à direita). */
const n = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return (Object.is(r, -0) ? 0 : r).toString();
};

export function exportarDxf(ctx: Contexto): ArquivoTexto {
  const S = config(ctx);
  const e: string[] = [];
  const par = (codigo: number | string, valor: string | number) => e.push(String(codigo), String(valor));
  const linha = (c: Camada, x1: number, y1: number, x2: number, y2: number) => {
    par(0, "LINE"); par(8, c); par(10, n(x1)); par(20, n(y1)); par(30, 0); par(11, n(x2)); par(21, n(y2)); par(31, 0);
  };
  const retangulo = (c: Camada, x: number, y: number, w: number, h: number) => {
    linha(c, x, y, x + w, y); linha(c, x + w, y, x + w, y + h); linha(c, x + w, y + h, x, y + h); linha(c, x, y + h, x, y);
  };
  const circulo = (c: Camada, x: number, y: number, r: number) => { par(0, "CIRCLE"); par(8, c); par(10, n(x)); par(20, n(y)); par(30, 0); par(40, n(r)); };
  const textoDxf = (x: number, y: number, altura: number, s: string) => {
    par(0, "TEXT"); par(8, "TEXTO"); par(10, n(x)); par(20, n(y)); par(30, 0); par(40, n(altura)); par(1, ascii(s).slice(0, 250));
  };

  let ox = 0;
  for (const g of ctx.resultado.cut) {
    g.resultado.sheets.forEach((chapa, i) => {
      retangulo("CHAPA", ox, 0, S.sheetL, S.sheetW);
      textoDxf(ox, S.sheetW + 40, 50, `${g.item?.nome ?? g.mat} ${g.t}mm - chapa ${i + 1}`);
      for (const u of chapa.used) {
        const x = ox + S.trim + u.x, y = S.trim + u.y, p = u.p.part;
        retangulo("CORTE", x, y, u.w, u.h);
        textoDxf(x + 10, y + 10, 30, `${p.code} ${p.L}x${p.W}`);
        for (const o of p.ops) usinagem(o, x, y, u.rot);
      }
      if (i === g.resultado.sheets.length - 1) {
        for (const r of g.retalhos) {
          const x = ox + S.trim + r.x, y = S.trim + r.y;
          retangulo("RETALHO", x, y, r.w, r.h);
          textoDxf(x + 10, y + 10, 30, `RETALHO ${r.w}x${r.h}`);
        }
      }
      ox += S.sheetL + ESPACO_ENTRE_CHAPAS;
    });
  }

  function usinagem(o: Operacao, x: number, y: number, rot: boolean) {
    // SPEC-005 v1.3 / SPEC-001 R27: face A como antes; face B em FURO_B; topos ficam para o DXF por peça.
    const face = o.face ?? "A";
    if (face !== "A" && face !== "B") return;
    // Peça girada 90°: o eixo do comprimento da peça vira o eixo Y da chapa (T-SPEC-005-03).
    const px = rot ? x + o.y : x + o.x, py = rot ? y + o.x : y + o.y;
    if (o.k === "furo") { circulo(face === "B" ? "FURO_B" : "FURO", px, py, o.d / 2); return; }
    const aoLongo = (o.dir !== "W") !== rot;
    const w = aoLongo ? o.len : o.wid, h = aoLongo ? o.wid : o.len;
    retangulo("RASGO", px - w / 2, py - h / 2, w, h);
  }

  const cab: string[] = [];
  const c = (codigo: number | string, valor: string | number) => cab.push(String(codigo), String(valor));
  c(0, "SECTION"); c(2, "HEADER");
  c(9, "$ACADVER"); c(1, "AC1009");
  c(9, "$INSUNITS"); c(70, 4);
  c(0, "ENDSEC");
  c(0, "SECTION"); c(2, "TABLES");
  c(0, "TABLE"); c(2, "LTYPE"); c(70, 1);
  c(0, "LTYPE"); c(2, "CONTINUOUS"); c(70, 0); c(3, "Solid line"); c(72, 65); c(73, 0); c(40, 0);
  c(0, "ENDTAB");
  c(0, "TABLE"); c(2, "LAYER"); c(70, CAMADAS.length + 1);
  for (const { nome, cor } of [{ nome: "0", cor: 7 }, ...CAMADAS]) { c(0, "LAYER"); c(2, nome); c(70, 0); c(62, cor); c(6, "CONTINUOUS"); }
  c(0, "ENDTAB");
  c(0, "ENDSEC");
  c(0, "SECTION"); c(2, "ENTITIES");

  const conteudo = [...cab, ...e, "0", "ENDSEC", "0", "EOF"].join("\r\n") + "\r\n";
  return { conteudo, tipoMime: "application/dxf", extensao: "dxf" };
}

// Gera arquivos de amostra para auditoria externa no CI (DXF no ezdxf — T-SPEC-005-02).
// Uso: pnpm --filter producao-svc amostras <pasta>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOGO_BASE, TIPOS_MODULO, buscarItem, consolidar, criarModulo, normalizarProjeto, type TipoModulo } from "@esquadro/core";
import { exportarDxf } from "../src/exportadores/dxf";
import { exportarCsv } from "../src/exportadores/csv";

const pasta = process.argv[2] ?? "amostras";
mkdirSync(pasta, { recursive: true });
let k = 0;
const id = () => `m${++k}`;
const tipos = Object.keys(TIPOS_MODULO) as TipoModulo[];
const projeto = normalizarProjeto({ id: "amostra", name: "Amostra com todos os módulos — ção", modules: tipos.map((t, i) => criarModulo(t, { x: i * 900 }, id)) }, id);
const resultado = consolidar(projeto);
const ctx = { projeto, rev: 1, resultado, appUrl: "https://exemplo.com", item: (ref: string) => buscarItem(CATALOGO_BASE, ref) };
writeFileSync(join(pasta, "amostra.dxf"), exportarDxf(ctx).conteudo, "latin1");
writeFileSync(join(pasta, "amostra.csv"), exportarCsv(ctx).conteudo, "utf8");
console.log(`amostras em ${pasta}: ${resultado.parts.length} peças, ${resultado.cut.reduce((a, g) => a + g.resultado.sheets.length, 0)} chapas`);

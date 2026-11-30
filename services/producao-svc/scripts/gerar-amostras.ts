// Gera arquivos de amostra para auditoria externa no CI (DXF no ezdxf — T-SPEC-005-02).
// Uso: pnpm --filter producao-svc amostras <pasta>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOGO_BASE, TIPOS_MODULO, buscarItem, consolidar, criarModulo, normalizarProjeto, type TipoModulo } from "@esquadro/core";
import { exportarDxf } from "../src/exportadores/dxf";
import { exportarCsv } from "../src/exportadores/csv";
import { dxfDaPeca, nomeDaEntrada } from "../src/exportadores/dxf-pecas";
import { exportarBook } from "../src/exportadores/book";
import { exportarCortecloud } from "../src/exportadores/cortecloud";

const pasta = process.argv[2] ?? "amostras";
mkdirSync(pasta, { recursive: true });
let k = 0;
const id = () => `m${++k}`;
const tipos = Object.keys(TIPOS_MODULO) as TipoModulo[];
// Sistema 32 e minifix ligados: a amostra exercita todas as camadas do DXF por peça (SPEC-005 v1.4).
const projeto = normalizarProjeto({ id: "amostra", name: "Amostra com todos os módulos — ção", modules: tipos.map((t, i) => criarModulo(t, { x: i * 900, s32: true, minifix: true }, id)) }, id);
const resultado = consolidar(projeto);
const ctx = { projeto, rev: 1, resultado, appUrl: "https://exemplo.com", item: (ref: string) => buscarItem(CATALOGO_BASE, ref) };
writeFileSync(join(pasta, "amostra.dxf"), exportarDxf(ctx).conteudo, "latin1");
writeFileSync(join(pasta, "amostra.csv"), exportarCsv(ctx).conteudo, "utf8");
writeFileSync(join(pasta, "book.html"), exportarBook(ctx).conteudo, "utf8");
writeFileSync(join(pasta, "cortecloud.txt"), exportarCortecloud(ctx).conteudo, "utf8");
mkdirSync(join(pasta, "pecas"), { recursive: true });
for (const p of resultado.parts) writeFileSync(join(pasta, "pecas", nomeDaEntrada(p)), dxfDaPeca(ctx, p), "latin1");
console.log(`amostras em ${pasta}: ${resultado.parts.length} peças, ${resultado.cut.reduce((a, g) => a + g.resultado.sheets.length, 0)} chapas`);

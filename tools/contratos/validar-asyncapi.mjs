// Valida o contrato AsyncAPI com a biblioteca oficial (@asyncapi/parser), fixada no lockfile.
// Substitui o `npx @asyncapi/cli`, cuja árvore puxava um pacote barrado pela política de confiança do pnpm.
import { Parser, fromFile } from "@asyncapi/parser";

const caminho = process.argv[2];
if (!caminho) { console.error("uso: node validar-asyncapi.mjs <arquivo.yaml>"); process.exit(2); }

const { document, diagnostics } = await fromFile(new Parser(), caminho).parse();
const NIVEL = ["erro", "aviso", "info", "dica"];
for (const d of diagnostics) {
  const onde = d.range ? `linha ${d.range.start.line + 1}` : "";
  console.log(`${NIVEL[d.severity] ?? d.severity}: ${d.message} (${d.path?.join(".") ?? ""}) ${onde}`.trim());
}
const erros = diagnostics.filter((d) => d.severity === 0);
if (!document || erros.length) {
  console.error(`AsyncAPI inválido: ${erros.length} erro(s)`);
  process.exit(1);
}
console.log(`AsyncAPI válido: ${caminho} (${document.version()}, ${document.channels().length} canais)`);

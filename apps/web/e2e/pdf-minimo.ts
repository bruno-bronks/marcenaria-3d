// PDF mínimo e válido gerado em código, para os e2e de fichas técnicas (F5.3) sem arquivos binários no repositório.
// Cada item de `paginas` é o texto da página (linhas separadas por \n) ou `null` para uma página só com um retângulo
// (sem texto: o que um PDF digitalizado tem do ponto de vista da extração). Fonte Helvetica, codificação WinAnsi (latin1).
export function pdfMinimo(paginas: (string | null)[]): Buffer {
  const escapar = (t: string) => t.replace(/[\()]/g, (c) => `\${c}`);
  const objetos: Buffer[] = [];
  const add = (corpo: string | Buffer) => { objetos.push(Buffer.isBuffer(corpo) ? corpo : Buffer.from(corpo, "latin1")); return objetos.length; };

  const nPaginas = paginas.length;
  // 1 catálogo, 2 árvore de páginas, 3 fonte; depois, para cada página, o conteúdo e a página.
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${paginas.map((_, i) => `${4 + 2 * i + 1} 0 R`).join(" ")}] /Count ${nPaginas} >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  paginas.forEach((texto) => {
    const fluxo = texto === null
      ? "0.8 g 72 600 200 100 re f"
      : `BT /F1 12 Tf 14 TL 72 720 Td ${texto.split("\n").map((l) => `(${escapar(l)}) Tj T*`).join(" ")} ET`;
    const conteudo = Buffer.from(fluxo, "latin1");
    add(Buffer.concat([Buffer.from(`<< /Length ${conteudo.length} >>\nstream\n`, "latin1"), conteudo, Buffer.from("\nendstream", "latin1")]));
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${objetos.length} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
  });

  const partes: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const posicoes: number[] = [];
  let tamanho = partes[0]!.length;
  objetos.forEach((o, i) => {
    posicoes.push(tamanho);
    const p = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), o, Buffer.from("\nendobj\n", "latin1")]);
    partes.push(p); tamanho += p.length;
  });
  const xref = [`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`, ...posicoes.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`)].join("");
  partes.push(Buffer.from(`${xref}trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${tamanho}\n%%EOF\n`, "latin1"));
  return Buffer.concat(partes);
}

// Boas práticas globais (SPEC-006 R7.2; ADR-0024 §4): os Markdown de `services/projeto-svc/conhecimento/` são
// sincronizados no início do serviço pelo papel DONO (o esquadro_app só lê `trecho_global`).
// Por arquivo: hash SHA-256 igual ao gravado → nada muda; diferente → os trechos do arquivo são trocados.
// Arquivo que saiu da pasta → os trechos dele saem do banco. Tudo numa transação, sob trava consultiva.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import pg from "pg";
import { trechosDoMarkdown } from "./texto";

const TRAVA = 0x45534b42; // "ESKB": uma réplica sincroniza por vez
const NOME_ARQUIVO = /^[a-z0-9][a-z0-9-]{0,80}[.]md$/;

export interface ArquivoBoasPraticas { arquivo: string; conteudo: string }
export interface ResultadoSincronizacao { trocados: string[]; removidos: string[]; inalterados: number }

/** Lê os `*.md` da pasta (só os nomes que a tabela aceita), em ordem de nome. */
export async function lerBoasPraticas(pasta: string): Promise<ArquivoBoasPraticas[]> {
  const nomes = (await readdir(pasta)).filter((n) => NOME_ARQUIVO.test(n)).sort();
  return Promise.all(nomes.map(async (arquivo) => ({ arquivo, conteudo: await readFile(join(pasta, arquivo), "utf8") })));
}

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Sincroniza `arquivos` com `conhecimento.trecho_global`. Idempotente: rodar de novo sem mudança não escreve nada. */
export async function sincronizarBoasPraticas(urlDono: string, arquivos: readonly ArquivoBoasPraticas[]): Promise<ResultadoSincronizacao> {
  for (const a of arquivos) if (!NOME_ARQUIVO.test(a.arquivo)) throw new Error(`boas práticas: nome de arquivo inválido (${a.arquivo})`);
  const c = new pg.Client({ connectionString: urlDono, application_name: "projeto-svc-conhecimento" });
  await c.connect();
  const res: ResultadoSincronizacao = { trocados: [], removidos: [], inalterados: 0 };
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock($1)", [TRAVA]);
    const gravados = new Map((await c.query<{ arquivo: string; hash: string }>(
      "SELECT arquivo, min(hash) AS hash FROM conhecimento.trecho_global GROUP BY arquivo")).rows.map((r) => [r.arquivo, r.hash]));
    const presentes = new Set(arquivos.map((a) => a.arquivo));
    for (const arquivo of [...gravados.keys()].filter((a) => !presentes.has(a)).sort()) {
      await c.query("DELETE FROM conhecimento.trecho_global WHERE arquivo = $1", [arquivo]);
      res.removidos.push(arquivo);
    }
    for (const a of arquivos) {
      const hash = sha256(a.conteudo);
      if (gravados.get(a.arquivo) === hash) { res.inalterados++; continue; }
      await c.query("DELETE FROM conhecimento.trecho_global WHERE arquivo = $1", [a.arquivo]);
      for (const t of trechosDoMarkdown(a.conteudo, a.arquivo)) {
        await c.query("INSERT INTO conhecimento.trecho_global (arquivo, hash, ordem, titulo, texto, texto_busca) VALUES ($1, $2, $3, $4, $5, $6)",
          [a.arquivo, hash, t.ordem, t.titulo, t.texto, t.textoBusca]);
      }
      res.trocados.push(a.arquivo);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
  return res;
}

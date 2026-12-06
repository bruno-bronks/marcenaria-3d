#!/usr/bin/env node
// Semeadura do ensaio de carga (F6.1): 150 empresas com perfil, um item no catálogo da empresa, 3 a 10 projetos tirados
// dos projetos de caracterização do core e um orçamento emitido com link público — tudo pela API, através do BFF
// (o mesmo caminho do editor), com as sessões geradas pelo emissor de teste.
//
// Não há "criar empresa" na API: no produto, a organização nasce no Zitadel pelo cadastro-svc (ADR-0020) e o
// projeto-svc só conhece o tenant que vem no token (UUIDv5 da organização). A assinatura nasce em teste (plano
// Oficina, 50 projetos ativos) no primeiro acesso, como numa empresa recém-cadastrada; não é preciso SQL direto.
//
// Uso: node testes/carga/semear.mjs   (variáveis: CARGA_DIR, BASE_URL, PARALELO)
// Saída: $CARGA_DIR/semente.json (ids de projetos, orçamento e token da proposta pública por empresa).
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const DIR = resolve(process.env.CARGA_DIR ?? join(AQUI, ".saida"));
const BASE = (process.env.BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
const PARALELO = Number(process.env.PARALELO ?? 8);
// Projetos de caracterização do core (export "@esquadro/core/fixtures/projetos-golden.json").
const GOLDEN = join(AQUI, "../../packages/core/test/caracterizacao/projetos.golden.json");
// Fora da carga, que mede o caminho feliz: os casos de borda feitos para falhar (espessura sem preço etc.) e os projetos
// com peça maior que a chapa (o core recusa emitir e exportar: ORC_PLANO_COM_SOBRA), conforme a própria saída golden.
const FORA = /^borda-/;
const semSobra = (g) => (g.saida?.cut ?? []).every((c) => !c.over?.length);

const tokens = JSON.parse(readFileSync(join(DIR, "tokens.json"), "utf8"));
const golden = JSON.parse(readFileSync(GOLDEN, "utf8")).filter((g) => !FORA.test(g.nome) && semSobra(g));
if (golden.length < 8) throw new Error(`poucos projetos de caracterização utilizáveis: ${golden.length}`);

/** Gerador pseudoaleatório determinístico (mulberry32): a mesma semente gera a mesma base em toda execução. */
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function chamar(cookie, metodo, caminho, corpo, esperados = [200, 201, 204], extras = {}) {
  const cab = { accept: "application/json", cookie, ...extras };
  if (corpo !== undefined) cab["content-type"] = "application/json";
  if (metodo !== "GET") cab.origin = BASE;   // o BFF só aceita escrita da própria origem (APP_URL)
  const r = await fetch(BASE + caminho, { method: metodo, headers: cab, body: corpo === undefined ? undefined : JSON.stringify(corpo), signal: AbortSignal.timeout(60_000) });
  const texto = await r.text();
  const json = texto && (r.headers.get("content-type") ?? "").includes("json") ? JSON.parse(texto) : null;
  if (!esperados.includes(r.status)) {
    throw new Error(`${metodo} ${caminho} → ${r.status} ${json?.codigo ?? ""} ${json?.detail ?? json?.title ?? texto.slice(0, 200)}`);
  }
  return { status: r.status, json, etag: r.headers.get("etag") };
}

/** Documento do projeto j da empresa i, a partir de um projeto de caracterização (só id, nome e cliente mudam). */
function documento(i, j, g) {
  const e = structuredClone(g.entrada);
  return {
    ...e,
    id: `carga-${i + 1}-${j + 1}`,
    name: `${g.nome} — carga ${i + 1}.${j + 1}`,
    client: { name: `Cliente fictício ${i + 1}.${j + 1}`, phone: "", addr: "" },
    // Metade dos projetos usa a estratégia de corte otimizada (a mais cara no servidor, SPEC-002 R14).
    settings: { ...e.settings, corte: j % 2 === 1 ? "otimizada-v1" : "rapida" },
  };
}

async function semearEmpresa(empresa) {
  const i = empresa.indice;
  const dono = empresa.papeis.dono.cookie;
  const rng = mulberry32(20261206 + i);
  await chamar(dono, "PUT", "/v1/empresa", { nome: `Marcenaria Carga ${i + 1}`, telefone: "11 90000-0000" });
  await chamar(dono, "PUT", "/v1/catalogo/itens/CARGA-PUX-01", {
    ref: "CARGA-PUX-01", fab: "Carga", nome: "Puxador do ensaio de carga", tipo: "puxador", cor: "#808080", tex: "liso", preco: 1500, source: "tabela",
  });
  const qtd = 3 + Math.floor(rng() * 8);   // 3 a 10 projetos
  const projetos = [];
  for (let j = 0; j < qtd; j++) {
    const g = golden[Math.floor(rng() * golden.length)];
    const doc = documento(i, j, g);
    // 409 = já existe (semeadura repetida sobre o mesmo banco): grava por cima, com a revisão atual.
    const criado = await chamar(dono, "POST", "/v1/projetos", { projeto: doc }, [201, 409]);
    if (criado.status === 409) {
      const { json: atual } = await chamar(dono, "GET", `/v1/projetos/${doc.id}`);
      await chamar(dono, "PUT", `/v1/projetos/${doc.id}`, { projeto: doc }, [200], { "if-match": `"${atual.rev}"` });
    }
    projetos.push(doc.id);
  }
  // Orçamento emitido e link público no primeiro projeto: a carga lê a proposta e exporta o PDF/HTML dele.
  const projetoOrcamento = projetos[0];
  const { json: p } = await chamar(dono, "GET", `/v1/projetos/${projetoOrcamento}`);
  const existentes = (await chamar(dono, "GET", `/v1/projetos/${projetoOrcamento}/orcamentos`)).json.itens ?? [];
  const reaproveitavel = existentes.find((o) => o.projetoRev === p.rev && ["emitido", "enviado"].includes(o.status));
  const orc = reaproveitavel ?? (await chamar(dono, "POST", "/v1/orcamentos", { projetoId: projetoOrcamento, rev: p.rev })).json;
  const { json: link } = await chamar(dono, "POST", `/v1/orcamentos/${orc.id}/link`);
  return { indice: i, organizacao: empresa.organizacao, projetos, projetoOrcamento, orcamentoId: orc.id, tokenProposta: link.token };
}

/** Confere, na primeira empresa, que cada projeto semeado passa pelo cálculo de corte do servidor (DXF) sem erro. */
async function conferirCorte(empresa, semente) {
  const cookie = empresa.papeis.producao.cookie;
  for (const id of semente.projetos) {
    const { json: p } = await chamar(cookie, "GET", `/v1/projetos/${id}`);
    await chamar(cookie, "GET", `/v1/exportacoes/dxf?projetoId=${encodeURIComponent(id)}&rev=${p.rev}`);
  }
}

const inicio = Date.now();
const resultado = new Array(tokens.empresas.length);
let proxima = 0, feitas = 0;
async function trabalhador() {
  while (proxima < tokens.empresas.length) {
    const k = proxima++;
    resultado[k] = await semearEmpresa(tokens.empresas[k]);
    if (++feitas % 25 === 0) console.log(`  ${feitas}/${tokens.empresas.length} empresas semeadas`);
  }
}
await Promise.all(Array.from({ length: Math.max(1, PARALELO) }, trabalhador));
await conferirCorte(tokens.empresas[0], resultado[0]);

const totalProjetos = resultado.reduce((s, e) => s + e.projetos.length, 0);
writeFileSync(join(DIR, "semente.json"), JSON.stringify({ geradoEm: new Date().toISOString(), base: BASE, empresas: resultado }));
console.log(JSON.stringify({ msg: "semeadura concluída", empresas: resultado.length, projetos: totalProjetos, orcamentos: resultado.length, segundos: Math.round((Date.now() - inicio) / 1000) }));

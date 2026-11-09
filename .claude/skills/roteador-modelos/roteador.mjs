// Roteador de modelos: decide se uma tarefa vai para o executor simples (Haiku), médio (Sonnet) ou complexo (Opus).
// Determinístico e explicável: cada ponto da pontuação vem com o motivo. Sem dependências (Node ≥ 22).
// O grafo de código vem do graphify (graphify-out/graph.json): mede quantos arquivos dependem dos que serão mexidos.

export const NIVEIS = {
  simples: { agente: "executor-simples", modelo: "haiku" },
  medio: { agente: "executor-medio", modelo: "sonnet" },
  complexo: { agente: "executor-complexo", modelo: "opus" },
};
const ORDEM = ["simples", "medio", "complexo"];

const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Palavras (sem acento, por radical) que puxam a tarefa para baixo ou para cima.
const SINAIS = {
  simples: ["renomear", "renomeia", "typo", "erro de digitacao", "ortografia", "acentuacao", "traduzir", "texto do botao", "rotulo",
    "mensagem", "comentario", "formatar", "formatacao", "lint", "readme", "cor do", "espacamento", "trocar o titulo", "atualizar versao",
    "digest", "ajuste visual", "copiar"],
  medio: ["adicionar", "criar componente", "endpoint", "rota", "teste", "corrigir", "bug", "validacao", "refatorar", "filtro",
    "tela", "formulario", "campo", "paginacao", "importacao", "exportacao", "relatorio"],
  complexo: ["arquitetura", "migracao", "migrar", "seguranca", "autenticacao", "autorizacao", "token", "criptograf", "concorrencia",
    "condicao de corrida", "sincroniza", "desempenho", "performance", "multi-tenant", "multiempresa", "rls", "lgpd", "dados pessoais",
    "pagamento", "cobranca", "distribuid", "protocolo", "idempoten", "transacao", "consistencia", "vazamento", "ssrf", "xss", "injecao"],
  // Pedem decisão/desenho, não só execução.
  decisao: ["decidir", "avaliar opcoes", "comparar alternativas", "projetar", "desenhar a solucao", "estrategia", "adr", "trade-off",
    "investigar", "diagnosticar", "causa raiz", "por que", "nao sei"],
};

// Áreas de risco: piso mínimo, independente do tamanho aparente.
export const PISOS = [
  { nivel: "complexo", padrao: /^packages\/identidade\//, motivo: "validação de token e papéis (código de segurança)" },
  { nivel: "complexo", padrao: /^services\/bff\/src\/(sessao|oidc|app)\.ts$/, motivo: "login, sessão e proxy do BFF" },
  { nivel: "complexo", padrao: /migracoes\.ts$/, motivo: "migração de banco em produção (irreversível)" },
  { nivel: "complexo", padrao: /^\.github\/workflows\//, motivo: "pipeline de CI/CD (cadeia de suprimentos)" },
  { nivel: "complexo", padrao: /^infra\//, motivo: "scripts que rodam na VPS compartilhada" },
  { nivel: "complexo", padrao: /sincronizador|persistencia\.ts$/, motivo: "sincronização e dados locais do usuário" },
  { nivel: "medio", padrao: /^deploy\//, motivo: "manifesto de produção (GitOps)" },
  { nivel: "medio", padrao: /(^|\/)Dockerfile$|(^|\/)package\.json$|pnpm-(lock|workspace)\.yaml$/, motivo: "imagem ou dependências" },
  { nivel: "medio", padrao: /^docs\/contracts\//, motivo: "contrato de API (consumidores dependem dele)" },
];
const PISO_TEXTO = [
  { nivel: "complexo", termos: ["seguranca", "autenticacao", "autorizacao", "token", "criptograf", "lgpd", "rls", "segredo", "senha"], motivo: "tema de segurança/privacidade no pedido" },
];

const RELACOES_DEPENDENCIA = new Set(["imports", "imports_from", "calls", "re_exports", "references", "indirect_call", "method"]);

/** Índice do grafo do graphify: arquivo → arquivos que dependem dele; símbolos e comunidades por arquivo. */
export function indexarGrafo(grafo) {
  if (!grafo?.nodes) return null;
  const arquivoDoNo = new Map();
  const comunidadesDoArquivo = new Map();
  const simbolos = new Map();   // nome normalizado → arquivos
  for (const n of grafo.nodes) {
    if (!n.source_file) continue;
    arquivoDoNo.set(n.id, n.source_file);
    if (!comunidadesDoArquivo.has(n.source_file)) comunidadesDoArquivo.set(n.source_file, new Set());
    if (n.community != null) comunidadesDoArquivo.get(n.source_file).add(n.community);
    const nome = semAcento(n.label).replace(/\(\)$/, "");
    if (nome.length >= 5 && /^[a-z_$][\w$]*$/.test(nome)) {
      if (!simbolos.has(nome)) simbolos.set(nome, new Set());
      simbolos.get(nome).add(n.source_file);
    }
  }
  const dependentes = new Map();   // arquivo → Set(arquivos que o usam)
  for (const e of grafo.links ?? grafo.edges ?? []) {
    if (!RELACOES_DEPENDENCIA.has(e.relation)) continue;
    const de = arquivoDoNo.get(e.source), para = arquivoDoNo.get(e.target);
    if (!de || !para || de === para) continue;
    if (!dependentes.has(para)) dependentes.set(para, new Set());
    dependentes.get(para).add(de);
  }
  const arquivos = new Set(arquivoDoNo.values());
  return { dependentes, comunidadesDoArquivo, simbolos, arquivos, commit: grafo.built_at_commit ?? null };
}

const EXTENSOES = "ts|tsx|js|mjs|cjs|svelte|py|sh|ya?ml|json|md|sql|conf|css|html";
const ehTeste = (a) => /(^|\/)(test|tests|e2e)\/|\.(test|spec)\.[a-z]+$/.test(a);
const escapar = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Arquivos citados no pedido. Só conta o que parece código — caminho com extensão, `trecho entre crases`,
 * camelCase/PascalCase/snake_case —, nunca palavra comum ("entrar", "texto", "projetos"). Testes só se citados pelo caminho.
 */
export function inferirArquivos(tarefa, indice) {
  const t = String(tarefa);
  const achados = new Set();
  // caminhos explícitos contam mesmo fora do grafo (ex.: deploy/apps/web/values.yaml)
  for (const m of t.matchAll(new RegExp(`[\\w.\\-/]*[\\w-]+\\.(?:${EXTENSOES})\\b`, "g"))) {
    const c = m[0].replace(/^\.\//, "");
    if (c.includes("/")) achados.add(c);
    else if (indice) for (const a of indice.arquivos) if (a.endsWith("/" + c) || a === c) achados.add(a);
  }
  if (!indice) return [...achados].sort();
  const crases = [...t.matchAll(/`([^`]+)`/g)].map((m) => m[1].replace(/\(\)$/, ""));
  const identificadores = (t.match(/\b(?:[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*|[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*|[a-z0-9]+_[a-z0-9_]+)\b/g) ?? []);
  for (const token of new Set([...crases, ...identificadores])) {
    const arqsSimbolo = indice.simbolos.get(semAcento(token));
    if (arqsSimbolo && arqsSimbolo.size <= 3) for (const a of arqsSimbolo) if (!ehTeste(a)) achados.add(a);
    const porNome = new RegExp(`(^|/)${escapar(token)}\\.[a-z]+$`);
    for (const a of indice.arquivos) if (porNome.test(a) && !ehTeste(a)) achados.add(a);
  }
  return [...achados].sort();
}

/** Raio de impacto: arquivos que dependem dos alterados, em até `profundidade` níveis, e comunidades atingidas. */
export function raioDeImpacto(arquivos, indice, profundidade = 2) {
  if (!indice) return null;
  const visitados = new Set(arquivos);
  let fronteira = [...arquivos];
  for (let d = 0; d < profundidade; d++) {
    const proxima = [];
    for (const a of fronteira) for (const dep of indice.dependentes.get(a) ?? []) if (!visitados.has(dep)) { visitados.add(dep); proxima.push(dep); }
    fronteira = proxima;
  }
  const dependentes = [...visitados].filter((a) => !arquivos.includes(a));
  const comunidades = new Set();
  for (const a of visitados) for (const c of indice.comunidadesDoArquivo.get(a) ?? []) comunidades.add(c);
  const parcial = arquivos.some((a) => a.endsWith(".svelte"));   // o parser do graphify extrai .svelte só em parte
  return { dependentes: dependentes.sort(), comunidades: comunidades.size, parcial };
}

/** Termo com espaço: trecho literal. Termo curto (≤ 4): palavra inteira ("rota" não casa "rotation"). Radical: início de palavra. */
const casa = (texto, termo) => termo.includes(" ") ? texto.includes(termo)
  : new RegExp(`(^|[^a-z0-9])${escapar(termo)}${termo.length <= 4 ? "($|[^a-z0-9])" : ""}`).test(texto);
const contem = (texto, termos) => termos.filter((t) => casa(texto, t));

/**
 * Classifica uma tarefa. `arquivos` (opcional) = caminhos relativos à raiz do repositório que a tarefa deve tocar;
 * sem eles, são inferidos do texto pelo grafo.
 */
export function classificar({ tarefa, arquivos: informados = [] }, grafo = null) {
  const indice = grafo?.dependentes ? grafo : indexarGrafo(grafo);
  const texto = semAcento(tarefa);
  const motivos = [];
  let pontos = 0;
  const somar = (p, motivo) => { pontos += p; motivos.push(`${p >= 0 ? "+" : ""}${p} ${motivo}`); };

  // 1) Texto
  const s = contem(texto, SINAIS.simples), m = contem(texto, SINAIS.medio), c = contem(texto, SINAIS.complexo), d = contem(texto, SINAIS.decisao);
  if (s.length) somar(-Math.min(2 * s.length, 4), `pedido de ajuste pequeno (${s.slice(0, 3).join(", ")})`);
  if (m.length) somar(Math.min(m.length, 3), `trabalho de implementação (${m.slice(0, 3).join(", ")})`);
  if (c.length) somar(Math.min(3 * c.length, 6), `tema complexo (${c.slice(0, 3).join(", ")})`);
  if (d.length) somar(3, `exige decisão ou investigação (${d.slice(0, 2).join(", ")})`);
  if (texto.length > 600) somar(1, "pedido longo, com muitos requisitos");

  // 2) Arquivos e raio de impacto (graphify)
  const inferidos = informados.length ? [] : inferirArquivos(tarefa, indice);
  const arquivos = [...new Set([...informados, ...inferidos])].map((a) => a.replace(/\\/g, "/").replace(/^\.\//, ""));
  if (arquivos.length >= 10) somar(4, `${arquivos.length} arquivos`);
  else if (arquivos.length >= 5) somar(2, `${arquivos.length} arquivos`);
  else if (arquivos.length >= 2) somar(1, `${arquivos.length} arquivos`);
  const impacto = arquivos.length ? raioDeImpacto(arquivos, indice) : null;
  if (impacto) {
    const n = impacto.dependentes.length;
    if (n > 40) somar(4, `${n} arquivos dependem do que será alterado (grafo)`);   // mudança em núcleo: sempre "complexo" junto com o texto
    else if (n > 15) somar(2, `${n} arquivos dependentes (grafo)`);
    else if (n > 3) somar(1, `${n} arquivos dependentes (grafo)`);
    if (impacto.comunidades >= 6) somar(1, `atinge ${impacto.comunidades} comunidades do código`);
    if (impacto.parcial) motivos.push("· componente Svelte: o grafo vê só parte das dependências — impacto pode ser maior");
  } else if (!indice) {
    motivos.push("· sem grafo (rode o graphify): só o texto foi considerado");
  }

  // 3) Nível pela pontuação e pisos de risco
  let nivel = pontos <= 0 ? "simples" : pontos <= 4 ? "medio" : "complexo";
  const pisos = [
    ...PISOS.filter((p) => arquivos.some((a) => p.padrao.test(a))).map((p) => ({ nivel: p.nivel, motivo: p.motivo })),
    ...PISO_TEXTO.filter((p) => p.termos.some((t) => casa(texto, t))).map((p) => ({ nivel: p.nivel, motivo: p.motivo })),
  ];
  for (const p of pisos) {
    if (ORDEM.indexOf(p.nivel) > ORDEM.indexOf(nivel)) { motivos.push(`↑ piso ${p.nivel}: ${p.motivo}`); nivel = p.nivel; }
  }
  if (impacto?.parcial && nivel === "simples" && arquivos.length > 1) { motivos.push("↑ piso medio: vários componentes Svelte com grafo parcial"); nivel = "medio"; }

  return { nivel, ...NIVEIS[nivel], pontos, motivos, arquivos, impacto, grafo: indice ? { commit: indice.commit } : null };
}

/** Próximo nível quando o executor pede para escalar. */
export const escalar = (nivel) => ORDEM[Math.min(ORDEM.indexOf(nivel) + 1, ORDEM.length - 1)];

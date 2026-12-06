#!/usr/bin/env node
// Sonda externa da página de status (F6.3 — docs/14-roadmap/F6-plano.md, achado A5).
// Roda no GitHub Actions, fora da Hostinger. Só GETs leves, sem login e sem dados de cliente.
// Node 22, sem dependências (fetch nativo). Uso: node status/sonda.mjs [saida.json]
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const TEMPO_LIMITE_MS = 10_000;          // por requisição
export const ESPERA_NOVA_TENTATIVA_MS = 20_000; // uma nova tentativa antes de marcar falha (evita falso alarme)

// Token de proposta com o FORMATO válido (43 caracteres base64url) que nunca é emitido: os tokens reais são
// 32 bytes aleatórios (link-publico.ts). O projeto-svc procura o hash no banco e responde 404 PROPOSTA_NAO_ENCONTRADA.
export const TOKEN_SONDA = "sonda-de-status-" + "0".repeat(27);

const SITE = "https://marcenaria.bronks.ia.br";
const IDP = "https://auth.bronks.ia.br";

function json(corpo) {
  try { return JSON.parse(corpo); } catch { return null; }
}

/** Cada verificação devolve `null` (passou) ou um motivo curto, sem copiar o corpo da resposta. */
export const COMPONENTES = [
  {
    id: "site", nome: "Site",
    verificacoes: [
      {
        url: `${SITE}/healthz`,
        validar: (r, corpo) => r.status !== 200 ? `HTTP ${r.status} em /healthz` : corpo.trim() !== "ok" ? "resposta inesperada em /healthz" : null,
      },
      {
        url: `${SITE}/`,
        validar: (r, corpo) => r.status !== 200 ? `HTTP ${r.status} na página inicial`
          : !/<title>\s*Esquadro 3D/i.test(corpo) ? "página inicial sem o título do aplicativo" : null,
      },
    ],
  },
  {
    // O /readyz do bff não passa pela borda (o nginx só expõe /, /v1/, /auth/ e /mcp). Esta rota anônima atravessa
    // nginx → bff → projeto-svc → Postgres e termina num 404 determinístico com o JSON de erro do serviço.
    id: "api", nome: "API",
    verificacoes: [{
      url: `${SITE}/v1/publico/propostas/${TOKEN_SONDA}`,
      validar: (r, corpo) => {
        if (r.status !== 404) return `HTTP ${r.status} na API`;
        return json(corpo)?.codigo === "PROPOSTA_NAO_ENCONTRADA" ? null : "resposta da API fora do formato esperado";
      },
    }],
  },
  {
    id: "login", nome: "Login",
    verificacoes: [{
      url: `${IDP}/.well-known/openid-configuration`,
      validar: (r, corpo) => {
        if (r.status !== 200) return `HTTP ${r.status} no provedor de login`;
        const d = json(corpo);
        return d && d.issuer === IDP && typeof d.authorization_endpoint === "string" ? null : "configuração de login fora do formato esperado";
      },
    }],
  },
  {
    id: "mcp", nome: "Conector do Claude",
    verificacoes: [{
      url: `${SITE}/.well-known/oauth-protected-resource/mcp`,
      validar: (r, corpo) => {
        if (r.status !== 200) return `HTTP ${r.status} no conector`;
        const d = json(corpo);
        return d && typeof d.resource === "string" && Array.isArray(d.authorization_servers) ? null : "metadados do conector fora do formato esperado";
      },
    }],
  },
];

const CABECALHOS = { "user-agent": "esquadro-status/1 (sonda externa)", accept: "*/*", "cache-control": "no-cache" };

async function verificar(v, { fetch, tempoLimiteMs }) {
  let r;
  let corpo;
  try {
    r = await fetch(v.url, { method: "GET", headers: CABECALHOS, redirect: "manual", signal: AbortSignal.timeout(tempoLimiteMs) });
    corpo = await r.text();   // o mesmo sinal limita a leitura do corpo
  } catch (e) {
    const tempo = e?.name === "TimeoutError" || e?.name === "AbortError";
    return tempo ? `tempo esgotado (${Math.round(tempoLimiteMs / 1000)} s)` : "falha de conexão";
  }
  return v.validar(r, corpo);
}

async function tentar(c, deps) {
  const inicio = deps.relogio();
  for (const v of c.verificacoes) {
    const motivo = await verificar(v, deps);
    if (motivo) return { ok: false, ms: Math.round(deps.relogio() - inicio), motivo };
  }
  return { ok: true, ms: Math.round(deps.relogio() - inicio) };
}

/** Uma rodada: componentes em paralelo; um componente que falha é testado de novo após a espera. */
export async function executarSonda(opcoes = {}) {
  const deps = {
    fetch: opcoes.fetch ?? globalThis.fetch,
    esperar: opcoes.esperar ?? ((ms) => new Promise((ok) => setTimeout(ok, ms))),
    relogio: opcoes.relogio ?? (() => performance.now()),
    tempoLimiteMs: opcoes.tempoLimiteMs ?? TEMPO_LIMITE_MS,
  };
  const agora = opcoes.agora ?? (() => new Date());
  const componentes = opcoes.componentes ?? COMPONENTES;
  const espera = opcoes.esperaNovaTentativaMs ?? ESPERA_NOVA_TENTATIVA_MS;
  const em = agora().toISOString();
  const resultados = await Promise.all(componentes.map(async (c) => {
    let r = await tentar(c, deps);
    let tentativas = 1;
    if (!r.ok) {
      await deps.esperar(espera);
      r = await tentar(c, deps);
      tentativas = 2;
    }
    return [c.id, { nome: c.nome, ...r, tentativas }];
  }));
  return { versao: 1, em, componentes: Object.fromEntries(resultados) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const amostra = await executarSonda();
  const texto = JSON.stringify(amostra, null, 2);
  if (process.argv[2]) await writeFile(process.argv[2], texto + "\n");
  console.log(texto);
}

// F5.7 — medidas estimadas por fotos bloqueiam os arquivos de produção a partir do projeto salvo (SPEC-006 R27 item 4;
// SPEC-005 R1 v1.7; Z44; ADR-0028). Ordem de produção e orçamento emitido seguem como antes; as rotas internas de
// simulação (validar, revisar, simular) nunca bloqueiam.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { webcrypto } from "node:crypto";
import {
  catalogoEfetivo, congelarOrcamento, criarModulo, normalizarProjeto,
  type ProjetoNormalizado, type SnapshotOrcamento, type TipoModulo,
} from "@esquadro/core";
import { autenticadorOidc } from "@esquadro/identidade";
import type { FastifyInstance } from "fastify";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import {
  COMERCIAIS, DE_PRODUCAO, TIPOS, criarServicoExportacao,
  type BaseProducao, type FonteProjetos, type OrcamentoEmitido, type TipoExportacao,
} from "../src/application/exportacao";
import { criarServicoValidacao } from "../src/application/validacao";
import { criarServicoRevisao } from "../src/application/revisao";
import { criarServicoSimulacao } from "../src/application/simulacao";

const ISSUER = "https://auth.exemplo.com", PROJETO_ZITADEL = "398864433880760367", ORG = "398856000000000001";
const APP_URL = "https://marcenaria.exemplo.com";
const ESPERADO = {
  status: 422, codigo: "PROJETO_MEDIDAS_ESTIMADAS", type: "https://esquadro.app/erros/PROJETO_MEDIDAS_ESTIMADAS",
  title: "As medidas do ambiente foram estimadas por fotos. Confira na obra antes de gerar arquivos de produção.",
};

const projetos = new Map<string, { rev: number; projeto: ProjetoNormalizado }>();
const orcamentos = new Map<string, OrcamentoEmitido>();
const bases = new Map<string, BaseProducao>();
/** Quantas leituras de catálogo: a recusa vem antes do cálculo. */
let leiturasCatalogo = 0;
const fonte: FonteProjetos = {
  obter: async (pid) => projetos.get(pid) ?? null,
  catalogo: async () => { leiturasCatalogo++; return []; },
  compatibilidade: async () => [],
  orcamento: async (oid) => orcamentos.get(oid) ?? null,
  baseProducao: async (oid) => bases.get(oid) ?? null,
  empresa: async () => null,
  logoEmpresa: async () => null,
};

let app: FastifyInstance;
let assinar: (papeis: string[]) => Promise<string>;

beforeAll(async () => {
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  assinar = (papeis) => new SignJWT({
    "urn:zitadel:iam:user:resourceowner:id": ORG,
    [`urn:zitadel:iam:org:project:${PROJETO_ZITADEL}:roles`]: Object.fromEntries(papeis.map((p) => [p, { [ORG]: "x" }])),
  }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setSubject("u1").setIssuer(ISSUER).setAudience(PROJETO_ZITADEL).setIssuedAt().setExpirationTime("5m")
    .sign(par.privateKey as webcrypto.CryptoKey).then((t) => `Bearer ${t}`);
  const config = lerConfig({ LOG_LEVEL: "silent", OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: PROJETO_ZITADEL, APP_URL });
  app = criarApp({
    config,
    autenticar: autenticadorOidc({ ...config.oidc, chaves: createLocalJWKSet({ keys: [jwk] }) }),
    gerar: criarServicoExportacao({ fonte, appUrl: APP_URL, agora: () => new Date("2026-12-03T15:00:00Z") }),
    validar: criarServicoValidacao({ fonte }),
    revisar: criarServicoRevisao({ fonte }),
    simular: criarServicoSimulacao({ fonte }),
  });
});
afterAll(() => app.close());

/** Gerador pseudoaleatório com semente (mulberry32): o caso que falhar se repete igual. */
function aleatorio(semente: number) {
  let a = semente >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const TIPOS_MODULO: TipoModulo[] = ["balcao", "aereo", "gaveteiro", "torre", "estante", "nicho"];
type Marca = boolean | undefined;
let n = 0;
/** Projeto aleatório (1 a 4 módulos, ambiente variado) com ou sem a marca; `undefined` = projeto antigo, sem o campo. */
function projetoAleatorio(rnd: () => number, marca: Marca): ProjetoNormalizado {
  const pid = `me-${++n}`;
  let k = 0;
  const gid = () => `${pid}-m${++k}`;
  let x = 0;
  const modules = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => {
    const m = criarModulo(TIPOS_MODULO[Math.floor(rnd() * TIPOS_MODULO.length)]!, { x }, gid);
    x += m.w;
    return m;
  });
  const p = normalizarProjeto({ id: pid, name: `Ambiente ${n}`, client: { name: "Maria" }, modules }, gid);
  p.room = { ...p.room, w: 2400 + Math.floor(rnd() * 3000), d: 1800 + Math.floor(rnd() * 2000) };
  if (marca !== undefined) p.room.medidasEstimadas = marca;
  return p;
}
/** Orçamento emitido e ordem de produção do projeto, como o projeto-svc faria antes da marca ser ligada. */
function emitirEOrdenar(p: ProjetoNormalizado, rev: number): { orcamentoId: string; ordemId: string } {
  const r = congelarOrcamento(p, rev, catalogoEfetivo([]), Date.parse("2026-12-01T12:00:00Z"));
  if (!r.ok) throw new Error(`emissão falhou: ${JSON.stringify(r)}`);
  const sufixo = String(n).padStart(12, "0");
  const orcamentoId = `00000000-0000-4000-8000-${sufixo}`, ordemId = `00000000-0000-4000-9000-${sufixo}`;
  orcamentos.set(orcamentoId, { id: orcamentoId, projetoId: p.id, versao: 1, projetoRev: rev, status: "aprovado", hash: r.hash, snapshot: r.snapshot });
  bases.set(ordemId, baseDe(r.snapshot, ordemId));
  return { orcamentoId, ordemId };
}
function baseDe(s: SnapshotOrcamento, ordemId: string): BaseProducao {
  const { client: _c, settings: _s, ...tecnico } = s.projeto;
  const c = s.config;
  return {
    ordemId, codigo: "OP-0042", projetoRev: s.projetoRev,
    projeto: { ...tecnico, settings: { sheetL: c.sheetL, sheetW: c.sheetW, kerf: c.kerf, trim: c.trim, chargeMode: c.chargeMode, perdaFita: c.perdaFita } },
    itens: s.itens.map(({ ref, nome, fab, tipo, cor, tex }) => ({ ref, nome, fab, tipo, cor, tex })),
  };
}
const baixar = async (tipo: TipoExportacao, origem: Record<string, string | number>, papeis = ["projetista"]) =>
  app.inject({ method: "GET", url: `/v1/exportacoes/${tipo}?${new URLSearchParams(Object.entries(origem).map(([a, b]): [string, string] => [a, String(b)]))}`,
    headers: { authorization: await assinar(papeis) } });

describe("Z44 nas exportações (SPEC-005 R1 v1.7)", () => {
  it("projeto salvo com a marca: os 6 arquivos de produção → 422 PROJETO_MEDIDAS_ESTIMADAS para dono, projetista e produção; o catálogo nem é lido", async () => {
    const p = projetoAleatorio(aleatorio(1), true);
    projetos.set(p.id, { rev: 3, projeto: p });
    for (const tipo of DE_PRODUCAO) for (const papel of ["dono", "projetista", "producao"]) {
      const antes = leiturasCatalogo;
      const r = await baixar(tipo, { projetoId: p.id, rev: 3 }, [papel]);
      expect(r.statusCode, `${tipo}/${papel}`).toBe(422);
      expect(r.headers["content-type"]).toContain("application/problem+json");
      expect(r.headers["content-disposition"]).toBeUndefined();
      expect(r.json()).toMatchObject(ESPERADO);
      expect(leiturasCatalogo).toBe(antes);
    }
  });

  it("revisão diferente continua 409 antes do 422; papel sem permissão continua 403; projeto de outra empresa continua 404", async () => {
    const p = projetoAleatorio(aleatorio(2), true);
    projetos.set(p.id, { rev: 4, projeto: p });
    expect((await baixar("csv", { projetoId: p.id, rev: 3 })).json()).toMatchObject({ codigo: "PROJETO_REVISAO_DIFERENTE", revAtual: 4 });
    expect((await baixar("csv", { projetoId: p.id, rev: 4 }, ["leitura"])).statusCode).toBe(403);
    // A fonte simula o RLS do projeto-svc: projeto que não é da empresa do token volta null.
    expect((await baixar("csv", { projetoId: "de-outra-empresa", rev: 1 })).json()).toMatchObject({ codigo: "PROJETO_NAO_ENCONTRADO" });
  });

  it("propriedade: projetos aleatórios × marca (sem campo, false, true) × origem × tipo — recusa ⇔ marca ligada e origem = projeto (produção e comercial)", async () => {
    const rnd = aleatorio(20261203);
    const marcas: Marca[] = [undefined, false, true];
    let casos = 0, recusas = 0;
    for (let rodada = 0; rodada < 6; rodada++) {
      for (const marca of marcas) {
        const p = projetoAleatorio(rnd, marca);
        const rev = 1 + Math.floor(rnd() * 50);
        // O orçamento e a ordem saem do projeto antes da marca (ordem só nasce de orçamento conferido).
        const { orcamentoId, ordemId } = emitirEOrdenar({ ...p, room: { ...p.room, medidasEstimadas: false } }, rev);
        projetos.set(p.id, { rev, projeto: p });
        for (const tipo of TIPOS) {
          const origens: Record<string, string | number>[] = [{ projetoId: p.id, rev }];
          if (COMERCIAIS.includes(tipo)) origens.push({ orcamentoId });
          if (DE_PRODUCAO.includes(tipo)) origens.push({ ordemId });
          for (const origem of origens) {
            const r = await baixar(tipo, origem, ["dono"]);
            const deveRecusar = marca === true && "projetoId" in origem;
            const recusou = r.statusCode === 422 && r.json().codigo === "PROJETO_MEDIDAS_ESTIMADAS";
            expect(recusou, `${tipo} ${JSON.stringify(origem)} marca=${marca}`).toBe(deveRecusar);
            if (!deveRecusar) expect(r.statusCode, `${tipo} ${JSON.stringify(origem)} marca=${marca}: ${r.body.slice(0, 200)}`).toBe(200);
            casos++; if (recusou) recusas++;
          }
        }
      }
    }
    expect(recusas).toBe(6 * TIPOS.length);
    expect(casos).toBeGreaterThan(recusas);
  });

  it("marca desligada numa revisão nova (Conferi as medidas na obra) → os arquivos voltam a sair", async () => {
    const p = projetoAleatorio(aleatorio(3), true);
    projetos.set(p.id, { rev: 8, projeto: p });
    expect((await baixar("dxf", { projetoId: p.id, rev: 8 })).statusCode).toBe(422);
    projetos.set(p.id, { rev: 9, projeto: { ...p, room: { ...p.room, medidasEstimadas: false } } });
    const r = await baixar("dxf", { projetoId: p.id, rev: 9 });
    expect(r.statusCode).toBe(200);
    expect(r.headers["x-projeto-rev"]).toBe("9");
  });
});

describe("rotas internas de simulação não bloqueiam (SPEC-006 R3, R13, R25)", () => {
  const interno = async (rota: string, corpo: unknown) => app.inject({
    method: "POST", url: `/interno/engenharia/${rota}`, headers: { authorization: await assinar(["projetista"]), "content-type": "application/json" },
    payload: JSON.stringify(corpo),
  });
  const ambiente = { w: 3400, d: 2600, h: 2650, wallR: false, floor: "madeira", medidasEstimadas: true };

  it("validar com o ambiente do rascunho (medidasEstimadas = true) responde 200 como sem a marca", async () => {
    const modulos = [criarModulo("balcao", { x: 0 }, () => "v1"), criarModulo("aereo", { x: 0 }, () => "v2")];
    const com = await interno("validar", { ambiente, modulos });
    const sem = await interno("validar", { ambiente: { ...ambiente, medidasEstimadas: false }, modulos });
    expect(com.statusCode, com.body).toBe(200);
    expect(com.json()).toEqual(sem.json());
    expect(com.json().violacoes.map((v: { codigo: string }) => v.codigo)).not.toContain("PROJETO_MEDIDAS_ESTIMADAS");
  });

  it("revisar com medidasEstimadas = true responde 200 como sem a marca; valor não booleano é recusado (422)", async () => {
    const modulos = [criarModulo("balcao", { x: 0 }, () => "r1")];
    const com = await interno("revisar", { ambiente, modulos });
    const sem = await interno("revisar", { ambiente: { ...ambiente, medidasEstimadas: false }, modulos });
    expect(com.statusCode, com.body).toBe(200);
    expect(com.json()).toEqual(sem.json());
    expect((await interno("revisar", { ambiente: { ...ambiente, medidasEstimadas: "talvez" }, modulos })).statusCode).toBe(422);
  });

  it("simular um projeto salvo com a marca responde 200 (o MCP só lê)", async () => {
    const p = projetoAleatorio(aleatorio(4), true);
    projetos.set(p.id, { rev: 2, projeto: p });
    const r = await interno("simular", { projetoId: p.id });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().projeto).toMatchObject({ id: p.id, revisao: 2 });
  });
});

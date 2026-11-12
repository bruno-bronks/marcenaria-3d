// Z23–Z25 (SPEC-007 R23): teste baseado em modelo. Sequências aleatórias de lotes concorrentes de convites, aceites,
// mudanças de papel e remoções, com projeção do Zitadel atrasada ao acaso. Depois de cada lote:
//   Z23 — a empresa A continua com pelo menos um dono ativo;
//   Z25 — a empresa B (que ninguém da A pode tocar) não mudou.
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { Identidade } from "@esquadro/identidade";
import { criarApp } from "../src/app";
import { lerConfig } from "../src/config";
import { criarClienteZitadel } from "../src/adapters/out/zitadel";
import { PAPEIS } from "../src/application/cadastro";
import { criarEquipe } from "../src/application/equipe";
import { criarLimitador, limitesDoCadastro } from "../src/application/limites";
import { criarTravaPorChave } from "../src/application/trava";
import { ZitadelSimulado } from "./zitadel-simulado";

const PROJETO = "398864433880760367";
const ORG_DONA = "398856000000000001";
const ORG_A = "100000000000000001";
const ORG_B = "200000000000000001";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const CHAVE = JSON.stringify({ type: "serviceaccount", keyId: "1", key: privateKey.export({ type: "pkcs1", format: "pem" }), userId: "2" });
const zitadel = new ZitadelSimulado(publicKey, "2", "1");

type Acao =
  | { tipo: "convidar"; n: number; papeis: string[] }
  | { tipo: "aceitar"; alvo: number }
  | { tipo: "alterar"; alvo: number; papeis: string[] }
  | { tipo: "remover"; alvo: number };

const arbPapeis = fc.subarray([...PAPEIS], { minLength: 1 });
const arbAcao: fc.Arbitrary<Acao> = fc.oneof(
  fc.record({ tipo: fc.constant("convidar" as const), n: fc.nat(10_000), papeis: arbPapeis }),
  fc.record({ tipo: fc.constant("aceitar" as const), alvo: fc.nat(20) }),
  fc.record({ tipo: fc.constant("alterar" as const), alvo: fc.nat(20), papeis: arbPapeis }),
  fc.record({ tipo: fc.constant("remover" as const), alvo: fc.nat(20) }),
);
/** Lotes de 1 a 3 ações disparadas ao mesmo tempo, com o atraso de projeção do lote. */
const arbLotes = fc.array(fc.record({ acoes: fc.array(arbAcao, { minLength: 1, maxLength: 3 }), atraso: fc.nat(3) }), { minLength: 1, maxLength: 12 });

const donosAtivos = () => {
  const ativos = new Set(zitadel.usuarios.filter((u) => u.org === ORG_A && u.inicializado).map((u) => u.id));
  return zitadel.autorizacoes.filter((a) => a.org === ORG_A && ativos.has(a.userId) && a.roleKeys.includes("dono")).length;
};
const fotoB = () => JSON.stringify([zitadel.usuarios.filter((u) => u.org === ORG_B), zitadel.autorizacoes.filter((a) => a.org === ORG_B)]);

beforeAll(async () => { await zitadel.iniciar(); });
afterAll(async () => { await zitadel.parar(); });

describe("Z23–Z25 — modelo da equipe", () => {
  it("em qualquer sequência concorrente, a empresa sempre tem um dono ativo e a outra empresa não muda", async () => {
    const config = lerConfig({
      ZITADEL_URL: zitadel.url, ZITADEL_PROJETO_ID: PROJETO, ZITADEL_ORG_DONA_ID: ORG_DONA, ZITADEL_CHAVE: CHAVE,
      TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", TURNSTILE_HOSTNAME: "h.example", VERSAO_TERMOS: "2026-11-11",
    });
    const c = config.cadastro!;
    const ator: Identidade = { tenant: "t", sujeito: "1001", papeis: ["dono"], organizacao: ORG_A };

    await fc.assert(fc.asyncProperty(arbLotes, async (lotes) => {
      zitadel.limpar();
      zitadel.orgs.set(ORG_A, "A"); zitadel.orgs.set(ORG_B, "B");
      zitadel.usuarios.push({ id: "1001", org: ORG_A, username: "ana@a.br", email: "ana@a.br", nome: "Ana", inicializado: true });
      zitadel.autorizacoes.push({ id: "91001", userId: "1001", projectId: PROJETO, org: ORG_A, roleKeys: ["dono"] });
      zitadel.usuarios.push({ id: "2001", org: ORG_B, username: "bia@b.br", email: "bia@b.br", nome: "Bia", inicializado: true });
      zitadel.autorizacoes.push({ id: "92001", userId: "2001", projectId: PROJETO, org: ORG_B, roleKeys: ["dono"] });
      const b0 = fotoB();
      let relogio = 0;
      const app = criarApp({
        config, saga: null, turnstile: null, limites: limitesDoCadastro(() => 0),
        equipe: criarEquipe({
          zitadel: criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave }), projetoId: PROJETO, orgDonaId: ORG_DONA, trava: criarTravaPorChave(),
          limites: criarLimitador([], () => 0), agora: () => new Date(relogio), dormir: async (ms) => { relogio += ms; await Promise.resolve(); },
        }),
        autenticar: async () => ator,
      });
      await app.ready();
      try {
        for (const lote of lotes) {
          zitadel.atrasoProjecao = lote.atraso;
          // Alvos: membros da A em ordem, mais o membro da B (índice no fim), para tentar violar Z25.
          const alvos = [...zitadel.usuarios.filter((u) => u.org === ORG_A).map((u) => u.id), "2001"];
          const alvo = (i: number) => alvos[i % alvos.length]!;
          await Promise.all(lote.acoes.map((a) => {
            const auth = { authorization: "Bearer x" };
            switch (a.tipo) {
              case "convidar": return app.inject({ method: "POST", url: "/v1/equipe/convites", headers: auth, payload: { nome: `Pessoa ${a.n}`, email: `p${a.n}@a.br`, papeis: a.papeis } });
              case "aceitar": { const u = zitadel.usuarios.find((x) => x.id === alvo(a.alvo) && x.org === ORG_A); if (u) u.inicializado = true; return null; }
              case "alterar": return app.inject({ method: "PUT", url: `/v1/equipe/${alvo(a.alvo)}/papeis`, headers: auth, payload: { papeis: a.papeis } });
              case "remover": return app.inject({ method: "DELETE", url: `/v1/equipe/${alvo(a.alvo)}`, headers: auth });
            }
          })).then((rs) => {
            for (const r of rs) if (r) expect([200, 201, 202, 204, 404, 409]).toContain(r.statusCode);
          });
          expect(donosAtivos()).toBeGreaterThanOrEqual(1);   // Z23
          expect(fotoB()).toBe(b0);                         // Z25
        }
      } finally { await app.close(); }
    }), { numRuns: 60 });
  }, 120_000);
});

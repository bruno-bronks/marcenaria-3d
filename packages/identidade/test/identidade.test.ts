// @esquadro/identidade — validação do access token do Zitadel e regras de papel (SPEC-007 R4/R5, SPEC-005 R4a).
import { describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import {
  TokenInvalido, autenticadorFixo, autenticadorOidc, podeAtualizarOrdem, podeEditarCatalogo, podeVerOrdens, podeEscreverProjetos, podeExportarComercial, podeExportarProducao,
  podeLerProjetos, tenantDaOrganizacao, type Identidade, type Papel,
} from "../src";

const ISSUER = "https://auth.exemplo.com";
const PROJETO = "398864433880760367";
const ORG = "398856000000000001";

async function cenario() {
  const par = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(par.publicKey)), kid: "k1", alg: "RS256" };
  const autenticar = autenticadorOidc({ issuer: ISSUER, audiencia: PROJETO, chaves: createLocalJWKSet({ keys: [jwk] }) });
  const token = (claims: Record<string, unknown>, sub: string | null = "u1") => {
    const j = new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(ISSUER).setAudience(PROJETO).setIssuedAt().setExpirationTime("5m");
    if (sub) j.setSubject(sub);
    return j.sign(par.privateKey).then((t) => `Bearer ${t}`);
  };
  return { autenticar, token };
}
const claimPapeis = (papeis: Record<string, string[]>) => ({
  [`urn:zitadel:iam:org:project:${PROJETO}:roles`]: Object.fromEntries(Object.entries(papeis).map(([p, orgs]) => [p, Object.fromEntries(orgs.map((o) => [o, "x"]))])),
});

describe("autenticadorOidc", () => {
  it("sem cabeçalho: null (não autenticado, sem erro)", async () => {
    expect(await (await cenario()).autenticar(undefined)).toBeNull();
  });

  it("token válido: tenant UUIDv5 da organização, sujeito e só os papéis desta organização", async () => {
    const { autenticar, token } = await cenario();
    const id = await autenticar(await token({ "urn:zitadel:iam:user:resourceowner:id": ORG, ...claimPapeis({ dono: [ORG], producao: ["999"], superadmin: [ORG] }) }));
    expect(id).toEqual({ tenant: tenantDaOrganizacao(ORG), sujeito: "u1", papeis: ["dono"], organizacao: ORG });
  });

  it("sem claim de papéis: identidade sem papéis", async () => {
    const { autenticar, token } = await cenario();
    expect((await autenticar(await token({ "urn:zitadel:iam:user:resourceowner:id": ORG })))!.papeis).toEqual([]);
  });

  it.each([
    ["esquema Basic", "Basic abc"],
    ["Bearer vazio", "Bearer"],
    ["token malformado", "Bearer a.b.c"],
  ])("%s: TokenInvalido", async (_n, cab) => {
    await expect((await cenario()).autenticar(cab)).rejects.toBeInstanceOf(TokenInvalido);
  });

  it("organização ausente ou não numérica, ou sem sub: TokenInvalido", async () => {
    const { autenticar, token } = await cenario();
    await expect(autenticar(await token({}))).rejects.toBeInstanceOf(TokenInvalido);
    await expect(autenticar(await token({ "urn:zitadel:iam:user:resourceowner:id": "abc" }))).rejects.toBeInstanceOf(TokenInvalido);
    await expect(autenticar(await token({ "urn:zitadel:iam:user:resourceowner:id": ORG }, null))).rejects.toBeInstanceOf(TokenInvalido);
  });

  it("falha que não é de JWT (ex.: chaves inacessíveis) NÃO vira 401: propaga", async () => {
    const autenticar = autenticadorOidc({ issuer: ISSUER, audiencia: PROJETO, chaves: async () => { throw new Error("rede"); } });
    const { token } = await cenario();
    await expect(autenticar(await token({ "urn:zitadel:iam:user:resourceowner:id": ORG }))).rejects.toThrow("rede");
  });
});

describe("regras de papel", () => {
  const com = (...papeis: Papel[]): Identidade => ({ tenant: "t", sujeito: "s", papeis });
  it.each([
    [["dono"], true, true, true, true, true],
    [["projetista"], true, true, true, true, true],
    [["producao"], true, false, true, false, false],
    [["leitura"], true, false, false, false, false],
    [[], false, false, false, false, false],
  ] as [Papel[], boolean, boolean, boolean, boolean, boolean][])("%j → ler %s, escrever %s, produção %s, comercial %s, catálogo %s", (papeis, ler, escrever, producao, comercial, catalogo) => {
    const id = com(...papeis);
    expect([podeLerProjetos(id), podeEscreverProjetos(id), podeExportarProducao(id), podeExportarComercial(id), podeEditarCatalogo(id)])
      .toEqual([ler, escrever, producao, comercial, catalogo]);
  });

  it.each([
    [["dono"], true, true], [["projetista"], true, false], [["producao"], true, true], [["leitura"], false, false], [[], false, false],
  ] as [Papel[], boolean, boolean][])("ordens (ADR-0019) %j → ver %s, mudar status %s", (papeis, ver, mudar) => {
    const id = com(...papeis);
    expect([podeVerOrdens(id), podeAtualizarOrdem(id)]).toEqual([ver, mudar]);
  });

  it("autenticadorFixo (desenvolvimento): dono do tenant informado", async () => {
    expect(await autenticadorFixo("t1")(undefined)).toEqual({ tenant: "t1", sujeito: "dono", papeis: ["dono"] });
  });

  it("tenant: UUIDv5 estável e distinto por organização", () => {
    expect(tenantDaOrganizacao(ORG)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(tenantDaOrganizacao(ORG)).not.toBe(tenantDaOrganizacao("2"));
  });
});

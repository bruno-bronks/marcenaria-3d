// ADR-0023 §8: a regra do tenant existe em dois lugares (este pacote e o ia-svc, em Python). Os dois conferem os mesmos
// vetores; se este teste falhar, a regra mudou aqui e o ia-svc passaria a gravar e ler dados em outro tenant.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tenantDaOrganizacao } from "../src";

const arquivo = new URL("../../../services/ia-svc/tests/vetores_tenant.json", import.meta.url);
const { vetores } = JSON.parse(readFileSync(arquivo, "utf8")) as { vetores: { orgId: string; tenant: string }[] };

describe("vetores de tenant compartilhados com o ia-svc", () => {
  it("há vetores suficientes", () => expect(vetores.length).toBeGreaterThanOrEqual(5));
  it.each(vetores)("organização $orgId → $tenant", ({ orgId, tenant }) => {
    expect(tenantDaOrganizacao(orgId)).toBe(tenant);
  });
});

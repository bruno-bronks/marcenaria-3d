// ADR-0018 — a visão do cliente (link público) não carrega NENHUM dado interno nem pessoal além do nome.
import { describe, expect, it } from "vitest";
import { CATALOGO_BASE, congelarOrcamento, criarModulo, normalizarProjeto, visaoDoCliente, type EmpresaNaProposta } from "../src";

let k = 0;
const id = () => `v${++k}`;
const projeto = normalizarProjeto({
  id: "p", name: "Cozinha Silva", client: { name: "Maria Silva", phone: "(11) 99999-0000", addr: "Rua das Flores, 123" },
  settings: { margem: 42, impostos: 7, moM2: 155 },
  modules: [criarModulo("balcao", { x: 0 }, id), criarModulo("aereo", { x: 0 }, id)],
}, id);
const r = congelarOrcamento(projeto, 4, CATALOGO_BASE, Date.UTC(2026, 10, 9));
if (!r.ok) throw new Error("projeto de teste não congelou");
// Perfil com mais do que a página pública pode mostrar: endereço, razão social e os bytes da logo ficam de fora.
const perfilCompleto = {
  nome: "Marcenaria Bronks", telefone: "(11) 3333-4444", email: "contato@bronks.com.br", documento: "11222333000181", cor: "#1d4ed8", logo: true,
  endereco: "Av. Secreta, 999", razaoSocial: "Bronks Móveis Planejados Ltda", logoBytes: [137, 80, 78, 71], config: { margem: 42 },
} as unknown as EmpresaNaProposta;
const visao = visaoDoCliente(r.snapshot, 2, "enviado", perfilCompleto);

/** Todas as chaves de um objeto, em qualquer profundidade. */
const chaves = (v: unknown, acc = new Set<string>()): Set<string> => {
  if (v && typeof v === "object") for (const [c, x] of Object.entries(v)) { acc.add(c); chaves(x, acc); }
  return acc;
};

describe("visaoDoCliente", () => {
  it("nenhuma chave de custo, margem, imposto, preço unitário ou dado pessoal, em nenhuma profundidade", () => {
    const proibidas = ["custo", "margem", "impostos", "moM2", "mo", "precos", "preco", "fita", "unitario", "chapas", "ferragens",
      "itens", "config", "settings", "phone", "addr", "client", "comMargem", "matCost", "hwCost", "hash", "instalacao", "frete",
      "endereco", "razaoSocial", "logoBytes"];
    const presentes = chaves(visao);
    for (const c of proibidas) expect(presentes.has(c), `chave proibida: ${c}`).toBe(false);
  });

  it("nem os VALORES sensíveis aparecem (telefone, endereço, margem)", () => {
    const texto = JSON.stringify(visao);
    for (const v of ["99999-0000", "Rua das Flores", "\"42\"", "155", "Av. Secreta", "Ltda"]) expect(texto).not.toContain(v);
  });

  it("traz o que o cliente precisa: nome, versão, módulos com valor rateado que soma o total, condições e cena", () => {
    expect(visao).toMatchObject({ projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 2, status: "enviado" });
    expect(visao.modulos.reduce((a, m) => a + m.valor, 0)).toBe(visao.total);
    expect(visao.cena.modulos).toHaveLength(2);
    for (const ref of Object.keys(visao.cena.materiais)) expect(Object.keys(visao.cena.materiais[ref]!).sort()).toEqual(["cor", "tex"]);
    expect(visao.validoAteMs).toBeGreaterThan(visao.emitidoEmMs);
  });

  it("da empresa, só nome, contato, documento, cor e se há logo (lista de permitidos, SPEC-007 R26)", () => {
    expect(visao.empresa).toEqual({
      nome: "Marcenaria Bronks", telefone: "(11) 3333-4444", email: "contato@bronks.com.br", documento: "11222333000181", cor: "#1d4ed8", logo: true,
    });
  });

  it("empresa sem perfil: campos opcionais viram null e a logo só é true se for exatamente true", () => {
    const v = visaoDoCliente(r.snapshot, 1, "enviado", { nome: "", logo: "sim" } as unknown as EmpresaNaProposta);
    expect(v.empresa).toEqual({ nome: "", telefone: null, email: null, documento: null, cor: null, logo: false });
  });

  it("cópia independente: mexer na visão não altera a foto", () => {
    visao.cena.modulos[0]!.w = 1;
    expect(r.snapshot.projeto.modules[0]!.w).not.toBe(1);
  });
});

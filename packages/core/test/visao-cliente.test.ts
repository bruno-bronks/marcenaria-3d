// ADR-0018 — a visão do cliente (link público) não carrega NENHUM dado interno nem pessoal além do nome.
import { describe, expect, it } from "vitest";
import { CATALOGO_BASE, congelarOrcamento, criarModulo, normalizarProjeto, visaoDoCliente } from "../src";

let k = 0;
const id = () => `v${++k}`;
const projeto = normalizarProjeto({
  id: "p", name: "Cozinha Silva", client: { name: "Maria Silva", phone: "(11) 99999-0000", addr: "Rua das Flores, 123" },
  settings: { margem: 42, impostos: 7, moM2: 155 },
  modules: [criarModulo("balcao", { x: 0 }, id), criarModulo("aereo", { x: 0 }, id)],
}, id);
const r = congelarOrcamento(projeto, 4, CATALOGO_BASE, Date.UTC(2026, 10, 9));
if (!r.ok) throw new Error("projeto de teste não congelou");
const visao = visaoDoCliente(r.snapshot, 2, "enviado");

/** Todas as chaves de um objeto, em qualquer profundidade. */
const chaves = (v: unknown, acc = new Set<string>()): Set<string> => {
  if (v && typeof v === "object") for (const [c, x] of Object.entries(v)) { acc.add(c); chaves(x, acc); }
  return acc;
};

describe("visaoDoCliente", () => {
  it("nenhuma chave de custo, margem, imposto, preço unitário ou dado pessoal, em nenhuma profundidade", () => {
    const proibidas = ["custo", "margem", "impostos", "moM2", "mo", "precos", "preco", "fita", "unitario", "chapas", "ferragens",
      "itens", "config", "settings", "phone", "addr", "client", "comMargem", "matCost", "hwCost", "hash", "instalacao", "frete"];
    const presentes = chaves(visao);
    for (const c of proibidas) expect(presentes.has(c), `chave proibida: ${c}`).toBe(false);
  });

  it("nem os VALORES sensíveis aparecem (telefone, endereço, margem)", () => {
    const texto = JSON.stringify(visao);
    for (const v of ["99999-0000", "Rua das Flores", "\"42\"", "155"]) expect(texto).not.toContain(v);
  });

  it("traz o que o cliente precisa: nome, versão, módulos com valor rateado que soma o total, condições e cena", () => {
    expect(visao).toMatchObject({ projeto: "Cozinha Silva", cliente: "Maria Silva", versao: 2, status: "enviado" });
    expect(visao.modulos.reduce((a, m) => a + m.valor, 0)).toBe(visao.total);
    expect(visao.cena.modulos).toHaveLength(2);
    for (const ref of Object.keys(visao.cena.materiais)) expect(Object.keys(visao.cena.materiais[ref]!).sort()).toEqual(["cor", "tex"]);
    expect(visao.validoAteMs).toBeGreaterThan(visao.emitidoEmMs);
  });

  it("cópia independente: mexer na visão não altera a foto", () => {
    visao.cena.modulos[0]!.w = 1;
    expect(r.snapshot.projeto.modules[0]!.w).not.toBe(1);
  });
});

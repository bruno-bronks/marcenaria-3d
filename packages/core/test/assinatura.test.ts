// SPEC-007 R9–R11a (v1.5) e Z29–Z31, Z47: planos, plano efetivo, avisos, exclusão do teste e crédito.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CARENCIA_DIAS, DIA_MS, EXCLUSAO_ESPERA_MS, PLANOS_PADRAO, PLANO_CORTESIA, PLANO_TESTE, TESTE_DIAS, avisoDaAssinatura, creditar, excluivel,
  novaAssinatura, planoDoIdGravado, planoEfetivo, planoPorId, podeCrescer, somarMeses, validarPlanos, valorDoCiclo, verificarCrescimento,
  type Assinatura, type Ciclo, type PlanoId,
  CUSTO_IA_DECIMOS, TIPOS_USO_IA, mesDeReferenciaIa, limiteIaDecimos, inicioDoMesEmBrasilia,
} from "../src";

const T0 = Date.UTC(2026, 10, 12, 15, 0, 0);   // 12/11/2026 12:00 em Brasília
const dia = (n: number) => T0 + n * DIA_MS;

describe("planos padrão (R9 v1.5)", () => {
  it("Bronze, Prata e Ouro; anual = 10 mensalidades; sem plano gratuito", () => {
    expect(PLANOS_PADRAO.map((p) => [p.id, p.nome, p.mensal, p.anual, p.usuarios, p.creditosIa, p.projetosNoMes])).toEqual([
      ["bronze", "Bronze", 29_700, 297_000, 1, 1, 3], ["prata", "Prata", 39_700, 397_000, 2, 3, 5], ["ouro", "Ouro", 54_900, 549_000, 3, 5, 10],
    ]);
    for (const p of PLANOS_PADRAO) {
      expect(p.anual).toBe(p.mensal * 10);
      expect(valorDoCiclo(p, "mensal")).toBe(p.mensal);
    }
    expect(valorDoCiclo(planoPorId(PLANOS_PADRAO, "prata"), "anual")).toBe(397_000);
    expect(TESTE_DIAS).toBe(7);
    expect([PLANO_TESTE, PLANO_CORTESIA]).toEqual(["bronze", "ouro"]);
  });

  it("validarPlanos aceita o padrão e recusa tabelas incoerentes", () => {
    expect(validarPlanos(JSON.parse(JSON.stringify(PLANOS_PADRAO)))).toEqual(PLANOS_PADRAO);
    const ruim = (mudar: (l: any[]) => void) => { const l = JSON.parse(JSON.stringify(PLANOS_PADRAO)); mudar(l); return () => validarPlanos(l); };
    expect(ruim((l) => l.pop())).toThrow(/ouro/);
    expect(ruim((l) => (l[0].mensal = 0))).toThrow(/R\$ 1,00/);   // não há plano gratuito
    expect(ruim((l) => (l[1].mensal = 50))).toThrow(/R\$ 1,00/);
    expect(ruim((l) => (l[1].mensal = 1.5))).toThrow(/mensal/);
    expect(ruim((l) => (l[2].usuarios = 0))).toThrow(/limite/);
    expect(ruim((l) => (l[2].projetosNoMes = 0))).toThrow(/limite/);
    expect(ruim((l) => delete l[2].projetosNoMes)).toThrow(/limite/);
    expect(ruim((l) => { l[2].projetosAtivos = 10; delete l[2].projetosNoMes; })).toThrow(/limite/);   // campo antigo não vale
    expect(ruim((l) => (l[2].id = "x"))).toThrow(/id inválido/);
    expect(ruim((l) => (l[2].id = "industria"))).toThrow(/id inválido/);   // ids antigos não entram pela configuração
    expect(ruim((l) => delete l[0].creditosIa)).toThrow(/creditosIa/);
    expect(ruim((l) => (l[1].creditosIa = -1))).toThrow(/creditosIa/);
    expect(ruim((l) => (l[1].creditosIa = 2.5))).toThrow(/creditosIa/);
    expect(ruim((l) => (l[1].creditosIa = null))).toThrow(/creditosIa/);
    expect(ruim((l) => (l[0].creditosIa = 0))).not.toThrow();   // 0 = plano sem IA
    expect(ruim((l) => (l[2].projetosNoMes = null))).not.toThrow();   // null = sem limite
    expect(() => validarPlanos({})).toThrow(/lista/);
  });

  it("podeCrescer: null é sem limite", () => {
    expect([podeCrescer(3, 2), podeCrescer(3, 3), podeCrescer(null, 10_000)]).toEqual([true, false, true]);
  });

  it("verificarCrescimento (PodeCrescer): sem plano → expirado; no limite → limite do recurso", () => {
    const bronze = planoPorId(PLANOS_PADRAO, "bronze"), ouro = planoPorId(PLANOS_PADRAO, "ouro");
    expect(verificarCrescimento(null, "projetosNoMes", 0)).toEqual({ ok: false, motivo: "expirado" });
    expect(verificarCrescimento(bronze, "projetosNoMes", 2)).toEqual({ ok: true });
    expect(verificarCrescimento(bronze, "projetosNoMes", 3)).toEqual({ ok: false, motivo: "limite", limite: 3 });
    expect(verificarCrescimento(bronze, "usuarios", 1)).toEqual({ ok: false, motivo: "limite", limite: 1 });
    expect(verificarCrescimento(ouro, "usuarios", 2)).toEqual({ ok: true });
    expect(verificarCrescimento(ouro, "consultasIa", 5)).toEqual({ ok: false, motivo: "limite", limite: 5 });
    expect(verificarCrescimento({ ...ouro, projetosNoMes: null }, "projetosNoMes", 1e6)).toEqual({ ok: true });
  });

  it("ids antigos na leitura: oficina → prata, indústria → ouro, inicial e desconhecidos → sem plano pago", () => {
    expect(["bronze", "prata", "ouro", "oficina", "industria", "inicial", "gratis", "", null, undefined, "__proto__", "toString"].map(planoDoIdGravado))
      .toEqual(["bronze", "prata", "ouro", "prata", "ouro", null, null, null, null, null, null, null]);
  });
});

describe("plano efetivo (R9a, R9b, Z29)", () => {
  it("7 dias de Bronze; no 8º, expirada (sem plano e sem carência)", () => {
    const a = novaAssinatura(T0);
    expect(a.fimTeste).toBe(dia(7));
    expect(planoEfetivo(a, dia(6.9))).toMatchObject({ plano: "bronze", situacao: "teste" });
    expect(planoEfetivo(a, dia(7))).toEqual({ plano: null, situacao: "expirada", fimCarencia: null });
  });

  it("pago → carência de 7 dias → expirada (com o fim da carência); cortesia sempre Ouro", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(7), planoPago: "prata", fimPago: dia(40) };
    expect(planoEfetivo(a, dia(40))).toMatchObject({ plano: "prata", situacao: "ativa" });
    expect(planoEfetivo(a, dia(40 + CARENCIA_DIAS))).toEqual({ plano: "prata", situacao: "carencia", fimCarencia: dia(47) });
    expect(planoEfetivo(a, dia(47.01))).toEqual({ plano: null, situacao: "expirada", fimCarencia: dia(47) });
    expect(planoEfetivo({ ...a, cortesia: true }, dia(9999))).toMatchObject({ plano: "ouro", situacao: "cortesia" });
    expect(planoEfetivo({ ...novaAssinatura(T0), cortesia: true }, dia(9999))).toMatchObject({ plano: "ouro", situacao: "cortesia" });
  });

  it("assinatura antiga com id mapeado continua valendo pelo plano novo", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(14), planoPago: planoDoIdGravado("oficina"), fimPago: dia(40) };
    expect(planoEfetivo(a, dia(20))).toMatchObject({ plano: "prata", situacao: "ativa" });
    const inicial: Assinatura = { cortesia: false, fimTeste: dia(14), planoPago: planoDoIdGravado("inicial"), fimPago: null };
    expect(planoEfetivo(inicial, dia(10))).toMatchObject({ plano: "bronze", situacao: "teste" });
    expect(planoEfetivo(inicial, dia(20))).toMatchObject({ plano: null, situacao: "expirada" });
  });

  it("avisos: a partir do 5º dia do teste, 7 antes do vencimento, carência; expirada não é aviso", () => {
    const a = novaAssinatura(T0);
    expect(avisoDaAssinatura(a, dia(3.9))).toBeNull();
    expect(avisoDaAssinatura(a, dia(4))).toEqual({ tipo: "teste_acabando", ate: dia(7) });
    expect(avisoDaAssinatura(a, dia(8))).toBeNull();
    const p: Assinatura = { ...a, planoPago: "prata", fimPago: dia(60) };
    expect(avisoDaAssinatura(p, dia(52))).toBeNull();
    expect(avisoDaAssinatura(p, dia(53))).toEqual({ tipo: "vencimento_proximo", ate: dia(60) });
    expect(avisoDaAssinatura(p, dia(61))).toEqual({ tipo: "carencia", ate: dia(67) });
    expect(avisoDaAssinatura(p, dia(68))).toBeNull();
    expect(avisoDaAssinatura({ ...p, cortesia: true }, dia(61))).toBeNull();
  });
});

describe("exclusão do teste nunca pago (R11a, Z47)", () => {
  const marcada = novaAssinatura(T0, false, true);
  it("só depois de 24 h do fim do teste, com a marca, sem cortesia e sem pagamento", () => {
    expect(EXCLUSAO_ESPERA_MS).toBe(24 * 3_600_000);
    expect(excluivel(marcada, dia(7))).toBe(false);
    expect(excluivel(marcada, dia(8) - 1)).toBe(false);
    expect(excluivel(marcada, dia(8))).toBe(true);
    expect(excluivel({ ...marcada, excluirAoFimDoTeste: false }, dia(100))).toBe(false);
    expect(excluivel({ ...marcada, excluirAoFimDoTeste: undefined }, dia(100))).toBe(false);   // empresas antigas
    expect(excluivel({ ...marcada, cortesia: true }, dia(100))).toBe(false);
    expect(excluivel(creditar(marcada, "bronze", "mensal", dia(7.5), PLANOS_PADRAO), dia(100))).toBe(false);   // pagou: nunca por esta regra
    expect(excluivel(novaAssinatura(T0), dia(100))).toBe(false);   // sem a marca por padrão
  });
});

describe("crédito (R10a, Z31)", () => {
  it("Prata mensal pago no 3º dia do teste → fim do teste + 1 mês", () => {
    const a = creditar(novaAssinatura(T0), "prata", "mensal", dia(3), PLANOS_PADRAO);
    expect(a).toMatchObject({ planoPago: "prata", fimPago: somarMeses(dia(7), 1) });
    expect(new Date(a.fimPago!).toISOString()).toBe("2026-12-19T15:00:00.000Z");
    expect(planoEfetivo(a, dia(3))).toMatchObject({ plano: "prata", situacao: "ativa" });
  });

  it("pagamento depois de expirada: conta de agora", () => {
    const a = creditar(novaAssinatura(T0), "bronze", "anual", dia(30), PLANOS_PADRAO);
    expect(a.fimPago).toBe(somarMeses(dia(30), 12));
  });

  it("mesmo plano antes de vencer: soma ao fim; na carência: conta de agora", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(7), planoPago: "prata", fimPago: dia(40) };
    expect(creditar(a, "prata", "anual", dia(35), PLANOS_PADRAO).fimPago).toBe(somarMeses(dia(40), 12));
    expect(creditar(a, "prata", "mensal", dia(43), PLANOS_PADRAO).fimPago).toBe(somarMeses(dia(43), 1));
  });

  it("troca de plano: o restante vira dias do novo, na proporção dos preços", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(7), planoPago: "prata", fimPago: dia(50) };
    // restam 30 dias de Prata (397) → 30 × 397/549 = 21,69 → 21 dias de Ouro
    const b = creditar(a, "ouro", "mensal", dia(20), PLANOS_PADRAO);
    expect(b).toMatchObject({ planoPago: "ouro", fimPago: somarMeses(dia(41), 1) });
    expect(planoEfetivo(b, dia(20))).toMatchObject({ plano: "ouro" });
    // de Ouro para Bronze: 30 × 549/297 = 55,45 → 55 dias de Bronze
    const c = creditar({ ...a, planoPago: "ouro" }, "bronze", "mensal", dia(20), PLANOS_PADRAO);
    expect(c.fimPago).toBe(somarMeses(dia(75), 1));
  });

  it("somarMeses prende o dia ao fim do mês", () => {
    expect(new Date(somarMeses(Date.UTC(2027, 0, 31, 10), 1)).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2028, 0, 31), 1)).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2026, 11, 15), 12)).toISOString()).toBe("2027-12-15T00:00:00.000Z");
  });
});

// Propriedades de Z29, Z31, Z47 e PodeCrescer: assinatura.prop.test.ts.

describe("calendário puro", () => {
  it("somarMeses coincide com o Date do JavaScript (com o dia preso ao fim do mês)", () => {
    fc.assert(fc.property(fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2100, 0, 1) }), fc.integer({ min: 0, max: 36 }), (t, m) => {
      const d = new Date(t);
      const alvo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
      const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
      alvo.setUTCDate(Math.min(d.getUTCDate(), ultimo));
      expect(somarMeses(t, m)).toBe(alvo.getTime());
    }), { numRuns: 2000 });
  });
});

describe("casos de borda", () => {
  it("valorDoCiclo: mensal, anual e o mínimo de R$ 1,00 exato", () => {
    const prata = planoPorId(PLANOS_PADRAO, "prata");
    expect(valorDoCiclo(prata, "mensal")).toBe(39_700);
    expect(valorDoCiclo({ ...prata, mensal: 100, anual: 99 }, "mensal")).toBe(100);
    expect(valorDoCiclo({ ...prata, mensal: 99 }, "mensal")).toBeNull();
    expect(valorDoCiclo({ ...prata, anual: null }, "anual")).toBeNull();
  });

  it("planoPorId recusa id desconhecido", () => {
    expect(() => planoPorId(PLANOS_PADRAO, "industria" as PlanoId)).toThrow(/desconhecido/);
  });

  it("estado incoerente (fim do pago sem plano pago) não vira plano pago", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(-1), planoPago: null, fimPago: dia(30) };
    expect(planoEfetivo(a, dia(0))).toMatchObject({ plano: null, situacao: "expirada" });
    expect(planoEfetivo({ ...a, planoPago: "ouro", fimPago: null }, dia(0))).toMatchObject({ plano: null, situacao: "expirada" });
  });

  it("calendário: regra dos 400 anos (2000 é bissexto, 1900 e 2100 não) e virada de ano", () => {
    expect(new Date(somarMeses(Date.UTC(2000, 0, 31), 1)).toISOString()).toBe("2000-02-29T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(1900, 0, 31), 1)).toISOString()).toBe("1900-02-28T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2100, 0, 31), 1)).toISOString()).toBe("2100-02-28T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2026, 10, 30, 9), 2)).toISOString()).toBe("2027-01-30T09:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2026, 2, 15), 11)).toISOString()).toBe("2027-02-15T00:00:00.000Z");
  });
});

describe("consultas de IA (SPEC-006 R6 v1.8, Z38)", () => {
  it("consultas por plano: Bronze 1, Prata 3, Ouro 5; limite em décimos; sem plano, 0", () => {
    expect(PLANOS_PADRAO.map((p) => [p.id, p.creditosIa, limiteIaDecimos(p)])).toEqual([
      ["bronze", 1, 10], ["prata", 3, 30], ["ouro", 5, 50],
    ]);
    expect(limiteIaDecimos(null)).toBe(0);
  });

  it("toda ação de IA vale 1 consulta (10 décimos); os tipos continuam os mesmos", () => {
    expect(CUSTO_IA_DECIMOS).toEqual({ geracao: 10, revisao: 10, pergunta: 10, sugestao: 10, rascunho: 10 });
    expect([...TIPOS_USO_IA].sort()).toEqual(["geracao", "pergunta", "rascunho", "revisao", "sugestao"]);
  });

  it("início do mês em Brasília (Z48) é o mesmo da renovação das consultas", () => {
    expect(inicioDoMesEmBrasilia(Date.UTC(2026, 11, 1, 2, 59, 59, 999))).toBe(Date.UTC(2026, 10, 1, 3));
    expect(inicioDoMesEmBrasilia(Date.UTC(2026, 11, 1, 3))).toBe(Date.UTC(2026, 11, 1, 3));
  });

  it("virada do mês às 03:00Z do dia 1 (00:00 em Brasília)", () => {
    const antes = mesDeReferenciaIa(Date.UTC(2026, 11, 1, 2, 59, 59, 999));   // 30/11 23:59:59,999 em Brasília
    expect(antes).toEqual({ mes: "2026-11", inicioMs: Date.UTC(2026, 10, 1, 3), renovaEmMs: Date.UTC(2026, 11, 1, 3) });
    const depois = mesDeReferenciaIa(Date.UTC(2026, 11, 1, 3));
    expect(depois).toEqual({ mes: "2026-12", inicioMs: Date.UTC(2026, 11, 1, 3), renovaEmMs: Date.UTC(2027, 0, 1, 3) });
  });

  it("virada do ano e fevereiro bissexto", () => {
    expect(mesDeReferenciaIa(Date.UTC(2027, 0, 1, 2, 59)).mes).toBe("2026-12");
    expect(mesDeReferenciaIa(Date.UTC(2027, 0, 1, 3)).mes).toBe("2027-01");
    expect(mesDeReferenciaIa(Date.UTC(2028, 1, 15))).toMatchObject({ mes: "2028-02", renovaEmMs: Date.UTC(2028, 2, 1, 3) });
  });

  it("propriedade: o instante cai em [início, renovação), o mês bate com o relógio de Brasília e o próximo mês começa na renovação", () => {
    fc.assert(fc.property(fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2100, 0, 1) }), (t) => {
      const m = mesDeReferenciaIa(t);
      expect(t).toBeGreaterThanOrEqual(m.inicioMs);
      expect(t).toBeLessThan(m.renovaEmMs);
      const local = new Date(t - 3 * 3_600_000);
      expect(m.mes).toBe(`${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, "0")}`);
      const ini = new Date(m.inicioMs - 3 * 3_600_000);
      expect([ini.getUTCDate(), ini.getUTCHours(), ini.getUTCMinutes()]).toEqual([1, 0, 0]);
      expect(mesDeReferenciaIa(m.renovaEmMs).inicioMs).toBe(m.renovaEmMs);
      expect(mesDeReferenciaIa(m.renovaEmMs - 1).mes).toBe(m.mes);
    }), { numRuns: 2000 });
  });
});

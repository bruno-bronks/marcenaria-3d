// SPEC-007 R9–R11 (T-SPEC-007-18, 20) e Z29–Z31: planos, plano efetivo, avisos e crédito.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CARENCIA_DIAS, DIA_MS, PLANOS_PADRAO, avisoDaAssinatura, creditar, novaAssinatura, planoEfetivo, planoPorId, podeCrescer, somarMeses,
  validarPlanos, valorDoCiclo, type Assinatura, type Ciclo, type PlanoId,
  CUSTO_IA_DECIMOS, TIPOS_USO_IA, mesDeReferenciaIa, limiteIaDecimos,
} from "../src";

const T0 = Date.UTC(2026, 10, 12, 15, 0, 0);   // 12/11/2026 12:00 em Brasília
const dia = (n: number) => T0 + n * DIA_MS;

describe("planos padrão (R9, provisórios)", () => {
  it("três planos; anual = 10 mensalidades; inicial grátis sem anual", () => {
    expect(PLANOS_PADRAO.map((p) => [p.id, p.mensal, p.anual, p.usuarios, p.projetosAtivos])).toEqual([
      ["inicial", 0, null, 1, 3], ["oficina", 14_900, 149_000, 5, 50], ["industria", 39_900, 399_000, 20, null],
    ]);
    for (const p of PLANOS_PADRAO) if (p.anual !== null) expect(p.anual).toBe(p.mensal * 10);
    expect(valorDoCiclo(planoPorId(PLANOS_PADRAO, "inicial"), "mensal")).toBeNull();
    expect(valorDoCiclo(planoPorId(PLANOS_PADRAO, "oficina"), "anual")).toBe(149_000);
  });

  it("validarPlanos aceita o padrão e recusa tabelas incoerentes", () => {
    expect(validarPlanos(JSON.parse(JSON.stringify(PLANOS_PADRAO)))).toEqual(PLANOS_PADRAO);
    const ruim = (mudar: (l: any[]) => void) => { const l = JSON.parse(JSON.stringify(PLANOS_PADRAO)); mudar(l); return () => validarPlanos(l); };
    expect(ruim((l) => l.pop())).toThrow(/industria/);
    expect(ruim((l) => (l[0].mensal = 100))).toThrow(/grátis/);
    expect(ruim((l) => (l[1].mensal = 50))).toThrow(/R\$ 1,00/);
    expect(ruim((l) => (l[1].mensal = 1.5))).toThrow(/mensal/);
    expect(ruim((l) => (l[2].usuarios = 0))).toThrow(/limite/);
    expect(ruim((l) => (l[2].id = "x"))).toThrow(/id inválido/);
    expect(ruim((l) => delete l[0].creditosIa)).toThrow(/creditosIa/);
    expect(ruim((l) => (l[1].creditosIa = -1))).toThrow(/creditosIa/);
    expect(ruim((l) => (l[1].creditosIa = 2.5))).toThrow(/creditosIa/);
    expect(ruim((l) => (l[1].creditosIa = null))).toThrow(/creditosIa/);
    expect(ruim((l) => (l[0].creditosIa = 0))).not.toThrow();   // 0 = plano sem IA
    expect(() => validarPlanos({})).toThrow(/lista/);
  });

  it("podeCrescer: null é sem limite", () => {
    expect([podeCrescer(3, 2), podeCrescer(3, 3), podeCrescer(null, 10_000)]).toEqual([true, false, true]);
  });
});

describe("plano efetivo (R9a, R9b, Z29)", () => {
  it("T-SPEC-007-18: 14 dias de oficina; no 15º, inicial sem carência", () => {
    const a = novaAssinatura(T0);
    expect(planoEfetivo(a, dia(13.9))).toMatchObject({ plano: "oficina", situacao: "teste" });
    expect(planoEfetivo(a, dia(14))).toMatchObject({ plano: "inicial", situacao: "gratuita" });
  });

  it("pago → carência de 7 dias → inicial; cortesia sempre indústria", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(14), planoPago: "industria", fimPago: dia(40) };
    expect(planoEfetivo(a, dia(40))).toMatchObject({ plano: "industria", situacao: "ativa" });
    expect(planoEfetivo(a, dia(40 + CARENCIA_DIAS))).toEqual({ plano: "industria", situacao: "carencia", fimCarencia: dia(47) });
    expect(planoEfetivo(a, dia(47.01))).toMatchObject({ plano: "inicial", situacao: "gratuita" });
    expect(planoEfetivo({ ...a, cortesia: true }, dia(9999))).toMatchObject({ plano: "industria", situacao: "cortesia" });
  });

  it("avisos: 3 últimos dias do teste, 7 antes do vencimento, carência", () => {
    const a = novaAssinatura(T0);
    expect(avisoDaAssinatura(a, dia(10))).toBeNull();
    expect(avisoDaAssinatura(a, dia(11))).toEqual({ tipo: "teste_acabando", ate: dia(14) });
    const p: Assinatura = { ...a, planoPago: "oficina", fimPago: dia(60) };
    expect(avisoDaAssinatura(p, dia(52))).toBeNull();
    expect(avisoDaAssinatura(p, dia(53))).toEqual({ tipo: "vencimento_proximo", ate: dia(60) });
    expect(avisoDaAssinatura(p, dia(61))).toEqual({ tipo: "carencia", ate: dia(67) });
    expect(avisoDaAssinatura(p, dia(68))).toBeNull();
    expect(avisoDaAssinatura({ ...p, cortesia: true }, dia(61))).toBeNull();
  });
});

describe("crédito (R10a, Z31)", () => {
  it("T-SPEC-007-20: oficina mensal pago no 10º dia do teste → fim do teste + 1 mês", () => {
    const a = creditar(novaAssinatura(T0), "oficina", "mensal", dia(10), PLANOS_PADRAO);
    expect(a).toMatchObject({ planoPago: "oficina", fimPago: somarMeses(dia(14), 1) });
    expect(new Date(a.fimPago!).toISOString()).toBe("2026-12-26T15:00:00.000Z");
    expect(planoEfetivo(a, dia(10))).toMatchObject({ plano: "oficina", situacao: "ativa" });
  });

  it("mesmo plano antes de vencer: soma ao fim; na carência: conta de agora", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(14), planoPago: "oficina", fimPago: dia(40) };
    expect(creditar(a, "oficina", "anual", dia(35), PLANOS_PADRAO).fimPago).toBe(somarMeses(dia(40), 12));
    expect(creditar(a, "oficina", "mensal", dia(43), PLANOS_PADRAO).fimPago).toBe(somarMeses(dia(43), 1));
  });

  it("troca de plano: o restante vira dias do novo, na proporção dos preços", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(14), planoPago: "oficina", fimPago: dia(50) };
    // restam 30 dias de oficina (149) → 30 × 149/399 = 11,2 → 11 dias de indústria
    const b = creditar(a, "industria", "mensal", dia(20), PLANOS_PADRAO);
    expect(b).toMatchObject({ planoPago: "industria", fimPago: somarMeses(dia(31), 1) });
    expect(planoEfetivo(b, dia(20))).toMatchObject({ plano: "industria" });
  });

  it("somarMeses prende o dia ao fim do mês", () => {
    expect(new Date(somarMeses(Date.UTC(2027, 0, 31, 10), 1)).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2028, 0, 31), 1)).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2026, 11, 15), 12)).toISOString()).toBe("2027-12-15T00:00:00.000Z");
  });
});

describe("propriedades (Z29, Z31)", () => {
  const arbPlano = fc.constantFrom<PlanoId>("oficina", "industria");
  const arbCiclo = fc.constantFrom<Ciclo>("mensal", "anual");
  const arbAssinatura = fc.record({
    cortesia: fc.boolean(),
    fimTeste: fc.integer({ min: dia(-400), max: dia(400) }),
    pago: fc.option(fc.tuple(arbPlano, fc.integer({ min: dia(-400), max: dia(800) })), { nil: null }),
  }).map(({ cortesia, fimTeste, pago }): Assinatura => ({ cortesia, fimTeste, planoPago: pago?.[0] ?? null, fimPago: pago?.[1] ?? null }));
  const arbAgora = fc.integer({ min: dia(-500), max: dia(900) });

  it("Z29: o plano efetivo é sempre um plano conhecido com situação coerente", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, (a, t) => {
      const e = planoEfetivo(a, t);
      expect(["inicial", "oficina", "industria"]).toContain(e.plano);
      if (e.situacao === "gratuita") expect(e.plano).toBe("inicial");
      if (e.situacao === "teste") expect(t).toBeLessThan(a.fimTeste);
      if (e.situacao === "ativa") expect(t).toBeLessThanOrEqual(a.fimPago!);
      expect(planoEfetivo(a, t)).toEqual(e);   // determinística
    }));
  });

  it("Z31: quem paga recebe pelo menos o ciclo inteiro a partir de agora, e o plano pago vale na hora", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, arbPlano, arbCiclo, (a, t, p, c) => {
      const b = creditar({ ...a, cortesia: false }, p, c, t, PLANOS_PADRAO);
      expect(b.fimPago!).toBeGreaterThanOrEqual(somarMeses(t, c === "anual" ? 12 : 1));
      expect(b.planoPago).toBe(p);
      expect(planoEfetivo(b, t)).toMatchObject({ plano: p, situacao: "ativa" });
    }));
  });

  it("crédito do mesmo plano nunca encurta o que já estava pago", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, arbCiclo, (a, t, c) => {
      fc.pre(a.planoPago !== null);
      const b = creditar(a, a.planoPago!, c, t, PLANOS_PADRAO);
      expect(b.fimPago!).toBeGreaterThan(Math.max(a.fimPago!, t));
    }));
  });
});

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
    const oficina = planoPorId(PLANOS_PADRAO, "oficina");
    expect(valorDoCiclo(oficina, "mensal")).toBe(14_900);
    expect(valorDoCiclo({ ...oficina, mensal: 100, anual: 99 }, "mensal")).toBe(100);
    expect(valorDoCiclo({ ...oficina, mensal: 99 }, "mensal")).toBeNull();
    expect(valorDoCiclo({ ...oficina, anual: null }, "anual")).toBeNull();
  });

  it("planoPorId recusa id desconhecido", () => {
    expect(() => planoPorId(PLANOS_PADRAO, "ouro" as PlanoId)).toThrow(/desconhecido/);
  });

  it("estado incoerente (fim do pago sem plano pago) não vira plano pago", () => {
    const a: Assinatura = { cortesia: false, fimTeste: dia(-1), planoPago: null, fimPago: dia(30) };
    expect(planoEfetivo(a, dia(0))).toMatchObject({ plano: "inicial", situacao: "gratuita" });
    expect(planoEfetivo({ ...a, planoPago: "industria", fimPago: null }, dia(0))).toMatchObject({ plano: "inicial" });
  });

  it("calendário: regra dos 400 anos (2000 é bissexto, 1900 e 2100 não) e virada de ano", () => {
    expect(new Date(somarMeses(Date.UTC(2000, 0, 31), 1)).toISOString()).toBe("2000-02-29T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(1900, 0, 31), 1)).toISOString()).toBe("1900-02-28T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2100, 0, 31), 1)).toISOString()).toBe("2100-02-28T00:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2026, 10, 30, 9), 2)).toISOString()).toBe("2027-01-30T09:00:00.000Z");
    expect(new Date(somarMeses(Date.UTC(2026, 2, 15), 11)).toISOString()).toBe("2027-02-15T00:00:00.000Z");
  });
});

describe("créditos de IA (SPEC-006 R6, Z38)", () => {
  it("créditos por plano: inicial 5, oficina 60, indústria 250; limite em décimos", () => {
    expect(PLANOS_PADRAO.map((p) => [p.id, p.creditosIa, limiteIaDecimos(p)])).toEqual([
      ["inicial", 5, 50], ["oficina", 60, 600], ["industria", 250, 2500],
    ]);
  });

  it("custos em décimos inteiros: geração e revisão 1 crédito; pergunta e sugestão de item 0,2; rascunho por fotos 2", () => {
    expect(CUSTO_IA_DECIMOS).toEqual({ geracao: 10, revisao: 10, pergunta: 2, sugestao: 2, rascunho: 20 });
    expect([...TIPOS_USO_IA].sort()).toEqual(["geracao", "pergunta", "rascunho", "revisao", "sugestao"]);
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

// Propriedades da assinatura (SPEC-007 R9–R11a v1.5; ADR-0031): Z29 com os planos Bronze, Prata e Ouro, Z31 e a
// conversão proporcional na troca de plano, PodeCrescer e Z47 (exclusão do teste nunca pago, parte pura).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  CARENCIA_DIAS, DIA_MS, EXCLUSAO_ESPERA_MS, IDS_PLANO, PLANOS_PADRAO, avisoDaAssinatura, creditar, excluivel, exclusaoComAviso, exclusaoPrevista, inicioDoMesEmBrasilia,
  limiteDoRecurso, planoEfetivo, planoPorId, somarMeses, verificarCrescimento, type Assinatura, type Ciclo, type PlanoId, type Recurso,
} from "../src";

const T0 = Date.UTC(2026, 11, 6, 15, 0, 0);
const dia = (n: number) => T0 + n * DIA_MS;

const arbPlano = fc.constantFrom<PlanoId>(...IDS_PLANO);
const arbCiclo = fc.constantFrom<Ciclo>("mensal", "anual");
const arbAssinatura = fc.record({
  cortesia: fc.boolean(),
  fimTeste: fc.integer({ min: dia(-400), max: dia(400) }),
  pago: fc.option(fc.tuple(arbPlano, fc.integer({ min: dia(-400), max: dia(800) })), { nil: null }),
  excluir: fc.option(fc.boolean(), { nil: undefined }),
}).map(({ cortesia, fimTeste, pago, excluir }): Assinatura =>
  ({ cortesia, fimTeste, planoPago: pago?.[0] ?? null, fimPago: pago?.[1] ?? null, excluirAoFimDoTeste: excluir }));
const arbAgora = fc.integer({ min: dia(-500), max: dia(900) });

describe("Z29 — plano efetivo com os planos novos", () => {
  it("total e determinística; cada situação com o plano certo e a faixa de tempo de R9b", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, (a, t) => {
      const e = planoEfetivo(a, t);
      expect(planoEfetivo(a, t)).toEqual(e);
      switch (e.situacao) {
        case "cortesia": expect(a.cortesia).toBe(true); expect(e.plano).toBe("ouro"); break;
        case "ativa": expect(e.plano).toBe(a.planoPago); expect(t).toBeLessThanOrEqual(a.fimPago!); break;
        case "carencia":
          expect(e.plano).toBe(a.planoPago);
          expect(t).toBeGreaterThan(a.fimPago!);
          expect(t).toBeLessThanOrEqual(a.fimPago! + CARENCIA_DIAS * DIA_MS);
          break;
        case "teste": expect(e.plano).toBe("bronze"); expect(t).toBeLessThan(a.fimTeste); break;
        case "expirada":
          expect(e.plano).toBeNull();
          expect(a.cortesia).toBe(false);
          expect(t).toBeGreaterThanOrEqual(a.fimTeste);
          if (a.fimPago !== null) expect(t).toBeGreaterThan(a.fimPago + CARENCIA_DIAS * DIA_MS);
          break;
      }
      if (e.plano !== null) expect(IDS_PLANO).toContain(e.plano);
    }));
  });

  it("monótona no relógio: depois de expirar, só um pagamento (ou a cortesia) devolve um plano", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, fc.integer({ min: 0, max: 1000 * DIA_MS }), (a, t, d) => {
      if (planoEfetivo(a, t).situacao === "expirada") expect(planoEfetivo(a, t + d).situacao).toBe("expirada");
    }));
  });

  it("sem cortesia e sem pagamento: Bronze até o fim do teste e expirada depois", () => {
    fc.assert(fc.property(fc.integer({ min: dia(-400), max: dia(400) }), arbAgora, (fimTeste, t) => {
      const e = planoEfetivo({ cortesia: false, fimTeste, planoPago: null, fimPago: null }, t);
      expect(e).toEqual(t < fimTeste ? { plano: "bronze", situacao: "teste", fimCarencia: null } : { plano: null, situacao: "expirada", fimCarencia: null });
    }));
  });

  it("avisos só para quem tem plano, nunca na expirada", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, (a, t) => {
      if (planoEfetivo(a, t).plano === null) expect(avisoDaAssinatura(a, t)).toBeNull();
    }));
  });
});

describe("Z31 e conversão proporcional (R10a)", () => {
  it("quem paga recebe pelo menos o ciclo inteiro a partir de agora, e o plano pago vale na hora", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, arbPlano, arbCiclo, (a, t, p, c) => {
      const b = creditar({ ...a, cortesia: false }, p, c, t, PLANOS_PADRAO);
      expect(b.fimPago!).toBeGreaterThanOrEqual(somarMeses(t, c === "anual" ? 12 : 1));
      expect(b.planoPago).toBe(p);
      expect(planoEfetivo(b, t)).toMatchObject({ plano: p, situacao: "ativa" });
    }));
  });

  it("troca de plano: dias convertidos ≥ 0, arredondados para baixo, na proporção dos preços mensais", () => {
    fc.assert(fc.property(arbPlano, arbPlano, fc.integer({ min: dia(-100), max: dia(400) }), arbAgora, arbCiclo, (antigo, novo, fimPago, t, c) => {
      fc.pre(antigo !== novo);
      const a: Assinatura = { cortesia: false, fimTeste: dia(-30), planoPago: antigo, fimPago };
      const b = creditar(a, novo, c, t, PLANOS_PADRAO);
      const restante = Math.max(0, fimPago - t) / DIA_MS;
      const esperado = Math.floor(restante * planoPorId(PLANOS_PADRAO, antigo).mensal / planoPorId(PLANOS_PADRAO, novo).mensal);
      expect(esperado).toBeGreaterThanOrEqual(0);
      expect(b.fimPago).toBe(somarMeses(t + esperado * DIA_MS, c === "anual" ? 12 : 1));
      // O valor em reais do período restante nunca cresce na conversão (para baixo).
      expect(esperado * planoPorId(PLANOS_PADRAO, novo).mensal).toBeLessThanOrEqual(restante * planoPorId(PLANOS_PADRAO, antigo).mensal + 1e-6);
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

describe("PodeCrescer (R9c)", () => {
  const arbRecurso = fc.constantFrom<Recurso>("projetosNoMes", "usuarios", "consultasIa");
  it("cresce só com plano efetivo e uso abaixo do limite do recurso", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, arbRecurso, fc.nat(30), (a, t, r, emUso) => {
      const e = planoEfetivo(a, t);
      const plano = e.plano === null ? null : planoPorId(PLANOS_PADRAO, e.plano);
      const v = verificarCrescimento(plano, r, emUso);
      if (plano === null) expect(v).toEqual({ ok: false, motivo: "expirado" });
      else expect(v.ok).toBe(emUso < limiteDoRecurso(plano, r)!);
    }));
  });
});

describe("Z47 — excluível (parte pura)", () => {
  it("excluível ⇒ marcada, sem cortesia, nunca pagou, 24 h depois do fim do teste e expirada", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, (a, t) => {
      const ok = excluivel(a, t);
      expect(ok).toBe(a.excluirAoFimDoTeste === true && !a.cortesia && a.planoPago === null && a.fimPago === null && t >= a.fimTeste + EXCLUSAO_ESPERA_MS);
      if (ok) expect(planoEfetivo(a, t)).toMatchObject({ plano: null, situacao: "expirada" });
    }));
  });

  it("um pagamento confirmado antes da exclusão a impede para sempre", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, arbPlano, arbCiclo, fc.integer({ min: 0, max: 2000 * DIA_MS }), (a, t, p, c, d) => {
      const paga = creditar({ ...a, cortesia: false }, p, c, t, PLANOS_PADRAO);
      expect(excluivel(paga, t + d)).toBe(false);
    }));
  });

  it("exclusaoPrevista (aviso do app, F8.2) é o primeiro instante excluível; null ⇔ nunca excluível por esta regra", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, (a, t) => {
      const em = exclusaoPrevista(a);
      if (em === null) expect(excluivel(a, t)).toBe(false);
      else {
        expect(em).toBe(a.fimTeste + EXCLUSAO_ESPERA_MS);
        expect(excluivel(a, t)).toBe(t >= em);
      }
    }));
  });

  it("exclusaoComAviso (R11b, Z49): antes do aceite, max(fim do teste, agora) + 24 h; depois, a hora do e-mail, nunca antes do fim do teste + 24 h", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, arbAgora, (a, t, anunciada) => {
      const base = exclusaoPrevista(a), sem = exclusaoComAviso(a, t, null), com = exclusaoComAviso(a, t, anunciada);
      if (base === null) { expect([sem, com]).toEqual([null, null]); return; }
      expect(sem).toBe(Math.max(a.fimTeste, t) + EXCLUSAO_ESPERA_MS);
      expect(com).toBe(Math.max(base, anunciada));
      expect(exclusaoComAviso(a, t + DIA_MS, anunciada)).toBe(com);   // aceito: a hora não anda mais
    }));
  });

  it("monótona no relógio: uma vez excluível, continua excluível", () => {
    fc.assert(fc.property(arbAssinatura, arbAgora, fc.integer({ min: 0, max: 1000 * DIA_MS }), (a, t, d) => {
      if (excluivel(a, t)) expect(excluivel(a, t + d)).toBe(true);
    }));
  });
});

describe("Z48 — início do mês em Brasília (parte pura)", () => {
  it("o instante cai no mês que começa no início calculado; o início é idempotente", () => {
    fc.assert(fc.property(fc.integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2100, 0, 1) }), (t) => {
      const ini = inicioDoMesEmBrasilia(t);
      expect(ini).toBeLessThanOrEqual(t);
      expect(inicioDoMesEmBrasilia(ini)).toBe(ini);
      expect(inicioDoMesEmBrasilia(ini - 1)).toBeLessThan(ini);
      const local = new Date(ini - 3 * 3_600_000);
      expect([local.getUTCDate(), local.getUTCHours(), local.getUTCMinutes(), local.getUTCSeconds()]).toEqual([1, 0, 0, 0]);
    }), { numRuns: 1000 });
  });
});

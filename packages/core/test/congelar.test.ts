// SPEC-003 R5, R13, R14 (RF-034) — orçamento emitido é uma foto imutável e verificável.
import { describe, expect, it } from "vitest";
import projetos from "./caracterizacao/projetos.golden.json";
import {
  CATALOGO_BASE, buscarItem, congelarOrcamento, consolidar, criarModulo, hashOrcamento, normalizarProjeto, verificarOrcamento,
  type ItemCatalogo, type Projeto, type SnapshotOrcamento,
} from "../src";

const EMISSAO = Date.UTC(2026, 10, 9, 15, 0, 0);
let k = 0;
const id = () => `x${++k}`;
const referencia = projetos.map((c) => normalizarProjeto(c.entrada as unknown as Projeto, id));
const ok = (r: ReturnType<typeof congelarOrcamento>) => { if (!r.ok) throw new Error(`não congelou: ${r.refs}`); return r; };

describe("congelarOrcamento nos 21 projetos de referência", () => {
  it("foto verificável: o hash confere e recalcular reproduz os mesmos centavos", () => {
    let emitidos = 0;
    for (const p of referencia) {
      if (!p.modules.length) continue;
      const r = congelarOrcamento(p, 7, CATALOGO_BASE, EMISSAO);
      if (!r.ok) {
        // projetos de referência com item inexistente (R5) ou peça maior que a chapa: a emissão tem de bloquear
        if (r.erro === "ORC_ITEM_SEM_PRECO") for (const ref of r.refs) expect(buscarItem(CATALOGO_BASE, ref)).toBeNull();
        else expect(consolidar(p).temSobra).toBe(true);
        continue;
      }
      emitidos++;
      const { snapshot, hash } = r;
      expect(verificarOrcamento(snapshot, hash)).toEqual({ ok: true });
      expect(snapshot.resultado.total).toBe(consolidar(p).centavos.total);
      expect(snapshot.resultado.perMod.reduce((a, m) => a + m.valor, 0)).toBe(snapshot.resultado.total);   // R11
    }
    expect(emitidos).toBeGreaterThanOrEqual(12);
  });

  it("guarda SÓ os itens usados pelo projeto (em centavos inteiros)", () => {
    const p = referencia.find((x) => x.modules.length >= 3)!;
    const { snapshot } = ok(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO));
    const r = consolidar(p);
    const usados = new Set([...r.lines.map((l) => l.ref), ...r.hwLines.map((h) => h.ref)]);
    expect(new Set(snapshot.itens.map((i) => i.ref))).toEqual(usados);
    expect(snapshot.itens.length).toBeLessThan(CATALOGO_BASE.length);
    for (const i of snapshot.itens) for (const v of [i.preco, i.fita, ...Object.values(i.precos ?? {})]) if (v != null) expect(Number.isInteger(v)).toBe(true);
  });

  it("imutável na prática: mudar o catálogo DEPOIS não muda a foto nem a sua verificação", () => {
    const p = referencia.find((x) => x.modules.length)!;
    const { snapshot, hash } = ok(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO));
    const copia = structuredClone(snapshot);
    const caro = CATALOGO_BASE.map((i) => ({ ...i, preco: i.preco != null ? i.preco * 10 : i.preco }));
    ok(congelarOrcamento(p, 2, caro, EMISSAO));
    expect(snapshot).toEqual(copia);
    expect(verificarOrcamento(snapshot, hash)).toEqual({ ok: true });
  });

  it("determinístico: mesma entrada → mesmo hash; outra revisão ou outro instante → outro hash", () => {
    const p = referencia.find((x) => x.modules.length)!;
    const a = ok(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO));
    expect(ok(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO)).hash).toBe(a.hash);
    expect(ok(congelarOrcamento(p, 2, CATALOGO_BASE, EMISSAO)).hash).not.toBe(a.hash);
    expect(ok(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO + 1)).hash).not.toBe(a.hash);
  });
});

describe("validade e parcelas (R14, R10)", () => {
  it("válido até = emissão + validade em dias corridos; parcela = total ÷ parcelas", () => {
    const p = normalizarProjeto({ id: "v", name: "V", settings: { validade: 15, parcelas: 10 }, modules: [criarModulo("balcao", {}, id)] }, id);
    const { snapshot } = ok(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO));
    expect(snapshot.validoAteMs - snapshot.emitidoEmMs).toBe(15 * 86_400_000);
    expect(snapshot.resultado.parcelas).toBe(10);
    expect(snapshot.resultado.parcela).toBe(Math.round(snapshot.resultado.total / 10));
  });
});

describe("R5 — item sem preço bloqueia a emissão", () => {
  const balcao = () => normalizarProjeto({ id: "p", name: "P", modules: [criarModulo("balcao", {}, id)] }, id);

  it("material que não existe no catálogo: bloqueia e diz qual", () => {
    const p = balcao();
    p.modules[0]!.mat = "NAO-EXISTE";
    expect(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO)).toEqual({ ok: false, erro: "ORC_ITEM_SEM_PRECO", refs: ["NAO-EXISTE"] });
  });

  it("chapa cadastrada sem preço: bloqueia", () => {
    const p = balcao();
    const mat = p.modules[0]!.mat;
    const semPreco = CATALOGO_BASE.map((i): ItemCatalogo => (i.ref === mat ? { ...i, precos: {} } : i));
    expect(congelarOrcamento(p, 1, semPreco, EMISSAO)).toMatchObject({ ok: false, refs: [mat] });
  });

  it("ferragem com preço zero cadastrado (cava usinada) NÃO bloqueia", () => {
    const p = balcao();
    p.modules[0]!.handle = "GEN-CAVA";
    expect(buscarItem(CATALOGO_BASE, "GEN-CAVA")!.preco).toBe(0);
    expect(congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO).ok).toBe(true);
  });
});

describe("plano com sobra", () => {
  it("peça maior que a chapa bloqueia a emissão e diz quais peças", () => {
    const p = normalizarProjeto({ id: "s", name: "S", settings: { sheetL: 600, sheetW: 400 }, modules: [criarModulo("torre", {}, id)] }, id);
    const r = congelarOrcamento(p, 1, CATALOGO_BASE, EMISSAO);
    expect(r).toMatchObject({ ok: false, erro: "ORC_PLANO_COM_SOBRA" });
    expect(!r.ok && "pecas" in r && r.pecas.length).toBeGreaterThan(0);
  });
});

describe("verificação detecta adulteração", () => {
  const foto = () => ok(congelarOrcamento(referencia.find((x) => x.modules.length)!, 1, CATALOGO_BASE, EMISSAO));

  it("mexer em qualquer campo invalida o hash", () => {
    const { snapshot, hash } = foto();
    const t: SnapshotOrcamento = { ...snapshot, resultado: { ...snapshot.resultado, total: snapshot.resultado.total - 1 } };
    expect(verificarOrcamento(t, hash)).toEqual({ ok: false, motivo: "hash" });
  });

  it("mexer no preço de um item E recalcular o hash ainda é pego: o recálculo não bate com o total gravado", () => {
    const { snapshot } = foto();
    const t = structuredClone(snapshot);
    const chapa = t.itens.find((i) => i.precos)!;
    for (const k2 of Object.keys(chapa.precos!)) chapa.precos![k2] = chapa.precos![k2]! * 2;
    expect(verificarOrcamento(t, hashOrcamento(t))).toEqual({ ok: false, motivo: "recalculo" });
  });
});

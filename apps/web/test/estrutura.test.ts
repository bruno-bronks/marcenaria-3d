// Validação estrutural de prateleiras no editor (RF-014, SPEC-001 R20–R25): mensagens, lista de avisos, detalhe e seletor de uso.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import type { AvisoEstrutural } from "@esquadro/core";
import { describe, expect, it } from "vitest";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { camposDeUso, detalhesAviso, mensagemAviso, opcoesUso, sugestaoTexto, sugestoes, temUso } from "../src/lib/estrutura";
import Inspetor from "../src/ui/Inspetor.svelte";
import PainelModulos from "../src/ui/PainelModulos.svelte";

const aviso = (extra: Partial<AvisoEstrutural> = {}): AvisoEstrutural => ({
  codigo: "ESTR_FLECHA_PRATELEIRA", nivel: "critico", moduloId: "m1", peca: "pr-0-0", nomePeca: "Prateleira 1",
  uso: "livros", usoPadrao: true, cargaKgM: 50, vao: 770, profundidade: 534, espessura: 15, material: "DTX-BRD", E: 2200, origemE: "MDF",
  flecha: 6.79, flechaLongoPrazo: 22.07, limiteAtencao: 2.5667, limiteCritico: 5.1333,
  sugestao: { espessura: 25, vaoMaximo: 590 }, ...extra,
});

describe("texto dos avisos estruturais", () => {
  it("mensagem principal diz 'envergar', usa vírgula decimal e uma casa em mm", () => {
    expect(mensagemAviso(aviso(), "Estante")).toBe("Prateleira 1 do Estante: deve envergar 6,8 mm com livros (50 kg/m) — limite 2,6 mm.");
    expect(mensagemAviso(aviso({ uso: "louca", cargaKgM: 40 }), "Balcão")).toContain("com louça (40 kg/m)");
    expect(mensagemAviso(aviso(), "Estante")).not.toMatch(/flecha/i);
  });

  it("sugestão: chapa mais grossa e/ou dividir o vão; sem espessura quando nenhuma atende", () => {
    expect(sugestoes(aviso())).toEqual(["Use chapa de 25 mm", "ou divida o vão para até 590 mm."]);
    expect(sugestaoTexto(aviso())).toBe("Use chapa de 25 mm ou divida o vão para até 590 mm.");
    expect(sugestaoTexto(aviso({ sugestao: { espessura: null, vaoMaximo: 547 } }))).toBe("Divida o vão para até 547 mm.");
  });

  it("detalhe: vão, espessura, material, E com a origem, envergamento imediato e de longo prazo", () => {
    const d = Object.fromEntries(detalhesAviso(aviso(), "MDF Duratex Branco").map((l) => [l.rotulo, l.valor]));
    expect(d["Vão"]).toBe("770 mm (profundidade 534 mm)");
    expect(d["Espessura"]).toBe("15 mm");
    expect(d["Material"]).toBe("MDF Duratex Branco");
    expect(d["Rigidez (E)"]).toBe("2.200 MPa — padrão do MDF");
    expect(d["Envergamento (flecha)"]).toBe("6,8 mm agora; com o tempo, até 22,1 mm");
    expect(d["Limites"]).toBe("atenção acima de 2,6 mm; crítico acima de 5,1 mm");
    const origem = (o: AvisoEstrutural["origemE"]) => detalhesAviso(aviso({ origemE: o })).find((l) => l.rotulo === "Rigidez (E)")!.valor;
    expect(origem("catalogo")).toContain("ficha do catálogo");
    expect(origem("MDP")).toContain("padrão do MDP");
    expect(origem("desconhecido")).toContain("substrato desconhecido, considerado MDP");
  });

  it("opções do seletor: padrão do tipo + 4 usos com a carga; painel e tampo não têm seletor", () => {
    expect(opcoesUso("estante")).toEqual([
      { valor: "", rotulo: "Padrão do tipo (livros)" },
      { valor: "livros", rotulo: "Livros (50 kg/m)" },
      { valor: "louca", rotulo: "Louça e mantimentos (40 kg/m)" },
      { valor: "roupas", rotulo: "Roupas (20 kg/m)" },
      { valor: "decoracao", rotulo: "Decoração (10 kg/m)" },
    ]);
    expect(opcoesUso("balcao")[0]!.rotulo).toBe("Padrão do tipo (louça e mantimentos)");
    expect(opcoesUso("torre")[0]!.rotulo).toBe("Padrão do tipo (roupas)");
    expect(opcoesUso("painel")[0]!.rotulo).toBe("Padrão do tipo (sem prateleira)");
    expect([temUso("estante"), temUso("gaveteiro"), temUso("painel"), temUso("tampo")]).toEqual([true, true, false, false]);
    expect(camposDeUso("decoracao")).toEqual({ uso: "decoracao" });
    expect(camposDeUso("")).toEqual({ uso: null });
  });
});

let n = 0;
async function editor() {
  let k = 0;
  const ed = criarEditor({ armazem: await abrirArmazem(`estrutura-${++n}`), calcular: async (p) => calcularResumo(p), gerarId: () => `e${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  ed.novoProjeto({ nome: "Estrutura" });
  return ed;
}
/** Estante de 1500 mm: prateleiras longas demais para 18 mm de MDF com livros. */
async function comEstanteLonga() {
  const ed = await editor();
  ed.adicionarModulo("estante");
  const id = ed.selecao.moduloId!;
  ed.alterarModulo(id, { w: 1500 });
  await waitFor(() => expect(ed.resultado?.estrutura.some((a) => a.moduloId === id)).toBe(true));   // o resultado do projeto de exemplo (anterior) não vale
  return { ed, id };
}

describe("avisos estruturais no editor", () => {
  it("a lista do projeto mostra nível (ícone + texto) e a mensagem", async () => {
    const { ed } = await comEstanteLonga();
    ed.selecionar(null);
    render(PainelModulos, { editor: ed });
    const lista = await screen.findByRole("list", { name: "Avisos de estrutura do projeto" });
    const itens = within(lista).getAllByRole("listitem");
    expect(itens.length).toBeGreaterThan(0);
    expect(itens[0]!.textContent).toMatch(/Crítico/);
    expect(itens[0]!.textContent).toMatch(/Prateleira 1\.1 do Estante 1: deve envergar \d+(,\d)? mm com livros \(50 kg\/m\) — limite \d+,\d mm\./);
    expect(itens[0]!.querySelector("svg[aria-hidden='true']")).toBeTruthy();
  });

  it("sem aviso, a lista não aparece", async () => {
    const ed = await editor();
    ed.adicionarModulo("estante");
    const id = ed.selecao.moduloId!;
    render(PainelModulos, { editor: ed });
    await waitFor(() => expect(ed.resultado?.perMod.some((x) => x.moduloId === id)).toBe(true));
    expect(ed.resultado!.estrutura).toEqual([]);
    expect(screen.queryByRole("list", { name: "Avisos de estrutura do projeto" })).toBeNull();
  });

  it("o inspetor detalha o aviso do módulo selecionado, com a sugestão", async () => {
    const { ed } = await comEstanteLonga();
    render(Inspetor, { editor: ed });
    const grupo = await screen.findByRole("group", { name: "Avisos de estrutura do módulo" });
    expect(grupo.textContent).toMatch(/Crítico/);
    expect(grupo.textContent).toMatch(/padrão do MDF/);
    expect(grupo.textContent).toMatch(/com o tempo, até \d+(,\d)? mm/);
    expect(grupo.textContent).toMatch(/Sugestão:.*(chapa|vão)/);
    expect(grupo.textContent).toMatch(/Uso considerado: padrão do tipo/);
  });

  it("seletor 'Uso das prateleiras': Decoração faz o aviso sumir; Padrão remove o campo e o aviso volta; desfazer volta ao estado anterior", async () => {
    const { ed, id } = await comEstanteLonga();
    render(Inspetor, { editor: ed });
    const uso = (await screen.findByLabelText("Uso das prateleiras")) as HTMLSelectElement;
    expect(uso.value).toBe("");
    expect([...uso.options].map((o) => o.textContent)).toEqual(["Padrão do tipo (livros)", "Livros (50 kg/m)", "Louça e mantimentos (40 kg/m)", "Roupas (20 kg/m)", "Decoração (10 kg/m)"]);
    const modulo = () => ed.projeto.modules.find((m) => m.id === id)!;

    const antes = ed.historico.log.length;
    await fireEvent.change(uso, { target: { value: "decoracao" } });
    expect(modulo().uso).toBe("decoracao");
    expect(ed.historico.log.at(-1)!.comando).toEqual({ t: "modulo.alterar", id, campos: { uso: "decoracao" } });
    expect(ed.historico.log.length).toBe(antes + 1);
    await waitFor(() => expect(ed.resultado!.estrutura).toEqual([]));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Avisos de estrutura do módulo" })).toBeNull());

    await fireEvent.change(uso, { target: { value: "" } });
    expect(modulo().uso).toBeUndefined();
    expect(ed.historico.log.at(-1)!.comando).toEqual({ t: "modulo.alterar", id, campos: { uso: null } });
    await waitFor(() => expect(ed.resultado!.estrutura.length).toBeGreaterThan(0));

    ed.desfazer();   // volta para Decoração
    expect(modulo().uso).toBe("decoracao");
    ed.desfazer();   // volta para o padrão do tipo
    expect(modulo().uso).toBeUndefined();
    await waitFor(() => expect(ed.resultado!.estrutura.length).toBeGreaterThan(0));
  });

  it("painel e tampo não mostram o seletor de uso; a estante mostra", async () => {
    const ed = await editor();
    for (const [tipo, mostra] of [["painel", false], ["tampo", false], ["estante", true]] as const) {
      ed.adicionarModulo(tipo);
      const { unmount } = render(Inspetor, { editor: ed });
      expect(screen.queryByLabelText("Uso das prateleiras") !== null).toBe(mostra);
      unmount();
    }
  });

  it("não altera preço nem peças: o orçamento é o mesmo com e sem aviso", async () => {
    const { ed, id } = await comEstanteLonga();
    const antes = { total: ed.resultado!.total, pecas: ed.resultado!.pecas.map((p) => p.code) };
    ed.alterarModulo(id, { uso: "decoracao" });
    await waitFor(() => expect(ed.resultado!.estrutura).toEqual([]));
    expect({ total: ed.resultado!.total, pecas: ed.resultado!.pecas.map((p) => p.code) }).toEqual(antes);
  });
});

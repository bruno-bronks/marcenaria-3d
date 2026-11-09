// Tarefas 6–7: painéis e documentos, com o editor real (IndexedDB falso). O palco 3D fica para o E2E.
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { brl } from "../src/lib/formato";
import PainelModulos from "../src/ui/PainelModulos.svelte";
import Inspetor from "../src/ui/Inspetor.svelte";
import Orcamento from "../src/ui/Orcamento.svelte";
import PlanoCorte from "../src/ui/PlanoCorte.svelte";
import PainelAmbiente from "../src/ui/PainelAmbiente.svelte";
import PainelCatalogo from "../src/ui/PainelCatalogo.svelte";
import Documentos from "../src/ui/Documentos.svelte";

let n = 0;
async function editor() {
  let k = 0;
  const ed = criarEditor({ armazem: await abrirArmazem(`ui-${++n}`), calcular: async (p) => calcularResumo(p), gerarId: () => `u${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  await new Promise((r) => setTimeout(r, 10));
  return ed;
}
const tick = () => new Promise((r) => setTimeout(r, 15));

describe("PainelModulos", () => {
  it("lista os 8 tipos e adiciona ao clicar", async () => {
    const ed = await editor();
    render(PainelModulos, { editor: ed });
    const grade = within(screen.getByRole("heading", { name: "Adicionar módulo" }).parentElement!);
    expect(grade.getAllByRole("button")).toHaveLength(8);
    await fireEvent.click(grade.getByRole("button", { name: /Nicho/ }));
    expect(ed.projeto.modules.at(-1)!.nome).toBe("Nicho 1");
    expect(within(screen.getByRole("list", { name: "Módulos do projeto" })).getByText("Nicho 1")).toBeTruthy();
  });

  it("selecionar na lista marca o item atual", async () => {
    const ed = await editor();
    render(PainelModulos, { editor: ed });
    await fireEvent.click(screen.getByRole("button", { name: /Balcão pia/ }));
    expect(ed.selecao.moduloId).toBe(ed.projeto.modules[1]!.id);
    expect(screen.getByRole("button", { name: /Balcão pia/ }).getAttribute("aria-current")).toBe("true");
  });
});

describe("Inspetor", () => {
  it("sem seleção mostra orientação; com seleção edita a largura pelo comando", async () => {
    const ed = await editor();
    const { rerender } = render(Inspetor, { editor: ed });
    expect(screen.getByText(/Selecione um módulo/)).toBeTruthy();
    ed.selecionar(ed.projeto.modules[1]!.id);
    await rerender({ editor: ed });
    const largura = screen.getByLabelText("Largura") as HTMLInputElement;
    await fireEvent.change(largura, { target: { value: "900" } });
    expect(ed.projeto.modules[1]!.w).toBe(900);
  });

  it("contador de portas respeita o limite do protótipo (0–4) e liga fita numa peça", async () => {
    const ed = await editor();
    const id = ed.projeto.modules[1]!.id;
    ed.selecionar(id);
    render(Inspetor, { editor: ed });
    await fireEvent.click(screen.getByRole("button", { name: "Aumentar portas" }));
    await fireEvent.click(screen.getByRole("button", { name: "Aumentar portas" }));
    expect(ed.projeto.modules[1]!.doors).toBe(4);
    expect((screen.getByRole("button", { name: "Aumentar portas" }) as HTMLButtonElement).disabled).toBe(true);
    await tick();
    await fireEvent.click(screen.getByRole("button", { name: /Lateral esquerda/ }));
    await fireEvent.click(screen.getByRole("button", { name: "C2" }));
    expect(ed.projeto.modules[1]!.ov["lat-e"]!.edges).toEqual([1, 1, 0, 0]);
  });

  it("remover módulo", async () => {
    const ed = await editor();
    ed.selecionar(ed.projeto.modules[0]!.id);
    render(Inspetor, { editor: ed });
    await fireEvent.click(screen.getByRole("button", { name: "Remover módulo" }));
    expect(ed.projeto.modules).toHaveLength(7);
  });
});

describe("Orçamento e plano de corte", () => {
  it("mostra o total calculado e reage à margem", async () => {
    const ed = await editor();
    render(Orcamento, { editor: ed });
    expect(screen.getByTestId("total").textContent).toBe(brl(ed.resultado!.total));
    await fireEvent.change(screen.getByLabelText("Margem de lucro"), { target: { value: "50" } });
    await tick();
    expect(screen.getByTestId("total").textContent).toBe(brl(ed.resultado!.total));
    expect(ed.projeto.settings.margem).toBe(50);
  });

  it("desenha uma figura por chapa e avisa peça maior que a chapa", async () => {
    const ed = await editor();
    render(PlanoCorte, { editor: ed });
    const chapas = ed.resultado!.grupos.reduce((a, g) => a + g.chapas.length, 0);
    expect(screen.getAllByRole("img", { name: /Chapa \d+ de/ })).toHaveLength(chapas);
    ed.adicionarModulo("painel");
    ed.alterarModulo(ed.projeto.modules.at(-1)!.id, { w: 3000, h: 2000 });
    await tick();
    expect(screen.getByRole("alert").textContent).toMatch(/maior\(es\) que a área útil/);
  });
});

describe("Ambiente, catálogo e abas", () => {
  it("altera a largura do ambiente e a parede direita", async () => {
    const ed = await editor();
    render(PainelAmbiente, { editor: ed });
    await fireEvent.change(screen.getByLabelText("Largura"), { target: { value: "4200" } });
    await fireEvent.click(screen.getByLabelText("Parede direita"));
    expect([ed.projeto.room.w, ed.projeto.room.wallR]).toEqual([4200, true]);
  });

  it("busca no catálogo ignora acentos e filtra por tipo", async () => {
    const ed = await editor();
    render(PainelCatalogo, { editor: ed });
    await fireEvent.input(screen.getByLabelText(/Referência, nome ou fabricante/), { target: { value: "freijo" } });
    const lista = within(screen.getByRole("list", { name: "Itens do catálogo" }));
    expect(lista.getAllByRole("listitem").map((li) => li.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/Freijó Puro/), expect.stringMatching(/Louro Freijó/)]));
    await fireEvent.click(screen.getByRole("button", { name: "Dobradiça" }));
    expect(lista.getByText("Nada encontrado.")).toBeTruthy();
  });

  it("abas de documentos com papéis ARIA corretos", async () => {
    const ed = await editor();
    render(Documentos, { editor: ed });
    const abas = screen.getAllByRole("tab");
    expect(abas.map((a) => a.textContent)).toEqual(["Orçamento", "Lista de material", "Plano de corte", "Arquivos e etiquetas", "Assistente IA"]);
    await fireEvent.click(abas[1]!);
    expect(abas[1]!.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").textContent).toMatch(/Ferragens e acessórios/);
  });
});

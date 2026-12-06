// F2.2 tarefa 5 — sincronização local-first com a nuvem, contra um servidor falso com a MESMA semântica do projeto-svc:
// aplicar() do @esquadro/editor-estado, idempotência por dispositivo+seq, 1 revisão por lote aplicado, If-Match no PUT.
import { describe, expect, it, vi } from "vitest";
import { aplicar, type Comando, type ProjetoEditor } from "@esquadro/editor-estado";
import { criarEditor, type Editor } from "../src/lib/editor.svelte";
import { abrirArmazem, type Armazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import { ErroNuvem, type ApiProjetos } from "../src/lib/nuvem";
import { criarSincronizador } from "../src/lib/sincronizador.svelte";

function servidorFalso() {
  const projetos = new Map<string, { rev: number; projeto: ProjetoEditor }>();
  const recebidas = new Set<string>();
  const chamadas: string[] = [];
  const falhas: ErroNuvem[] = [];
  let perderProximaResposta = false;
  const clone = <T>(x: T): T => structuredClone(x);

  async function com<T>(nome: string, f: () => T): Promise<T> {
    chamadas.push(nome);
    const falha = falhas.shift();
    if (falha) throw falha;
    const r = f();
    if (perderProximaResposta) { perderProximaResposta = false; throw new ErroNuvem("sem-rede"); }   // gravou, mas a resposta não chegou
    return clone(r);
  }
  const registro = (id: string) => {
    const p = projetos.get(id);
    if (!p) throw new ErroNuvem("nao-encontrado", 404);
    return { id, rev: p.rev, projeto: p.projeto, criadoEm: "", atualizadoEm: "" };
  };

  const api: ApiProjetos = {
    listar: () => com("listar", () => [...projetos.entries()].map(([id, p]) => ({ id, nome: p.projeto.name, rev: p.rev, qtdModulos: p.projeto.modules.length, atualizadoEm: "" }))),
    obter: (id) => com("obter", () => registro(id)),
    criar: (p) => com("criar", () => {
      if (projetos.has(p.id)) throw new ErroNuvem("ja-existe", 409);
      projetos.set(p.id, { rev: 1, projeto: clone(p) });
      return registro(p.id);
    }),
    salvar: (p, rev) => com("salvar", () => {
      const atual = projetos.get(p.id);
      if (!atual) throw new ErroNuvem("nao-encontrado", 404);
      if (atual.rev !== rev) throw new ErroNuvem("conflito", 409);
      projetos.set(p.id, { rev: rev + 1, projeto: clone(p) });
      return registro(p.id);
    }),
    enviarOperacoes: (id, disp, ops) => com("operacoes", () => {
      const atual = projetos.get(id);
      if (!atual) throw new ErroNuvem("nao-encontrado", 404);
      let projeto = atual.projeto, aplicadas = 0, ignoradas = 0;
      const rejeitadas: { seq: number }[] = [];
      for (const op of [...ops].sort((a, b) => a.seq - b.seq)) {
        const k = `${id}|${disp}|${op.seq}`;
        if (recebidas.has(k)) { ignoradas++; continue; }
        recebidas.add(k);
        const r = aplicar(projeto, op.comando);
        if (r.ok) { projeto = { ...r.projeto, id }; aplicadas++; } else rejeitadas.push({ seq: op.seq });
      }
      if (aplicadas) projetos.set(id, { rev: atual.rev + 1, projeto });
      return { rev: projetos.get(id)!.rev, aplicadas, ignoradas, rejeitadas };
    }),
  };

  /** Outro aparelho aplica um comando direto no servidor. */
  function alterarDeFora(id: string, c: Comando) {
    const atual = projetos.get(id)!;
    const r = aplicar(atual.projeto, c);
    if (!r.ok) throw new Error("comando inválido no teste");
    projetos.set(id, { rev: atual.rev + 1, projeto: { ...r.projeto, id } });
  }

  return { api, projetos, chamadas, falhas, alterarDeFora, perderResposta: () => { perderProximaResposta = true; } };
}

let n = 0;
async function montar(opts: { usuario?: string | null; podeEscrever?: boolean; servidor?: ReturnType<typeof servidorFalso>; armazem?: Armazem; dispositivo?: string } = {}) {
  const servidor = opts.servidor ?? servidorFalso();
  const armazem = opts.armazem ?? (await abrirArmazem(`sync-${++n}`));
  let k = 0;
  const editor: Editor = criarEditor({ armazem, calcular: async (p) => calcularResumo(p), gerarId: () => `id${n}-${++k}`, agora: () => ++k, atrasoCalculo: 0, atrasoSalvar: 0 });
  await editor.iniciar();
  const avisar = vi.fn();
  const usuario = { atual: opts.usuario === undefined ? "usuario-1" : opts.usuario };
  const sync = criarSincronizador({
    armazem, api: servidor.api, editor, avisar, dispositivoId: opts.dispositivo ?? `disp-${n}`,
    usuario: () => usuario.atual, podeEscrever: () => opts.podeEscrever ?? true,
    tempos: { espera: 1, base: 1, maximo: 5 },
  });
  const sincronizar = async () => { await editor.aguardarGravacao(); await sync.sincronizarAgora(); };
  return { servidor, armazem, editor, sync, avisar, usuario, sincronizar };
}

const nomes = (p: ProjetoEditor) => p.modules.map((m) => m.nome).sort();

describe("sincronização com a nuvem", () => {
  it("sem login: nada sai do navegador", async () => {
    const t = await montar({ usuario: null });
    t.editor.adicionarModulo("nicho");
    await t.sincronizar();
    expect(t.sync.situacao).toBe("desligado");
    expect(t.servidor.chamadas).toEqual([]);
  });

  it("primeiro envio sobe o projeto inteiro; depois só as operações; a nuvem fica igual ao navegador", async () => {
    const t = await montar();
    t.editor.adicionarModulo("nicho");
    await t.sincronizar();
    expect(t.servidor.chamadas).toEqual(["criar"]);   // tudo o que estava na fila já foi no documento
    expect(t.sync.situacao).toBe("sincronizado");

    t.editor.adicionarModulo("aereo");
    t.editor.renomear("Cozinha da Ana");
    await t.sincronizar();
    expect(t.servidor.chamadas.slice(1)).toEqual(["operacoes"]);
    const remoto = t.servidor.projetos.get(t.editor.projeto.id)!;
    expect(remoto.projeto.name).toBe("Cozinha da Ana");
    expect(nomes(remoto.projeto)).toEqual(nomes(t.editor.projeto));
    expect(await t.armazem.lerSaida(t.editor.projeto.id, 10)).toEqual([]);
    expect((await t.armazem.listar()).find((p) => p.id === t.editor.projeto.id)?.naNuvem).toBe(true);
  });

  it("desfazer também vai para a nuvem", async () => {
    const t = await montar();
    await t.sincronizar();
    t.editor.adicionarModulo("nicho");
    t.editor.desfazer();
    await t.sincronizar();
    expect(nomes(t.servidor.projetos.get(t.editor.projeto.id)!.projeto)).toEqual(nomes(t.editor.projeto));
  });

  it("sem rede: fica pendente e envia sozinho quando volta", async () => {
    const t = await montar();
    await t.sincronizar();
    t.editor.adicionarModulo("nicho");
    t.servidor.falhas.push(new ErroNuvem("sem-rede"));
    await t.sincronizar();
    expect(t.sync.situacao).toBe("pendente");
    await vi.waitFor(() => expect(t.sync.situacao).toBe("sincronizado"));
    expect(nomes(t.servidor.projetos.get(t.editor.projeto.id)!.projeto)).toEqual(nomes(t.editor.projeto));
  });

  it("resposta perdida depois de gravar: o reenvio não duplica nada (idempotência)", async () => {
    const t = await montar();
    await t.sincronizar();
    t.editor.adicionarModulo("nicho");
    t.servidor.perderResposta();
    await t.sincronizar();
    await vi.waitFor(() => expect(t.sync.situacao).toBe("sincronizado"));
    const remoto = t.servidor.projetos.get(t.editor.projeto.id)!;
    expect(remoto.projeto.modules.length).toBe(t.editor.projeto.modules.length);
    expect(t.avisar).not.toHaveBeenCalled();           // reenvio ignorado em silêncio, nada "recusado"
    expect(remoto.rev).toBe(2);                         // criar (1) + um único lote aplicado (2)
  });

  it("numeração nunca recomeça: reabrir o projeto (o op-log local volta ao 1) não perde alterações", async () => {
    const t = await montar();
    const id = t.editor.projeto.id;
    t.editor.adicionarModulo("nicho");
    await t.sincronizar();
    t.editor.adicionarModulo("aereo");
    await t.sincronizar();
    // troca de projeto e volta: compacta o log; o histórico recomeça do seq 1
    t.editor.novoProjeto({ nome: "Outro" });
    await t.editor.aguardarGravacao();
    await t.editor.abrir(id);
    t.editor.adicionarModulo("gaveteiro");
    await t.sincronizar();
    expect(nomes(t.servidor.projetos.get(id)!.projeto)).toEqual(nomes(t.editor.projeto));
  });

  it("alteração feita em outro aparelho chega e substitui a cópia local, com aviso", async () => {
    const t = await montar();
    const id = t.editor.projeto.id;
    await t.sincronizar();
    t.servidor.alterarDeFora(id, { t: "projeto.renomear", nome: "Renomeado no celular" });
    await t.sync.verificarRemoto();
    expect(t.editor.projeto.name).toBe("Renomeado no celular");
    expect(t.avisar).toHaveBeenCalledWith(expect.stringContaining("outro lugar"));
  });

  it("edições simultâneas aqui e lá convergem: as duas sobrevivem", async () => {
    const t = await montar();
    const id = t.editor.projeto.id;
    await t.sincronizar();
    t.servidor.alterarDeFora(id, { t: "projeto.renomear", nome: "Nome de lá" });
    t.editor.adicionarModulo("nicho");                 // e aqui, ao mesmo tempo
    await t.sincronizar();
    expect(t.editor.projeto.name).toBe("Nome de lá");
    expect(t.editor.projeto.modules.some((m) => m.type === "nicho")).toBe(true);
    expect(t.editor.projeto).toEqual(t.servidor.projetos.get(id)!.projeto);
  });

  it("dois navegadores da mesma conta convergem pela nuvem", async () => {
    const servidor = servidorFalso();
    const a = await montar({ servidor });
    a.editor.adicionarModulo("nicho");
    await a.sincronizar();
    const b = await montar({ servidor });
    await b.sync.abrirDaNuvem(a.editor.projeto.id);
    expect(nomes(b.editor.projeto)).toEqual(nomes(a.editor.projeto));
    b.editor.adicionarModulo("aereo");
    await b.sincronizar();
    await a.sync.verificarRemoto();
    expect(nomes(a.editor.projeto)).toEqual(nomes(b.editor.projeto));
  });

  it("sessão expirada: para e informa, sem insistir", async () => {
    const t = await montar();
    t.servidor.falhas.push(new ErroNuvem("nao-autenticado", 401));
    await t.sincronizar();
    expect(t.sync.situacao).toBe("sessao-expirada");
    await new Promise((r) => setTimeout(r, 20));
    expect(t.servidor.chamadas).toEqual(["criar"]);
  });

  it("projeto de outra conta neste navegador NUNCA é enviado para a conta atual", async () => {
    const servidor = servidorFalso();
    const t = await montar({ servidor, usuario: "ana" });
    await t.sincronizar();
    const id = t.editor.projeto.id;
    t.usuario.atual = "bruno";                         // Ana saiu, Bruno entrou no mesmo navegador
    t.editor.adicionarModulo("nicho");
    servidor.chamadas.length = 0;
    await t.sincronizar();
    expect(t.sync.situacao).toBe("outra-conta");
    expect(servidor.chamadas).toEqual([]);
    expect(servidor.projetos.get(id)!.projeto.modules.some((m) => m.type === "nicho")).toBe(false);
  });

  it("R9c v1.5: sem plano (402 PLANO_EXPIRADO): fica só no navegador com o texto do servidor, sem insistir", async () => {
    const t = await montar();
    t.editor.adicionarModulo("nicho");
    t.servidor.falhas.push(new ErroNuvem("plano-expirado", 402, "Seu teste acabou. Assine um plano para continuar criando projetos."));
    await t.sincronizar();
    expect(t.sync.situacao).toBe("plano-expirado");
    expect(t.sync.detalhePlano).toBe("Seu teste acabou. Assine um plano para continuar criando projetos.");
    await new Promise((r) => setTimeout(r, 20));
    expect(t.servidor.chamadas).toEqual(["criar"]);
  });

  it("R9c: o plano chegou ao limite (402): o projeto fica só no navegador, sem insistir; com vaga, sobe no próximo ciclo", async () => {
    const t = await montar();
    t.editor.adicionarModulo("nicho");
    t.servidor.falhas.push(new ErroNuvem("limite-do-plano", 402));
    await t.sincronizar();
    expect(t.sync.situacao).toBe("limite-do-plano");
    expect(t.servidor.chamadas).toEqual(["criar"]);
    await new Promise((r) => setTimeout(r, 20));   // sem novas tentativas sozinho (o backoff é 1–5 ms neste teste)
    expect(t.servidor.chamadas).toEqual(["criar"]);
    expect(t.servidor.projetos.has(t.editor.projeto.id)).toBe(false);
    await t.sincronizar();                         // vaga liberada (virada do mês ou outro plano)
    expect(t.sync.situacao).toBe("sincronizado");
    expect(t.servidor.projetos.has(t.editor.projeto.id)).toBe(true);
  });

  it("papel sem escrita (produção/leitura): não envia", async () => {
    const t = await montar({ podeEscrever: false });
    t.editor.adicionarModulo("nicho");
    await t.sincronizar();
    expect(t.sync.situacao).toBe("somente-leitura");
    expect(t.servidor.chamadas).toEqual([]);
  });

  it("criação cuja resposta se perdeu: na volta, sobrescreve com a versão local (mais nova)", async () => {
    const t = await montar();
    t.servidor.perderResposta();
    await t.sincronizar();                              // criou no servidor, mas o navegador não soube
    t.editor.adicionarModulo("nicho");
    await vi.waitFor(() => expect(t.sync.situacao).toBe("sincronizado"));
    await t.sincronizar();
    expect(t.servidor.chamadas).toContain("salvar");
    expect(nomes(t.servidor.projetos.get(t.editor.projeto.id)!.projeto)).toEqual(nomes(t.editor.projeto));
  });

  it("projeto apagado da nuvem em outro lugar: é recriado a partir deste navegador", async () => {
    const t = await montar();
    const id = t.editor.projeto.id;
    await t.sincronizar();
    t.servidor.projetos.delete(id);
    t.editor.adicionarModulo("nicho");
    await t.sincronizar();
    expect(nomes(t.servidor.projetos.get(id)!.projeto)).toEqual(nomes(t.editor.projeto));
  });

  it("lista só o que ainda não está neste navegador", async () => {
    const servidor = servidorFalso();
    const a = await montar({ servidor });
    await a.sincronizar();
    const b = await montar({ servidor });
    await b.sincronizar();
    const locaisB = (await b.armazem.listar()).map((p) => p.id);
    expect((await b.sync.listarSoNaNuvem(locaisB)).map((p) => p.id)).toEqual([a.editor.projeto.id]);
  });
});

describe("fila de saída (IndexedDB)", () => {
  it("numeração contínua e atômica; atualizarSync não volta o contador", async () => {
    const a = await abrirArmazem(`fila-${++n}`);
    await a.anexarSaida("p", [{ t: "projeto.renomear", nome: "a" }, { t: "projeto.renomear", nome: "b" }]);
    await a.atualizarSync("p", { naNuvem: true, rev: 3, dono: "u" });
    await a.anexarSaida("p", [{ t: "projeto.renomear", nome: "c" }]);
    expect((await a.lerSaida("p", 10)).map((o) => o.seq)).toEqual([1, 2, 3]);
    await a.removerSaida("p", 2);
    expect((await a.lerSaida("p", 10)).map((o) => o.seq)).toEqual([3]);
    expect(await a.lerSync("p")).toMatchObject({ naNuvem: true, rev: 3, dono: "u", proximoSeq: 4 });
  });

  it("excluir o projeto limpa fila e estado de sincronização", async () => {
    const a = await abrirArmazem(`fila-${++n}`);
    await a.anexarSaida("p", [{ t: "projeto.renomear", nome: "a" }]);
    await a.excluir("p");
    expect(await a.lerSaida("p", 10)).toEqual([]);
    expect(await a.lerSync("p")).toBeNull();
  });
});

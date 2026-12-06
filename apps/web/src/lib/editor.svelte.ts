// Store do editor (Svelte 5 runes): histórico de comandos + seleção + resultado calculado + persistência.
import { TIPOS_MODULO, catalogoEfetivo, criarModulo, gerarPecas, proximoX, type Ambiente, type Aresta, type CampoTroca, type Cliente, type ConfigProjeto, type ItemCatalogo, type NovaAresta, type Projeto, type TipoModulo } from "@esquadro/core";
import {
  criarHistorico, desfazer as desfazerH, executar as executarH, exportarArquivo, importarArquivo as importarArquivoP,
  importarDoPrototipo as importarDoPrototipoP, refazer as refazerH, type CamposModulo, type Comando, type Historico, type ProjetoEditor,
} from "@esquadro/editor-estado";
import { criarAgendador, type Resumo } from "./calculo";
import { projetoExemplo, projetoVazio } from "./exemplo";
import { aplicarPadraoEmpresa } from "./empresa";
import { moduloPropostoParaEditor, type ModuloProposto } from "./ia";
import type { Armazem, ResumoProjeto } from "./persistencia";

export interface DependenciasEditor {
  armazem: Armazem;
  calcular: (p: Projeto, catalogo?: readonly ItemCatalogo[], compatibilidade?: readonly NovaAresta[]) => Promise<Resumo>;
  gerarId: () => string;
  agora: () => number;
  atrasoCalculo?: number;
  atrasoSalvar?: number;
  /** Avisado depois que alterações de um projeto foram gravadas (e enfileiradas para a nuvem). */
  aoGravar?: (projetoId: string) => void;
}

const PREF_ATUAL = "projetoAtual";
const PREF_CATALOGO = "catalogoProprio";
const PREF_IMPORTADOS = "importadosDoPrototipo";
const COMPACTAR_A_CADA = 50;

export function criarEditor(deps: DependenciasEditor) {
  const { armazem, gerarId, agora } = deps;

  let historico = $state.raw<Historico>(criarHistorico(projetoVazio(() => "inicial", "Projeto")));
  let resultado = $state.raw<Resumo | null>(null);
  let selecao = $state<{ moduloId: string | null; pecaKey: string | null }>({ moduloId: null, pecaKey: null });
  let ultimoErro = $state<string | null>(null);
  let catalogoProprio = $state.raw<ItemCatalogo[]>([]);   // itens antigos, só deste navegador (protótipo/JSON)
  let catalogoEmpresa = $state.raw<ItemCatalogo[]>([]);   // catálogo da empresa na nuvem (F2.4)
  let compatibilidade = $state.raw<Aresta[]>([]);          // arestas do mapa de compatibilidade da empresa (F5.4)
  let limiteCompatibilidade = $state(2000);
  // Catálogo efetivo ÚNICO (cálculo, 3D, inspetor, painéis): empresa → itens deste navegador → base.
  const catalogo = $derived.by(() => {
    const daEmpresa = new Set(catalogoEmpresa.map((i) => i.ref));
    return catalogoEfetivo([...catalogoEmpresa, ...catalogoProprio.filter((i) => !daEmpresa.has(i.ref))]);
  });

  // ---------- persistência (fila serializada) ----------
  let fila: Promise<unknown> = Promise.resolve();
  let persistidos = 0;              // quantas entradas de historico.log já foram gravadas
  let desdeCompactacao = 0;
  let timerSalvar: ReturnType<typeof setTimeout> | undefined;
  const enfileirar = (f: () => Promise<unknown>) => (fila = fila.then(f, f));

  function agendarSalvar() {
    clearTimeout(timerSalvar);
    timerSalvar = setTimeout(() => void salvarAgora(), deps.atrasoSalvar ?? 500);
  }
  function salvarAgora() {
    clearTimeout(timerSalvar);
    const h = historico;
    const novas = h.log.slice(persistidos);
    if (!novas.length) return fila;   // sem mudanças: não regrava nem altera a data de atualização
    persistidos = h.log.length;
    const instante = agora();
    return enfileirar(async () => {
      await armazem.anexarLog(h.projeto.id, novas);
      await armazem.salvarSnapshot(h.projeto, instante, h.log.at(-1)?.seq ?? 0);
      await armazem.anexarSaida(h.projeto.id, novas.map((e) => e.comando));   // fila de envio à nuvem (numeração própria)
      desdeCompactacao += novas.length;
      if (desdeCompactacao >= COMPACTAR_A_CADA) { desdeCompactacao = 0; await armazem.compactar(h.projeto.id, instante); }
      deps.aoGravar?.(h.projeto.id);
    });
  }

  // ---------- cálculo ----------
  const agendador = criarAgendador((e: { p: Projeto; c: ItemCatalogo[]; a: NovaAresta[] }) => deps.calcular(e.p, e.c, e.a), (r: Resumo) => { resultado = r; }, deps.atrasoCalculo ?? 120);
  // Só o que a revisão usa vai ao Worker das arestas (sem id, autor e data).
  const arestasParaCalculo = (): NovaAresta[] => compatibilidade.map(({ tipo, de, para, requisito, nota }) => ({ tipo, de, para, requisito, nota }));
  const recalcular = () => agendador.pedir({ p: $state.snapshot(historico.projeto) as Projeto, c: $state.snapshot(catalogo) as ItemCatalogo[], a: arestasParaCalculo() });

  function trocarHistorico(h: Historico, persistir = true) {
    historico = h;
    recalcular();
    if (persistir) agendarSalvar();
  }

  function executar(c: Comando): { ok: boolean } {
    const r = executarH(historico, c);
    if (!r.ok) { ultimoErro = r.violacoes[0]?.mensagem ?? "Alteração inválida."; return { ok: false }; }
    ultimoErro = null;
    trocarHistorico(r.historico);
    return { ok: true };
  }

  async function carregarNoEditor(p: ProjetoEditor) {
    await enfileirar(() => armazem.compactar(p.id, agora()));  // o log antigo passa a fazer parte do snapshot
    persistidos = 0; desdeCompactacao = 0;
    selecao = { moduloId: null, pecaKey: null };
    ultimoErro = null;
    trocarHistorico(criarHistorico(p), false);
    await armazem.gravarPreferencia(PREF_ATUAL, p.id);
  }

  async function criarEAbrir(p: ProjetoEditor) {
    await enfileirar(() => armazem.salvarSnapshot(p, agora()));
    await carregarNoEditor(p);
  }

  const modulo = (id: string) => historico.projeto.modules.find((m) => m.id === id);

  return {
    get projeto() { return historico.projeto; },
    get historico() { return historico; },
    get resultado() { return resultado; },
    get selecao() { return selecao; },
    get ultimoErro() { return ultimoErro; },
    get catalogoProprio() { return catalogoProprio; },
    get catalogoEmpresa() { return catalogoEmpresa; },
    get catalogo() { return catalogo; },
    /** Arestas do mapa de compatibilidade da empresa (F5.4); vazio sem login. */
    get compatibilidade() { return compatibilidade; },
    get limiteCompatibilidade() { return limiteCompatibilidade; },
    /** Catálogo da empresa chegou/mudou (nuvem): recalcula o orçamento com os preços da empresa. */
    definirCatalogoEmpresa(itens: readonly ItemCatalogo[]) { catalogoEmpresa = [...itens]; recalcular(); },
    /** O mapa de compatibilidade chegou/mudou (nuvem): a revisão técnica passa a usá-lo. Vazio → vazio não recalcula. */
    definirCompatibilidade(arestas: readonly Aresta[], limite?: number) {
      if (limite !== undefined) limiteCompatibilidade = limite;
      if (!arestas.length && !compatibilidade.length) return;
      compatibilidade = [...arestas];
      recalcular();
    },
    /** Depois de enviar os itens deste navegador para a nuvem, eles deixam de ser locais. */
    async limparCatalogoProprio() { catalogoProprio = []; await armazem.gravarPreferencia(PREF_CATALOGO, []); recalcular(); },
    get podeDesfazer() { return historico.podeDesfazer; },
    get podeRefazer() { return historico.podeRefazer; },

    /** Grava o que estiver pendente e aguarda a fila esvaziar (troca de aba, fechar página, testes). */
    async aguardarGravacao() { await salvarAgora(); await fila; },

    async iniciar() {
      catalogoProprio = (await armazem.lerPreferencia<ItemCatalogo[]>(PREF_CATALOGO)) ?? [];
      const atual = await armazem.lerPreferencia<string>(PREF_ATUAL);
      const p = (atual && (await armazem.carregar(atual))) || await (async () => {
        const lista = await armazem.listar();
        return lista[0] ? armazem.carregar(lista[0].id) : null;
      })();
      if (p) await carregarNoEditor(p); else await criarEAbrir(projetoExemplo(gerarId));
    },

    // ---------- projeto ----------
    renomear: (nome: string) => executar({ t: "projeto.renomear", nome }),
    alterarAmbiente: (campos: Partial<Ambiente>) => executar({ t: "ambiente.alterar", campos }),
    alterarCliente: (campos: Partial<Cliente>) => executar({ t: "cliente.alterar", campos }),
    alterarConfig: (campos: Partial<ConfigProjeto>) => executar({ t: "config.alterar", campos }),

    // ---------- módulos (regras do addModule do protótipo) ----------
    adicionarModulo(tipo: TipoModulo) {
      const p = historico.projeto;
      // Módulos novos já nascem com Sistema 32 e minifix (SPEC-001 R28); os antigos, sem os campos, ficam como estão.
      const m = criarModulo(tipo, { s32: true, minifix: true }, gerarId);
      m.x = Math.min(proximoX(p.modules, tipo), Math.max(0, p.room.w - m.w));
      m.nome = `${TIPOS_MODULO[tipo].nome} ${p.modules.filter((o) => o.type === tipo).length + 1}`;
      const r = executar({ t: "modulo.adicionar", modulo: m });
      if (r.ok) selecao = { moduloId: m.id, pecaKey: null };
      return r;
    },
    /**
     * Aplica uma proposta da IA (F5.1, SPEC-006 R4) pelo caminho normal de comandos: um `modulo.adicionar` por módulo,
     * com materiais/ferragens padrão do core e ids novos. Tudo ou nada: se algum módulo for recusado pela validação,
     * o projeto fica exatamente como estava (sem rastro no histórico). Cada módulo é um passo de desfazer.
     */
    aplicarPropostos(propostos: readonly ModuloProposto[]): { ok: true; adicionados: number } | { ok: false; erro: string } {
      let h = historico;
      const nomes = new Set(h.projeto.modules.map((m) => m.nome));
      for (const p of propostos) {
        const m = moduloPropostoParaEditor(p, gerarId, nomes);
        nomes.add(m.nome);
        const r = executarH(h, { t: "modulo.adicionar", modulo: m });
        if (!r.ok) {
          const erro = `O módulo "${m.nome}" da proposta não é válido: ${r.violacoes[0]?.mensagem ?? "alteração inválida"}. Nada foi alterado no projeto.`;
          ultimoErro = erro;
          return { ok: false, erro };
        }
        h = r.historico;
      }
      ultimoErro = null;
      trocarHistorico(h);
      return { ok: true, adicionados: propostos.length };
    },
    /**
     * Aplica um rascunho por fotos (F5.7, SPEC-006 R27; Z44) pelo caminho normal de comandos: um `ambiente.alterar` com as
     * medidas estimadas e `medidasEstimadas: true`, depois um `modulo.adicionar` por módulo. Tudo ou nada, como a proposta.
     * Desfazer usa o inverso do `editor-estado`, que leva `medidasEstimadas: false` quando a marca estava ausente.
     */
    aplicarRascunho(ambiente: Pick<Ambiente, "w" | "d" | "h">, propostos: readonly ModuloProposto[]): { ok: true; adicionados: number; passos: number } | { ok: false; erro: string } {
      let h = historico;
      let passos = 0;
      const ra = executarH(h, { t: "ambiente.alterar", campos: { w: ambiente.w, d: ambiente.d, h: ambiente.h, medidasEstimadas: true } });
      if (!ra.ok) {
        const erro = `O ambiente do rascunho não é válido: ${ra.violacoes[0]?.mensagem ?? "alteração inválida"}. Nada foi alterado no projeto.`;
        ultimoErro = erro;
        return { ok: false, erro };
      }
      h = ra.historico; passos++;
      const nomes = new Set(h.projeto.modules.map((m) => m.nome));
      for (const p of propostos) {
        const m = moduloPropostoParaEditor(p, gerarId, nomes);
        nomes.add(m.nome);
        const r = executarH(h, { t: "modulo.adicionar", modulo: m });
        if (!r.ok) {
          const erro = `O módulo "${m.nome}" do rascunho não é válido: ${r.violacoes[0]?.mensagem ?? "alteração inválida"}. Nada foi alterado no projeto.`;
          ultimoErro = erro;
          return { ok: false, erro };
        }
        h = r.historico; passos++;
      }
      ultimoErro = null;
      trocarHistorico(h);
      return { ok: true, adicionados: propostos.length, passos };
    },
    /** "Conferi as medidas na obra" (Z44): o único caminho que desliga a marca é este `ambiente.alterar` comum, feito por uma pessoa. */
    conferirMedidas: () => executar({ t: "ambiente.alterar", campos: { medidasEstimadas: false } }),
    /** Desfaz os últimos `n` passos (ex.: a aplicação de uma proposta da IA inteira). */
    desfazerUltimos(n: number) { for (let i = 0; i < n && historico.podeDesfazer; i++) trocarHistorico(desfazerH(historico)); },
    alterarModulo: (id: string, campos: CamposModulo) => executar({ t: "modulo.alterar", id, campos }),
    /**
     * Troca sugerida pela revisão (F5.4, SPEC-006 R23): muda o campo do módulo para `ref` pela via normal de edição (desfazível).
     * Só vale se o módulo ainda usa `atual` nesse campo; senão a sugestão ficou velha e nada é alterado.
     */
    trocarReferencia(id: string, campo: CampoTroca, atual: string, ref: string) {
      const m = modulo(id);
      if (!m) return { ok: false as const, erro: "O módulo não existe mais." };
      if (m[campo] === ref) return { ok: true as const };   // clique repetido antes de a revisão atualizar
      if (m[campo] !== atual) return { ok: false as const, erro: "O módulo mudou desde a revisão. Confira os alertas atualizados." };
      const r = executar({ t: "modulo.alterar", id, campos: { [campo]: ref } });
      return r.ok ? { ok: true as const } : { ok: false as const, erro: ultimoErro ?? "Alteração inválida." };
    },
    removerModulo(id: string) {
      const r = executar({ t: "modulo.remover", id });
      if (r.ok && selecao.moduloId === id) selecao = { moduloId: null, pecaKey: null };
      return r;
    },
    selecionar(moduloId: string | null, pecaKey: string | null = null) { selecao = { moduloId, pecaKey }; },

    /** Liga/desliga a fita numa borda (0=C1,1=C2,2=L1,3=L2) de uma peça, via override. */
    alternarFita(moduloId: string, chave: string, borda: 0 | 1 | 2 | 3) {
      const m = modulo(moduloId);
      const peca = m && gerarPecas(m).find((x) => x.key === chave);
      if (!m || !peca) return { ok: false };
      const edges = [...peca.edges] as number[];
      edges[borda] = edges[borda] ? 0 : 1;
      return executar({ t: "peca.override", moduloId, chave, override: { ...(m.ov[chave] ?? {}), edges } });
    },
    trocarMaterialPeca(moduloId: string, chave: string, mat: string | null) {
      const m = modulo(moduloId);
      if (!m) return { ok: false };
      const { mat: _antigo, ...resto } = m.ov[chave] ?? {};
      const novo = mat ? { ...resto, mat } : resto;
      return executar({ t: "peca.override", moduloId, chave, override: Object.keys(novo).length ? novo : null });
    },

    /**
     * Troca um projeto pela versão da nuvem (que já contém tudo o que este navegador enviou).
     * Recusa (false) se houver alteração local ainda não gravada: a sincronização tenta de novo depois.
     */
    async substituirPorRemoto(p: ProjetoEditor): Promise<boolean> {
      await salvarAgora();
      await fila;
      if (historico.projeto.id !== p.id) {
        await enfileirar(() => armazem.salvarSnapshot(p, agora(), Number.MAX_SAFE_INTEGER));
        return true;
      }
      if (historico.log.length !== persistidos) return false;
      const sel = selecao;
      await enfileirar(() => armazem.salvarSnapshot(p, agora(), historico.log.at(-1)?.seq ?? 0));
      if (historico.log.length !== persistidos || historico.projeto.id !== p.id) return false;
      await carregarNoEditor(p);
      if (sel.moduloId && p.modules.some((m) => m.id === sel.moduloId)) selecao = sel;   // mantém a seleção se o módulo ainda existe
      return true;
    },

    desfazer() { if (historico.podeDesfazer) trocarHistorico(desfazerH(historico)); },
    refazer() { if (historico.podeRefazer) trocarHistorico(refazerH(historico)); },

    // ---------- arquivo de projetos ----------
    listarProjetos: (): Promise<ResumoProjeto[]> => enfileirar(async () => {}).then(() => armazem.listar()),
    /** `config`: padrão comercial da empresa (SPEC-007 R25), aplicado só ao projeto novo. */
    novoProjeto(opts: { nome?: string; base?: "vazio" | "exemplo"; config?: Partial<ConfigProjeto> | null } = {}) {
      void salvarAgora();
      const base = opts.base === "exemplo" ? { ...projetoExemplo(gerarId), name: opts.nome ?? "Cozinha — exemplo" } : projetoVazio(gerarId, opts.nome ?? "Novo projeto");
      const p = opts.config ? { ...base, settings: aplicarPadraoEmpresa(base.settings, opts.config) } : base;
      // abertura síncrona no estado; gravação na fila
      persistidos = 0; desdeCompactacao = 0;
      selecao = { moduloId: null, pecaKey: null };
      trocarHistorico(criarHistorico(p), false);
      void enfileirar(() => armazem.salvarSnapshot(p, agora()));
      void armazem.gravarPreferencia(PREF_ATUAL, p.id);
      return p;
    },
    async abrir(id: string) {
      await salvarAgora();
      const p = await armazem.carregar(id);
      if (p) await carregarNoEditor(p);
    },
    async duplicar() {
      await salvarAgora();
      const atual = historico.projeto;
      await criarEAbrir({ ...structuredClone($state.snapshot(atual) as ProjetoEditor), id: gerarId(), name: `${atual.name} (cópia)` });
    },
    async excluir(id: string) {
      await enfileirar(() => armazem.excluir(id));
      if (historico.projeto.id === id) {
        const resto = await armazem.listar();
        const p = resto[0] ? await armazem.carregar(resto[0].id) : null;
        if (p) await carregarNoEditor(p); else await criarEAbrir(projetoVazio(gerarId, "Novo projeto"));
      }
    },

    // ---------- importação/exportação ----------
    exportar: () => exportarArquivo($state.snapshot(historico.projeto) as ProjetoEditor, catalogoProprio),
    async importarArquivo(texto: string) {
      const r = importarArquivoP(texto, gerarId);
      if (!r.ok) { ultimoErro = r.erro; return { ok: false as const, erro: r.erro }; }
      await mesclarCatalogo(r.catalogo);
      await criarEAbrir(r.projeto);
      return { ok: true as const, avisos: r.avisos };
    },
    async importarDoPrototipo(storage: Record<string, string | null | undefined>) {
      const r = importarDoPrototipoP(storage, gerarId);
      const ja = new Set((await armazem.lerPreferencia<string[]>(PREF_IMPORTADOS)) ?? []);
      const existentes = new Set((await armazem.listar()).map((x) => x.id));
      const novos = r.projetos.filter((p) => !ja.has(p.id) && !existentes.has(p.id));
      for (const p of novos) await enfileirar(() => armazem.salvarSnapshot(p, agora()));
      await armazem.gravarPreferencia(PREF_IMPORTADOS, [...ja, ...r.projetos.map((p) => p.id)]);
      if (novos.length) await mesclarCatalogo(r.catalogo);
      return { importados: novos.length, avisos: r.avisos };
    },
  };

  async function mesclarCatalogo(itens: readonly ItemCatalogo[]) {
    if (!itens.length) return;
    const porRef = new Map(catalogoProprio.map((i) => [i.ref, i]));
    for (const i of itens) porRef.set(i.ref, i);
    catalogoProprio = [...porRef.values()];
    await armazem.gravarPreferencia(PREF_CATALOGO, catalogoProprio);
  }
}

export type Editor = ReturnType<typeof criarEditor>;

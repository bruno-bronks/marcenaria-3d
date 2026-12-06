// Sincronização local-first com a nuvem (F2.2 tarefa 5, SPEC-001 R18).
// O navegador continua sendo a fonte da edição: as alterações vão para a fila de saída e são enviadas como
// operações (idempotentes por dispositivo+seq). Alterações de outro lugar chegam como um documento novo,
// que só substitui o local quando não há nada pendente aqui.
import type { ProjetoEditor } from "@esquadro/editor-estado";
import type { Armazem } from "./persistencia";
import { ErroNuvem, type ApiProjetos, type RegistroRemoto, type ResumoRemoto } from "./nuvem";

export type SituacaoSync =
  | "desligado"        // sem login (demonstração) ou servidor inacessível: só neste navegador
  | "outra-conta"      // projeto ligado a outra conta neste navegador: nunca é enviado para a conta atual
  | "enviando"
  | "sincronizado"
  | "pendente"         // sem rede ou erro temporário: tenta de novo sozinho
  | "sessao-expirada"
  | "somente-leitura"  // papel sem escrita (produção/leitura): recebe, não envia
  | "limite-do-plano"  // projeto novo além dos projetos do mês no plano (R9c, Z48): fica só neste navegador até haver vaga
  | "plano-expirado";  // sem plano (teste ou carência vencidos): projeto novo fica só neste navegador até assinar

export interface EditorSincronizavel {
  readonly projeto: ProjetoEditor;
  aguardarGravacao(): Promise<void>;
  substituirPorRemoto(p: ProjetoEditor): Promise<boolean>;
  abrir(id: string): Promise<void>;
}

export interface DependenciasSync {
  armazem: Armazem;
  api: ApiProjetos;
  editor: EditorSincronizavel;
  /** id do usuário logado (claim `sub`), ou null sem sessão */
  usuario: () => string | null;
  podeEscrever: () => boolean;
  avisar: (msg: string) => void;
  dispositivoId: string;
  agora?: () => number;
  tempos?: { espera?: number; base?: number; maximo?: number };
}

const LOTE = 200;

export function criarSincronizador(d: DependenciasSync) {
  const { armazem, api, editor } = d;
  const espera = d.tempos?.espera ?? 800;
  const base = d.tempos?.base ?? 2000;
  const maximo = d.tempos?.maximo ?? 60_000;

  let situacao = $state<SituacaoSync>("desligado");
  /** Texto do servidor no último 402 (limite do mês ou sem plano), para o status da nuvem. */
  let detalhePlano = $state<string | null>(null);
  let ultimoEnvio = $state<number | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rodando: Promise<void> | null = null;
  let deNovo = false;
  let tentativas = 0;

  function agendar(ms = espera) {
    clearTimeout(timer);
    timer = setTimeout(() => void executar(), ms);
  }

  async function executar(): Promise<void> {
    if (rodando) { deNovo = true; return rodando; }
    rodando = (async () => {
      do {
        deNovo = false;
        try {
          await ciclo();
          tentativas = 0;
        } catch (e) {
          tratarErro(e);
          break;
        }
      } while (deNovo);
    })().finally(() => { rodando = null; });
    return rodando;
  }

  function tratarErro(e: unknown) {
    const motivo = e instanceof ErroNuvem ? e.motivo : "sem-rede";
    if (motivo === "nao-autenticado") { situacao = "sessao-expirada"; return; }
    if (motivo === "sem-permissao") { situacao = "somente-leitura"; return; }
    // Sem nova tentativa automática: só a virada do mês ou outro plano resolve; o próximo agendamento tenta de novo.
    if (motivo === "limite-do-plano" || motivo === "plano-expirado") {
      situacao = motivo;
      detalhePlano = e instanceof ErroNuvem ? e.detalhe : null;
      return;
    }
    if (!(e instanceof ErroNuvem)) console.error("sincronização", e);
    situacao = "pendente";
    tentativas++;
    agendar(Math.min(base * 2 ** (tentativas - 1), maximo));
  }

  /** Um ciclo completo para o projeto aberto: criar na nuvem (se preciso) → enviar a fila → trazer mudanças de fora. */
  async function ciclo(): Promise<void> {
    const uid = d.usuario();
    if (!uid) { situacao = "desligado"; return; }
    const id = editor.projeto.id;
    let sync = await armazem.lerSync(id);
    if (sync?.dono && sync.dono !== uid) { situacao = "outra-conta"; return; }
    if (!d.podeEscrever()) {
      if (sync?.naNuvem) await puxar(id, false);
      situacao = "somente-leitura";
      return;
    }
    situacao = "enviando";
    let puxarDepois = false;

    if (!sync?.naNuvem) {
      // Primeiro envio: o documento completo já contém tudo o que está na fila até `ate`.
      await editor.aguardarGravacao();
      const ate = await armazem.ultimoSeqSaida(id);
      const doc = await armazem.carregar(id);
      if (!doc) return;
      let reg: RegistroRemoto;
      try {
        reg = await api.criar(doc);
      } catch (e) {
        if (!(e instanceof ErroNuvem && e.motivo === "ja-existe")) throw e;
        // Já existe: um envio anterior deste navegador chegou mas a resposta se perdeu. O local é mais novo.
        const remoto = await api.obter(id);
        reg = await api.salvar(doc, remoto.rev);
      }
      sync = await armazem.atualizarSync(id, { naNuvem: true, rev: reg.rev, dono: uid });
      await armazem.removerSaida(id, ate);
    }

    for (;;) {
      const lote = await armazem.lerSaida(id, LOTE);
      if (!lote.length) break;
      let r;
      try {
        r = await api.enviarOperacoes(id, d.dispositivoId, lote);
      } catch (e) {
        if (e instanceof ErroNuvem && e.motivo === "nao-encontrado") {
          // Sumiu da nuvem (excluído em outro lugar): volta a ser só local e é recriado no próximo ciclo.
          await armazem.atualizarSync(id, { naNuvem: false, rev: 0 });
          deNovo = true;
          return;
        }
        throw e;
      }
      const esperado = sync!.rev + (r.aplicadas > 0 ? 1 : 0);
      if (r.rev !== esperado || r.rejeitadas.length) puxarDepois = true;   // alguém mexeu no meio, ou o servidor recusou algo
      if (r.rejeitadas.length) d.avisar("Algumas alterações não puderam ser salvas na nuvem e foram desfeitas.");
      sync = await armazem.atualizarSync(id, { rev: r.rev });
      await armazem.removerSaida(id, lote.at(-1)!.seq);
    }

    if (puxarDepois) await puxar(id, true);
    situacao = "sincronizado";
    ultimoEnvio = (d.agora ?? Date.now)();
  }

  /** Traz a versão da nuvem quando não há nada local pendente. `forcar`: mesmo com a mesma revisão (após rejeição). */
  async function puxar(id: string, forcar: boolean): Promise<void> {
    if ((await armazem.ultimoSeqSaida(id)) > 0) { deNovo = true; return; }   // envia antes de receber
    const reg = await api.obter(id);
    const sync = await armazem.lerSync(id);
    if (!forcar && sync && reg.rev <= sync.rev) return;
    if (!(await editor.substituirPorRemoto(reg.projeto))) { agendar(); return; }   // usuário editando agora: depois
    await armazem.atualizarSync(id, { rev: reg.rev });
    if (!forcar) d.avisar("Projeto atualizado com alterações feitas em outro lugar.");
  }

  return {
    get situacao() { return situacao; },
    get detalhePlano() { return detalhePlano; },
    get ultimoEnvio() { return ultimoEnvio; },

    /** Chamado quando o editor grava alterações, troca de projeto, a conta muda ou a rede volta. */
    agendar,
    sincronizarAgora: executar,

    /** Ao voltar para a aba ou periodicamente: há novidades de outro lugar? */
    async verificarRemoto() {
      const uid = d.usuario();
      if (!uid || rodando) return;
      const id = editor.projeto.id;
      const sync = await armazem.lerSync(id);
      if (!sync?.naNuvem || sync.dono !== uid) return;
      try { await puxar(id, false); } catch (e) { tratarErro(e); }
      if (deNovo) agendar(0);
    },

    /**
     * Para exportar (SPEC-005 R1): grava, sincroniza e devolve a revisão da nuvem que corresponde ao que está na tela.
     * Quando não dá para garantir isso agora, devolve `{ erro }` com a situação da sincronização.
     */
    async prepararExportacao(): Promise<{ projetoId: string; rev: number } | { erro: SituacaoSync }> {
      await editor.aguardarGravacao();
      await executar();
      const id = editor.projeto.id;
      const sync = await armazem.lerSync(id);
      const pendente = (await armazem.ultimoSeqSaida(id)) > 0;
      if (situacao === "somente-leitura" && sync?.naNuvem) return { projetoId: id, rev: sync.rev };
      if (situacao !== "sincronizado" || !sync?.naNuvem || pendente) return { erro: situacao === "sincronizado" ? "pendente" : situacao };
      return { projetoId: id, rev: sync.rev };
    },

    /** Projetos da conta que ainda não estão neste navegador. */
    async listarSoNaNuvem(locais: readonly string[]): Promise<ResumoRemoto[]> {
      if (!d.usuario()) return [];
      const ja = new Set(locais);
      return (await api.listar()).filter((p) => !ja.has(p.id));
    },

    async abrirDaNuvem(id: string) {
      const uid = d.usuario();
      if (!uid) return;
      const reg = await api.obter(id);
      await armazem.salvarSnapshot(reg.projeto, (d.agora ?? Date.now)());
      await armazem.atualizarSync(id, { naNuvem: true, rev: reg.rev, dono: uid });
      await editor.abrir(id);
    },

    parar() { clearTimeout(timer); },
  };
}

export type Sincronizador = ReturnType<typeof criarSincronizador>;

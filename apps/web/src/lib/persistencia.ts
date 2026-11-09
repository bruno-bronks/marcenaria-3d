// Persistência local-first (IndexedDB): snapshot por projeto + op-log (SPEC-001 R18).
// O snapshot guarda até qual seq do log já está incorporado (ateSeq).
import { openDB, type IDBPDatabase } from "idb";
import { reproduzir, type Comando, type EntradaLog, type ProjetoEditor } from "@esquadro/editor-estado";

interface RegistroProjeto { id: string; projeto: ProjetoEditor; nome: string; qtdModulos: number; atualizado: number; ateSeq: number }
interface RegistroLog { projetoId: string; seq: number; entrada: EntradaLog }

export interface ResumoProjeto { id: string; nome: string; qtdModulos: number; atualizado: number; naNuvem: boolean; dono: string | null }

/** Sincronização com a nuvem (F2.2 tarefa 5). `proximoSeq` é permanente por projeto neste navegador:
 *  o servidor descarta operações repetidas pelo par dispositivo+seq, então a numeração nunca pode recomeçar. */
export interface EstadoSync { projetoId: string; naNuvem: boolean; rev: number; proximoSeq: number; dono: string | null }
export interface OperacaoSaida { seq: number; comando: Comando }
interface RegistroSaida { projetoId: string; seq: number; comando: Comando }

export interface Armazem {
  salvarSnapshot(p: ProjetoEditor, agora: number, ateSeq?: number): Promise<void>;
  anexarLog(projetoId: string, entradas: readonly EntradaLog[]): Promise<void>;
  lerLog(projetoId: string): Promise<EntradaLog[]>;
  carregar(projetoId: string): Promise<ProjetoEditor | null>;
  compactar(projetoId: string, agora: number): Promise<void>;
  excluir(projetoId: string): Promise<void>;
  listar(): Promise<ResumoProjeto[]>;
  gravarPreferencia(chave: string, valor: unknown): Promise<void>;
  lerPreferencia<T = unknown>(chave: string): Promise<T | null>;
  // ---- sincronização ----
  lerSync(projetoId: string): Promise<EstadoSync | null>;
  /** Atualiza só estes campos, numa transação. NUNCA mexe em `proximoSeq` (só `anexarSaida` avança o contador). */
  atualizarSync(projetoId: string, campos: Partial<Pick<EstadoSync, "naNuvem" | "rev" | "dono">>): Promise<EstadoSync>;
  /** Enfileira comandos para envio, numerando a partir de `proximoSeq` na MESMA transação. */
  anexarSaida(projetoId: string, comandos: readonly Comando[]): Promise<void>;
  lerSaida(projetoId: string, limite: number): Promise<OperacaoSaida[]>;
  /** Remove da fila tudo com seq ≤ ateSeq (já confirmado pelo servidor ou incorporado num envio completo). */
  removerSaida(projetoId: string, ateSeq: number): Promise<void>;
  ultimoSeqSaida(projetoId: string): Promise<number>;
}

const syncNovo = (projetoId: string): EstadoSync => ({ projetoId, naNuvem: false, rev: 0, proximoSeq: 1, dono: null });

const faixa = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export async function abrirArmazem(nome = "esquadro"): Promise<Armazem> {
  const db: IDBPDatabase = await openDB(nome, 2, {
    upgrade(d, versaoAntiga) {
      if (versaoAntiga < 1) {
        d.createObjectStore("projetos", { keyPath: "id" });
        d.createObjectStore("log", { keyPath: ["projetoId", "seq"] });
        d.createObjectStore("prefs");
      }
      if (versaoAntiga < 2) {
        d.createObjectStore("sync", { keyPath: "projetoId" });
        d.createObjectStore("saida", { keyPath: ["projetoId", "seq"] });
      }
    },
  });

  async function lerLog(projetoId: string): Promise<EntradaLog[]> {
    const regs = (await db.getAll("log", faixa(projetoId))) as RegistroLog[];
    return regs.map((r) => r.entrada);
  }

  async function carregar(projetoId: string): Promise<ProjetoEditor | null> {
    const reg = (await db.get("projetos", projetoId)) as RegistroProjeto | undefined;
    if (!reg) return null;
    const pendentes = (await lerLog(projetoId)).filter((e) => e.seq > reg.ateSeq);
    return reproduzir(reg.projeto, pendentes);
  }

  async function salvarSnapshot(p: ProjetoEditor, agora: number, ateSeq = 0): Promise<void> {
    const reg: RegistroProjeto = { id: p.id, projeto: structuredClone(p), nome: p.name, qtdModulos: p.modules.length, atualizado: agora, ateSeq };
    await db.put("projetos", reg);
  }

  return {
    salvarSnapshot,
    async anexarLog(projetoId, entradas) {
      const tx = db.transaction("log", "readwrite");
      for (const e of entradas) await tx.store.put({ projetoId, seq: e.seq, entrada: structuredClone(e) } satisfies RegistroLog);
      await tx.done;
    },
    lerLog,
    carregar,
    async compactar(projetoId, agora) {
      const p = await carregar(projetoId);
      if (!p) return;
      const log = await lerLog(projetoId);
      await salvarSnapshot(p, agora, log.at(-1)?.seq ?? 0);
      await db.delete("log", faixa(projetoId));
    },
    async excluir(projetoId) {
      const tx = db.transaction(["projetos", "log", "sync", "saida"], "readwrite");
      await tx.objectStore("projetos").delete(projetoId);
      await tx.objectStore("log").delete(faixa(projetoId));
      await tx.objectStore("sync").delete(projetoId);
      await tx.objectStore("saida").delete(faixa(projetoId));
      await tx.done;
    },
    async listar() {
      const regs = (await db.getAll("projetos")) as RegistroProjeto[];
      const syncs = new Map(((await db.getAll("sync")) as EstadoSync[]).map((e) => [e.projetoId, e]));
      return regs.map(({ id, nome, qtdModulos, atualizado }) => ({ id, nome, qtdModulos, atualizado, naNuvem: !!syncs.get(id)?.naNuvem, dono: syncs.get(id)?.dono ?? null }))
        .sort((a, b) => b.atualizado - a.atualizado);
    },
    async gravarPreferencia(chave, valor) { await db.put("prefs", structuredClone(valor), chave); },
    async lerPreferencia<T>(chave: string) { return ((await db.get("prefs", chave)) ?? null) as T | null; },

    async lerSync(projetoId) { return ((await db.get("sync", projetoId)) as EstadoSync | undefined) ?? null; },
    async atualizarSync(projetoId, campos) {
      const tx = db.transaction("sync", "readwrite");
      const atual = ((await tx.store.get(projetoId)) as EstadoSync | undefined) ?? syncNovo(projetoId);
      const novo: EstadoSync = { ...atual, ...campos, projetoId, proximoSeq: atual.proximoSeq };
      await tx.store.put(novo);
      await tx.done;
      return novo;
    },
    async anexarSaida(projetoId, comandos) {
      if (!comandos.length) return;
      const tx = db.transaction(["sync", "saida"], "readwrite");
      const sync = ((await tx.objectStore("sync").get(projetoId)) as EstadoSync | undefined) ?? syncNovo(projetoId);
      for (const comando of comandos) {
        await tx.objectStore("saida").put({ projetoId, seq: sync.proximoSeq++, comando: structuredClone(comando) } satisfies RegistroSaida);
      }
      await tx.objectStore("sync").put(sync);
      await tx.done;
    },
    async lerSaida(projetoId, limite) {
      const regs = (await db.getAll("saida", faixa(projetoId), limite)) as RegistroSaida[];
      return regs.map(({ seq, comando }) => ({ seq, comando }));
    },
    async removerSaida(projetoId, ateSeq) {
      if (ateSeq < 1) return;
      await db.delete("saida", IDBKeyRange.bound([projetoId, 0], [projetoId, ateSeq]));
    },
    async ultimoSeqSaida(projetoId) {
      const c = await db.transaction("saida").store.openCursor(faixa(projetoId), "prev");
      return (c?.value as RegistroSaida | undefined)?.seq ?? 0;
    },
  };
}

// Persistência local-first (IndexedDB): snapshot por projeto + op-log (SPEC-001 R18).
// O snapshot guarda até qual seq do log já está incorporado (ateSeq).
import { openDB, type IDBPDatabase } from "idb";
import { reproduzir, type EntradaLog, type ProjetoEditor } from "@esquadro/editor-estado";

interface RegistroProjeto { id: string; projeto: ProjetoEditor; nome: string; qtdModulos: number; atualizado: number; ateSeq: number }
interface RegistroLog { projetoId: string; seq: number; entrada: EntradaLog }

export interface ResumoProjeto { id: string; nome: string; qtdModulos: number; atualizado: number }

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
}

const faixa = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);

export async function abrirArmazem(nome = "esquadro"): Promise<Armazem> {
  const db: IDBPDatabase = await openDB(nome, 1, {
    upgrade(d) {
      d.createObjectStore("projetos", { keyPath: "id" });
      d.createObjectStore("log", { keyPath: ["projetoId", "seq"] });
      d.createObjectStore("prefs");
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
      await db.delete("projetos", projetoId);
      await db.delete("log", faixa(projetoId));
    },
    async listar() {
      const regs = (await db.getAll("projetos")) as RegistroProjeto[];
      return regs.map(({ id, nome, qtdModulos, atualizado }) => ({ id, nome, qtdModulos, atualizado }))
        .sort((a, b) => b.atualizado - a.atualizado);
    },
    async gravarPreferencia(chave, valor) { await db.put("prefs", structuredClone(valor), chave); },
    async lerPreferencia<T>(chave: string) { return ((await db.get("prefs", chave)) ?? null) as T | null; },
  };
}

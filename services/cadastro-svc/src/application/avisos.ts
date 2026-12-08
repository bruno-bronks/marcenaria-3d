// E-mail aos donos antes da exclusão da conta de teste (F8.4; SPEC-007 R11b, Z49, ADR-0032). Chamado SÓ pelo projeto-svc,
// por POST /interno/avisos: ele decide quando; aqui se descobre quem são os donos ativos (Zitadel) e se envia um e-mail
// por dono (Brevo). Nada de endereço, nome ou corpo de erro no log nem na resposta.
import type { FastifyBaseLogger } from "fastify";
import { ErroZitadel, type ClienteZitadel } from "../adapters/out/zitadel";
import { ErroBrevo, type EnviarEmail, type Mensagem } from "../adapters/out/brevo";
import { emailsDosDonosAtivos } from "./equipe";
import { OrganizacaoProtegida } from "./remocao-conta";

export const TIPOS_AVISO = ["teste_acabando", "exclusao_24h"] as const;
export interface AvisoExclusao { organizacao: string; tipo: (typeof TIPOS_AVISO)[number]; fimTeste: string; exclusaoEm: string }

/** A organização não tem dono ativo com e-mail. */
export class SemDestinatario extends Error { constructor() { super("sem destinatário"); this.name = "SemDestinatario"; } }
/** O Zitadel ou o provedor de e-mail não atendeu: o projeto-svc tenta de novo na próxima volta. */
export class AvisoIndisponivel extends Error {
  constructor(readonly origem: "identidade" | "email") { super(`aviso indisponível: ${origem}`); this.name = "AvisoIndisponivel"; }
}

/**
 * Depois disto, desde a chegada do pedido, nenhum envio começa: o projeto-svc desiste em 60 s, e um e-mail aceito sem ele
 * saber seria repetido na volta seguinte.
 */
const PRAZO_PARA_ENVIAR_MS = 30_000;

const DIA_MS = 24 * 3_600_000;
/** Instantes exatamente no formato de Date.toISOString, e a exclusão nunca antes de 24 h do fim do teste (R11a). */
export function instantesValidos({ fimTeste, exclusaoEm }: Pick<AvisoExclusao, "fimTeste" | "exclusaoEm">): boolean {
  const ler = (v: string) => { const t = Date.parse(v); return Number.isFinite(t) && new Date(t).toISOString() === v ? t : NaN; };
  return ler(exclusaoEm) >= ler(fimTeste) + DIA_MS;
}

const FORMATO = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
/** "13/12/2026 às 14:30 (horário de Brasília)": a mesma hora que a tela mostra (apps/web, dataHoraBrasilia). */
function quando(iso: string): string {
  const p = Object.fromEntries(FORMATO.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute} (horário de Brasília)`;
}

const escapar = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function montarMensagem(a: AvisoExclusao, urlApp: string): Mensagem {
  const acabando = a.tipo === "teste_acabando";
  const assunto = acabando ? "Seu teste do Esquadro está acabando" : "Sua conta do Esquadro será apagada em 24 horas";
  const dados = "a conta da empresa e todos os dados dela (projetos, orçamentos, catálogo e usuários)";
  const LINK = null;
  const paragrafos = [
    "Olá!",
    acabando
      ? `O teste da sua empresa no Esquadro termina em ${quando(a.fimTeste)}. Se nenhum plano for assinado, ${dados} serão apagados a partir de ${quando(a.exclusaoEm)}.`
      : `O teste da sua empresa no Esquadro terminou em ${quando(a.fimTeste)}, sem assinatura. Por isso, ${dados} serão apagados a partir de ${quando(a.exclusaoEm)}.`,
    "Depois de apagada, a conta não pode ser recuperada.",
    "Para manter a conta, o dono da empresa pode assinar pelo painel Plano:",
    LINK,
    "Um pagamento confirmado antes dessa hora cancela a exclusão.",
    "Se não quiser continuar, entre no Esquadro e exporte os seus arquivos antes dessa hora.",
    "Se você já pagou, pode ignorar este e-mail.",
  ];
  const url = escapar(urlApp);
  const html = paragrafos.map((p) => `<p>${p === LINK ? `<a href="${url}">${url}</a>` : escapar(p)}</p>`).join("\n");
  return {
    assunto,
    texto: paragrafos.map((p) => p ?? urlApp).join("\n\n") + "\n",
    html: `<!doctype html>\n<html lang="pt-BR"><head><meta charset="utf-8"><title>${escapar(assunto)}</title></head>\n`
      + `<body style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5">\n${html}\n</body></html>\n`,
  };
}

export function criarAvisos({ zitadel, projetoId, orgDonaId, enviar, urlApp, agora = Date.now }: {
  zitadel: Pick<ClienteZitadel, "usuariosDaOrganizacao" | "autorizacoesDaOrganizacao">; projetoId: string;
  /** Organização dona do Esquadro: nunca é avisada. */
  orgDonaId: string; enviar: EnviarEmail; urlApp: string; agora?: () => number;
}) {
  /** Resolve com as contagens quando ao menos um dono teve o e-mail aceito. */
  return async function avisar(a: AvisoExclusao, log: FastifyBaseLogger): Promise<{ aceitos: number; falhas: number }> {
    if (a.organizacao === orgDonaId) {
      log.error({ organizacao: a.organizacao }, "aviso recusado: organização é a dona do projeto");
      throw new OrganizacaoProtegida();
    }
    const inicio = agora();
    let donos: string[];
    try {
      const [usuarios, autorizacoes] = await Promise.all([
        zitadel.usuariosDaOrganizacao(a.organizacao), zitadel.autorizacoesDaOrganizacao(projetoId, a.organizacao),
      ]);
      donos = emailsDosDonosAtivos(usuarios, autorizacoes);
    } catch (e) {
      log.error({ organizacao: a.organizacao, erro: e instanceof ErroZitadel ? { operacao: e.operacao, status: e.status, codigo: e.codigo } : { tipo: e instanceof Error ? e.name : typeof e } },
        "aviso.identidade_indisponivel");
      throw new AvisoIndisponivel("identidade");
    }
    if (donos.length === 0) throw new SemDestinatario();
    if (agora() - inicio > PRAZO_PARA_ENVIAR_MS) throw new AvisoIndisponivel("identidade");

    const m = montarMensagem(a, urlApp);
    const envios = await Promise.allSettled(donos.map((para) => enviar(para, m)));
    const falhas = envios.filter((r) => r.status === "rejected");
    if (falhas.length > 0) {
      log.warn({ organizacao: a.organizacao, falhas: falhas.length, status: falhas.map((r) => (r.reason instanceof ErroBrevo ? r.reason.status : 0)) }, "aviso.envio_falhou");
    }
    if (falhas.length === donos.length) throw new AvisoIndisponivel("email");
    return { aceitos: donos.length - falhas.length, falhas: falhas.length };
  };
}

export type Avisos = ReturnType<typeof criarAvisos>;

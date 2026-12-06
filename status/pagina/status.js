// Página de status do Esquadro 3D (F6.3). Sem dependências; as funções puras são exportadas para os testes.
const DIA_MS = 86_400_000;
const DESLOCAMENTO_BRASILIA_MS = 3 * 3_600_000;
export const JANELA_DIAS = 90;
export const ATRASO_MAXIMO_MS = 20 * 60_000;
const ATUALIZAR_A_CADA_MS = 5 * 60_000;

export const diaLocal = (iso) => new Date(Date.parse(iso) - DESLOCAMENTO_BRASILIA_MS).toISOString().slice(0, 10);
const somarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);

/** Os 90 dias (do mais antigo ao de hoje, em UTC-3) que terminam no dia da última verificação. */
export function janela(ultimoDia) {
  return Array.from({ length: JANELA_DIAS }, (_, i) => somarDias(ultimoDia, i - (JANELA_DIAS - 1)));
}

/** Nível de cor de um dia: ok (≥ 99,5%), alerta (≥ 95%), ruim (< 95%), vazio (sem verificações). */
export function nivel(contagem) {
  if (!contagem || !contagem.total) return "vazio";
  const d = contagem.ok / contagem.total;
  return d >= 0.995 ? "ok" : d >= 0.95 ? "alerta" : "ruim";
}

/** Percentual truncado (nunca arredonda 99,996% para 100,00%). */
export function percentual(fracao) {
  if (fracao === null || fracao === undefined) return "—";
  const truncado = Math.floor(fracao * 10_000) / 10_000;
  return new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(truncado);
}

export const atrasada = (iso, agora) => agora - Date.parse(iso) > ATRASO_MAXIMO_MS;

export function rotuloEstado(c) {
  if (!c) return { classe: "vazio", texto: "Sem dados" };
  if (c.ok) return { classe: "ok", texto: "Operando normalmente" };
  return c.falhasSeguidas >= 2 ? { classe: "ruim", texto: "Fora do ar" } : { classe: "alerta", texto: "Com falhas" };
}

export function horaBrasilia(iso) {
  const s = new Date(Date.parse(iso) - DESLOCAMENTO_BRASILIA_MS).toISOString();
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} às ${s.slice(11, 16)}`;
}

const formatoDia = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const nomeDia = (dia) => formatoDia.format(new Date(`${dia}T12:00:00Z`));

function valido(d) {
  return d && d.versao === 1 && Array.isArray(d.componentes) && d.dias && typeof d.dias === "object" && d.atual && typeof d.atual.em === "string";
}

async function buscar(url) {
  try {
    const r = await fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const d = await r.json();
    return valido(d) ? d : null;
  } catch {
    return null;
  }
}

/** Usa o mais recente entre a cópia publicada com a página e os dados ao vivo do ramo status. */
async function carregar() {
  const aoVivo = document.querySelector('meta[name="status-ao-vivo"]')?.content;
  const fontes = await Promise.all([buscar("diario.json"), aoVivo && aoVivo.startsWith("https://raw.githubusercontent.com/") ? buscar(aoVivo) : null]);
  return fontes.filter(Boolean).sort((a, b) => Date.parse(b.atual.em) - Date.parse(a.atual.em))[0] ?? null;
}

function el(tag, atributos = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(atributos)) {
    if (k === "classe") e.className = v; else e.setAttribute(k, v);
  }
  for (const f of filhos) e.append(f);   // texto entra como nó de texto, nunca como HTML
  return e;
}

function componente({ id, nome }, d, dias) {
  const c = d.atual.componentes[id];
  const estado = rotuloEstado(c);
  const barra = el("ol", { classe: "barra", role: "img" });
  const comFalha = [];
  let semFalha = 0, semDados = 0;
  for (const dia of dias) {
    const n = d.dias[dia]?.[id];
    const nv = nivel(n);
    const texto = n?.total ? `${nomeDia(dia)}: ${percentual(n.ok / n.total)} (${n.ok} de ${n.total} verificações)` : `${nomeDia(dia)}: sem verificações`;
    if (nv === "vazio") semDados++; else if (n.ok === n.total) semFalha++; else comFalha.push(texto);
    barra.append(el("li", { classe: `dia nivel-${nv}`, title: texto }));
  }
  barra.setAttribute("aria-label", `Últimos 90 dias: ${semFalha} sem falhas, ${comFalha.length} com falhas, ${semDados} sem verificações.`);

  const item = el("li", { classe: "componente" },
    el("div", { classe: "linha" },
      el("h3", {}, nome),
      el("span", { classe: `estado estado-${estado.classe}` }, estado.texto)),
    barra,
    el("div", { classe: "eixo", "aria-hidden": "true" }, el("span", {}, "90 dias atrás"), el("span", {}, `${percentual(c?.disponibilidade90)} no período`), el("span", {}, "Hoje")));
  if (c && !c.ok && c.desde) item.append(el("p", { classe: "detalhe" }, `Com problema desde ${horaBrasilia(c.desde)}.`));
  if (comFalha.length) {
    const lista = el("ul", {});
    for (const t of comFalha.reverse()) lista.append(el("li", {}, t));
    item.append(el("details", { classe: "detalhe" }, el("summary", {}, `Dias com falhas (${comFalha.length})`), lista));
  }
  return item;
}

function desenhar(d) {
  const dias = janela(diaLocal(d.atual.em));
  const lista = document.getElementById("componentes");
  lista.replaceChildren(...d.componentes.map((c) => componente(c, d, dias)));
  const estados = d.componentes.map(({ id }) => rotuloEstado(d.atual.componentes[id]).classe);
  const resumo = document.getElementById("resumo");
  const todosOk = estados.every((e) => e === "ok");
  resumo.textContent = todosOk ? "Todos os componentes estão operando normalmente." : estados.includes("ruim") ? "Há componentes fora do ar." : "Há componentes com falhas.";
  resumo.className = `resumo resumo-${todosOk ? "ok" : estados.includes("ruim") ? "ruim" : "alerta"}`;
  document.getElementById("ultima").textContent = `Última verificação: ${horaBrasilia(d.atual.em)} (horário de Brasília).`;
  document.getElementById("atraso").hidden = !atrasada(d.atual.em, Date.now());
}

async function atualizar() {
  const d = await carregar();
  if (d) { desenhar(d); return; }
  const resumo = document.getElementById("resumo");
  if (!document.getElementById("componentes").children.length) {
    resumo.textContent = "Não foi possível carregar os dados de status. Tente de novo em alguns minutos.";
    resumo.className = "resumo resumo-alerta";
  }
}

if (typeof document !== "undefined") {
  atualizar();
  setInterval(atualizar, ATUALIZAR_A_CADA_MS);
}

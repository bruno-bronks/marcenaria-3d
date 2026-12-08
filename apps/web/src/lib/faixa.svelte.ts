// Faixas de largura da SPEC-009 R1: compacta (< 768 px), média (768–1199 px) e ampla (≥ 1200 px). O layout é CSS; aqui fica
// só o que o JavaScript precisa saber, numa fonte única. Os valores repetem os de src/editor.css (CSS não lê variável em @media).
const consulta = (q: string) => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(q) : null);

const aPartirDaMedia = consulta("(min-width: 768px)");
const aPartirDaAmpla = consulta("(min-width: 1200px)");

// Sem matchMedia (testes de componente), vale a faixa ampla.
let compacta = $state(aPartirDaMedia ? !aPartirDaMedia.matches : false);
let ampla = $state(aPartirDaAmpla ? aPartirDaAmpla.matches : true);
aPartirDaMedia?.addEventListener?.("change", (e) => (compacta = !e.matches));
aPartirDaAmpla?.addEventListener?.("change", (e) => (ampla = e.matches));

export const faixa = {
  get compacta() { return compacta; },
  get ampla() { return ampla; },
};

// Caixas que rolam por dentro (SPEC-009 R14): quando o conteúdo não cabe, a caixa entra na ordem do Tab, com nome, para rolar pelo
// teclado; quando cabe, não atrapalha. `data-mais` diz de que lado há mais conteúdo (as abas mostram uma seta).
export function rolavel(el: HTMLElement, nome?: string) {
  const medir = () => {
    const sobra = el.scrollWidth - el.clientWidth;
    el.dataset.mais = [el.scrollLeft > 4 && "antes", sobra - el.scrollLeft > 4 && "depois"].filter(Boolean).join(" ");
    if (!nome) return;
    if (sobra > 1 || el.scrollHeight - el.clientHeight > 1) { el.tabIndex = 0; el.setAttribute("role", "region"); el.setAttribute("aria-label", nome); }
    else for (const a of ["tabindex", "role", "aria-label"]) el.removeAttribute(a);
  };
  const obs = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(medir);
  obs?.observe(el);
  for (const f of el.children) obs?.observe(f);
  el.addEventListener("scroll", medir, { passive: true });
  medir();
  return { destroy() { obs?.disconnect(); el.removeEventListener("scroll", medir); } };
}

/** A seção Documentos fica abaixo do 3D (na compacta, no lugar dele): rola até lá e põe o foco (teclado e leitor de tela). */
export function irParaDocumentos(suave = true) {
  const alvo = document.getElementById("documentos");
  if (!alvo) return;
  const animar = suave && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  alvo.scrollIntoView({ behavior: animar ? "smooth" : "auto", block: "start" });
  alvo.focus({ preventScroll: true });
}

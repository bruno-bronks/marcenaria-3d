// Ícones dos tipos de módulo (protótipo: TYPE_ICONS), desenhados em viewBox 0 0 60 44.
import type { TipoModulo } from "@esquadro/core";

export const ICONES_MODULO: Record<TipoModulo, string> = {
  balcao: '<rect x="8" y="6" width="44" height="30" /><line x1="8" y1="14" x2="52" y2="14"/><line x1="30" y1="14" x2="30" y2="36"/><line x1="12" y1="36" x2="12" y2="40"/><line x1="48" y1="36" x2="48" y2="40"/>',
  aereo: '<rect x="8" y="4" width="44" height="26"/><line x1="30" y1="4" x2="30" y2="30"/><line x1="2" y1="2" x2="58" y2="2"/>',
  gaveteiro: '<rect x="18" y="4" width="24" height="34"/><line x1="18" y1="12.5" x2="42" y2="12.5"/><line x1="18" y1="21" x2="42" y2="21"/><line x1="18" y1="29.5" x2="42" y2="29.5"/>',
  torre: '<rect x="16" y="2" width="28" height="40"/><line x1="30" y1="2" x2="30" y2="30"/><line x1="16" y1="30" x2="44" y2="30"/><line x1="16" y1="36" x2="44" y2="36"/>',
  estante: '<rect x="10" y="2" width="40" height="40"/><line x1="30" y1="2" x2="30" y2="42"/><line x1="10" y1="12" x2="50" y2="12"/><line x1="10" y1="22" x2="50" y2="22"/><line x1="10" y1="32" x2="50" y2="32"/>',
  nicho: '<rect x="14" y="12" width="32" height="18"/><rect x="17" y="15" width="26" height="12" opacity=".35"/>',
  painel: '<rect x="6" y="6" width="48" height="30"/><rect x="18" y="13" width="24" height="13" opacity=".35"/>',
  tampo: '<rect x="4" y="16" width="52" height="6"/><line x1="4" y1="22" x2="4" y2="36"/><line x1="56" y1="22" x2="56" y2="36"/>',
};

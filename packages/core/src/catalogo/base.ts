import type { ItemCatalogo } from "../tipos";

/** Rótulos dos tipos de item (protótipo: TIPOS). */
export const TIPOS_ITEM = { chapa: "Chapa", fundo: "Fundo", dobradica: "Dobradiça", corredica: "Corrediça", puxador: "Puxador", acessorio: "Acessório" } as const;

/** Catálogo de exemplo — códigos e preços ILUSTRATIVOS (SPEC-004 R1). Preços em reais. */
export const CATALOGO_BASE: readonly ItemCatalogo[] = [
  { ref: "DTX-BRD", fab: "Duratex", nome: "MDF Branco Diamante", tipo: "chapa", cor: "#F2F2EE", tex: "liso", precos: { 15: 255, 18: 289, 25: 405 }, fita: 1.9 },
  { ref: "DTX-HAN", fab: "Duratex", nome: "MDF Carvalho Hanover", tipo: "chapa", cor: "#B38A5F", tex: "madeira", precos: { 15: 339, 18: 379, 25: 520 }, fita: 2.6 },
  { ref: "DTX-FRP", fab: "Duratex", nome: "MDF Freijó Puro", tipo: "chapa", cor: "#9E7B50", tex: "madeira", precos: { 15: 335, 18: 372 }, fita: 2.6 },
  { ref: "DTX-CSG", fab: "Duratex", nome: "MDF Cinza Sagrado", tipo: "chapa", cor: "#8D918C", tex: "liso", precos: { 15: 315, 18: 352 }, fita: 2.4 },
  { ref: "DTX-PTX", fab: "Duratex", nome: "MDF Preto Texturizado", tipo: "chapa", cor: "#2C2D2E", tex: "liso", precos: { 15: 325, 18: 362 }, fita: 2.4 },
  { ref: "ARC-BSP", fab: "Arauco", nome: "MDF Branco Supremo", tipo: "chapa", cor: "#F6F6F3", tex: "liso", precos: { 15: 249, 18: 282 }, fita: 1.9 },
  { ref: "ARC-GIA", fab: "Arauco", nome: "MDF Gianduia", tipo: "chapa", cor: "#6A4B34", tex: "madeira", precos: { 15: 345, 18: 384 }, fita: 2.7 },
  { ref: "ARC-NOG", fab: "Arauco", nome: "MDF Nogueira", tipo: "chapa", cor: "#7B5537", tex: "madeira", precos: { 15: 342, 18: 380 }, fita: 2.7 },
  { ref: "GUA-BNV", fab: "Guararapes", nome: "MDF Branco Neve", tipo: "chapa", cor: "#F4F5F2", tex: "liso", precos: { 15: 245, 18: 276 }, fita: 1.8 },
  { ref: "GUA-LOU", fab: "Guararapes", nome: "MDF Louro Freijó", tipo: "chapa", cor: "#A8834F", tex: "madeira", precos: { 15: 330, 18: 366 }, fita: 2.5 },
  { ref: "BER-AZP", fab: "Berneck", nome: "MDF Azul Petróleo", tipo: "chapa", cor: "#2F4F5B", tex: "liso", precos: { 15: 338, 18: 375 }, fita: 2.6 },
  { ref: "BER-VSL", fab: "Berneck", nome: "MDF Verde Sálvia", tipo: "chapa", cor: "#98A48C", tex: "liso", precos: { 15: 338, 18: 375 }, fita: 2.6 },
  { ref: "GEN-MDF6-BR", fab: "Genérico", nome: "MDF Branco 6 mm (fundo)", tipo: "fundo", cor: "#EFEFEA", tex: "liso", precos: { 3: 72, 6: 119 }, fita: 0 },
  { ref: "GEN-HDF3-BR", fab: "Genérico", nome: "HDF Branco 3 mm (fundo)", tipo: "fundo", cor: "#F1F1EC", tex: "liso", precos: { 3: 68, 6: 119 }, fita: 0 },
  { ref: "BLM-71B3550", fab: "Blum", nome: "Dobradiça Clip top Blumotion 110° reta", tipo: "dobradica", preco: 38.9, cor: "#9AA0A6" },
  { ref: "HTT-8645I", fab: "Hettich", nome: "Dobradiça Sensys 8645i 110° com amortecedor", tipo: "dobradica", preco: 33.5, cor: "#A3A8AD" },
  { ref: "FGV-DOB35-AMT", fab: "FGVTN", nome: "Dobradiça caneco 35 mm com amortecedor", tipo: "dobradica", preco: 11.9, cor: "#B0B4B8" },
  { ref: "BLM-TBX-ANT", fab: "Blum", nome: "Gaveta Tandembox antaro (par + laterais)", tipo: "corredica", preco: 289, cor: "#8F959A" },
  { ref: "BLM-MOV-40", fab: "Blum", nome: "Corrediça oculta Movento 40 kg (par)", tipo: "corredica", preco: 219, cor: "#8F959A" },
  { ref: "HTT-ATIRA", fab: "Hettich", nome: "Gaveta InnoTech Atira (par)", tipo: "corredica", preco: 245, cor: "#9097A0" },
  { ref: "FGV-TEL-45", fab: "FGVTN", nome: "Corrediça telescópica 45 kg (par)", tipo: "corredica", preco: 42, cor: "#A9AEB3" },
  { ref: "HAF-PERF-160", fab: "Häfele", nome: "Puxador perfil alumínio 160 mm", tipo: "puxador", preco: 24.5, cor: "#C9CCCF" },
  { ref: "HAF-BOT-ESC", fab: "Häfele", nome: "Puxador botão preto fosco", tipo: "puxador", preco: 12.9, cor: "#2B2B2B" },
  { ref: "GEN-CAVA", fab: "Usinagem", nome: "Puxador cava usinada (sem peça)", tipo: "puxador", preco: 0, cor: "#777" },
  { ref: "GEN-PE-100", fab: "Genérico", nome: "Pé regulável 100 mm", tipo: "acessorio", preco: 4.5, cor: "#333" },
  { ref: "GEN-SUP-PRAT", fab: "Genérico", nome: "Suporte de prateleira 5 mm", tipo: "acessorio", preco: 0.35, cor: "#999" },
  { ref: "HAF-MINIFIX", fab: "Häfele", nome: "Minifix 15 mm com pino", tipo: "acessorio", preco: 1.2, cor: "#999" },
];

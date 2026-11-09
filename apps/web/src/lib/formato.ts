const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal1 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const decimal2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const brl = (v: number) => moeda.format(Number.isFinite(v) ? v : 0);
export const n1 = (v: number) => decimal1.format(v);
export const n2 = (v: number) => decimal2.format(v);
export const pct = (r: number) => `${Math.round(r * 100)} %`;
export const medidas = (w: number, h: number, d?: number) => (d == null ? `${w}×${h}` : `${w}×${h}×${d}`);

/** Nome de arquivo seguro a partir do nome do projeto (protótipo: slug). */
export const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "projeto";

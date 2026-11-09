// Adaptador HTTP para o projeto-svc (contrato 1.3.0, obterProjeto), repassando o access token do usuário.
import type { ItemCatalogoCentavos, ProjetoNormalizado } from "@esquadro/core";
import type { FonteProjetos } from "../../application/exportacao";

export class FonteIndisponivel extends Error {}

export function criarFonteProjetoSvc(base: string, f: typeof fetch = fetch): FonteProjetos {
  return {
    async obter(id, authorization) {
      let r: Response;
      try {
        r = await f(`${base}/v1/projetos/${encodeURIComponent(id)}`, {
          headers: { authorization, accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        });
      } catch (e) {
        throw new FonteIndisponivel(`projeto-svc inacessível: ${e instanceof Error ? e.message : e}`);
      }
      if (r.status === 404) return null;
      if (!r.ok) throw new FonteIndisponivel(`projeto-svc respondeu ${r.status}`);
      const j = (await r.json()) as { rev: number; projeto: ProjetoNormalizado };
      return { rev: j.rev, projeto: j.projeto };
    },
    async catalogo(authorization) {
      let r: Response;
      try {
        r = await f(`${base}/v1/catalogo/itens`, { headers: { authorization, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      } catch (e) {
        throw new FonteIndisponivel(`projeto-svc inacessível: ${e instanceof Error ? e.message : e}`);
      }
      // Sem catálogo não dá para gerar arquivo fiel: falha em vez de calcular com preços errados.
      if (!r.ok) throw new FonteIndisponivel(`catálogo respondeu ${r.status}`);
      return ((await r.json()) as { itens: ItemCatalogoCentavos[] }).itens;
    },
  };
}

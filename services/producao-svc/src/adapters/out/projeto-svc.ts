// Adaptador HTTP para o projeto-svc (contrato 1.3.0, obterProjeto), repassando o access token do usuário.
import type { ItemCatalogoCentavos, ProjetoNormalizado } from "@esquadro/core";
import { FonteRecusou, OrcamentoAdulterado, type BaseProducao, type FonteProjetos, type OrcamentoEmitido } from "../../application/exportacao";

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
    async orcamento(id, authorization) {
      let r: Response;
      try {
        r = await f(`${base}/v1/orcamentos/${encodeURIComponent(id)}`, { headers: { authorization, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      } catch (e) {
        throw new FonteIndisponivel(`projeto-svc inacessível: ${e instanceof Error ? e.message : e}`);
      }
      if (r.status === 404) return null;
      if (!r.ok) {
        // O projeto-svc confere o hash ao ler e responde ORC_INTEGRIDADE quando a foto foi alterada no banco.
        const corpo = (await r.json().catch(() => null)) as { codigo?: string } | null;
        if (corpo?.codigo === "ORC_INTEGRIDADE") throw new OrcamentoAdulterado(`orçamento ${id} não passou na verificação de integridade`);
        throw new FonteIndisponivel(`orçamento respondeu ${r.status}`);
      }
      return (await r.json()) as OrcamentoEmitido;
    },
    async baseProducao(id, authorization) {
      let r: Response;
      try {
        r = await f(`${base}/v1/ordens/${encodeURIComponent(id)}/base-producao`, { headers: { authorization, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      } catch (e) {
        throw new FonteIndisponivel(`projeto-svc inacessível: ${e instanceof Error ? e.message : e}`);
      }
      if (r.status === 404) return null;
      // Credencial ou papel recusados lá: repassa o mesmo status ao usuário (não é falha do serviço).
      if (r.status === 401 || r.status === 403) throw new FonteRecusou(r.status);
      if (!r.ok) throw new FonteIndisponivel(`base de produção respondeu ${r.status}`);
      const j = (await r.json()) as BaseProducao;
      if (!baseValida(j)) throw new FonteIndisponivel("base de produção fora do formato esperado");
      return j;
    },
  };
}

/** Conferência mínima do formato antes de calcular (resposta fora do contrato vira 502, não arquivo errado). */
function baseValida(j: unknown): j is BaseProducao {
  const b = j as Partial<BaseProducao> | null;
  const s = b?.projeto?.settings as Record<string, unknown> | undefined;
  return !!b && typeof b.ordemId === "string" && typeof b.codigo === "string" && Number.isInteger(b.projetoRev)
    && !!b.projeto && typeof b.projeto.id === "string" && typeof b.projeto.name === "string" && Array.isArray(b.projeto.modules)
    && !!s && ["sheetL", "sheetW", "kerf", "trim", "perdaFita"].every((k) => typeof s[k] === "number" && Number.isFinite(s[k]))
    && Array.isArray(b.itens) && b.itens.every((i) => !!i && typeof i.ref === "string");
}

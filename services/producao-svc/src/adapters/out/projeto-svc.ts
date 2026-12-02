// Adaptador HTTP para o projeto-svc (contrato 1.3.0, obterProjeto; 1.24.0, listarCompatibilidade), repassando o access
// token do usuário.
import type { Aresta, ItemCatalogoCentavos, ProjetoNormalizado } from "@esquadro/core";
import { FonteRecusou, OrcamentoAdulterado, type BaseProducao, type EmpresaLida, type FonteProjetos, type LogoLida, type OrcamentoEmitido } from "../../application/exportacao";
import { COR_EMPRESA, LOGO_BYTES_MAX, TIPOS_LOGO } from "../../exportadores/comum";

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
    async compatibilidade(authorization) {
      let r: Response;
      try {
        r = await f(`${base}/v1/catalogo/compatibilidade`, { headers: { authorization, accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      } catch (e) {
        throw new FonteIndisponivel(`projeto-svc inacessível: ${e instanceof Error ? e.message : e}`);
      }
      // Mesma regra do catálogo: sem o mapa, a revisão sairia sem as regras dele, como se o projeto estivesse limpo.
      if (!r.ok) throw new FonteIndisponivel(`mapa de compatibilidade respondeu ${r.status}`);
      const j = (await r.json().catch(() => null)) as { arestas?: unknown } | null;
      // Só a forma geral; cada aresta é revalidada pelo core contra o catálogo efetivo antes de qualquer uso.
      if (!j || !Array.isArray(j.arestas) || !j.arestas.every((a) => !!a && typeof a === "object" && !Array.isArray(a))) {
        throw new FonteIndisponivel("mapa de compatibilidade fora do formato esperado");
      }
      return j.arestas as Aresta[];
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
    async empresa(authorization) {
      const r = await pedirEmpresa(`${base}/v1/empresa`, authorization, "application/json");
      if (r.status === 404) return null;
      if (!r.ok) throw new FonteIndisponivel(`empresa respondeu ${r.status}`);
      return lerEmpresa(await r.json().catch(() => null));
    },
    async logoEmpresa(authorization) {
      const r = await pedirEmpresa(`${base}/v1/empresa/logo`, authorization, TIPOS_LOGO.join(", "));
      if (r.status === 404) return null;
      if (!r.ok) throw new FonteIndisponivel(`logo respondeu ${r.status}`);
      const tipo = (r.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
      if (!(TIPOS_LOGO as readonly string[]).includes(tipo)) throw new FonteIndisponivel(`logo com tipo fora da lista: ${tipo || "(sem tipo)"}`);
      if (Number(r.headers.get("content-length") ?? 0) > LOGO_BYTES_MAX) throw new FonteIndisponivel("logo maior que 256 KB");
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length === 0 || bytes.length > LOGO_BYTES_MAX) throw new FonteIndisponivel(`logo com ${bytes.length} bytes (aceito: 1 a ${LOGO_BYTES_MAX})`);
      return { tipo, bytes } satisfies LogoLida;
    },
  };

  /** A identidade é opcional na proposta: prazo curto, para a falha dela não atrasar o arquivo. */
  async function pedirEmpresa(url: string, authorization: string, accept: string): Promise<Response> {
    try { return await f(url, { headers: { authorization, accept }, signal: AbortSignal.timeout(5_000) }); }
    catch (e) { throw new FonteIndisponivel(`projeto-svc inacessível: ${e instanceof Error ? e.message : e}`); }
  }
}

/** Texto opcional do perfil: string aparada (vazia vira null), ausente/null vira null; outro tipo ou acima do limite é formato inválido. */
function textoOpcional(v: unknown, max: number, campo: string): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string" || v.length > max) throw new FonteIndisponivel(`empresa fora do formato esperado (${campo})`);
  return v.trim() || null;
}

/**
 * Valida `GET /v1/empresa` (contrato `Empresa`). Estrutura errada (perfil sem nome, texto de outro tipo ou grande demais)
 * recusa a resposta toda. Cor, documento e logo fora do formato são descartados um a um, com aviso, e o resto segue.
 */
function lerEmpresa(j: unknown): EmpresaLida {
  const e = j as { perfil?: Record<string, unknown> | null; logo?: unknown } | null;
  const p = e?.perfil;
  if (!e || typeof e !== "object" || !p || typeof p !== "object" || typeof p.nome !== "string" || p.nome.length > 80) {
    throw new FonteIndisponivel("empresa fora do formato esperado");
  }
  const avisos: string[] = [];
  const perfil = {
    nome: p.nome.trim(),
    telefone: textoOpcional(p.telefone, 30, "telefone"),
    email: textoOpcional(p.email, 120, "email"),
    endereco: textoOpcional(p.endereco, 200, "endereco"),
    documento: null as string | null,
    cor: null as string | null,
  };
  if (p.documento !== undefined && p.documento !== null) {
    if (typeof p.documento === "string" && /^(\d{11}|\d{14})$/.test(p.documento)) perfil.documento = p.documento;
    else avisos.push("documento fora do formato (11 ou 14 dígitos)");
  }
  if (p.cor !== undefined && p.cor !== null) {
    if (typeof p.cor === "string" && COR_EMPRESA.test(p.cor)) perfil.cor = p.cor;
    else avisos.push("cor fora do formato #RRGGBB");
  }
  let temLogo = false;
  if (e.logo !== undefined && e.logo !== null) {
    const l = e.logo as { tipo?: unknown; bytes?: unknown };
    if (typeof l === "object" && typeof l.tipo === "string" && (TIPOS_LOGO as readonly string[]).includes(l.tipo)
      && Number.isInteger(l.bytes) && (l.bytes as number) > 0 && (l.bytes as number) <= LOGO_BYTES_MAX) temLogo = true;
    else avisos.push("logo fora do formato (tipo png/jpeg/webp, até 256 KB)");
  }
  return { perfil, temLogo, avisos };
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

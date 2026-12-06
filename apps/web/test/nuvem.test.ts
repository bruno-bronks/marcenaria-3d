// Cliente da API de projetos: formato das requisições (contrato 1.2.0) e tradução dos erros para a sincronização.
import { describe, expect, it, vi } from "vitest";
import { ErroNuvem, criarApiProjetos } from "../src/lib/nuvem";

const resp = (status: number, corpo: unknown = {}) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

describe("cliente da nuvem", () => {
  it("salvar envia If-Match com a revisão e o documento embrulhado em { projeto }", async () => {
    const f = vi.fn(async () => resp(200, { id: "p1", rev: 4 }));
    await criarApiProjetos(f as typeof fetch).salvar({ id: "p1" } as never, 3);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/projetos/p1");
    expect(init.method).toBe("PUT");
    expect((init.headers as Record<string, string>)["if-match"]).toBe('"3"');
    expect(JSON.parse(init.body as string)).toEqual({ projeto: { id: "p1" } });
    expect(init.credentials).toBe("same-origin");
  });

  it("operações vão com dispositivoId e seq", async () => {
    const f = vi.fn(async () => resp(200, { rev: 2, aplicadas: 1, ignoradas: 0, rejeitadas: [] }));
    await criarApiProjetos(f as typeof fetch).enviarOperacoes("p 1", "d1", [{ seq: 7, comando: { t: "projeto.renomear", nome: "x" } }]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/v1/projetos/p%201/operacoes");
    expect(JSON.parse(init.body as string)).toEqual({ dispositivoId: "d1", operacoes: [{ seq: 7, comando: { t: "projeto.renomear", nome: "x" } }] });
  });

  it.each([
    [401, {}, "nao-autenticado"], [402, { codigo: "PLANO_LIMITE_PROJETOS" }, "limite-do-plano"], [403, {}, "sem-permissao"], [404, {}, "nao-encontrado"],
    [409, { codigo: "PROJETO_JA_EXISTE" }, "ja-existe"], [409, { codigo: "PROJETO_CONFLITO" }, "conflito"],
    [502, {}, "sem-rede"], [503, {}, "sem-rede"], [429, {}, "sem-rede"], [422, {}, "servidor"],
  ])("HTTP %i → %s", async (status, corpo, motivo) => {
    const api = criarApiProjetos((async () => resp(status, corpo)) as typeof fetch);
    await expect(api.obter("p1")).rejects.toMatchObject({ motivo });
  });

  it("402: limite do mês ou sem plano, com o texto do servidor", async () => {
    const detail = "Você já criou os 3 projetos do mês no plano Bronze. A contagem zera em 01/01/2027. Arquivar não libera vaga; para criar mais agora, mude de plano.";
    const limite = criarApiProjetos((async () => resp(402, { codigo: "PLANO_LIMITE_PROJETOS", detail })) as typeof fetch);
    await expect(limite.criar({ id: "p1" } as never)).rejects.toMatchObject({ motivo: "limite-do-plano", status: 402, detalhe: detail });
    const expirado = criarApiProjetos((async () => resp(402, { codigo: "PLANO_EXPIRADO", detail: "Seu teste acabou. Assine um plano para continuar criando projetos." })) as typeof fetch);
    await expect(expirado.criar({ id: "p1" } as never)).rejects.toMatchObject({ motivo: "plano-expirado", detalhe: "Seu teste acabou. Assine um plano para continuar criando projetos." });
  });

  it("falha de rede vira 'sem-rede' (tenta de novo depois)", async () => {
    const api = criarApiProjetos((async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch);
    await expect(api.listar()).rejects.toBeInstanceOf(ErroNuvem);
    await expect(api.listar()).rejects.toMatchObject({ motivo: "sem-rede" });
  });
});

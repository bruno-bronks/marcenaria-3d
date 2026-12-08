// F3.4b (SPEC-007 R24–R26) — empresa no editor: regras do cliente, requisições, painel, padrão em projeto novo e página pública.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { CONFIG_PADRAO, type EmpresaNaProposta, type VisaoCliente } from "@esquadro/core";
import {
  GRUPOS_CONFIG, aplicarPadraoEmpresa, camposDoPadrao, completarConfig, contrasteComBranco, corTemContraste, criarEmpresa, documentoValido, formatarDocumento,
  montarPerfil, podeEditarEmpresa, rascunhoDoPerfil, urlLogo, validarConfig, validarLogo, validarPerfil, type Empresa, type RascunhoPerfil,
} from "../src/lib/empresa";
import { criarEmpresaSessao } from "../src/lib/empresa-sessao.svelte";
import { corDestaque, criarApiPropostaPublica, documentoNaProposta, urlLogoProposta } from "../src/lib/proposta-publica";
import { criarConta } from "../src/lib/conta.svelte";
import { criarEditor } from "../src/lib/editor.svelte";
import { abrirArmazem } from "../src/lib/persistencia";
import { calcularResumo } from "../src/lib/calculo";
import type { ServicoSessao } from "../src/lib/sessao";
import PainelEmpresa from "../src/ui/PainelEmpresa.svelte";
import BarraTopo from "../src/ui/BarraTopo.svelte";
import Orcamento from "../src/ui/Orcamento.svelte";
import PaginaProposta from "../src/ui/PaginaProposta.svelte";

const CPF = "529.982.247-25";
const CNPJ = "11.222.333/0001-81";
const resp = (status: number, corpo: unknown = {}) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

const empresaBase = (over: Partial<Empresa> = {}): Empresa => ({
  perfil: { nome: "Marcenaria Silva", razaoSocial: null, documento: null, telefone: null, email: null, endereco: null, cor: null },
  configComercial: { ...CONFIG_PADRAO },
  logo: null,
  atualizadaEm: "2026-11-10T12:00:00Z",
  ...over,
});
const rascunho = (over: Partial<RascunhoPerfil> = {}): RascunhoPerfil => ({ nome: "Marcenaria Silva", razaoSocial: "", documento: "", telefone: "", email: "", endereco: "", cor: "", ...over });
const png = (bytes = 100, name = "logo.png", type = "image/png") => new File([new Uint8Array(bytes)], name, { type });

const conta = async (papeis: string[] | null) => {
  const s: ServicoSessao = { obter: async () => (papeis ? { autenticado: true, usuario: { id: "u" }, papeis } : { autenticado: false }), entrar: vi.fn(), sair: vi.fn(async () => {}) };
  const c = criarConta(s); await c.carregar(); return c;
};
const novoEditor = async () => {
  const ed = criarEditor({ armazem: await abrirArmazem(`empresa-${Math.random()}`), calcular: async (p) => calcularResumo(p), gerarId: () => `c${Math.random()}`, agora: () => Date.now(), atrasoCalculo: 0, atrasoSalvar: 0 });
  await ed.iniciar();
  return ed;
};

describe("documento (CPF/CNPJ)", () => {
  it("confere os dígitos verificadores e aceita máscara", () => {
    expect(documentoValido(CPF)).toBe(true);
    expect(documentoValido("52998224725")).toBe(true);
    expect(documentoValido(CNPJ)).toBe(true);
    expect(documentoValido("11222333000181")).toBe(true);
  });
  it("recusa dígito errado, tamanho errado e sequências repetidas", () => {
    expect(documentoValido("529.982.247-24")).toBe(false);
    expect(documentoValido("11.222.333/0001-82")).toBe(false);
    expect(documentoValido("111.111.111-11")).toBe(false);
    expect(documentoValido("00000000000000")).toBe(false);
    expect(documentoValido("12345")).toBe(false);
    expect(documentoValido("")).toBe(false);
  });
  it("máscara progressiva: CPF até 11 dígitos, CNPJ de 12 a 14; ignora letras e excesso", () => {
    expect(formatarDocumento("5299")).toBe("529.9");
    expect(formatarDocumento("529982247")).toBe("529.982.247");
    expect(formatarDocumento("52998224725")).toBe(CPF);
    expect(formatarDocumento("112223330001")).toBe("11.222.333/0001");
    expect(formatarDocumento("11222333000181")).toBe(CNPJ);
    expect(formatarDocumento("11.222.333/0001-81999")).toBe(CNPJ);
    expect(formatarDocumento("abc")).toBe("");
  });
});

describe("cor e contraste", () => {
  it("exige 4,5:1 com texto branco, no formato #RRGGBB", () => {
    expect(contrasteComBranco("#ffffff")).toBeCloseTo(1, 1);
    expect(contrasteComBranco("#000000")).toBeCloseTo(21, 0);
    expect(corTemContraste("#1F4E79")).toBe(true);
    expect(corTemContraste("#f2b705")).toBe(false);   // amarelo do lápis: contraste ~1,7
    expect(corTemContraste("1F4E79")).toBe(false);
    expect(corTemContraste("#fff")).toBe(false);
  });
});

describe("validarPerfil e montarPerfil", () => {
  it("nome é obrigatório; o resto é opcional", () => {
    expect(validarPerfil(rascunho())).toEqual({});
    expect(validarPerfil(rascunho({ nome: "  " })).nome).toMatch(/Informe o nome/);
    expect(validarPerfil(rascunho({ nome: "x".repeat(81) })).nome).toMatch(/até 80/);
  });
  it("valida documento, e-mail e cor (formato e contraste) com mensagens claras", () => {
    expect(validarPerfil(rascunho({ documento: CNPJ, email: "a@b.com", cor: "#1F4E79" }))).toEqual({});
    expect(validarPerfil(rascunho({ documento: "529.982.247-24" })).documento).toMatch(/inválido/);
    expect(validarPerfil(rascunho({ documento: "123" })).documento).toMatch(/11 dígitos.*14/);
    expect(validarPerfil(rascunho({ email: "sem-arroba" })).email).toMatch(/e-mail válido/);
    expect(validarPerfil(rascunho({ cor: "azul" })).cor).toMatch(/#RRGGBB/);
    expect(validarPerfil(rascunho({ cor: "#f2b705" })).cor).toMatch(/Contraste insuficiente.*4,5:1/);
    expect(validarPerfil(rascunho({ endereco: "r".repeat(201) })).endereco).toMatch(/até 200/);
  });
  it("monta o corpo: documento só com dígitos, vazio vira null, textos aparados", () => {
    expect(montarPerfil(rascunho({ nome: "  Silva  ", documento: CNPJ, telefone: " (11) 9 ", cor: "#1F4E79" }))).toEqual({
      nome: "Silva", razaoSocial: null, documento: "11222333000181", telefone: "(11) 9", email: null, endereco: null, cor: "#1F4E79",
    });
  });
  it("rascunho do perfil salvo mostra o documento com máscara", () => {
    expect(rascunhoDoPerfil({ ...empresaBase().perfil, documento: "11222333000181" }).documento).toBe(CNPJ);
  });
});

describe("validarLogo", () => {
  it("aceita PNG, JPEG e WebP até 256 KB", () => {
    for (const tipo of ["image/png", "image/jpeg", "image/webp"]) expect(validarLogo({ type: tipo, size: 1000 })).toBeNull();
    expect(validarLogo({ type: "image/png", size: 262_144 })).toBeNull();
  });
  it("recusa SVG (pelo tipo ou pela extensão), outros tipos, vazio e acima de 256 KB", () => {
    expect(validarLogo({ type: "image/svg+xml", size: 100 })).toMatch(/SVG não é aceito/);
    expect(validarLogo({ type: "", size: 100, name: "logo.SVG" })).toMatch(/SVG não é aceito/);
    expect(validarLogo({ type: "image/gif", size: 100 })).toMatch(/PNG, JPEG ou WebP/);
    expect(validarLogo({ type: "image/png", size: 0 })).toMatch(/vazio/);
    expect(validarLogo({ type: "image/png", size: 262_145 })).toMatch(/limite é 256 KB/);
  });
});

describe("configuração comercial", () => {
  it("o contrato tem 15 campos e os grupos cobrem todos (mais o modo de cobrança)", () => {
    const chaves = GRUPOS_CONFIG.flatMap((g) => g.campos.map((c) => c.chave));
    expect([...chaves, "chargeMode"].sort()).toEqual(Object.keys(CONFIG_PADRAO).sort());
  });
  it("validarConfig: números, inteiros, mínimos e máximos", () => {
    expect(validarConfig({ ...CONFIG_PADRAO })).toEqual({});
    const erros = validarConfig({ ...CONFIG_PADRAO, margem: -1, impostos: 101, parcelas: 0, prazo: 1.5, frete: null, sheetL: undefined, chargeMode: "x" });
    expect(Object.keys(erros).sort()).toEqual(["chargeMode", "frete", "impostos", "margem", "parcelas", "prazo", "sheetL"]);
  });
  it("completarConfig preenche o que faltar com o padrão do sistema e ignora o desconhecido", () => {
    expect(completarConfig({ margem: 40, banana: 1, parcelas: "x" })).toEqual({ ...CONFIG_PADRAO, margem: 40 });
    expect(completarConfig(null)).toEqual(CONFIG_PADRAO);
  });
});

describe("aplicação do padrão em projeto novo", () => {
  const padrao = { ...CONFIG_PADRAO, margem: 50, impostos: 8, parcelas: 6, prazo: 45, garantia: 24, sheetL: 2440, sheetW: 1220, chargeMode: "area" as const };

  it("aplicarPadraoEmpresa sobrepõe só campos válidos; sem padrão não muda nada", () => {
    expect(aplicarPadraoEmpresa({ ...CONFIG_PADRAO }, padrao)).toEqual(padrao);
    expect(aplicarPadraoEmpresa({ ...CONFIG_PADRAO }, null)).toEqual(CONFIG_PADRAO);
    expect(aplicarPadraoEmpresa({ ...CONFIG_PADRAO }, { margem: Number.NaN, frete: 99, extra: 1 } as never)).toEqual({ ...CONFIG_PADRAO, frete: 99 });
    expect(camposDoPadrao({ chargeMode: "qualquer" } as never)).toEqual({});
  });

  it("editor.novoProjeto com config nasce com o padrão (vazio e exemplo); sem config, o padrão do sistema", async () => {
    const ed = await novoEditor();
    ed.novoProjeto({ nome: "A", config: padrao });
    expect(ed.projeto.settings).toMatchObject(padrao);
    ed.novoProjeto({ nome: "B", base: "exemplo", config: { margem: 70 } });
    expect(ed.projeto.settings).toEqual({ ...CONFIG_PADRAO, corte: "otimizada-v1", margem: 70 });
    // o padrão da empresa não inclui a estratégia de corte: projeto novo sempre nasce otimizado (SPEC-002 R14)
    ed.novoProjeto({ nome: "C" });
    expect(ed.projeto.settings).toEqual({ ...CONFIG_PADRAO, corte: "otimizada-v1" });
    ed.novoProjeto({ nome: "D", config: null });
    expect(ed.projeto.settings).toEqual({ ...CONFIG_PADRAO, corte: "otimizada-v1" });
  });

  it("botão Novo: com login e empresa carregada usa o padrão; na demonstração e sem empresa carregada, não", async () => {
    for (const [papeis, carregada, esperado] of [[["dono"], true, 50], [null, true, CONFIG_PADRAO.margem], [["dono"], false, CONFIG_PADRAO.margem]] as const) {
      const ed = await novoEditor();
      const c = await conta(papeis as string[] | null);
      const sessao = criarEmpresaSessao(criarEmpresa((async () => resp(200, empresaBase({ configComercial: padrao }))) as unknown as typeof fetch));
      if (carregada) await sessao.carregar();
      const { unmount } = render(BarraTopo, { editor: ed, tema: "light", aoTrocarTema: () => {}, avisar: () => {}, conta: c, empresa: sessao, aoAbrirEmpresa: () => {} });
      await fireEvent.click(screen.getByRole("button", { name: "Projeto" }));
      await fireEvent.click(screen.getByRole("button", { name: "Novo projeto" }));
      await fireEvent.click(await screen.findByRole("button", { name: "Criar projeto" }));
      expect(ed.projeto.settings.margem).toBe(esperado);
      unmount();
    }
  });
});

describe("botão Empresa na barra", () => {
  const montar = async (papeis: string[] | null, abrir = vi.fn()) => {
    render(BarraTopo, { editor: await novoEditor(), tema: "light", aoTrocarTema: () => {}, avisar: () => {}, conta: await conta(papeis), aoAbrirEmpresa: abrir });
    return abrir;
  };
  it.each([["dono"], ["projetista"], ["producao"], ["leitura"]])("aparece com login para %s", async (papel) => {
    const abrir = await montar([papel]);
    await fireEvent.click(screen.getByRole("button", { name: "Empresa" }));
    await fireEvent.click(screen.getByRole("button", { name: "Dados da empresa" }));
    expect(abrir).toHaveBeenCalled();
  });
  it("não aparece na demonstração", async () => {
    await montar(null);
    expect(screen.queryByRole("button", { name: "Empresa" })).toBeNull();
  });
});

describe("lib/empresa: requisições", () => {
  type Chamada = [string, RequestInit & { headers: Record<string, string> }];
  const api = (res: () => Response | Promise<Response> = () => resp(200, empresaBase())) => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => res());
    return { f, api: criarEmpresa(f as unknown as typeof fetch), chamada: (n = 0) => f.mock.calls[n] as unknown as Chamada };
  };

  it("obter: GET /v1/empresa; completa a configuração que faltar", async () => {
    const t = api(() => resp(200, { perfil: { nome: "X" }, configComercial: { margem: 41 }, logo: null, atualizadaEm: null }));
    const r = await t.api.obter();
    expect(r).toMatchObject({ ok: true, empresa: { perfil: { nome: "X", documento: null }, configComercial: { ...CONFIG_PADRAO, margem: 41 }, logo: null } });
    expect(t.chamada()[0]).toBe("/v1/empresa");
    expect(t.chamada()[1].credentials).toBe("same-origin");
    expect(t.chamada()[1].method).toBeUndefined();
  });

  it("salvarPerfil: PUT JSON com documento só dígitos e vazios como null", async () => {
    const t = api();
    const r = await t.api.salvarPerfil(rascunho({ documento: CNPJ, cor: "#1F4E79", email: "a@b.com" }));
    expect(r.ok).toBe(true);
    const [url, init] = t.chamada();
    expect(url).toBe("/v1/empresa");
    expect(init.method).toBe("PUT");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({
      nome: "Marcenaria Silva", razaoSocial: null, documento: "11222333000181", telefone: null, email: "a@b.com", endereco: null, cor: "#1F4E79",
    });
  });

  it("salvarPerfil inválido não chama o servidor e devolve a mensagem do campo", async () => {
    const t = api();
    const r = await t.api.salvarPerfil(rascunho({ documento: "529.982.247-24", cor: "#f2b705" }));
    expect(r).toMatchObject({ ok: false, campo: "documento", erros: { documento: expect.stringContaining("inválido"), cor: expect.stringContaining("Contraste") } });
    expect(t.f).not.toHaveBeenCalled();
  });

  it("salvarConfig: PUT em /config-comercial só com campos da configuração; inválido não envia", async () => {
    const t = api();
    expect((await t.api.salvarConfig({ ...CONFIG_PADRAO, margem: 40, extra: 1 } as never)).ok).toBe(true);
    const [url, init] = t.chamada();
    expect(url).toBe("/v1/empresa/config-comercial");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual({ ...CONFIG_PADRAO, margem: 40 });
    const ruim = await t.api.salvarConfig({ ...CONFIG_PADRAO, parcelas: 0 });
    expect(ruim).toMatchObject({ ok: false, campo: "parcelas" });
    expect(t.f).toHaveBeenCalledTimes(1);
  });

  it("enviarLogo: PUT binário com o content-type do arquivo", async () => {
    const t = api();
    const arquivo = png(50, "l.webp", "image/webp");
    expect((await t.api.enviarLogo(arquivo)).ok).toBe(true);
    const [url, init] = t.chamada();
    expect(url).toBe("/v1/empresa/logo");
    expect(init.method).toBe("PUT");
    expect(init.headers["content-type"]).toBe("image/webp");
    expect(init.body).toBe(arquivo);
  });

  it("enviarLogo recusa SVG e arquivo grande sem chamar o servidor", async () => {
    const t = api();
    expect(await t.api.enviarLogo(png(10, "x.svg", "image/svg+xml"))).toMatchObject({ ok: false, campo: "logo", mensagem: expect.stringContaining("SVG") });
    expect(await t.api.enviarLogo(png(300_000))).toMatchObject({ ok: false, mensagem: expect.stringContaining("256 KB") });
    expect(t.f).not.toHaveBeenCalled();
  });

  it("removerLogo: DELETE; 204 é sucesso", async () => {
    const t = api(() => new Response(null, { status: 204 }));
    expect(await t.api.removerLogo()).toEqual({ ok: true });
    expect(t.chamada()[0]).toBe("/v1/empresa/logo");
    expect(t.chamada()[1].method).toBe("DELETE");
  });

  it.each([
    [401, {}, "sessão expirou", undefined],
    [403, {}, "Só o dono", undefined],
    [413, {}, "256 KB", "logo"],
    [415, {}, "PNG, JPEG ou WebP", "logo"],
    [422, { codigo: "EMPRESA_DOCUMENTO_INVALIDO" }, "CPF ou CNPJ inválido", "documento"],
    [422, { codigo: "EMPRESA_COR_SEM_CONTRASTE" }, "contraste suficiente", "cor"],
    [422, { codigo: "EMPRESA_LOGO_INVALIDA" }, "1024 px", "logo"],
    [422, { codigo: "REQUISICAO_INVALIDA", erros: [{ campo: "email", mensagem: "E-mail inválido." }] }, "E-mail inválido.", "email"],
    [422, { codigo: "REQUISICAO_INVALIDA" }, "Algum campo está inválido", undefined],
    [500, {}, "Tente de novo", undefined],
  ])("HTTP %i %j: mensagem clara", async (status, corpo, texto, campo) => {
    const t = api(() => resp(status, corpo));
    const r = await t.api.salvarPerfil(rascunho());
    expect(r).toMatchObject({ ok: false, mensagem: expect.stringContaining(texto) });
    expect((r as { campo?: string }).campo).toBe(campo);
  });

  it("413 e 415 na logo e 403 na leitura", async () => {
    expect(await api(() => resp(413)).api.enviarLogo(png())).toMatchObject({ ok: false, campo: "logo", mensagem: expect.stringContaining("256 KB") });
    expect(await api(() => resp(415)).api.enviarLogo(png())).toMatchObject({ ok: false, mensagem: expect.stringContaining("SVG não é aceito") });
    expect(await api(() => resp(403)).api.obter()).toMatchObject({ ok: false, mensagem: expect.stringContaining("não permite ver") });
    expect(await api(() => resp(403)).api.removerLogo()).toMatchObject({ ok: false, mensagem: expect.stringContaining("Só o dono") });
  });

  it("sem conexão: mensagem, sem exceção", async () => {
    const t = api(() => { throw new TypeError("offline"); });
    const sem = { ok: false, mensagem: "Sem conexão com o servidor agora." };
    expect(await t.api.obter()).toEqual(sem);
    expect(await t.api.salvarPerfil(rascunho())).toEqual(sem);
    expect(await t.api.salvarConfig({ ...CONFIG_PADRAO })).toEqual(sem);
    expect(await t.api.enviarLogo(png())).toEqual(sem);
    expect(await t.api.removerLogo()).toEqual(sem);
  });

  it("papéis e URL da logo", () => {
    expect(podeEditarEmpresa(["dono"])).toBe(true);
    expect(["projetista", "producao", "leitura"].map((p) => podeEditarEmpresa([p]))).toEqual([false, false, false]);
    expect(podeEditarEmpresa(undefined)).toBe(false);
    expect(urlLogo({ hash: "ab" })).toBe("/v1/empresa/logo?v=ab");
  });
});

describe("empresa da sessão (cache em memória)", () => {
  it("carrega uma vez por vez, guarda o padrão e mantém o cache quando a rede falha", async () => {
    let falha = false;
    const f = vi.fn(async () => { if (falha) throw new TypeError("x"); return resp(200, empresaBase({ configComercial: { ...CONFIG_PADRAO, margem: 50 } })); });
    const s = criarEmpresaSessao(criarEmpresa(f as unknown as typeof fetch));
    expect(s.configPadrao).toBeNull();
    const [a, b] = [s.carregar(), s.carregar()];
    expect(a).toBe(b);
    await a;
    expect(f).toHaveBeenCalledTimes(1);
    expect(s.configPadrao?.margem).toBe(50);
    falha = true;
    expect((await s.carregar()).ok).toBe(false);
    expect(s.configPadrao?.margem).toBe(50);
    s.limpar();
    expect(s.atual).toBeNull();
  });

  it("limpar() descarta a leitura que ainda estava em andamento", async () => {
    let liberar!: () => void;
    const f = vi.fn(() => new Promise<Response>((res) => { liberar = () => res(resp(200, empresaBase())); }));
    const s = criarEmpresaSessao(criarEmpresa(f as unknown as typeof fetch));
    const p = s.carregar();
    s.limpar();
    liberar();
    await p;
    expect(s.atual).toBeNull();
  });
});

describe("Painel Empresa", () => {
  const montar = async (papeis: string[], res: (url: string, init?: RequestInit) => Response | Promise<Response>, inicial: Empresa | null = empresaBase()) => {
    const f = vi.fn(async (u: string, i?: RequestInit) => res(u, i));
    const sessao = criarEmpresaSessao(criarEmpresa(f as unknown as typeof fetch));
    if (inicial) sessao.definir(inicial);
    const avisar = vi.fn();
    // Navegador simulado para a logo: abre com 10 × 10 px (SVG sem tamanho) e codifica PNG pequeno.
    const navegadorLogo = {
      abrir: async (a: Blob) => ({ largura: a.type === "image/svg+xml" ? 0 : 10, altura: a.type === "image/svg+xml" ? 0 : 10, fechar: () => {} }),
      codificar: async (_i: unknown, l: number, al: number, tipo: string) => new Blob([new Uint8Array(Math.max(1, Math.round(l * al / 100)))], { type: tipo }),
    };
    render(PainelEmpresa, { conta: await conta(papeis), empresa: sessao, avisar, navegadorLogo });
    return { f, sessao, avisar };
  };
  const campo = (rotulo: string | RegExp) => screen.getByLabelText(rotulo) as HTMLInputElement;
  const digitar = (rotulo: string | RegExp, v: string) => fireEvent.input(campo(rotulo), { target: { value: v } });
  const puts = (f: ReturnType<typeof vi.fn>) => f.mock.calls.filter(([, i]) => i?.method === "PUT") as unknown as [string, RequestInit][];

  it("dono edita e salva o perfil: documento com máscara na tela e só dígitos no envio", async () => {
    const { f, sessao, avisar } = await montar(["dono"], (_u, i) => (i?.method === "PUT" ? resp(200, empresaBase({ perfil: { ...empresaBase().perfil, nome: "Silva & Filhos", documento: "11222333000181", cor: "#1f4e79" } })) : resp(200, empresaBase())));
    await digitar("Nome da empresa (obrigatório)", "Silva & Filhos");
    await digitar("CPF ou CNPJ", "11222333000181");
    expect(campo("CPF ou CNPJ").value).toBe(CNPJ);
    await digitar("Cor principal", "#1f4e79");
    await fireEvent.click(screen.getByRole("button", { name: "Salvar identidade" }));
    await waitFor(() => expect(avisar).toHaveBeenCalledWith("Perfil da empresa salvo."));
    const [url, init] = puts(f)[0]!;
    expect(url).toBe("/v1/empresa");
    expect(JSON.parse(String(init.body))).toMatchObject({ nome: "Silva & Filhos", documento: "11222333000181", cor: "#1f4e79" });
    expect(sessao.atual?.perfil.nome).toBe("Silva & Filhos");
  });

  it("aviso de contraste ao vivo, ligado ao campo por aria-describedby", async () => {
    await montar(["dono"], () => resp(200, empresaBase()));
    const cor = campo("Cor principal");
    expect(cor.getAttribute("aria-describedby")).toBe("emp-cor-msg");
    await digitar("Cor principal", "#f2b705");
    expect(document.getElementById("emp-cor-msg")!.textContent).toMatch(/Contraste insuficiente.*4,5:1/);
    expect(cor.getAttribute("aria-invalid")).toBe("true");
    await digitar("Cor principal", "#1f4e79");
    expect(document.getElementById("emp-cor-msg")!.textContent).toMatch(/Contraste com texto branco: 8,\d:1/);
    expect(cor.getAttribute("aria-invalid")).toBeNull();
  });

  it("campo inválido: não envia, mostra o erro ligado ao campo e põe o foco nele", async () => {
    const { f } = await montar(["dono"], () => resp(200, empresaBase()));
    await digitar("CPF ou CNPJ", "52998224724");
    await fireEvent.click(screen.getByRole("button", { name: "Salvar identidade" }));
    const doc = campo("CPF ou CNPJ");
    expect(doc.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(doc.getAttribute("aria-describedby")!)!.textContent).toMatch(/inválido/);
    expect(document.activeElement).toBe(doc);
    expect(puts(f)).toHaveLength(0);
  });

  it("erro do servidor com código (documento) aparece no campo", async () => {
    await montar(["dono"], (_u, i) => (i?.method === "PUT" ? resp(422, { codigo: "EMPRESA_DOCUMENTO_INVALIDO" }) : resp(200, empresaBase())));
    await digitar("CPF ou CNPJ", CNPJ);
    await fireEvent.click(screen.getByRole("button", { name: "Salvar identidade" }));
    await waitFor(() => expect(campo("CPF ou CNPJ").getAttribute("aria-invalid")).toBe("true"));
  });

  it("projetista vê tudo em leitura: campos somente leitura e nenhum botão de salvar, enviar ou remover", async () => {
    await montar(["projetista"], () => resp(200, empresaBase()), empresaBase({ logo: { tipo: "image/png", bytes: 2048, largura: 120, altura: 60, hash: "a".repeat(64) } }));
    expect(screen.getByText(/Só o dono altera/)).toBeTruthy();
    expect(campo("Nome da empresa (obrigatório)").readOnly).toBe(true);
    expect(campo("Margem de lucro").readOnly).toBe(true);
    expect((screen.getByLabelText("Cobrança da chapa") as HTMLSelectElement).disabled).toBe(true);
    for (const n of ["Salvar identidade", "Salvar padrão", "Trocar logo", "Enviar logo", "Remover logo"]) expect(screen.queryByRole("button", { name: n })).toBeNull();
    expect(screen.getByRole("img", { name: "Logo atual da empresa" }).getAttribute("src")).toBe(`/v1/empresa/logo?v=${"a".repeat(64)}`);
  });

  it("padrão comercial: mostra a nota, salva em /config-comercial e atualiza o cache", async () => {
    const { f, sessao, avisar } = await montar(["dono"], (_u, i) => (i?.method === "PUT" ? resp(200, empresaBase({ configComercial: { ...CONFIG_PADRAO, margem: 42, parcelas: 6 } })) : resp(200, empresaBase())));
    expect(screen.getByText("Vale para projetos novos; projetos existentes não mudam.")).toBeTruthy();
    for (const g of ["Custos", "Preço", "Condições da proposta", "Chapa e serra"]) expect(screen.getByText(g)).toBeTruthy();
    await fireEvent.input(campo("Margem de lucro"), { target: { value: "42" } });
    await fireEvent.input(campo("Parcelas"), { target: { value: "6" } });
    await fireEvent.click(screen.getByRole("button", { name: "Salvar padrão" }));
    await waitFor(() => expect(avisar).toHaveBeenCalledWith("Padrão comercial salvo. Vale para projetos novos."));
    const [url, init] = puts(f)[0]!;
    expect(url).toBe("/v1/empresa/config-comercial");
    expect(JSON.parse(String(init.body))).toEqual({ ...CONFIG_PADRAO, margem: 42, parcelas: 6 });
    expect(sessao.configPadrao).toMatchObject({ margem: 42, parcelas: 6 });
  });

  it("padrão comercial inválido: erro no campo, sem envio", async () => {
    const { f } = await montar(["dono"], () => resp(200, empresaBase()));
    await fireEvent.input(campo("Parcelas"), { target: { value: "0" } });
    await fireEvent.click(screen.getByRole("button", { name: "Salvar padrão" }));
    const p = campo("Parcelas");
    expect(p.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(p.getAttribute("aria-describedby")!)!.textContent).toMatch(/mínimo é 1/);
    expect(puts(f)).toHaveLength(0);
  });

  it("logo: envia o arquivo escolhido, converte SVG em PNG, recusa o que não é imagem e remove com confirmação", async () => {
    const comLogo = empresaBase({ logo: { tipo: "image/png", bytes: 100, largura: 10, altura: 10, hash: "b".repeat(64) } });
    const { f, sessao, avisar } = await montar(["dono"], (_u, i) => (i?.method === "PUT" ? resp(200, comLogo) : i?.method === "DELETE" ? new Response(null, { status: 204 }) : resp(200, empresaBase())));
    const entrada = screen.getByTestId("empresa-logo-arquivo");
    await fireEvent.change(entrada, { target: { files: [new File(["%PDF"], "contrato.pdf", { type: "application/pdf" })] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/arquivo de imagem/));
    expect(puts(f)).toHaveLength(0);
    await fireEvent.change(entrada, { target: { files: [png(10, "marca.svg", "image/svg+xml")] } });
    await waitFor(() => expect(avisar).toHaveBeenCalledWith(expect.stringMatching(/^Logo ajustada para 1024 × 1024 px/)));
    expect((puts(f)[0]![1] as RequestInit & { headers: Record<string, string> }).headers["content-type"]).toBe("image/png");
    avisar.mockClear();
    await fireEvent.change(entrada, { target: { files: [png(500)] } });
    await waitFor(() => expect(avisar).toHaveBeenCalledWith("Logo atualizada."));
    expect(puts(f)[1]![0]).toBe("/v1/empresa/logo");
    expect(sessao.atual?.logo?.hash).toBe("b".repeat(64));
    expect(screen.queryByRole("alert")).toBeNull();

    const conf = vi.spyOn(window, "confirm").mockReturnValue(false);
    await fireEvent.click(screen.getByRole("button", { name: "Remover logo" }));
    expect(f.mock.calls.some(([, i]) => i?.method === "DELETE")).toBe(false);
    conf.mockReturnValue(true);
    await fireEvent.click(screen.getByRole("button", { name: "Remover logo" }));
    await waitFor(() => expect(sessao.atual?.logo).toBeNull());
    expect(avisar).toHaveBeenCalledWith("Logo removida.");
    conf.mockRestore();
  });

  it("413 do servidor na logo vira mensagem clara", async () => {
    await montar(["dono"], (_u, i) => (i?.method === "PUT" ? resp(413) : resp(200, empresaBase())));
    await fireEvent.change(screen.getByTestId("empresa-logo-arquivo"), { target: { files: [png(500)] } });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/256 KB/));
  });

  it("sem dados carregados: carrega ao abrir; falha mostra o erro e permite tentar de novo", async () => {
    let n = 0;
    const { sessao } = await montar(["dono"], () => (++n === 1 ? resp(500) : resp(200, empresaBase({ perfil: { ...empresaBase().perfil, nome: "Recarregada" } }))), null);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Tente de novo/));
    await fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(campo("Nome da empresa (obrigatório)").value).toBe("Recarregada"));
    expect(sessao.atual).not.toBeNull();
  });
});

describe("Orçamento: Usar o padrão da empresa", () => {
  const padrao = { ...CONFIG_PADRAO, margem: 50, prazo: 45 };
  const montar = async (papeis: string[] | null, carregada = true) => {
    const ed = await novoEditor();
    const sessao = criarEmpresaSessao(criarEmpresa((async () => resp(200, empresaBase({ configComercial: padrao }))) as unknown as typeof fetch));
    if (carregada) await sessao.carregar();
    const avisar = vi.fn();
    render(Orcamento, { editor: ed, conta: await conta(papeis), avisar, empresa: sessao });
    await vi.waitFor(() => screen.getByText("Ajustes comerciais"));
    return { ed, avisar };
  };

  it("copia o padrão com confirmação, numa operação só do editor (um Ctrl+Z desfaz)", async () => {
    const { ed, avisar } = await montar(["dono"]);
    const conf = vi.spyOn(window, "confirm").mockReturnValue(false);
    const botao = screen.getByRole("button", { name: "Usar o padrão da empresa" });
    await fireEvent.click(botao);
    expect(ed.projeto.settings.margem).toBe(CONFIG_PADRAO.margem);   // recusou: nada muda
    conf.mockReturnValue(true);
    const antes = ed.historico.log.length;
    await fireEvent.click(botao);
    expect(ed.projeto.settings).toMatchObject({ margem: 50, prazo: 45 });
    expect(ed.historico.log.length).toBe(antes + 1);
    expect(avisar).toHaveBeenCalledWith("Padrão da empresa aplicado ao projeto");
    ed.desfazer();
    expect(ed.projeto.settings).toEqual({ ...CONFIG_PADRAO, corte: "otimizada-v1" });
    conf.mockRestore();
  });

  it("projeto que já usa o padrão: só avisa, sem confirmação nem operação", async () => {
    const { ed, avisar } = await montar(["dono"]);
    ed.alterarConfig(padrao);
    const antes = ed.historico.log.length;
    const conf = vi.spyOn(window, "confirm");
    await fireEvent.click(screen.getByRole("button", { name: "Usar o padrão da empresa" }));
    expect(conf).not.toHaveBeenCalled();
    expect(ed.historico.log.length).toBe(antes);
    expect(avisar).toHaveBeenCalledWith("Este projeto já usa o padrão da empresa.");
    conf.mockRestore();
  });

  it("não aparece na demonstração nem antes de a empresa carregar", async () => {
    await montar(null);
    expect(screen.queryByRole("button", { name: "Usar o padrão da empresa" })).toBeNull();
    cleanupDom();
    await montar(["dono"], false);
    expect(screen.queryByRole("button", { name: "Usar o padrão da empresa" })).toBeNull();
  });
});
const cleanupDom = () => { document.body.innerHTML = ""; };

describe("página pública: identidade da empresa", () => {
  const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde";
  const emp = (over: Partial<EmpresaNaProposta> = {}): EmpresaNaProposta => ({ nome: "Marcenaria Silva", telefone: "(11) 99999-0000", email: "contato@silva.com.br", documento: "11222333000181", cor: "#1f4e79", logo: true, ...over });
  const visao = (empresa?: EmpresaNaProposta | null): VisaoCliente => ({
    empresa: empresa as EmpresaNaProposta,
    projeto: "Cozinha Silva", cliente: "Maria", versao: 1, status: "enviado", emitidoEmMs: Date.UTC(2026, 10, 1), validoAteMs: Date.UTC(2026, 10, 16),
    modulos: [], total: 100_000, vista: 95_000, parcela: 10_000, parcelas: 10, descontoVista: 5, prazoDias: 30, garantiaMeses: 12,
    cena: { ambiente: { w: 1, d: 1, h: 1, wallR: false, floor: "madeira" }, modulos: [], materiais: {} },
  });
  const abrir = async (v: VisaoCliente) => {
    const f = (async () => resp(200, v)) as unknown as typeof fetch;
    const { container } = render(PaginaProposta, { token: TOKEN, api: criarApiPropostaPublica(f), carregarCena: async () => ({ Cena: class { constructor() { throw new Error("sem WebGL"); } } as never }) });
    await screen.findByRole("heading", { level: 1, name: "Cozinha Silva" });
    return container.querySelector<HTMLElement>(".pp")!;
  };

  it("mostra logo da rota pública, nome, documento formatado, telefone e e-mail", async () => {
    const raiz = await abrir(visao(emp()));
    const img = raiz.querySelector("img.pp-logo")!;
    expect(img.getAttribute("src")).toBe(`/v1/publico/propostas/${TOKEN}/logo`);
    expect(img.getAttribute("alt")).toBe("");   // o nome ao lado já identifica a empresa
    const topo = within(raiz.querySelector<HTMLElement>(".pp-top")!);
    expect(topo.getByText("Marcenaria Silva")).toBeTruthy();
    const contato = within(screen.getByRole("contentinfo", { name: "Contato da empresa" }));
    expect(contato.getByText(CNPJ)).toBeTruthy();
    expect(contato.getByText("(11) 99999-0000")).toBeTruthy();
    expect(contato.getByText("contato@silva.com.br")).toBeTruthy();
  });

  it("a cor vira custom property no elemento raiz", async () => {
    const raiz = await abrir(visao(emp({ cor: "#1f4e79" })));
    expect(raiz.style.getPropertyValue("--pp-destaque")).toBe("#1f4e79");
  });

  it.each([["cor inválida", { cor: "red" }], ["tentativa de injeção", { cor: "#123456; background: url(//x)" }], ["curta", { cor: "#fff" }], ["sem cor", { cor: null }]])(
    "%s: aparência atual, sem a propriedade", async (_n, over) => {
      const raiz = await abrir(visao(emp(over as Partial<EmpresaNaProposta>)));
      expect(raiz.style.getPropertyValue("--pp-destaque")).toBe("");
      expect(raiz.getAttribute("style")).toBeNull();
    });

  it("sem logo na empresa, nenhuma imagem; sem empresa, aparência atual", async () => {
    const semLogo = await abrir(visao(emp({ logo: false })));
    expect(semLogo.querySelector("img")).toBeNull();
    cleanupDom();
    const sem = await abrir(visao(null));
    expect(sem.querySelector("img")).toBeNull();
    expect(sem.querySelector(".pp-empresa")).toBeNull();
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });

  it("logo que não carrega é escondida", async () => {
    const raiz = await abrir(visao(emp()));
    await fireEvent.error(raiz.querySelector("img.pp-logo")!);
    expect(raiz.querySelector("img")).toBeNull();
  });

  it("helpers: corDestaque, documentoNaProposta e urlLogoProposta", () => {
    expect(corDestaque({ cor: "#AbCdEf" })).toBe("#AbCdEf");
    expect(corDestaque({ cor: "#abcdeg" })).toBeNull();
    expect(corDestaque(undefined)).toBeNull();
    expect(documentoNaProposta({ documento: "52998224725" })).toBe(CPF);
    expect(documentoNaProposta({ documento: "123" })).toBeNull();
    expect(documentoNaProposta({ documento: null })).toBeNull();
    expect(urlLogoProposta(TOKEN)).toBe(`/v1/publico/propostas/${TOKEN}/logo`);
  });
});

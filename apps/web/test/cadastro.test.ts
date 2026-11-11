// F3.4c (ADR-0020 itens 9–10, SPEC-007 R18–R21): validação, corpo, tratamento de cada status e a página de cadastro.
import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import PaginaCadastro from "../src/ui/PaginaCadastro.svelte";
import {
  enviarCadastro, mensagemLimite, minutosDeEspera, montarCorpo, validarCadastro, VERSAO_ACEITE, TURNSTILE_SITE_KEY,
  type CorpoCadastro, type DadosFormulario,
} from "../src/lib/cadastro";
import { carregarTurnstile, criarWidget, URL_TURNSTILE, type OpcoesWidget, type TurnstileGlobal } from "../src/lib/turnstile";

const OK: DadosFormulario = { empresa: "Marcenaria Silva", nome: "João Silva", email: "joao@silva.com.br", aceito: true, token: "tok-123" };
const resp = (status: number, corpo: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": status === 202 ? "application/json" : "application/problem+json", ...headers } });

describe("validação do formulário (espelha o contrato)", () => {
  it("dados corretos: sem erros", () => {
    expect(validarCadastro(OK)).toEqual({});
  });

  it("tudo vazio: todos os campos obrigatórios acusam erro, na ordem da tela", () => {
    const erros = validarCadastro({ empresa: "", nome: "", email: "", aceito: false, token: null });
    expect(Object.keys(erros)).toEqual(["empresa", "nome", "email", "aceite", "turnstile"]);
    expect(erros.aceite).toBe("Para criar a conta, aceite os Termos de Uso e a Política de Privacidade.");
  });

  it("empresa e nome: 2 a 80 caracteres depois de aparar os espaços", () => {
    expect(validarCadastro({ ...OK, empresa: " a ", nome: "  " }).empresa).toMatch(/2 a 80/);
    expect(validarCadastro({ ...OK, empresa: " a ", nome: "  " }).nome).toMatch(/2 a 80/);
    expect(validarCadastro({ ...OK, empresa: "ab", nome: "ab" })).toEqual({});
    expect(validarCadastro({ ...OK, empresa: "x".repeat(80), nome: "y".repeat(80) })).toEqual({});
    expect(validarCadastro({ ...OK, empresa: "x".repeat(81) }).empresa).toBeDefined();
    expect(validarCadastro({ ...OK, nome: "y".repeat(81) }).nome).toBeDefined();
  });

  it("e-mail: formato e no máximo 120 caracteres", () => {
    for (const ruim of ["joao", "joao@", "@silva.com", "joao@silva", "jo ao@silva.com", "joao@silva..com", "a@b@c.com"]) {
      expect(validarCadastro({ ...OK, email: ruim }).email, ruim).toBe("Informe um e-mail válido, como nome@empresa.com.br.");
    }
    expect(validarCadastro({ ...OK, email: "  joao@silva.com.br  " })).toEqual({});
    const longo = `${"a".repeat(110)}@silva.com.br`;
    expect(validarCadastro({ ...OK, email: longo }).email).toMatch(/120/);
    expect(validarCadastro({ ...OK, email: "" }).email).toBe("Informe o seu e-mail.");
  });

  it("sem token do Turnstile: pede para aguardar a verificação", () => {
    expect(validarCadastro({ ...OK, token: null }).turnstile).toMatch(/verificação antirrobô/);
    expect(validarCadastro({ ...OK, token: "" }).turnstile).toBeDefined();
  });
});

describe("corpo do POST /v1/cadastro", () => {
  it("segue o contrato: campos aparados, aceite com a versão vigente, token e isca vazia", () => {
    const corpo = montarCorpo({ ...OK, empresa: "  Marcenaria Silva ", nome: " João ", email: " joao@silva.com.br " });
    expect(corpo).toEqual({
      empresa: "Marcenaria Silva", nome: "João", email: "joao@silva.com.br",
      aceite: { termos: true, privacidade: true, versao: VERSAO_ACEITE }, turnstile: "tok-123", site: "",
    });
    expect(VERSAO_ACEITE).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
    expect(Object.keys(corpo).sort()).toEqual(["aceite", "email", "empresa", "nome", "site", "turnstile"]);
  });

  it("o campo-isca preenchido por um robô segue no corpo (o servidor recusa)", () => {
    expect(montarCorpo(OK, "http://spam").site).toBe("http://spam");
  });
});

describe("enviarCadastro: um tratamento para cada status", () => {
  const corpo = montarCorpo(OK);
  const com = (r: Response | Error) => vi.fn(async () => { if (r instanceof Error) throw r; return r; }) as unknown as typeof fetch;

  it("faz POST JSON na mesma origem, sem cookies", async () => {
    const f = com(resp(202, { mensagem: "m" }));
    await enviarCadastro(corpo, f);
    const [url, init] = (f as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toBe("/v1/cadastro");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("omit");
    expect(JSON.parse(String(init.body))).toEqual(corpo);
  });

  it("202: devolve a mensagem do servidor como está", async () => {
    const m = "Se o e-mail puder ser usado, você vai receber um convite para definir a senha.";
    expect(await enviarCadastro(corpo, com(resp(202, { mensagem: m })))).toEqual({ tipo: "aceito", mensagem: m });
  });

  it("202 sem mensagem legível: usa o texto padrão do contrato", async () => {
    const r = await enviarCadastro(corpo, com(new Response("não é json", { status: 202 })));
    expect(r).toMatchObject({ tipo: "aceito", mensagem: expect.stringContaining("convite") });
  });

  it("400 CADASTRO_VERIFICACAO_FALHOU: pede para tentar de novo; outro 400 é erro genérico", async () => {
    expect(await enviarCadastro(corpo, com(resp(400, { codigo: "CADASTRO_VERIFICACAO_FALHOU", title: "x", status: 400 })))).toMatchObject({ tipo: "verificacao", mensagem: expect.stringContaining("Tente de novo") });
    expect(await enviarCadastro(corpo, com(resp(400, { codigo: "OUTRO" })))).toMatchObject({ tipo: "erro" });
    expect(await enviarCadastro(corpo, com(new Response("<html>", { status: 400 })))).toMatchObject({ tipo: "erro" });
  });

  it("403 ORIGEM_RECUSADA: orienta a abrir pelo endereço oficial", async () => {
    expect(await enviarCadastro(corpo, com(resp(403, { codigo: "ORIGEM_RECUSADA" })))).toMatchObject({ tipo: "origem", mensagem: expect.stringContaining("endereço oficial") });
  });

  it("422: mapeia os erros por campo (inclusive aceite.versao) e guarda a mensagem geral", async () => {
    const r = await enviarCadastro(corpo, com(resp(422, { codigo: "VALIDACAO", title: "Dados inválidos", erros: [
      { campo: "email", mensagem: "E-mail inválido." }, { campo: "aceite.versao", mensagem: "Versão desatualizada." }, { campo: "desconhecido", mensagem: "?" }, { campo: "nome", mensagem: "  " },
    ] })));
    expect(r).toEqual({ tipo: "invalido", campos: { email: "E-mail inválido.", aceite: "Versão desatualizada." }, mensagem: "Confira os dados informados e tente de novo." });
  });

  it("422 sem erros por campo: mostra o problema (detail ou title)", async () => {
    expect(await enviarCadastro(corpo, com(resp(422, { title: "Título", detail: "Detalhe do problema." })))).toMatchObject({ tipo: "invalido", campos: {}, mensagem: "Detalhe do problema." });
    expect(await enviarCadastro(corpo, com(resp(422, { title: "Só o título" })))).toMatchObject({ mensagem: "Só o título" });
    expect(await enviarCadastro(corpo, com(resp(422, null)))).toMatchObject({ mensagem: "Confira os dados informados e tente de novo." });
  });

  it("429: usa o Retry-After em minutos (arredonda para cima, 1 minuto no singular)", async () => {
    expect(await enviarCadastro(corpo, com(resp(429, {}, { "retry-after": "300" })))).toMatchObject({ tipo: "limite", minutos: 5, mensagem: "Muitas tentativas; tente de novo em 5 minutos." });
    expect(await enviarCadastro(corpo, com(resp(429, {}, { "retry-after": "61" })))).toMatchObject({ minutos: 2 });
    expect(await enviarCadastro(corpo, com(resp(429, {}, { "retry-after": "10" })))).toMatchObject({ minutos: 1, mensagem: "Muitas tentativas; tente de novo em 1 minuto." });
    expect(await enviarCadastro(corpo, com(resp(429)))).toMatchObject({ minutos: null, mensagem: "Muitas tentativas; tente de novo em alguns minutos." });
  });

  it("503 e outros 5xx: serviço indisponível; rede fora: mensagem de conexão; outros: erro genérico", async () => {
    expect(await enviarCadastro(corpo, com(resp(503)))).toMatchObject({ tipo: "indisponivel" });
    expect(await enviarCadastro(corpo, com(resp(500)))).toMatchObject({ tipo: "indisponivel" });
    expect(await enviarCadastro(corpo, com(new TypeError("Failed to fetch")))).toMatchObject({ tipo: "rede", mensagem: expect.stringContaining("internet") });
    expect(await enviarCadastro(corpo, com(resp(404)))).toMatchObject({ tipo: "erro" });
  });

  it("Retry-After: segundos inteiros; data HTTP ou lixo viram null", () => {
    expect(minutosDeEspera("120")).toBe(2);
    expect(minutosDeEspera("0")).toBe(1);
    expect(minutosDeEspera("Wed, 21 Oct 2026 07:28:00 GMT")).toBeNull();
    expect(minutosDeEspera(null)).toBeNull();
    expect(mensagemLimite(1)).toBe("Muitas tentativas; tente de novo em 1 minuto.");
  });
});

describe("widget Turnstile", () => {
  it("carrega o script uma única vez com render explícito; falha de rede libera nova tentativa", async () => {
    const cont = () => document.head.querySelectorAll(`script[src="${URL_TURNSTILE}"]`);
    const p1 = carregarTurnstile();
    const p2 = carregarTurnstile();
    expect(cont()).toHaveLength(1);
    const s = cont()[0] as HTMLScriptElement;
    expect(s.src).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    s.dispatchEvent(new Event("error"));
    await expect(p1).rejects.toThrow();
    await expect(p2).rejects.toThrow();
    expect(cont()).toHaveLength(0);

    const p3 = carregarTurnstile();
    expect(cont()).toHaveLength(1);
    const falso: TurnstileGlobal = { render: vi.fn(() => "w1"), reset: vi.fn(), remove: vi.fn() };
    window.turnstile = falso;
    cont()[0]!.dispatchEvent(new Event("load"));
    await expect(p3).resolves.toBe(falso);
    await expect(carregarTurnstile()).resolves.toBe(falso);   // já presente: não injeta outro
    expect(cont()).toHaveLength(1);
    delete window.turnstile;
    document.head.querySelectorAll("script").forEach((x) => x.remove());
  });

  it("renderiza com a site key pública e a ação \"cadastro\"; reiniciar zera o token e chama reset", () => {
    let opcoes!: OpcoesWidget;
    const ts: TurnstileGlobal = { render: vi.fn((_a, o) => { opcoes = o; return "w1"; }), reset: vi.fn(), remove: vi.fn() };
    const token = vi.fn();
    const erro = vi.fn();
    const w = criarWidget(ts, document.createElement("div"), { token, erro });
    expect(opcoes.sitekey).toBe(TURNSTILE_SITE_KEY);
    expect(opcoes.sitekey).toBe("0x4AAAAAAF9HIIwPhVC8wFM6");
    expect(opcoes.action).toBe("cadastro");
    expect(opcoes.language).toBe("pt-br");
    opcoes.callback("abc");
    expect(token).toHaveBeenLastCalledWith("abc");
    opcoes["expired-callback"]();
    expect(token).toHaveBeenLastCalledWith(null);
    opcoes["error-callback"]("110200");
    expect(erro).toHaveBeenCalledWith("110200");
    w.reiniciar();
    expect(ts.reset).toHaveBeenCalledWith("w1");
    w.remover();
    expect(ts.remove).toHaveBeenCalledWith("w1");
  });
});

/** Turnstile falso: o callback entrega um token assim que o widget é desenhado (como no modo gerenciado sem desafio). */
function widgetFalso(token: string | null = "tok-1") {
  const reset = vi.fn();
  let opcoes: OpcoesWidget | undefined;
  const ts: TurnstileGlobal = {
    render: (_a, o) => { opcoes = o; if (token) o.callback(token); return "w1"; },
    reset: () => { reset(); if (token) opcoes?.callback(`${token}-novo`); },
    remove: vi.fn(),
  };
  return { carregar: async () => ts, reset, remove: ts.remove, opcoes: () => opcoes! };
}

async function preencher(user: { empresa?: string; nome?: string; email?: string; aceitar?: boolean } = {}) {
  await fireEvent.input(screen.getByLabelText("Nome da marcenaria"), { target: { value: user.empresa ?? "Marcenaria Silva" } });
  await fireEvent.input(screen.getByLabelText("Seu nome"), { target: { value: user.nome ?? "João Silva" } });
  await fireEvent.input(screen.getByLabelText("E-mail"), { target: { value: user.email ?? "joao@silva.com.br" } });
  if (user.aceitar !== false) await fireEvent.click(screen.getByLabelText(/Li e aceito os/));
}

describe("página de cadastro", () => {
  it("mostra o formulário sem senha, os links legais e o botão de entrar", async () => {
    const w = widgetFalso();
    const entrar = vi.fn();
    render(PaginaCadastro, { carregarWidget: w.carregar, entrar });
    expect(screen.getByRole("heading", { level: 1, name: "Criar conta da marcenaria" })).toBeTruthy();
    expect(screen.getByText("Você vai receber um e-mail para confirmar o endereço e criar sua senha.")).toBeTruthy();
    expect(document.querySelector('input[type="password"]')).toBeNull();
    expect(screen.getAllByRole("link", { name: /Termos de Uso/ }).map((a) => a.getAttribute("href"))).toEqual(["/termos", "/termos"]);
    expect(screen.getAllByRole("link", { name: /Política de Privacidade/ }).map((a) => a.getAttribute("href"))).toEqual(["/privacidade", "/privacidade"]);
    expect(screen.getByRole("button", { name: "Criar conta" })).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    expect(entrar).toHaveBeenCalledOnce();
  });

  it("o campo-isca fica fora da tela, do teclado e dos leitores de tela", () => {
    render(PaginaCadastro, { carregarWidget: widgetFalso().carregar });
    const isca = document.getElementById("cd-site") as HTMLInputElement;
    expect(isca.name).toBe("site");
    expect(isca.tabIndex).toBe(-1);
    expect(isca.getAttribute("autocomplete")).toBe("off");
    expect(isca.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(screen.queryByRole("textbox", { name: "Não preencha este campo" })).toBeNull();   // fora da árvore de acessibilidade
  });

  it("envio vazio: mostra os erros, liga cada um ao campo por aria-describedby e foca o primeiro", async () => {
    const enviar = vi.fn();
    render(PaginaCadastro, { enviar, carregarWidget: widgetFalso(null).carregar });
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(enviar).not.toHaveBeenCalled();
    const empresa = screen.getByLabelText("Nome da marcenaria");
    expect(empresa.getAttribute("aria-invalid")).toBe("true");
    expect(empresa.getAttribute("aria-describedby")).toBe("cd-empresa-erro");
    expect(document.getElementById("cd-empresa-erro")?.textContent).toMatch(/2 a 80/);
    expect(screen.getByLabelText("E-mail").getAttribute("aria-describedby")).toBe("cd-email-dica cd-email-erro");
    expect(screen.getByLabelText(/Li e aceito os/).getAttribute("aria-describedby")).toBe("cd-aceite-erro");
    expect(document.getElementById("cd-turnstile-erro")?.textContent).toMatch(/verificação antirrobô/);
    await waitFor(() => expect(document.activeElement).toBe(empresa));
  });

  it("o foco vai para o primeiro campo com erro, não para o primeiro da tela", async () => {
    render(PaginaCadastro, { enviar: vi.fn(), carregarWidget: widgetFalso().carregar });
    await preencher({ email: "errado", aceitar: false });
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("E-mail")));
    expect(screen.getByLabelText(/Li e aceito os/).getAttribute("aria-invalid")).toBe("true");
  });

  it("depois da primeira tentativa, o erro some assim que o valor passa a valer", async () => {
    render(PaginaCadastro, { enviar: vi.fn(), carregarWidget: widgetFalso().carregar });
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(document.getElementById("cd-nome-erro")).not.toBeNull();
    await fireEvent.input(screen.getByLabelText("Seu nome"), { target: { value: "Ana" } });
    expect(document.getElementById("cd-nome-erro")).toBeNull();
    expect(screen.getByLabelText("Seu nome").getAttribute("aria-invalid")).toBeNull();
    await fireEvent.click(screen.getByLabelText(/Li e aceito os/));
    expect(document.getElementById("cd-aceite-erro")).toBeNull();
  });

  it("sem aceite não envia", async () => {
    const enviar = vi.fn();
    render(PaginaCadastro, { enviar, carregarWidget: widgetFalso().carregar });
    await preencher({ aceitar: false });
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(enviar).not.toHaveBeenCalled();
    expect(screen.getByText(/aceite os Termos de Uso/)).toBeTruthy();
  });

  it("202: envia o corpo do contrato, mostra a mensagem do servidor e o aviso de spam, e foca o título", async () => {
    const w = widgetFalso("tok-9");
    const enviar = vi.fn(async (_c: CorpoCadastro) => ({ tipo: "aceito" as const, mensagem: "Mensagem EXATA do servidor." }));
    render(PaginaCadastro, { enviar, carregarWidget: w.carregar });
    await preencher();
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Confira o seu e-mail" })).toBeTruthy());
    expect(enviar).toHaveBeenCalledWith({
      empresa: "Marcenaria Silva", nome: "João Silva", email: "joao@silva.com.br",
      aceite: { termos: true, privacidade: true, versao: VERSAO_ACEITE }, turnstile: "tok-9", site: "",
    });
    expect(screen.getByText("Mensagem EXATA do servidor.")).toBeTruthy();
    expect(screen.getByText("Verifique também a caixa de spam.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Criar conta" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Confira o seu e-mail" }));
    expect(w.remove).toHaveBeenCalled();
  });

  it("isca preenchida por um robô vai no corpo", async () => {
    const enviar = vi.fn(async () => ({ tipo: "verificacao" as const, mensagem: "x" }));
    render(PaginaCadastro, { enviar, carregarWidget: widgetFalso().carregar });
    await preencher();
    await fireEvent.input(document.getElementById("cd-site")!, { target: { value: "http://spam" } });
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await waitFor(() => expect(enviar).toHaveBeenCalled());
    expect((enviar.mock.calls[0] as unknown as [CorpoCadastro])[0].site).toBe("http://spam");
  });

  it("429: mostra o tempo de espera, mantém o que foi digitado e reinicia o widget", async () => {
    const w = widgetFalso();
    const enviar = vi.fn(async () => ({ tipo: "limite" as const, minutos: 7, mensagem: "Muitas tentativas; tente de novo em 7 minutos." }));
    render(PaginaCadastro, { enviar, carregarWidget: w.carregar });
    await preencher();
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toBe("Muitas tentativas; tente de novo em 7 minutos.");
    expect((screen.getByLabelText("E-mail") as HTMLInputElement).value).toBe("joao@silva.com.br");
    expect(w.reset).toHaveBeenCalledOnce();
    // novo envio usa o token novo
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await waitFor(() => expect(enviar).toHaveBeenCalledTimes(2));
    expect((enviar.mock.calls[1] as unknown as [CorpoCadastro])[0].turnstile).toBe("tok-1-novo");
  });

  it("400 de verificação, 403 e 503: mostram a mensagem de cada caso e reiniciam o widget", async () => {
    for (const r of [
      { tipo: "verificacao" as const, mensagem: "Não foi possível confirmar a verificação antirrobô. Tente de novo." },
      { tipo: "origem" as const, mensagem: "Abra pelo endereço oficial." },
      { tipo: "indisponivel" as const, mensagem: "O cadastro está indisponível no momento." },
    ]) {
      const w = widgetFalso();
      const { unmount } = render(PaginaCadastro, { enviar: vi.fn(async () => r), carregarWidget: w.carregar });
      await preencher();
      await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
      expect((await screen.findByRole("alert")).textContent).toBe(r.mensagem);
      expect(w.reset).toHaveBeenCalledOnce();
      unmount();
    }
  });

  it("422: mostra o erro no campo, foca esse campo e mantém a mensagem geral", async () => {
    const enviar = vi.fn(async () => ({ tipo: "invalido" as const, campos: { email: "Este e-mail não pode ser usado." }, mensagem: "Confira os dados informados e tente de novo." }));
    render(PaginaCadastro, { enviar, carregarWidget: widgetFalso().carregar });
    await preencher();
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("E-mail")));
    expect(document.getElementById("cd-email-erro")?.textContent).toBe("Este e-mail não pode ser usado.");
    expect(screen.getByRole("alert").textContent).toBe("Confira os dados informados e tente de novo.");
  });

  it("não envia duas vezes enquanto aguarda a resposta", async () => {
    let liberar!: (r: { tipo: "aceito"; mensagem: string }) => void;
    const enviar = vi.fn(() => new Promise<{ tipo: "aceito"; mensagem: string }>((res) => { liberar = res; }));
    render(PaginaCadastro, { enviar, carregarWidget: widgetFalso().carregar });
    await preencher();
    const botao = screen.getByRole("button", { name: "Criar conta" });
    await fireEvent.click(botao);
    expect((screen.getByRole("button", { name: "Enviando…" }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.submit(document.querySelector("form")!);
    expect(enviar).toHaveBeenCalledOnce();
    liberar({ tipo: "aceito", mensagem: "ok" });
    await screen.findByRole("heading", { name: "Confira o seu e-mail" });
  });

  it("widget que não carrega: avisa e permite tentar de novo", async () => {
    let tentativas = 0;
    const w = widgetFalso();
    const carregar = vi.fn(async () => { if (++tentativas === 1) throw new Error("bloqueado"); return w.carregar(); });
    render(PaginaCadastro, { enviar: vi.fn(), carregarWidget: carregar });
    expect((await screen.findByText(/Não foi possível carregar a verificação antirrobô/)).textContent).toMatch(/bloqueador/);
    await fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.queryByText(/Não foi possível carregar a verificação/)).toBeNull());
    expect(carregar).toHaveBeenCalledTimes(2);
  });

  it("erro do widget (error-callback): avisa e zera o token", async () => {
    const w = widgetFalso();
    const enviar = vi.fn();
    render(PaginaCadastro, { enviar, carregarWidget: w.carregar });
    await preencher();
    await waitFor(() => expect(w.opcoes()).toBeDefined());
    w.opcoes()["error-callback"]("300030");
    expect(await screen.findByText(/A verificação antirrobô não funcionou/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Criar conta" }));
    expect(enviar).not.toHaveBeenCalled();
  });
});

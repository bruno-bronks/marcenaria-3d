// Autocadastro de marcenaria (F3.4c, ADR-0020 itens 9–10, SPEC-007 R18–R21).
// Contrato: POST /v1/cadastro (esquadro-api.yaml 1.10.0). Mesma origem pelo BFF; sem cookie (credentials: "omit").

/** Versão dos Termos e da Política exibidos: lida de docs/legal no build (precisa ser igual a VERSAO_TERMOS do cadastro-svc). */
export const VERSAO_ACEITE: string = __VERSAO_LEGAL__;
/** Chave pública do widget Cloudflare Turnstile (a secreta fica só no servidor). */
export const TURNSTILE_SITE_KEY = "0x4AAAAAAF9HIIwPhVC8wFM6";
export const ACAO_TURNSTILE = "cadastro";

export const LIMITES = { empresa: { min: 2, max: 80 }, nome: { min: 2, max: 80 }, email: { max: 120 } } as const;

export type CampoCadastro = "empresa" | "nome" | "email" | "aceite" | "turnstile";
export type ErrosCampos = Partial<Record<CampoCadastro, string>>;
/** Ordem em que os campos aparecem na tela (o foco vai para o primeiro com erro). */
export const ORDEM_CAMPOS: readonly CampoCadastro[] = ["empresa", "nome", "email", "aceite", "turnstile"];

export interface DadosFormulario {
  empresa: string;
  nome: string;
  email: string;
  aceito: boolean;
  /** Token do Turnstile; null enquanto o widget não concluiu. */
  token: string | null;
}

export interface CorpoCadastro {
  empresa: string;
  nome: string;
  email: string;
  aceite: { termos: true; privacidade: true; versao: string };
  turnstile: string;
  /** Campo-isca: pessoas nunca o preenchem; o servidor recusa se vier com texto. */
  site: string;
}

const RE_EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export function validarCadastro(d: DadosFormulario): ErrosCampos {
  const erros: ErrosCampos = {};
  const empresa = d.empresa.trim();
  if (empresa.length < LIMITES.empresa.min || empresa.length > LIMITES.empresa.max) erros.empresa = `Informe o nome da marcenaria, com ${LIMITES.empresa.min} a ${LIMITES.empresa.max} caracteres.`;
  const nome = d.nome.trim();
  if (nome.length < LIMITES.nome.min || nome.length > LIMITES.nome.max) erros.nome = `Informe o seu nome, com ${LIMITES.nome.min} a ${LIMITES.nome.max} caracteres.`;
  const email = d.email.trim();
  if (!email) erros.email = "Informe o seu e-mail.";
  else if (email.length > LIMITES.email.max) erros.email = `O e-mail pode ter no máximo ${LIMITES.email.max} caracteres.`;
  else if (!RE_EMAIL.test(email)) erros.email = "Informe um e-mail válido, como nome@empresa.com.br.";
  if (!d.aceito) erros.aceite = "Para criar a conta, aceite os Termos de Uso e a Política de Privacidade.";
  if (!d.token) erros.turnstile = "Aguarde a verificação antirrobô terminar e tente de novo.";
  return erros;
}

/** Corpo do POST. Só chame com dados já validados (token presente e aceite marcado). */
export function montarCorpo(d: DadosFormulario, site = ""): CorpoCadastro {
  return {
    empresa: d.empresa.trim(),
    nome: d.nome.trim(),
    email: d.email.trim(),
    aceite: { termos: true, privacidade: true, versao: VERSAO_ACEITE },
    turnstile: d.token ?? "",
    site,
  };
}

export type ResultadoCadastro =
  | { tipo: "aceito"; mensagem: string }
  | { tipo: "verificacao"; mensagem: string }
  | { tipo: "origem"; mensagem: string }
  | { tipo: "invalido"; mensagem: string; campos: ErrosCampos }
  | { tipo: "limite"; mensagem: string; minutos: number | null }
  | { tipo: "indisponivel"; mensagem: string }
  | { tipo: "rede"; mensagem: string }
  | { tipo: "erro"; mensagem: string };

export const MENSAGENS = {
  aceitoPadrao: "Se o e-mail puder ser usado, você vai receber um convite para definir a senha.",
  verificacao: "Não foi possível confirmar a verificação antirrobô. Tente de novo.",
  origem: "Não foi possível enviar o cadastro a partir deste endereço. Abra o Esquadro pelo endereço oficial e tente de novo.",
  invalido: "Confira os dados informados e tente de novo.",
  indisponivel: "O cadastro está indisponível no momento. Tente de novo em alguns minutos.",
  rede: "Não foi possível conectar. Verifique sua internet e tente de novo.",
  erro: "Não foi possível concluir o cadastro. Tente de novo em alguns minutos.",
} as const;

export function mensagemLimite(minutos: number | null): string {
  if (minutos === null) return "Muitas tentativas; tente de novo em alguns minutos.";
  return `Muitas tentativas; tente de novo em ${minutos} ${minutos === 1 ? "minuto" : "minutos"}.`;
}

/** Retry-After em segundos (inteiro) → minutos, arredondando para cima (mínimo 1). Data HTTP ou lixo → null. */
export function minutosDeEspera(retryAfter: string | null): number | null {
  if (retryAfter === null || !/^\s*\d+\s*$/.test(retryAfter)) return null;
  return Math.max(1, Math.ceil(Number(retryAfter) / 60));
}

const CAMPOS_API: Record<string, CampoCadastro> = { empresa: "empresa", nome: "nome", email: "email", aceite: "aceite", turnstile: "turnstile" };

interface ProblemaLido { codigo?: string; title?: string; detail?: string; erros?: { campo?: unknown; mensagem?: unknown }[] }

const lerProblema = (r: Response): Promise<ProblemaLido> =>
  r.json().then((j: unknown) => (j && typeof j === "object" ? (j as ProblemaLido) : {}), () => ({}));

export async function enviarCadastro(corpo: CorpoCadastro, f: typeof fetch = (...a) => fetch(...a)): Promise<ResultadoCadastro> {
  let r: Response;
  try {
    r = await f("/v1/cadastro", {
      method: "POST",
      credentials: "omit",
      headers: { accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(corpo),
    });
  } catch {
    return { tipo: "rede", mensagem: MENSAGENS.rede };
  }

  if (r.status === 202) {
    // A resposta é sempre a mesma, com e-mail novo ou já usado (R20): mostrada como veio.
    const j = await r.json().then((x: unknown) => x as { mensagem?: unknown } | null, () => null);
    const mensagem = typeof j?.mensagem === "string" && j.mensagem.trim() ? j.mensagem : MENSAGENS.aceitoPadrao;
    return { tipo: "aceito", mensagem };
  }
  if (r.status === 429) {
    const minutos = minutosDeEspera(r.headers.get("retry-after"));
    return { tipo: "limite", minutos, mensagem: mensagemLimite(minutos) };
  }
  if (r.status === 403) return { tipo: "origem", mensagem: MENSAGENS.origem };
  if (r.status >= 500) return { tipo: "indisponivel", mensagem: MENSAGENS.indisponivel };

  const p = await lerProblema(r);
  if (r.status === 400) {
    return p.codigo === "CADASTRO_VERIFICACAO_FALHOU" ? { tipo: "verificacao", mensagem: MENSAGENS.verificacao } : { tipo: "erro", mensagem: MENSAGENS.erro };
  }
  if (r.status === 422) {
    const campos: ErrosCampos = {};
    for (const e of p.erros ?? []) {
      const campo = typeof e.campo === "string" ? CAMPOS_API[e.campo.split(".")[0]!] : undefined;
      if (campo && typeof e.mensagem === "string" && e.mensagem.trim() && !campos[campo]) campos[campo] = e.mensagem.trim();
    }
    const geral = (typeof p.detail === "string" && p.detail.trim()) || (typeof p.title === "string" && p.title.trim()) || MENSAGENS.invalido;
    return { tipo: "invalido", campos, mensagem: Object.keys(campos).length ? MENSAGENS.invalido : geral };
  }
  return { tipo: "erro", mensagem: MENSAGENS.erro };
}

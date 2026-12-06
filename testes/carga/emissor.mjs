#!/usr/bin/env node
// Emissor OIDC de teste para o ensaio de carga (F6.1; F6-plano A2). NUNCA usar fora do ensaio.
//
// Faz o papel do Zitadel no ensaio: gera um par RSA (RS256, como o @esquadro/identidade exige) só em memória, serve
// a descoberta OIDC e o JWKS por HTTPS em https://localhost (porta 443 — o projeto-svc só aceita issuer
// "https://<domínio>" sem porta) e grava, na pasta de saída:
//   - tokens.json   tokens de 150 empresas × 4 papéis (validade de 2 h) e o cookie de sessão do BFF de cada um;
//   - tls.crt       certificado autoassinado do emissor (os serviços confiam nele por NODE_EXTRA_CA_CERTS);
//   - sessao.chave  chave AES-256 da sessão do BFF (SESSION_KEY), nascida aqui e só para este ensaio.
// A chave de assinatura nunca vai para o disco; a chave privada do TLS é apagada assim que o servidor a carrega.
// Ao receber SIGTERM/SIGINT o processo termina e a chave de assinatura morre com ele.
//
// Uso: node testes/carga/emissor.mjs   (variáveis: CARGA_DIR, EMPRESAS, VALIDADE_S, AUDIENCIA, PORTA_EMISSOR)
import { createCipheriv, createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = fileURLToPath(new URL(".", import.meta.url));
const DIR = resolve(process.env.CARGA_DIR ?? join(AQUI, ".saida"));
const EMPRESAS = inteiro("EMPRESAS", 150, 1, 1000);
const VALIDADE_S = inteiro("VALIDADE_S", 2 * 3600, 300, 6 * 3600);
const PORTA = inteiro("PORTA_EMISSOR", 443, 1, 65535);
// Id do projeto Esquadro no "IdP" (vai no aud e no nome da claim de papéis). O BFF exige que seja numérico.
const AUDIENCIA = process.env.AUDIENCIA ?? "100000000000000001";
if (!/^\d{1,32}$/.test(AUDIENCIA)) falhar("AUDIENCIA precisa ser numérica (como o id de projeto do Zitadel)");
const ISSUER = PORTA === 443 ? "https://localhost" : `https://localhost:${PORTA}`;
const PAPEIS = ["dono", "projetista", "producao", "leitura"];
const COOKIE_SESSAO = "__Host-esq-sessao";   // services/bff/src/sessao.ts
const CLAIM_ORG = "urn:zitadel:iam:user:resourceowner:id";

function inteiro(nome, padrao, min, max) {
  const v = process.env[nome] === undefined || process.env[nome] === "" ? padrao : Number(process.env[nome]);
  if (!Number.isInteger(v) || v < min || v > max) falhar(`${nome} precisa ser um inteiro entre ${min} e ${max}`);
  return v;
}
function falhar(msg) { console.error(`emissor: ${msg}`); process.exit(1); }

/** Id de organização no formato do Zitadel (só dígitos, 18 casas), determinístico por índice. */
const organizacaoDaEmpresa = (i) => String(900000000000000000n + BigInt(i + 1));

const b64url = (x) => Buffer.from(x).toString("base64url");

/** Cookie de sessão do BFF: mesmo envelope de services/bff/src/sessao.ts (AES-256-GCM, nome do cookie como AAD). */
function selarSessao(chave, sessao, validadeS, agoraMs) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", chave, iv, { authTagLength: 16 });
  c.setAAD(Buffer.from(COOKIE_SESSAO));
  const envelope = { v: sessao, ate: Math.floor(agoraMs / 1000) + validadeS };
  const cifrado = Buffer.concat([c.update(JSON.stringify(envelope), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), cifrado]).toString("base64url");
}

/** Certificado autoassinado para localhost (o Node não gera X.509: usa o openssl do sistema). */
function gerarTls(dir) {
  const cnf = join(dir, "tls.cnf"), chave = join(dir, "tls.key"), crt = join(dir, "tls.crt");
  writeFileSync(cnf, [
    "[req]", "distinguished_name=dn", "x509_extensions=ext", "prompt=no",
    "[dn]", "CN=localhost",
    "[ext]", "basicConstraints=critical,CA:TRUE", "keyUsage=critical,digitalSignature,keyCertSign",
    "extendedKeyUsage=serverAuth", "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1", "",
  ].join("\n"));
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
      "-days", "1", "-config", cnf, "-keyout", chave, "-out", crt], { stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    falhar(`openssl falhou ao gerar o certificado: ${e.stderr?.toString() ?? e.message}`);
  }
  const tls = { key: readFileSync(chave), cert: readFileSync(crt) };
  rmSync(chave, { force: true });
  rmSync(cnf, { force: true });
  return tls;
}

mkdirSync(DIR, { recursive: true });
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = `carga-${randomUUID()}`;
const jwk = { ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" };
const chaveSessao = randomBytes(32);

function assinarJwt(claims) {
  const cabecalho = b64url(JSON.stringify({ alg: "RS256", kid: KID, typ: "JWT" }));
  const corpo = b64url(JSON.stringify(claims));
  const assinatura = sign("sha256", Buffer.from(`${cabecalho}.${corpo}`), privateKey).toString("base64url");
  return `${cabecalho}.${corpo}.${assinatura}`;
}

const agoraMs = Date.now();
const agoraS = Math.floor(agoraMs / 1000);
const exp = agoraS + VALIDADE_S;
const empresas = [];
for (let i = 0; i < EMPRESAS; i++) {
  const organizacao = organizacaoDaEmpresa(i);
  const papeis = {};
  for (const papel of PAPEIS) {
    // sub estável por empresa e papel (vai para a autoria das revisões); sem e-mail nem nome reais.
    const sub = `carga-${createHash("sha256").update(`${organizacao}:${papel}`).digest("hex").slice(0, 16)}`;
    const token = assinarJwt({
      iss: ISSUER, sub, aud: [AUDIENCIA, "carga-cliente"], iat: agoraS, nbf: agoraS, exp, jti: randomUUID(),
      [CLAIM_ORG]: organizacao,
      // Formato do Zitadel: { "<papel>": { "<orgId>": "<domínio>" } }.
      [`urn:zitadel:iam:org:project:${AUDIENCIA}:roles`]: { [papel]: { [organizacao]: `empresa-${i + 1}.carga.invalid` } },
    });
    const sessao = { at: token, exp, usuario: { sub, nome: `Carga ${i + 1} (${papel})` }, criada: agoraS };
    papeis[papel] = { token, cookie: `${COOKIE_SESSAO}=${selarSessao(chaveSessao, sessao, VALIDADE_S, agoraMs)}` };
  }
  empresas.push({ indice: i, organizacao, papeis });
}

const tls = gerarTls(DIR);
writeFileSync(join(DIR, "tokens.json"), JSON.stringify({
  geradoEm: new Date(agoraMs).toISOString(), expiraEm: new Date(exp * 1000).toISOString(),
  issuer: ISSUER, audiencia: AUDIENCIA, papeis: PAPEIS, empresas,
}));
writeFileSync(join(DIR, "sessao.chave"), `${chaveSessao.toString("base64url")}\n`);
for (const f of ["tokens.json", "sessao.chave"]) { try { chmodSync(join(DIR, f), 0o600); } catch { /* Windows */ } }

const descoberta = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/oauth/v2/authorize`, token_endpoint: `${ISSUER}/oauth/v2/token`,
  userinfo_endpoint: `${ISSUER}/oidc/v1/userinfo`, jwks_uri: `${ISSUER}/oauth/v2/keys`,
  id_token_signing_alg_values_supported: ["RS256"],
};
let pedidosJwks = 0;
const servidor = createServer(tls, (req, res) => {
  const json = (status, corpo) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(corpo)); };
  const caminho = (req.url ?? "/").split("?")[0];
  if (req.method === "GET" && caminho === "/.well-known/openid-configuration") return json(200, descoberta);
  if (req.method === "GET" && caminho === "/oauth/v2/keys") { pedidosJwks++; return json(200, { keys: [jwk] }); }
  // Login interativo, troca de código e refresh não existem no ensaio: as sessões já nascem prontas.
  return json(404, { error: "not_found", error_description: "emissor de carga: só descoberta e JWKS" });
});
servidor.listen({ port: PORTA, host: "::", ipv6Only: false }, () => {
  console.log(JSON.stringify({ msg: "emissor de carga pronto", issuer: ISSUER, audiencia: AUDIENCIA, empresas: EMPRESAS, papeis: PAPEIS.length, expiraEm: new Date(exp * 1000).toISOString(), dir: DIR }));
});
servidor.on("error", (e) => falhar(`não consegui escutar na porta ${PORTA}: ${e.message}`));
const encerrar = (sinal) => {
  console.log(JSON.stringify({ msg: "emissor encerrado", sinal, pedidosJwks }));
  servidor.close();
  process.exit(0);
};
process.on("SIGTERM", () => encerrar("SIGTERM"));
process.on("SIGINT", () => encerrar("SIGINT"));

import { criarApp } from "./app";
import { lerConfig } from "./config";
import { criarClienteZitadel } from "./adapters/out/zitadel";
import { criarVerificadorTurnstile } from "./adapters/out/turnstile";
import { criarSagaCadastro } from "./application/cadastro";
import { limitesDoCadastro } from "./application/limites";
import { criarTravaPorChave } from "./application/trava";
import { criarEquipe } from "./application/equipe";
import { limitesDosConvites } from "./application/limites";
import { autenticadorOidc } from "@esquadro/identidade";
import { criarLeitorDeLimite, ProjetoSvcIndisponivel } from "./adapters/out/projeto-svc";
import { criarRemocaoDeOrganizacao } from "./application/remocao-conta";
import { criarAvisos } from "./application/avisos";
import { criarEnviadorBrevo } from "./adapters/out/brevo";

const config = lerConfig(process.env);
const c = config.cadastro;
const zitadel = c ? criarClienteZitadel({ url: c.zitadelUrl, chave: c.chave }) : null;
const trava = criarTravaPorChave();
const app = criarApp({
  config,
  saga: c && zitadel ? criarSagaCadastro({ zitadel, projetoId: c.projetoId, orgDonaId: c.orgDonaId, trava }) : null,
  turnstile: c ? criarVerificadorTurnstile({ secret: c.turnstileSecret, hostname: c.turnstileHostname }) : null,
  limites: limitesDoCadastro(Date.now),
  // Equipe (F3.4d): o token do usuário é validado como nos outros serviços (emissor = Zitadel, audiência = projeto).
  equipe: c && zitadel ? criarEquipe({
    zitadel, projetoId: c.projetoId, orgDonaId: c.orgDonaId, trava, limites: limitesDosConvites(Date.now),
    // Sem PROJETO_SVC_URL, convites falham fechados (503): sem saber o limite do plano, a equipe não cresce.
    limiteUsuarios: config.projetoSvcUrl ? criarLeitorDeLimite({ url: config.projetoSvcUrl }) : async () => { throw new ProjetoSvcIndisponivel(0); },
  }) : null,
  autenticar: c ? autenticadorOidc({ issuer: c.zitadelUrl, audiencia: c.projetoId }) : null,
  // F8.2: remoção da organização de conta de teste excluída, pela rota interna (só com o Secret cadastro-interno).
  remocao: c && zitadel ? criarRemocaoDeOrganizacao({ zitadel, orgDonaId: c.orgDonaId }) : null,
  // F8.4 (R11b): e-mail aos donos antes da exclusão, só com a chave do Brevo (Secret cadastro-brevo).
  avisos: c && zitadel && config.brevoChave ? criarAvisos({
    zitadel, projetoId: c.projetoId, orgDonaId: c.orgDonaId, urlApp: config.urlApp,
    enviar: criarEnviadorBrevo({ chave: config.brevoChave, remetente: config.remetente }),
  }) : null,
  pronto: async () => { await zitadel?.token(); return zitadel !== null; },
});

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  app.log.info({ sinal }, "encerrando: drenando conexões");
  setTimeout(() => process.exit(1), 20_000).unref();
  await app.close();               // espera as requisições em curso (e, com elas, as sagas)
  await Promise.allSettled(trava.pendentes());
  process.exit(0);
}
process.on("SIGTERM", () => void encerrar("SIGTERM"));
process.on("SIGINT", () => void encerrar("SIGINT"));

try {
  await app.listen({ port: config.porta, host: config.host });
  if (config.cadastro) app.log.info({ zitadel: config.cadastro.zitadelUrl, avisosPorEmail: config.brevoChave !== null }, "cadastro-svc pronto");
  else app.log.error({ faltando: config.faltando }, "cadastro-svc SEM configuração: /readyz falha e /v1/cadastro responde 503");
} catch (e) {
  app.log.fatal({ err: e }, "falha ao iniciar");
  process.exit(1);
}

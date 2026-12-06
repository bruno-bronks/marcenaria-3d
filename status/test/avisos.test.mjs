import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirAvisos, tituloQueda } from "../avisos.mjs";

function diario(estados) {
  return {
    componentes: [{ id: "site", nome: "Site" }, { id: "api", nome: "API" }],
    atual: { em: "2026-12-06T21:10:00Z", componentes: estados },
  };
}
const ok = { ok: true, falhasSeguidas: 0 };

test("abre issue só a partir de 2 verificações seguidas fora", () => {
  const uma = decidirAvisos({ diario: diario({ site: ok, api: { ok: false, falhasSeguidas: 1, desde: "2026-12-06T21:10:00Z", motivo: "HTTP 502 na API" } }), abertas: [] });
  assert.deepEqual(uma, { abrir: [], fechar: [] });
  const duas = decidirAvisos({
    diario: diario({ site: ok, api: { ok: false, falhasSeguidas: 2, desde: "2026-12-06T21:05:00Z", motivo: "HTTP 502 na API" } }),
    abertas: [{ number: 7, title: "Outro assunto" }],
    execucao: "https://github.com/exemplo/repo/actions/runs/1",
  });
  assert.equal(duas.abrir.length, 1);
  assert.equal(duas.abrir[0].titulo, "Fora do ar: API");
  assert.match(duas.abrir[0].corpo, /Fora desde: 06\/12\/2026 18:05 \(horário de Brasília\)/);
  assert.match(duas.abrir[0].corpo, /Motivo: HTTP 502 na API/);
  assert.match(duas.abrir[0].corpo, /actions\/runs\/1/);
});

test("não duplica: com a issue aberta, continua fora sem abrir outra", () => {
  const r = decidirAvisos({
    diario: diario({ site: ok, api: { ok: false, falhasSeguidas: 5, desde: "2026-12-06T20:50:00Z" } }),
    abertas: [{ number: 12, title: tituloQueda("API") }],
  });
  assert.deepEqual(r, { abrir: [], fechar: [] });
});

test("fecha com comentário quando volta, com o período fora", () => {
  const r = decidirAvisos({
    diario: diario({ site: ok, api: { ok: true, falhasSeguidas: 0, ultimaFalha: { inicio: "2026-12-06T19:55:00Z", fim: "2026-12-06T21:10:00Z" } } }),
    abertas: [{ number: 12, title: "Fora do ar: API" }],
  });
  assert.equal(r.fechar.length, 1);
  assert.equal(r.fechar[0].numero, 12);
  assert.equal(r.fechar[0].comentario, "Voltou ao ar: a verificação de 06/12/2026 18:10 (horário de Brasília) passou. Ficou fora desde 06/12/2026 16:55 — cerca de 1 h 15 min.");
});

test("no ar e sem issue: nada a fazer; componente sem estado é ignorado", () => {
  assert.deepEqual(decidirAvisos({ diario: diario({ site: ok }), abertas: [] }), { abrir: [], fechar: [] });
});

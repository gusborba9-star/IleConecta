// O V1 para no PRIMEIRO problema, não cria mais nada, apaga só o que criou e sempre presta contas dos objetos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const roda = (falha) => { const r = spawnSync(process.execPath, ["scripts/stripe/validar_cobranca_automatica_teste.mjs", "--selftest"], { env: { PATH: process.env.PATH, ...(falha ? { AUTOTESTE_FALHA: falha } : {}) }, encoding: "utf8", timeout: 60000 }); return { status: r.status, out: r.stdout + r.stderr }; };
const cen = (o) => [...o.matchAll(/== ([A-G])\)/g)].map((m) => m[1]).join(""), num = (o, t) => Number(o.match(new RegExp(`${t} \\((\\d+)\\)`))[1]);

test("tudo certo: 20/20, 6 clientes criados e excluídos, 6 pagamentos listados por id, tudo marcado como autoteste", () => {
  const r = roda(); assert.equal(r.status, 0, r.out); assert.equal(cen(r.out), "ABCDEFG"); assert.equal((r.out.match(/PASS /g) ?? []).length, 20);
  assert.match(r.out, /20\/20/); assert.match(r.out, /RESULTADO: APROVADO/);
  assert.equal(num(r.out, "Clientes criados"), 6); assert.equal(num(r.out, "Clientes com exclusão confirmada"), 6); assert.equal(num(r.out, "Clientes que PERMANECEM"), 0);
  assert.equal(num(r.out, "PaymentIntents que permanecem"), 6); assert.equal(new Set(r.out.match(/pi_\d+/g)).size, 6);
  assert.ok(r.out.split("\n").filter((l) => /PASS|RESULTADO|Clientes/.test(l)).every((l) => l.includes("[AUTOTESTE]")));
});
test("erro de API no 1º pagamento: para no cenário A, limpa o cliente dele e presta contas", () => {
  const r = roda("POST /v1/payment_intents@1=400"); assert.equal(r.status, 1); assert.equal(cen(r.out), "A"); assert.match(r.out, /INTERROMPIDO no primeiro problema: erro de API: POST \/v1\/payment_intents 400 api_error injetado/);
  assert.equal(num(r.out, "Clientes criados"), 1); assert.equal(num(r.out, "Clientes que PERMANECEM"), 0); assert.equal(num(r.out, "PaymentIntents que permanecem"), 0); assert.match(r.out, /RESULTADO: REPROVADO/);
});
test("erro de API no meio, mesmo que o código de cobrança o tolere: nenhum cenário seguinte", () => {
  for (const [f, ate] of [["POST /v1/payment_intents@3=500", "ABC"], ["GET /v1/payment_intents/search@1=500", "AB"], ["POST /v1/customers@2=429", "AB"], ["GET /v1/webhook_endpoints@3=403", "AB"]]) { const r = roda(f); assert.notEqual(r.status, 0, f); assert.equal(cen(r.out), ate, `${f}\n${r.out}`); assert.doesNotMatch(r.out, /RESULTADO: APROVADO/); assert.match(r.out, /== Objetos desta execução/); }
});
test("cliente que não pôde ser excluído reprova o resultado e aparece como permanecente", () => {
  const r = roda("DELETE /v1/customers/ID@2=500"); assert.equal(r.status, 1, r.out); assert.equal(num(r.out, "Clientes com exclusão confirmada"), 5); assert.equal(num(r.out, "Clientes que PERMANECEM"), 1); assert.match(r.out, /RESULTADO: REPROVADO/); assert.doesNotMatch(r.out, /RESULTADO: APROVADO/);
});

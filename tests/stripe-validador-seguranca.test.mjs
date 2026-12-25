// Segurança do validador da cobrança automática no Stripe TESTE (sem rede: fetch substituído por pré-carga).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = "scripts/stripe/validar_cobranca_automatica_teste.mjs";
function run({ key, mode = "test", args = [] }) {
  const dir = mkdtempSync(join(tmpdir(), "stp-")); const logf = join(dir, "calls.jsonl"); writeFileSync(logf, "");
  const r = spawnSync(process.execPath, ["--import", "./tests/helpers/stripe_fetch_preload.mjs", SCRIPT, ...args], { env: { PATH: process.env.PATH, STRIPE_TEST_SECRET: key, STRIPE_FAKE_MODE: mode, STRIPE_FAKE_LOG: logf }, encoding: "utf8", timeout: 60000 });
  const calls = existsSync(logf) ? readFileSync(logf, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { ...r, calls, out: `${r.stdout}${r.stderr}` };
}
const KEY = "sk_test_ABCDEF1234567890";

test("recusa chave de produção, restrita ou vazia, sem nenhuma chamada de rede", () => {
  for (const key of ["sk_live_ABCDEF1234567890", "rk_test_ABCDEF1234567890", "rk_live_ABCDEF1234567890", "", "sk_test_", "pk_test_ABCDEF1234567890"]) {
    const r = run({ key }); assert.equal(r.status, 2, key); assert.equal(r.calls.length, 0, key);
    assert.ok(!r.out.includes("ABCDEF1234567890"), "não ecoa a chave");
  }
});
test("conta em modo produção: aborta (3) ANTES de qualquer escrita", () => {
  const r = run({ key: KEY, mode: "live" }); assert.equal(r.status, 3);
  assert.deepEqual(r.calls.map((c) => c.method), ["GET"]);
});
test("conta sem livemode explícito não é aceita como teste", () => {
  const r = run({ key: KEY, mode: "unknown" }); assert.equal(r.status, 3); assert.ok(r.calls.every((c) => c.method === "GET"));
});
test("o segredo é mascarado mesmo quando vaza numa mensagem de erro", () => {
  const r = run({ key: KEY, mode: "leak" }); assert.equal(r.status, 1);
  assert.ok(!r.out.includes(KEY) && !r.out.includes("ABCDEF1234567890"), r.out); assert.ok(r.out.includes("***"));
});
test("conta cujo webhook ouviria o teste: aborta (4) sem criar nada, com ou sem --conferir", () => {
  for (const mode of ["ouve", "tudo", "sem-permissao", "muitos"]) for (const args of [[], ["--conferir"]]) {
    const r = run({ key: KEY, mode, args }); assert.notEqual(r.status, 0, mode); if (mode !== "sem-permissao") assert.equal(r.status, 4, mode);
    assert.ok(r.calls.length >= 2 && r.calls.every((c) => c.method === "GET"), mode);
  }
});
test("--conferir em conta isolada: aprova só com leituras", () => {
  for (const mode of ["livre", "desligado", "test"]) { const r = run({ key: KEY, mode, args: ["--conferir"] }); assert.equal(r.status, 0, r.out); assert.deepEqual(r.calls.map((c) => [c.method, c.path]), [["GET", "/v1/balance"], ["GET", "/v1/webhook_endpoints"]]); }
});
test("--cleanup só apaga objeto com a marca do script e só fala com api.stripe.com", () => {
  const r = run({ key: KEY, args: ["--cleanup"] }); assert.equal(r.status, 0, r.out);
  const del = r.calls.filter((c) => c.method === "DELETE").map((c) => c.path);
  assert.deepEqual(del, ["/v1/customers/cus_ok"]);
  assert.ok(r.calls.every((c) => c.host === "api.stripe.com"));
  assert.ok(r.calls.every((c) => c.auth === `Bearer ${KEY}`));
});
test("workflow: só manual, sem permissões, só na main, segredo só no passo que o usa", () => {
  const y = readFileSync(".github/workflows/stripe-teste-idempotencia.yml", "utf8");
  assert.match(y, /^on:\s*\n\s+workflow_dispatch:/m);
  assert.ok(!/pull_request|push:|schedule:|workflow_run|issue_comment/.test(y));
  assert.match(y, /^permissions: \{\}/m);
  assert.match(y, /github\.ref == 'refs\/heads\/main'/);
  assert.equal((y.match(/secrets\.STRIPE_TEST_SECRET/g) ?? []).length, 1);
  assert.match(y, /environment: stripe-teste/);
  assert.match(y, /persist-credentials: false/);
});

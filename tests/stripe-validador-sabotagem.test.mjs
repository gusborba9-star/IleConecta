// O V1 só vale se reprovar quando a cobrança automática está quebrada. Cada sabotagem é aplicada numa CÓPIA do código, nunca no repositório.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const PB = "supabase/functions/platform-billing";
function roda(arquivo, de, para) {
  const d = mkdtempSync(join(tmpdir(), "sab-"));
  try {
    writeFileSync(join(d, "package.json"), '{"type":"module"}'); cpSync("scripts/stripe", join(d, "scripts/stripe"), { recursive: true }); cpSync(PB, join(d, PB), { recursive: true });
    if (arquivo) { const p = join(d, PB, arquivo), t = readFileSync(p, "utf8"); assert.equal(t.split(de).length, 2, `sabotagem sem alvo único em ${arquivo}: ${de}`); writeFileSync(p, t.replace(de, () => para)); }
    const r = spawnSync(process.execPath, ["scripts/stripe/validar_cobranca_automatica_teste.mjs", "--selftest"], { cwd: d, env: { PATH: process.env.PATH }, encoding: "utf8", timeout: 60000 });
    return { status: r.status, out: r.stdout + r.stderr };
  } finally { rmSync(d, { recursive: true, force: true }); }
}
test("sem sabotagem, a cópia aprova", () => { const r = roda(); assert.equal(r.status, 0, r.out); assert.match(r.out, /RESULTADO: APROVADO/); });
const S = [
  ["retomada não procura a cobrança anterior: cobraria duas vezes", "core.js", "const prior = resumed && ", "const prior = false && ", /FAIL B4 .*PaymentIntents=2/],
  ["falha passageira na baixa vira resultado final", "core.js", 'if (now && (now.status === "aberta" || now.status === "vencida")) {', "if (false) {", /FAIL B1/],
  ["trava da tentativa ignorada", "core.js", "if ((await store.autoBegin(d.charge_id, d.attempt, nowIso)) !== true) continue;", "", /FAIL A2/],
  ["resultado não registrado", "core.js", "await store.autoResult(charge.id, d.attempt, r.outcome, r.ref ?? null, r.code ?? null);", "", /FAIL A2/],
  ["cobrança sem chave de idempotência", "stripeAdapter.js", ", idem: `${idempotencyKey}:${fingerprint(formBody(form))}`", ", idem: undefined", /FAIL F2 .*PaymentIntents=2/],
  ["pagamento que exige autenticação não é cancelado", "stripeAdapter.js", "if (r.cancel) await", "if (false) await", /FAIL D2/],
  ["pagamento cancelado mal lido na retomada", "stripeAdapter.js", 'if (pi.status === "canceled") return', "if (false) return", /INTERROMPIDO/],
];
for (const [nome, arq, de, para, sinal] of S) test(`sabotagem reprovada: ${nome}`, () => { const r = roda(arq, de, para); assert.equal(r.status, 1, r.out); assert.match(r.out, sinal); assert.match(r.out, /RESULTADO: REPROVADO/); });

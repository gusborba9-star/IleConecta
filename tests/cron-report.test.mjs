// Relatório de conclusão das rotinas: o que a função devolve ao banco (cron_run_finish) e a garantia de que as 6 funções chamadas por rotina o fazem.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runIdOf, summarize, outcomeOf, reportRun } from "../supabase/functions/payments/cronReport.js";

const F = (p) => readFileSync(new URL(`../supabase/functions/${p}`, import.meta.url), "utf8");
const FUNCS = ["payments", "platform-billing", "purge-files", "support-admin", "account-recovery", "video"];
const RUN = "4b1f6f0e-0b51-4cc5-9a7e-0123456789ab";

test("runIdOf aceita só UUID no corpo", () => {
  assert.equal(runIdOf({ run_id: RUN }), RUN);
  for (const b of [null, undefined, "x", {}, { run_id: "123" }, { run_id: 5 }, { run_id: RUN + "x" }, { run_id: { a: 1 } }]) assert.equal(runIdOf(b), null);
});
test("summarize: soma só números, erros em lista contam, lixo é ignorado", () => {
  assert.deepEqual(summarize({ refunded: 3, failed: 1, fees: 2 }), { processed: 5, failed: 1, skipped: 0 });
  assert.deepEqual(summarize({ checked: 4, settled: 2, errors: ["a", "b"], auto: { x: 1 } }), { processed: 6, failed: 2, skipped: 0 });
  assert.deepEqual(summarize({ skipped: 2, ms: 900 }), { processed: 0, failed: 0, skipped: 2 });
  for (const bad of [null, undefined, "x", 5, [], { failed: -1, a: "7", b: NaN, c: Infinity }]) assert.deepEqual(summarize(bad), { processed: 0, failed: 0, skipped: 0 });
});
test("outcomeOf: falha total = falhou; falha parcial segue ok (o banco marca parcial); exceção = falhou", () => {
  assert.equal(outcomeOf({ processed: 0, failed: 2 }), "falhou"); assert.equal(outcomeOf({ processed: 3, failed: 1 }), "ok"); assert.equal(outcomeOf({ processed: 0, failed: 0 }), "ok"); assert.equal(outcomeOf({ processed: 9, failed: 0 }, true), "falhou");
});
test("reportRun: sem run_id não faz nada; com run_id chama cron_run_finish; falha do banco nunca lança", async () => {
  const calls = []; const admin = { rpc: async (n, a) => { calls.push([n, a]); return { error: null }; } };
  assert.equal(await reportRun(admin, null, { a: 1 }), false); assert.equal(calls.length, 0);
  assert.equal(await reportRun(admin, RUN, { refunded: 2, failed: 1 }), true);
  assert.deepEqual(calls[0], ["cron_run_finish", { p_run: RUN, p_outcome: "ok", p_processed: 2, p_failed: 1, p_skipped: 0, p_detail: {} }]);
  await reportRun(admin, RUN, null, "boom"); assert.equal(calls[1][1].p_outcome, "falhou"); assert.equal(calls[1][1].p_detail.erro, "boom");
  assert.equal(await reportRun({ rpc: async () => { throw new Error("rede"); } }, RUN, {}), false);
  assert.equal(await reportRun({ rpc: async () => ({ error: { message: "x" } }) }, RUN, {}), false);
});
test("as 6 cópias de cronReport.js são idênticas", () => { for (const f of FUNCS) assert.equal(F(`${f}/cronReport.js`), F("payments/cronReport.js"), f); });
test("cada função chamada por rotina relata a conclusão (sucesso e erro) e lê o run_id", () => {
  for (const f of FUNCS) { const s = F(`${f}/index.ts`); assert.match(s, /import \{ reportRun, runIdOf \} from "\.\/cronReport\.js"/, f); assert.match(s, /reportRun\(admin, runIdOf\(/, f); }
  for (const f of ["payments", "platform-billing", "support-admin", "video"]) assert.match(F(`${f}/index.ts`), /reportRun\(admin, runIdOf\([a-z]+\), null, String\(e\)\)/, `${f}: relata erro`);
});
test("o corpo das 6 rotinas no banco recebe o run_id (cron_call_edge) e cobre exatamente as funções que relatam", () => {
  const m = readFileSync(new URL("../supabase/migrations/0241_rotinas_resultado_por_execucao.sql", import.meta.url), "utf8");
  assert.match(m, /c\.body \|\| jsonb_build_object\('run_id', v_run\)/);
  const urls = [...readFileSync(new URL("../supabase/migrations/0234_rotinas_de_funcoes_robustas.sql", import.meta.url), "utf8").matchAll(/functions\/v1\/([a-z-]+)'/g)].map((x) => x[1]);
  assert.deepEqual([...new Set(urls)].sort(), [...FUNCS].sort());
});

// Recuperação do segundo fator (servidor): só o dono, só pedido aprovado e após 24 h, remove todos os fatores, repetível, com trilha.
import test from "node:test";
import assert from "node:assert/strict";
import { runMfaRecovery, SupportError } from "../supabase/functions/support-admin/core.js";

const RQ = "44444444-4444-4444-8444-444444444444", USER = "11111111-1111-4111-8111-111111111111", OWNER = "33333333-3333-4333-8333-333333333333";
const past = new Date(Date.now() - 3600e3).toISOString(), future = new Date(Date.now() + 3600e3).toISOString();
function mk({ owner = true, req = { id: RQ, user_id: USER, status: "aprovado", eligible_at: past }, factors = [{ id: "f1" }, { id: "f2" }], delErr = null, listErr = null } = {}) {
  const log = [], deleted = [];
  return { log, deleted, deps: { isOwner: async () => owner, actorId: OWNER, getRequest: async () => req,
    authAdmin: { mfa: { listFactors: async () => (listErr ? { data: null, error: listErr } : { data: { factors }, error: null }), deleteFactor: async ({ id }) => { if (delErr) return { error: delErr }; deleted.push(id); return { error: null }; } } },
    rpc: async (n, a) => { log.push([n, a]); return true; } } };
}
const code = async (p) => p.then(() => null, (e) => (e instanceof SupportError ? e.code : "outro:" + e.message));

test("caminho feliz: remove todos os fatores, fecha o pedido e registra a trilha", async () => {
  const m = mk(); assert.deepEqual(await runMfaRecovery(m.deps, { request_id: RQ }), { fatores_removidos: 2 });
  assert.deepEqual(m.deleted, ["f1", "f2"]); assert.deepEqual(m.log.map((x) => x[0]), ["mfa_recovery_executed", "support_log_action"]); assert.equal(m.log[1][1].p_data.usuario, USER);
});
test("não dono, pedido inválido/inexistente/não aprovado, prazo e auto-execução são recusados sem remover nada", async () => {
  for (const [o, exp] of [[{ owner: false }, "nao_autorizado"], [{ req: null }, "nao_encontrado"], [{ req: { id: RQ, user_id: USER, status: "aberto", eligible_at: past } }, "nao_aprovado"], [{ req: { id: RQ, user_id: USER, status: "recusado", eligible_at: past } }, "nao_aprovado"],
    [{ req: { id: RQ, user_id: USER, status: "aprovado", eligible_at: future } }, "prazo"], [{ req: { id: RQ, user_id: OWNER, status: "aprovado", eligible_at: past } }, "proprio_pedido"]]) {
    const m = mk(o); assert.equal(await code(runMfaRecovery(m.deps, { request_id: RQ })), exp); assert.equal(m.deleted.length, 0); assert.equal(m.log.length, 0);
  }
  assert.equal(await code(runMfaRecovery(mk().deps, { request_id: "x" })), "pedido_invalido");
});
test("repetir é seguro e falha do Auth não fecha o pedido", async () => {
  const again = mk({ req: { id: RQ, user_id: USER, status: "executado", eligible_at: past }, factors: [] }); assert.deepEqual(await runMfaRecovery(again.deps, { request_id: RQ }), { fatores_removidos: 0 });
  const tarde = mk({ req: { id: RQ, user_id: USER, status: "executado", eligible_at: past } }); assert.deepEqual(await runMfaRecovery(tarde.deps, { request_id: RQ }), { fatores_removidos: 0 }); assert.equal(tarde.deleted.length, 0, "o fator novo, cadastrado depois, fica");
  const bad = mk({ delErr: { message: "x" } }); assert.equal(await code(runMfaRecovery(bad.deps, { request_id: RQ })), "falha_auth"); assert.equal(bad.log.length, 0, "pedido segue aprovado para nova tentativa");
  assert.equal(await code(runMfaRecovery(mk({ listErr: { message: "x" } }).deps, { request_id: RQ })), "falha_auth");
});

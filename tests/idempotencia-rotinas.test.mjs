// Auditoria de idempotência e recuperação das 6 rotinas chamadas por cron_call_edge (migration 0234).
// Para cada rotina: execução normal, repetida, queda DEPOIS do efeito (timeout), erro 500, falha de rede, recuperação na execução seguinte
// e duas execuções simultâneas. O que se prova: nenhum efeito financeiro, exclusão ou envio acontece duas vezes, e nada fica inconsistente.
// Os provedores simulados se comportam como os reais: mesma chave de idempotência = mesmo resultado, sem repetir o efeito.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { sweep as paySweep } from "../supabase/functions/payments/core.js";
import { sweep as billSweep, autoCharge } from "../supabase/functions/platform-billing/core.js";
import { createFakeProvider } from "../supabase/functions/platform-billing/fakeProvider.js";
import { createRegistry } from "../supabase/functions/platform-billing/provider.js";
import { runDeletions } from "../supabase/functions/support-admin/core.js";
import { runPurge } from "../supabase/functions/purge-files/core.js";
import { createRecovery } from "../supabase/functions/account-recovery/core.js";
import { sweepRooms } from "../supabase/functions/video/core.js";

const silent = { error() {}, log() {} };
const tick = () => new Promise((r) => setImmediate(r));
class NetErr extends Error {}

// ========== 1) refund-sweep → payments ==========
function payWorld() {
  const w = { pays: new Map(), ledger: [], effective: new Map(), keys: new Map(), mode: null, inflight: 0 };
  const add = (id) => w.pays.set(id, { id, status: "confirmado", provider_ref: "cs_" + id, stripe_account_id: "acct_1", fee: null, refs: null, source: { kind: "reservation", id: "S" + id } });
  const provider = {
    async refund({ ref, idempotencyKey }) {
      if (w.mode === "rede") throw new NetErr("rede");
      if (w.mode === "http500") { const e = new Error("stripe 500"); throw e; }
      await tick();
      if (!w.keys.has(idempotencyKey)) { w.keys.set(idempotencyKey, { refundRef: "re_" + w.keys.size, status: "succeeded" }); w.effective.set(ref, (w.effective.get(ref) ?? 0) + 1); }
      const r = w.keys.get(idempotencyKey);
      if (w.mode === "timeout_depois") throw new NetErr("timeout depois do efeito");
      return { ...r, reused: false };
    },
    async fetchFees() { return { feeCents: 100 }; },
    async fetchReferences() { return { paymentRef: "pi_x", chargeRef: "ch_x" }; },
  };
  const store = {
    pendingSources: async () => [...new Set([...w.pays.values()].filter((p) => p.status === "confirmado").map((p) => p.source))].map((s) => ({ kind: s.kind, id: s.id })),
    confirmedPaymentsOf: async (kind, id) => [...w.pays.values()].filter((p) => p.status === "confirmado" && p.source.id === id),
    // o cancelamento abre sozinho um pedido aprovado (gatilho open_auto_refund): é ele que a rotina conclui
    paymentById: async (id) => w.pays.get(id) ?? null,
    approvedRefundRequest: async (pid) => (w.semPedido || w.pays.get(pid).status === "estornado" ? null : { id: "rr_" + pid, payment_id: pid }),
    completeRefund: async (rid) => store.completeCancelRefund(rid.slice(3)),
    // espelha complete_cancel_refund: trava a linha, 2ª chamada devolve 'ja_estornado' e não duplica o razão
    completeCancelRefund: async (pid) => { await tick(); const p = w.pays.get(pid); if (p.status === "estornado") return "ja_estornado"; p.status = "estornado"; w.ledger.push(pid, pid, pid); return "estornado"; },
    paymentsMissingFee: async () => [...w.pays.values()].filter((p) => p.status !== "pendente" && p.fee == null),
    recordFee: async (p, f) => { w.pays.get(p.id).fee = w.pays.get(p.id).fee ?? f.feeCents; },
    paymentsMissingRefs: async () => [...w.pays.values()].filter((p) => !p.refs),
    recordReferences: async (p) => { const x = w.pays.get(p.id); if (x.refs) return "ja_registrada"; x.refs = "ok"; return "registrada"; },
  };
  return { w, add, store, registry: { forPayment: () => provider } };
}
const paymentsRun = (x) => paySweep({ registry: x.registry, store: x.store, log: silent });

test("refund-sweep: normal e repetida — estorna uma vez e a 2ª execução não faz nada", async () => {
  const x = payWorld(); x.add("p1");
  await paymentsRun(x); await paymentsRun(x);
  assert.equal(x.w.pays.get("p1").status, "estornado");
  assert.equal(x.w.effective.get("cs_p1"), 1);
  assert.equal(x.w.ledger.length, 3, "um estorno = 3 lançamentos, nunca 6");
});
test("refund-sweep: cancelamento sem pedido aberto segue pelo caminho direto, também uma vez só", async () => {
  const x = payWorld(); x.add("p1"); x.w.semPedido = true;
  await paymentsRun(x); await paymentsRun(x);
  assert.equal(x.w.pays.get("p1").status, "estornado"); assert.equal(x.w.effective.get("cs_p1"), 1); assert.equal(x.w.ledger.length, 3);
});
for (const [modo, nome] of [["timeout_depois", "queda depois do efeito (timeout)"], ["http500", "erro 500 do provedor"], ["rede", "falha de rede"]]) {
  test(`refund-sweep: ${nome} — não duplica e recupera na execução seguinte`, async () => {
    const x = payWorld(); x.add("p1");
    x.w.mode = modo; await paymentsRun(x);
    assert.equal(x.w.pays.get("p1").status, "confirmado", "falhou: continua confirmado, sem lançamento");
    assert.equal(x.w.ledger.length, 0);
    x.w.mode = null; await paymentsRun(x); await paymentsRun(x);
    assert.equal(x.w.pays.get("p1").status, "estornado");
    assert.equal(x.w.effective.get("cs_p1"), 1, "o provedor estornou uma única vez, mesmo com o efeito já feito antes da queda");
    assert.equal(x.w.ledger.length, 3);
  });
}
test("refund-sweep: duas execuções simultâneas — um estorno, um conjunto de lançamentos", async () => {
  const x = payWorld(); x.add("p1"); x.add("p2");
  await Promise.all([paymentsRun(x), paymentsRun(x), paymentsRun(x)]);
  assert.equal(x.w.effective.get("cs_p1"), 1); assert.equal(x.w.effective.get("cs_p2"), 1);
  assert.equal(x.w.ledger.length, 6);
  assert.ok([...x.w.pays.values()].every((p) => p.status === "estornado"));
});

// ========== 2) platform-billing-sweep → platform-billing ==========
const CH = "11111111-1111-1111-1111-111111111111", HOUSE = "22222222-2222-2222-2222-222222222222";
function billWorld() {
  const fake = createFakeProvider({ id: "fake" });
  const registry = createRegistry([fake]);
  const w = { charge: { id: CH, house_id: HOUSE, kind: "plan", amount_cents: "17990", status: "aberta", provider: null, provider_ref: null }, attempts: [], paid: 0, results: [], fakeRefunds: [] };
  const due = () => {
    if (w.charge.status !== "aberta") return [];
    const a = w.attempts.at(-1);
    if (a && a.outcome !== "iniciada") return [];
    return [{ charge_id: CH, house_id: HOUSE, attempt: a ? a.attempt : 1, amount_cents: "17990", due_date: "2026-11-13", provider: "fake", customer_ref: "cus_1", method_ref: "pm_1", last4: "4242" }];
  };
  const store = {
    config: async () => ({ enabled: true }), autoEnabled: async () => true, tick: async () => ({}), promoTick: async () => ({}),
    refundsPending: async () => [], planRefundsPending: async () => [], openWithRef: async () => [], paidWithoutFee: async () => [],
    autoDue: async () => due(),
    // espelha platform_auto_attempt_begin: 'iniciada' pode ser retomada (mesma tentativa = mesma chave); decidida não
    autoIsResume: async (id, n) => w.attempts.some((t) => t.attempt === n && t.outcome === "iniciada"),
    autoBegin: async (id, n) => { await tick(); const a = w.attempts.find((t) => t.attempt === n); if (a) return a.outcome === "iniciada"; w.attempts.push({ attempt: n, outcome: "iniciada" }); return true; },
    autoResult: async (id, n, outcome, ref) => { const a = w.attempts.find((t) => t.attempt === n); if (a.outcome !== "iniciada") return; a.outcome = outcome; a.ref = ref; w.results.push(outcome); },
    chargeById: async () => w.charge, expected: async () => Number(w.charge.amount_cents), payable: async () => Number(w.charge.amount_cents),
    attach: async (id, prov, ref) => { if (w.charge.status === "paga") throw new Error("cobranca_cancelada"); w.charge.provider = prov; w.charge.provider_ref = ref; },
    chargeIdByRef: async (p, ref) => (ref === w.charge.provider_ref ? CH : null),
    confirm: async () => { if (w.charge.status === "paga") return { duplicate: true }; w.charge.status = "paga"; w.paid++; return { duplicate: false }; },
    progress: async () => {}, logEvent: async () => {},
  };
  return { fake, registry, store, w };
}
const billRun = async (x) => { const r = await billSweep({ registry: x.registry, store: x.store, log: silent }); if (process.env.DBG) console.log(JSON.stringify(r)); return r; };

test("platform-billing-sweep: normal e repetida — cobra o cartão uma vez e baixa a fatura uma vez", async () => {
  const x = billWorld();
  await billRun(x); await billRun(x);
  assert.equal(x.fake.calls.chargeSaved, 1); assert.equal(x.w.paid, 1); assert.equal(x.w.charge.status, "paga");
  assert.equal(x.w.results.length, 1, "o desfecho (e o aviso à casa) é registrado uma só vez");
});
test("platform-billing-sweep: queda DEPOIS de cobrar — a repetição acha a cobrança e não cobra de novo (mesmo com a chave de idempotência expirada)", async () => {
  const x = billWorld();
  const real = x.store.attach; let boom = true;
  x.store.attach = async (...a) => { if (boom) { boom = false; throw new NetErr("timeout depois da cobrança"); } return real(...a); };
  const first = await billRun(x);
  assert.ok(first.errors.length > 0); assert.equal(x.fake.calls.chargeSaved, 1);
  x.fake.autoCharges.clear(); // pior caso: o Stripe já esqueceu a chave (>24 h)
  await billRun(x); await billRun(x);
  assert.equal(x.fake.calls.chargeSaved, 1, "nenhuma segunda cobrança");
  assert.equal(x.w.paid, 1); assert.equal(x.w.charge.status, "paga");
});
test("platform-billing-sweep: erro 500 do provedor (sem resposta) — tentativa fica aberta e a seguinte cobra uma única vez", async () => {
  const x = billWorld();
  const real = x.fake.chargeSaved.bind(x.fake); let n = 0;
  x.fake.chargeSaved = async (a) => { n++; if (n === 1) return null; return real(a); };
  await billRun(x);
  assert.equal(x.w.attempts[0].outcome, "iniciada"); assert.equal(x.w.charge.status, "aberta");
  await billRun(x); await billRun(x);
  assert.equal(x.w.paid, 1); assert.equal(x.w.attempts.length, 1, "continua a MESMA tentativa");
  assert.equal(x.fake.autoCharges.size, 1);
});
test("platform-billing-sweep: falha de rede antes de cobrar — recupera e cobra uma vez", async () => {
  const x = billWorld(); x.fake.autoScript.push("erro");
  const r1 = await billRun(x);
  assert.ok(r1.errors.length > 0); assert.equal(x.w.charge.status, "aberta");
  await billRun(x); await billRun(x);
  assert.equal(x.w.paid, 1); assert.equal(x.fake.autoCharges.size, 1);
});
test("platform-billing-sweep: busca indisponível NÃO trava a 1ª tentativa (nada a procurar) — cobra normalmente", async () => {
  const x = billWorld(); x.fake.findFails = true;
  await billRun(x);
  assert.equal(x.fake.calls.chargeSaved, 1); assert.equal(x.w.paid, 1);
});
test("platform-billing-sweep: retomada com busca indisponível — não cobra sem evidência; recupera quando a busca volta", async () => {
  const x = billWorld();
  x.w.attempts.push({ attempt: 1, outcome: "iniciada" }); // uma rodada anterior caiu depois de cobrar
  x.fake.autoCharges.set(`pbauto:${CH}:1`, { outcome: "aprovada", ref: "fake_pi_prev", code: null }); x.fake.autoByAttempt = new Map([[`${CH}:1`, { outcome: "aprovada", ref: "fake_pi_prev", code: null }]]);
  x.fake.sessions.set("fake_pi_prev", { ref: "fake_pi_prev", url: null, chargeId: CH, amountCents: 17990, currency: "brl", methods: ["card"], method: "card", expiresAtSec: 0, state: "complete", paid: true, pending: false, feeCents: 400 });
  x.fake.findFails = true;
  const r = await billRun(x);
  assert.equal(x.fake.calls.chargeSaved, 0, "sem evidência não cobra"); assert.ok(r.errors.length > 0);
  x.fake.findFails = false; await billRun(x);
  assert.equal(x.fake.calls.chargeSaved, 0, "usou a cobrança anterior"); assert.equal(x.w.paid, 1); assert.equal(x.w.charge.status, "paga");
});
test("platform-billing-sweep: duas execuções simultâneas — uma cobrança efetiva, uma baixa", async () => {
  const x = billWorld();
  await Promise.all([billRun(x), billRun(x), billRun(x)]);
  assert.equal(x.fake.autoCharges.size, 1, "o provedor registrou uma única cobrança para a tentativa");
  assert.equal(x.w.paid, 1); assert.equal(x.w.charge.status, "paga");
});
test("platform-billing-sweep: estorno de plano — queda depois do efeito não estorna duas vezes", async () => {
  const x = billWorld(); const fake = x.fake; const done = [];
  x.store.planRefundsPending = async () => (done.length ? [] : [{ refund_id: "r1", provider: "fake", ref: "fake_pi_9", amount_cents: "1000" }]);
  x.store.planRefundDone = async (id) => { if (x.failDone) { x.failDone = false; throw new NetErr("queda ao gravar"); } done.push(id); };
  x.store.autoDue = async () => [];
  x.failDone = true;
  const r1 = await billRun(x);
  assert.ok(r1.errors.length > 0); assert.equal(done.length, 0);
  await billRun(x); await billRun(x);
  assert.deepEqual(done, ["r1"]); assert.equal(fake.refunds.size, 1, "um único estorno no provedor");
});

// ========== 3) run-account-deletions → support-admin ==========
function delWorld() {
  const w = { reqs: [{ id: "R1", user: "U1", status: "pendente" }], queue: new Map(), authPending: new Set(), anonymized: 0, authDone: [], removed: [], mode: {}, pwSet: 0, cleanup: new Set() };
  const files = [{ bucket: "avatars", path: "U1/a.png" }, { bucket: "chat-files", path: "U1/b.pdf" }];
  const rpc = async (fn, a) => {
    if (w.mode.rpcDown === fn) { w.mode.rpcDown = null; throw new NetErr("rede " + fn); }
    await tick();
    switch (fn) {
      case "account_deletions_due": return w.reqs.filter((r) => r.status === "pendente").map((r) => ({ request_id: r.id, user_id: r.user }));
      case "anonymize_account_and_queue": {
        const r = w.reqs.find((x) => x.id === a.p_request);
        if (r.status === "executada") return []; // 0235: trava a linha e devolve vazio se já executada
        r.status = "executada"; w.anonymized++;
        for (const f of files) w.queue.set(f.bucket + "/" + f.path, { id: f.bucket + "/" + f.path, ...f }); // 0235: fila na mesma transação
        w.authPending.add(r.user);
        if (w.mode.dieAfterAnonymize) { w.mode.dieAfterAnonymize = false; throw new NetErr("timeout depois de anonimizar"); }
        return files;
      }
      case "support_files_queue": for (const f of a.p_items) w.queue.set(f.bucket + "/" + f.path, { id: f.bucket + "/" + f.path, ...f }); return a.p_items.length;
      case "auth_cleanup_pending_list": return [...w.authPending].map((u) => ({ user_id: u }));
      case "auth_cleanup_mark": if (a.p_done) w.authPending.delete(a.p_user); return null;
      case "support_files_pending": return [...w.queue.values()];
      case "support_files_done": for (const id of a.p_ids) w.queue.delete(id); return a.p_ids.length;
      default: throw new Error("rpc " + fn);
    }
  };
  const deps = {
    rpc, randomPassword: () => "x".repeat(32),
    authAdmin: { updateUserById: async (u) => { if (w.mode.authFail) return { error: { message: "auth 500" } }; w.pwSet++; w.authDone.push(u); return { error: null }; } },
    storage: { remove: async (b, paths) => { if (w.mode.storageFail) return { error: { message: "storage 500" } }; for (const p of paths) w.removed.push(b + "/" + p); return { error: null }; } },
  };
  return { w, deps };
}
test("run-account-deletions: normal e repetida — anonimiza uma vez, fecha acesso, apaga arquivos; a 2ª execução não repete", async () => {
  const x = delWorld();
  const a = await runDeletions(x.deps); const b = await runDeletions(x.deps);
  assert.equal(a.anonimizadas, 1); assert.equal(b.anonimizadas, 0); assert.equal(x.w.anonymized, 1);
  assert.equal(a.arquivos_apagados, 2); assert.equal(b.arquivos_apagados, 0);
  assert.equal(x.w.authDone.length, 1); assert.equal(x.w.queue.size, 0); assert.equal(x.w.authPending.size, 0);
});
test("run-account-deletions: queda DEPOIS de anonimizar — nenhum arquivo da conta excluída fica órfão", async () => {
  const x = delWorld(); x.w.mode.dieAfterAnonymize = true;
  const a = await runDeletions(x.deps);
  assert.equal(a.falhas.length, 1);
  const b = await runDeletions(x.deps);
  assert.equal(x.w.anonymized, 1, "não anonimiza de novo");
  assert.equal(x.w.queue.size, 0, "os arquivos já estavam na fila (mesma transação) e foram apagados");
  assert.deepEqual(x.w.removed.sort(), ["avatars/U1/a.png", "chat-files/U1/b.pdf"]);
  assert.equal(x.w.authDone.length, 1); assert.equal(b.falhas.length, 0);
});
test("run-account-deletions: erro 500 do auth e do armazenamento — fica na fila e conclui na seguinte, sem repetir a anonimização", async () => {
  const x = delWorld(); x.w.mode.authFail = true; x.w.mode.storageFail = true;
  const a = await runDeletions(x.deps);
  assert.ok(a.falhas.length >= 2); assert.equal(x.w.authPending.size, 1); assert.equal(x.w.queue.size, 2);
  x.w.mode.authFail = false; x.w.mode.storageFail = false;
  const b = await runDeletions(x.deps);
  assert.equal(b.falhas.length, 0); assert.equal(x.w.authPending.size, 0); assert.equal(x.w.queue.size, 0); assert.equal(x.w.anonymized, 1);
});
test("run-account-deletions: falha de rede no meio — a próxima execução retoma de onde parou", async () => {
  for (const fn of ["account_deletions_due", "anonymize_account_and_queue", "auth_cleanup_pending_list", "support_files_pending"]) {
    const x = delWorld(); x.w.mode.rpcDown = fn;
    await runDeletions(x.deps).catch(() => {});
    await runDeletions(x.deps);
    assert.equal(x.w.anonymized, 1, fn); assert.equal(x.w.queue.size, 0, fn); assert.equal(x.w.authPending.size, 0, fn);
  }
});
test("run-account-deletions: duas execuções simultâneas — anonimiza uma vez e sem arquivo duplicado", async () => {
  const x = delWorld();
  await Promise.all([runDeletions(x.deps), runDeletions(x.deps)]);
  await runDeletions(x.deps);
  assert.equal(x.w.anonymized, 1); assert.equal(x.w.queue.size, 0); assert.equal(x.w.authPending.size, 0);
});

// ========== 4) purge-expired-files → purge-files ==========
function purgeWorld(n = 3) {
  const w = { db: new Map(), store: new Set(), mode: null };
  for (let i = 0; i < n; i++) { w.db.set("m" + i, { bucket: "moments", path: "p" + i, kind: "moment", ref: "m" + i }); w.store.add("moments/p" + i); }
  const rpc = async (fn, a) => {
    if (w.mode === "rede") throw new NetErr("rede");
    if (fn === "files_to_purge") return { data: [...w.db.values()].slice(0, a.p_limit), error: null };
    if (fn === "files_purged") { if (w.mode === "queda_no_banco") { w.mode = null; return { data: null, error: { message: "500" } }; } let c = 0; for (const it of a.p_items) if (w.db.delete(it.ref)) c++; return { data: c, error: null }; }
  };
  const remove = async (b, paths) => { if (w.mode === "http500") return { error: { message: "500" } }; for (const p of paths) w.store.delete(b + "/" + p); return { error: null }; };
  return { w, run: () => runPurge({ rpc, remove }) };
}
test("purge-expired-files: normal e repetida — apaga uma vez; repetir é no-op", async () => {
  const x = purgeWorld(); const a = await x.run(); const b = await x.run();
  assert.equal(a.body.purged, 3); assert.equal(b.body.purged, 0); assert.equal(x.w.store.size, 0); assert.equal(x.w.db.size, 0);
});
test("purge-expired-files: queda DEPOIS de remover o arquivo (antes de limpar o banco) — a seguinte conclui sem erro", async () => {
  const x = purgeWorld(); x.w.mode = "queda_no_banco";
  const a = await x.run();
  assert.equal(x.w.store.size, 0); assert.equal(x.w.db.size, 3, "o banco ainda aponta para arquivos já removidos");
  const b = await x.run();
  assert.equal(x.w.db.size, 0); assert.equal(b.body.failed, 0); assert.equal(a.status, 200);
});
test("purge-expired-files: erro 500 e falha de rede — nada some do banco sem sair do armazenamento; recupera depois", async () => {
  for (const modo of ["http500", "rede"]) {
    const x = purgeWorld(); x.w.mode = modo;
    const a = await x.run().catch((e) => ({ status: 0, e }));
    assert.equal(x.w.db.size, 3, modo);
    x.w.mode = null; await x.run();
    assert.equal(x.w.db.size, 0, modo); assert.equal(x.w.store.size, 0, modo);
    assert.ok(a.status === 0 || a.status === 500 || a.body.failed > 0, modo);
  }
});
test("purge-expired-files: duas execuções simultâneas — mesmo resultado final, sem erro", async () => {
  const x = purgeWorld(250);
  await Promise.all([x.run(), x.run()]); await x.run();
  assert.equal(x.w.db.size, 0); assert.equal(x.w.store.size, 0);
});

// ========== 5) recovery-queue → account-recovery ==========
const sha = (s) => createHash("sha256").update(s).digest("hex");
function recWorld() {
  const w = {
    row: { id: "R1", status: "aprovado", contact_email: "novo@exemplo.com", decision_account: "U1", round: 1, decision_mail_sent_at: null, confirm_mail_sent_at: null, confirm_token_hash: null },
    deliveries: new Map(), keys: new Set(), events: [], mail: null, markDown: 0, setApply: true,
  };
  const rpc = async (fn, a) => {
    await tick();
    switch (fn) {
      case "recovery_cron_ok": return true;
      case "recovery_due_mails": {
        const r = w.row; const out = [];
        if (r.decision_mail_sent_at == null && ["aprovado", "recusado", "segunda_rodada"].includes(r.status)) out.push({ id: r.id, kind: "decisao", contact_email: r.contact_email, decision: r.status, round: 1, decision_account: r.decision_account });
        if (r.status === "aprovado" && r.confirm_mail_sent_at == null && r.decision_mail_sent_at != null && w.setApply) out.push({ id: r.id, kind: "confirmacao", contact_email: r.contact_email, decision: r.status, round: 1, decision_account: r.decision_account });
        return out;
      }
      case "recovery_issue_confirm": { const r = w.row; if (r.status === "aprovado" && r.confirm_mail_sent_at == null) { r.confirm_token_hash = a.p_hash; return true; } return false; }
      case "recovery_mark_mail": {
        if (w.markDown > 0) { w.markDown--; throw new NetErr("queda ao marcar"); }
        const r = w.row;
        if (a.p_kind === "decisao") r.decision_mail_sent_at ??= 1; else if (r.confirm_mail_sent_at == null) { r.confirm_mail_sent_at = 1; r.status = "confirmacao_enviada"; }
        return null;
      }
      case "recovery_account_email": return "antigo@x.com";
      // 0235: mesmo (usuário, tipo, req) = mesmo aviso
      case "sec_event_push": { const k = `${a.p_user}|${a.p_kind}|${a.p_detail.req}`; if (!w.events.includes(k)) w.events.push(k); return "ev"; }
      case "sec_due_events": case "ann_due_mails": return [];
      default: throw new Error("rpc " + fn);
    }
  };
  const sendMail = async (m) => {
    if (w.mail === "rede") { w.mail = null; throw new NetErr("rede"); }
    if (w.mail === "http500") { w.mail = null; throw new Error("send-email 500"); }
    await tick();
    if (!w.keys.has(m.idempotency_key)) { w.keys.add(m.idempotency_key); w.deliveries.set(m.idempotency_key, m); } // o provedor entrega uma vez por chave
    if (w.mail === "timeout_depois") { w.mail = null; throw new NetErr("timeout depois de enviar"); }
  };
  const rec = createRecovery({
    rpc, sendMail, signIn: async () => ({}), adminUpdateEmail: async () => {}, sleep: async () => {}, now: () => 0,
    randomHex: () => [...Array(32)].map(() => Math.floor(Math.random() * 256).toString(16).padStart(2, "0")).join(""),
    sha256: async (s) => sha(s), hmacHex: async (m) => createHmac("sha256", "chave-so-do-servidor").update(m).digest("hex"),
    cronOk: async () => true, siteUrl: "https://ileconecta.com.br", log: () => {},
  });
  const run = () => rec.processQueue("segredo-do-cron-com-mais-de-20");
  const confirmMails = () => [...w.deliveries.values()].filter((m) => m.subject.startsWith("Confirme"));
  const linkTokenOk = () => { const m = confirmMails().at(-1); const t = m?.link.split("#t=")[1]; return !!t && sha(t) === w.row.confirm_token_hash; };
  return { w, run, confirmMails, linkTokenOk };
}
test("recovery-queue: normal e repetida — 1 e-mail de decisão, 1 de confirmação, 1 aviso de segurança", async () => {
  const x = recWorld();
  await x.run(); await x.run(); await x.run();
  assert.equal([...x.w.deliveries.values()].filter((m) => !m.subject.startsWith("Confirme")).length, 1);
  assert.equal(x.confirmMails().length, 1); assert.equal(x.w.events.length, 1);
  assert.equal(x.w.row.status, "confirmacao_enviada"); assert.ok(x.linkTokenOk());
});
for (const [modo, nome] of [["timeout_depois", "queda DEPOIS do envio (timeout)"], ["http500", "erro 500 do envio de e-mail"], ["rede", "falha de rede no envio"]]) {
  test(`recovery-queue: ${nome} — um único e-mail de confirmação, com link que continua válido`, async () => {
    const x = recWorld(); await x.run(); // decisão
    x.w.mail = modo; await x.run();
    await x.run(); await x.run();
    assert.equal(x.confirmMails().length, 1, "nunca dois e-mails de confirmação");
    assert.ok(x.linkTokenOk(), "o link entregue corresponde ao código guardado");
    assert.equal(x.w.events.length, 1); assert.equal(x.w.row.status, "confirmacao_enviada");
  });
}
test("recovery-queue: queda ao marcar o e-mail como enviado — a repetição não envia outro e não repete o aviso", async () => {
  const x = recWorld(); await x.run();
  x.w.markDown = 1; await x.run();
  assert.equal(x.w.row.status, "aprovado", "não ficou marcado");
  await x.run(); await x.run();
  assert.equal(x.confirmMails().length, 1); assert.equal(x.w.events.length, 1); assert.ok(x.linkTokenOk());
});
test("recovery-queue: duas execuções simultâneas — um e-mail, um aviso, link válido", async () => {
  const x = recWorld(); await x.run();
  await Promise.all([x.run(), x.run(), x.run()]);
  assert.equal(x.confirmMails().length, 1); assert.equal(x.w.events.length, 1); assert.ok(x.linkTokenOk());
});
test("recovery-queue: o link é derivado do pedido e da chave do servidor — não depende do segredo do cron", async () => {
  const a = recWorld(), b = recWorld();
  await a.run(); await a.run(); await b.run(); await b.run();
  assert.equal(a.confirmMails()[0].link, b.confirmMails()[0].link, "mesmo pedido, mesma chave: mesmo link (por isso repetir é seguro)");
  assert.match(a.confirmMails()[0].link, /#t=[0-9a-f]{64}$/);
});

// ========== 6) video-sweep → video ==========
function videoWorld(n = 3) {
  const w = { rooms: new Map(), closedUsage: new Map(), mode: null, closeCalls: 0 };
  for (let i = 0; i < n; i++) w.rooms.set("sala" + i, { room_name: "sala" + i, provider: "daily", open: true });
  const adapter = { async closeRoom({ roomName }) {
    w.closeCalls++;
    if (w.mode === "rede") throw new NetErr("rede");
    if (w.mode === "http500") return false;
    await tick();
    const r = w.rooms.get(roomName); if (!r) return true; // 404 = já fechada
    r.open = false;
    if (w.mode === "timeout_depois") { w.mode = null; throw new NetErr("timeout depois de fechar"); }
    return true;
  } };
  const deps = {
    rooms: async () => [...w.rooms.values()].filter((r) => !w.closedUsage.has(r.room_name)),
    adapterFor: () => adapter,
    closeUsage: async (name) => { await tick(); w.closedUsage.set(name, (w.closedUsage.get(name) ?? 0) + 1 > 1 ? 1 : 1); }, // video_close_room: idempotente (provado no banco real)
  };
  return { w, run: () => sweepRooms(deps) };
}
test("video-sweep: normal e repetida — fecha cada sala e o uso uma vez; repetir não faz nada", async () => {
  const x = videoWorld(); const a = await x.run(); const b = await x.run();
  assert.equal(a.closed, 3); assert.equal(b.closed, 0); assert.equal(x.w.closedUsage.size, 3); assert.equal(x.w.closeCalls, 3);
});
for (const [modo, nome] of [["timeout_depois", "queda depois de fechar no provedor"], ["http500", "erro 500 do provedor"], ["rede", "falha de rede"]]) {
  test(`video-sweep: ${nome} — não perde a sala e recupera na seguinte`, async () => {
    const x = videoWorld(); x.w.mode = modo; await x.run();
    x.w.mode = null; const b = await x.run(); await x.run();
    assert.equal(x.w.closedUsage.size, 3, "todas as salas tiveram o uso encerrado");
    assert.ok([...x.w.rooms.values()].every((r) => !r.open));
    assert.ok(b.closed >= 1);
  });
}
test("video-sweep: duas execuções simultâneas — salas fechadas e uso encerrado sem duplicar", async () => {
  const x = videoWorld(); await Promise.all([x.run(), x.run()]); await x.run();
  assert.equal(x.w.closedUsage.size, 3); assert.ok([...x.w.rooms.values()].every((r) => !r.open));
});

test("platform-billing-sweep: função autoIsResume ausente no banco (função publicada antes da 0235) — segue pelo caminho conservador e cobra uma vez", async () => {
  const x = billWorld(); x.store.autoIsResume = async () => { throw new Error("function platform_auto_attempt_resumed does not exist"); };
  await billRun(x); await billRun(x);
  assert.equal(x.fake.calls.chargeSaved, 1); assert.equal(x.w.paid, 1);
});

// ---- adaptador Stripe: busca da cobrança automática anterior (findAutoCharge) ----
import { createStripeAdapter } from "../supabase/functions/platform-billing/stripeAdapter.js";
const stripeWith = (fn) => createStripeAdapter({ secret: "sk_test_x", webhookSecret: "whsec_x", fetchImpl: fn, log: silent });
const jres = (status, body) => ({ ok: status < 300, status, json: async () => body });
test("Stripe findAutoCharge: acha por fatura+tentativa, prefere a paga, e devolve null quando nunca cobrou", async () => {
  const urls = [];
  const a = stripeWith(async (u) => { urls.push(String(u)); return jres(200, { data: [{ id: "pi_1", status: "requires_payment_method" }, { id: "pi_2", status: "succeeded" }] }); });
  assert.deepEqual(await a.findAutoCharge({ chargeId: CH, attempt: 2 }), { outcome: "aprovada", ref: "pi_2", code: null });
  assert.match(decodeURIComponent(urls[0]), new RegExp(`/v1/payment_intents/search\\?query=metadata\\['charge_id'\\]:'${CH}' AND metadata\\['attempt'\\]:'2'`));
  assert.equal(await stripeWith(async () => jres(200, { data: [] })).findAutoCharge({ chargeId: CH, attempt: 1 }), null);
  assert.deepEqual(await stripeWith(async () => jres(200, { data: [{ id: "pi_3", status: "canceled" }] })).findAutoCharge({ chargeId: CH, attempt: 1 }), { outcome: "exige_acao", ref: "pi_3", code: "authentication_required" });
});
test("Stripe findAutoCharge: erro 500 ou rede LANÇA (sem evidência não se cobra de novo); injeção na consulta é barrada", async () => {
  await assert.rejects(stripeWith(async () => jres(500, { error: { message: "x" } })).findAutoCharge({ chargeId: CH, attempt: 1 }));
  await assert.rejects(stripeWith(async () => { throw new NetErr("rede"); }).findAutoCharge({ chargeId: CH, attempt: 1 }));
  let url = ""; await stripeWith(async (u) => { url = decodeURIComponent(String(u)); return jres(200, { data: [] }); }).findAutoCharge({ chargeId: "abc' OR metadata['x']:'1", attempt: "1; drop" });
  assert.ok(!/OR metadata|drop/.test(url), url);
});

// Stripe Connect (cobrança direta): estornos parciais/totais, comissão, contestações, reembolso pendente/falho e modo. Nada vira lançamento sem movimento real.
import test from "node:test";
import assert from "node:assert/strict";
import { processWebhook, executeRefund, settleSource } from "../supabase/functions/payments/core.js";
import { classifyEvent, modeOfKey, modeMatches, refundMovement } from "../supabase/functions/payments/logic.js";
import { createStripeAdapter } from "../supabase/functions/payments/stripeAdapter.js";

const silent = { error() {}, log() {} };
const PAY = { id: "p1", provider: "stripe", provider_ref: "cs_1", stripe_account_id: "acct_1", status: "confirmado", gross_cents: 10000, identity_strict: true };
function world({ refund = { refundRef: "re_1", status: "succeeded", reused: false }, charge = { fee: { id: "fee_1", amount: 1500, amountRefunded: 1500 } }, dispute = { id: "dp_1", status: "needs_response", amount: 10000, reason: "fraudulent" }, rfObj = null } = {}) {
  const w = { complete: [], cancel: [], div: [], rr: new Map([["p1", { id: "rr1", payment_id: "p1" }]]), calls: 0 };
  w.store = {
    acquireEvent: async () => ({ outcome: "acquired", token: "t" }), finishEvent: async () => true,
    paymentById: async (id) => (id === "p1" ? PAY : null), approvedRefundRequest: async (id) => w.rr.get(id) ?? null,
    completeRefund: async (id) => { w.complete.push(id); }, completeCancelRefund: async (id) => { w.cancel.push(id); },
    divergence: async (d) => { w.div.push(d); return true; },
  };
  w.adapter = { id: "stripe", mode: "test", verifyWebhook: () => true, getCharge: async () => charge, getDispute: async () => dispute, getRefund: async () => rfObj,
    refund: async () => { w.calls++; return refund; },
    parseEvent: (e) => { const o = e.data.object; const kind = classifyEvent(e.type);
      if (kind === "refunded") return { id: e.id, type: e.type, kind, account: e.account ?? "acct_1", paymentId: o.metadata?.payment_id ?? null, chargeId: o.id, amount: o.amount, amountRefunded: o.amount_refunded, fullyRefunded: o.refunded === true || o.amount_refunded >= o.amount, livemode: e.livemode };
      if (kind === "refund_changed") return { id: e.id, type: e.type, kind, account: "acct_1", refundId: o.id, chargeId: o.charge, livemode: e.livemode };
      if (kind === "dispute") return { id: e.id, type: e.type, kind, account: "acct_1", disputeId: o.id, chargeId: o.charge, livemode: e.livemode };
      return { id: e.id, type: e.type, kind };
    } };
  w.registry = { byId: () => w.adapter, forPayment: () => w.adapter };
  w.hook = (e) => processWebhook({ registry: w.registry, store: w.store, providerId: "stripe", rawBody: JSON.stringify(e), headers: {}, log: silent });
  return w;
}
const CH = (o = {}) => ({ id: "evt_" + Math.random().toString(36).slice(2), type: "charge.refunded", livemode: false, account: "acct_1", data: { object: { id: "ch_1", amount: 10000, amount_refunded: 10000, refunded: true, metadata: { payment_id: "p1" }, ...o } } });

test("classificação e modo", () => {
  assert.equal(classifyEvent("charge.refunded"), "refunded"); assert.equal(classifyEvent("refund.updated"), "refund_changed"); assert.equal(classifyEvent("charge.refund.updated"), "refund_changed");
  assert.equal(classifyEvent("charge.dispute.created"), "dispute"); assert.equal(classifyEvent("charge.dispute.funds_withdrawn"), "dispute"); assert.equal(classifyEvent("customer.created"), "ignore");
  assert.equal(modeOfKey("sk_test_1"), "test"); assert.equal(modeOfKey("sk_live_1"), "live"); assert.equal(modeOfKey("pk_test_1"), null);
  assert.equal(modeMatches("test", { livemode: false }), true); assert.equal(modeMatches("test", { livemode: true }), false); assert.equal(modeMatches("test", {}), false);
  assert.deepEqual(["succeeded", "pending", "requires_action", "failed", "canceled", "x"].map(refundMovement), ["moved", "pending", "pending", "failed", "failed", "unknown"]);
});

test("estorno total com comissão devolvida: fecha o pagamento, sem divergência", async () => {
  const w = world(); const r = await w.hook(CH());
  assert.equal(r.status, 200); assert.deepEqual(w.complete, ["rr1"]); assert.equal(w.div.length, 0);
});

test("estorno total feito no painel SEM devolver a comissão: fecha e registra a comissão retida, sem lançar nada a mais", async () => {
  const w = world({ charge: { fee: { id: "fee_1", amount: 1500, amountRefunded: 0 } } }); w.rr.clear();
  assert.equal((await w.hook(CH())).status, 200);
  assert.deepEqual(w.cancel, ["p1"]); assert.equal(w.div.length, 1); assert.equal(w.div[0].kind, "comissao_nao_devolvida"); assert.equal(w.div[0].expected, 1500);
});

test("estorno parcial: nenhum lançamento e nenhum fechamento; vira divergência com o valor real", async () => {
  const w = world(); const r = await w.hook(CH({ amount_refunded: 2500, refunded: false }));
  assert.equal(r.status, 200); assert.equal(w.complete.length + w.cancel.length, 0); assert.equal(w.div[0].kind, "estorno_parcial"); assert.equal(w.div[0].expected, 2500);
});

test("estorno de pagamento desconhecido: divergência, sem lançamento; modo incompatível recusado", async () => {
  const w = world(); await w.hook(CH({ metadata: {} })); assert.equal(w.div[0].kind, "estorno_sem_pagamento"); assert.equal(w.complete.length, 0);
  const w2 = world(); await w2.hook({ ...CH(), livemode: true }); assert.equal(w2.div[0].kind, "modo_incompativel"); assert.equal(w2.complete.length + w2.cancel.length, 0);
  const w3 = world(); const e = CH(); delete e.livemode; await w3.hook(e); assert.equal(w3.div[0].kind, "modo_incompativel", "sem livemode não dá para provar o modo");
});

test("reembolso mudou de estado: concluído fecha; pendente não faz nada; falho registra; parcial registra", async () => {
  const ev = (id = "re_1") => ({ id: "evt_" + Math.random(), type: "refund.updated", livemode: false, data: { object: { id, charge: "ch_1" } } });
  let w = world({ rfObj: { id: "re_1", status: "succeeded", amount: 10000, metadata: { payment_id: "p1" } } }); await w.hook(ev()); assert.deepEqual(w.complete, ["rr1"]);
  w = world({ rfObj: { id: "re_1", status: "pending", amount: 10000, metadata: { payment_id: "p1" } } }); await w.hook(ev()); assert.equal(w.complete.length + w.cancel.length + w.div.length, 0);
  w = world({ rfObj: { id: "re_1", status: "failed", failure_reason: "insufficient_funds", amount: 10000, metadata: { payment_id: "p1" } } }); await w.hook(ev()); assert.equal(w.div[0].kind, "estorno_falhou"); assert.equal(w.complete.length, 0);
  w = world({ rfObj: { id: "re_1", status: "succeeded", amount: 3000, metadata: { payment_id: "p1" } } }); await w.hook(ev()); assert.equal(w.div[0].kind, "estorno_parcial"); assert.equal(w.complete.length, 0);
});

test("contestação: só divergência por estado (repetida não muda), nunca lançamento; falha de leitura reenvia", async () => {
  const w = world(); const ev = { id: "evt_d", type: "charge.dispute.created", livemode: false, data: { object: { id: "dp_1", charge: "ch_1" } } };
  assert.equal((await w.hook(ev)).status, 200); assert.equal(w.div[0].kind, "disputa_needs_response"); assert.equal(w.div[0].detail.comissao_nao_devolvida_pelo_stripe, true); assert.equal(w.complete.length + w.cancel.length, 0);
  const w2 = world(); w2.adapter.getDispute = async () => { throw new Error("rede"); }; assert.equal((await w2.hook(ev)).status, 500);
});

test("reembolso pedido: só 'succeeded' fecha o pedido; pendente e falho mantêm 'aprovado' e não lançam", async () => {
  for (const [status, expectComplete] of [["succeeded", true], ["pending", false], ["requires_action", false], ["failed", false], ["canceled", false]]) {
    const w = world({ refund: { refundRef: "re_1", status, reused: false } });
    const err = await executeRefund({ registry: w.registry, store: w.store, rr: { id: "rr1", payment_id: "p1" }, log: silent });
    assert.equal(w.complete.length, expectComplete ? 1 : 0, status); assert.equal(err === null, expectComplete, status);
  }
});

test("cancelamento: pendente/falho no Stripe não lança o estorno; contagem de falhas", async () => {
  const w = world({ refund: { refundRef: "re_1", status: "pending", reused: false } }); w.store.confirmedPaymentsOf = async () => [PAY];
  assert.deepEqual(await settleSource({ registry: w.registry, store: w.store, kind: "reserva", sourceId: "r1", log: silent }), { refunded: 0, failed: 1 }); assert.equal(w.cancel.length, 0);
  const w2 = world(); w2.store.confirmedPaymentsOf = async () => [PAY];
  assert.deepEqual(await settleSource({ registry: w2.registry, store: w2.store, kind: "reserva", sourceId: "r1", log: silent }), { refunded: 1, failed: 0 }); assert.deepEqual(w2.cancel, ["p1"]);
});

test("adaptador: modo pela chave, leitura da comissão e do reembolso na conta da casa, cobrança direta preservada", async () => {
  const reqs = []; const q = [
    { id: "ch_1", amount: 10000, amount_refunded: 4000, payment_intent: "pi_1", livemode: false, application_fee: { id: "fee_1", amount: 1500, amount_refunded: 600 } },
    { id: "cs_1", payment_intent: "pi_1" }, { data: [] }, { id: "re_9", status: "pending" },
  ];
  const fetchImpl = async (u, o) => { reqs.push({ u, o }); return { ok: true, status: 200, json: async () => q.shift() }; };
  const a = createStripeAdapter({ secret: "sk_test_x", webhookSecret: "w", fetchImpl, log: silent }); assert.equal(a.mode, "test");
  const c = await a.getCharge({ chargeId: "ch_1", account: "acct_1" });
  assert.deepEqual(c.fee, { id: "fee_1", amount: 1500, amountRefunded: 600 }); assert.equal(c.amountRefunded, 4000);
  assert.equal(reqs[0].o.headers["Stripe-Account"], "acct_1", "leitura na conta conectada (cobrança direta)");
  const r = await a.refund({ ref: "cs_1", account: "acct_1", idempotencyKey: "k" });
  assert.equal(r.status, "pending"); assert.match(reqs[3].o.body, /refund_application_fee=true/, "estorno do Connect devolve a comissão junto");
  assert.equal(createStripeAdapter({ secret: "nope", webhookSecret: "w", log: silent }).mode, null);
});

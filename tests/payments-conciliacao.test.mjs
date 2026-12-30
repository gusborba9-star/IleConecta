// Stripe Connect (cobrança direta): estornos parciais/totais, comissão devolvida, contestações, reembolso pendente/falho, modo e conciliação diária.
// Nada vira lançamento sem movimento real; modo desconhecido/incompatível não altera nada financeiro; repetição, ordem e concorrência não duplicam.
import test from "node:test";
import assert from "node:assert/strict";
import { processWebhook, executeRefund, settleSource, reconcileCharge, reconcileDispute, reconcileRecent, sweep } from "../supabase/functions/payments/core.js";
import { classifyEvent, modeOfKey, modeMatches, modeProof, refundMovement } from "../supabase/functions/payments/logic.js";
import { createStripeAdapter } from "../supabase/functions/payments/stripeAdapter.js";

const silent = { error() {}, log() {} };
const PAY = { id: "p1", provider: "stripe", provider_ref: "cs_1", stripe_account_id: "acct_1", status: "confirmado", gross_cents: 10000, identity_strict: true, provider_charge_ref: "ch_1" };

/** Mundo em memória: o banco espelha as regras do SQL (0242): idempotência por id, 'total', 'aguarda_comissao', fechado = nada. */
function world({ mode = "test", charge = {}, refunds = [], feeRefunds = [], dispute = null, rfObj = null, refund = { refundRef: "re_1", status: "succeeded", reused: false } } = {}) {
  const w = { complete: [], cancel: [], div: [], ledger: new Map(), disputes: new Map(), movements: new Map(), rr: new Map([["p1", { id: "rr1", payment_id: "p1" }]]), calls: 0, pay: { ...PAY }, events: new Set() };
  w.state = { charge: { id: "ch_1", amount: 10000, amountRefunded: 0, livemode: false, metadata: { payment_id: "p1" }, fee: { id: "fee_1", amount: 1500, amountRefunded: 0, livemode: false }, ...charge }, refunds, feeRefunds, feeLivemode: false, dispute, rfObj };
  w.store = {
    acquireEvent: async ({ id }) => (w.events.has(id) ? { outcome: "done", token: null } : (w.events.add(id), { outcome: "acquired", token: "t" })), finishEvent: async () => true,
    paymentById: async (id) => (id === "p1" ? w.pay : null), paymentByChargeRef: async (_p, ref) => (ref === "ch_1" ? w.pay : null), approvedRefundRequest: async (id) => w.rr.get(id) ?? null,
    completeRefund: async (id) => { w.complete.push(id); w.pay.status = "estornado"; w.rr.clear(); }, completeCancelRefund: async (id) => { w.cancel.push(id); w.pay.status = "estornado"; },
    divergence: async (d) => { const k = `${d.mode}|${d.object}|${d.kind}`; const n = !w.div.some((x) => `${x.mode}|${x.object}|${x.kind}` === k); if (n) w.div.push(d); return n; },
    recordRefunds: async ({ mode: m, refunds: rs, feeRefunds: fs }) => {
      if (w.pay.status !== "confirmado") return "pagamento_encerrado";
      const fresh = rs.filter((r) => !w.ledger.has(`${m}|${r.id}`)), freshF = fs.filter((f) => !w.ledger.has(`${m}|${f.id}`));
      if (!fresh.length && !freshF.length) return "ja_registrado";
      const booked = [...w.ledger.values()]; const g = 10000 - booked.filter((x) => x.t === "refund").reduce((a, x) => a + x.amount, 0), f = 1500 - booked.filter((x) => x.t === "fee").reduce((a, x) => a + x.amount, 0);
      const c = 8500 - booked.filter((x) => x.t === "refund").reduce((a, x) => a + x.amount, 0) + booked.filter((x) => x.t === "fee").reduce((a, x) => a + x.amount, 0);
      const na = fresh.reduce((a, r) => a + r.amount, 0), nf = freshF.reduce((a, r) => a + r.amount, 0);
      if (na > g) return "excede_pago"; if (na === g) return "total"; if (nf > f) return "excede_comissao"; if (c - na + nf < 0) return "aguarda_comissao";
      for (const r of fresh) w.ledger.set(`${m}|${r.id}`, { t: "refund", amount: r.amount }); for (const x of freshF) w.ledger.set(`${m}|${x.id}`, { t: "fee", amount: x.amount });
      return "registrado";
    },
    refundTotals: async (_id, m) => { const v = [...w.ledger.entries()].filter(([k]) => k.startsWith(m + "|")).map(([, x]) => x); return { refunded_cents: v.filter((x) => x.t === "refund").reduce((a, x) => a + x.amount, 0), fee_refunded_cents: v.filter((x) => x.t === "fee").reduce((a, x) => a + x.amount, 0) }; },
    disputeUpsert: async (d) => { const rank = (s) => (["won", "lost", "warning_closed", "charge_refunded"].includes(s) ? 3 : ["under_review", "warning_under_review"].includes(s) ? 2 : 1); const cur = w.disputes.get(d.id); if (cur && rank(d.status) < rank(cur.status)) return "ignorado_antigo"; w.disputes.set(d.id, d); return cur ? "atualizado" : "novo"; },
    disputeMovement: async ({ balanceTx, netCents, category }) => { if (w.movements.has(balanceTx)) return "ja_registrado"; w.movements.set(balanceTx, { netCents, category }); return "registrado"; },
    // cursor da conciliação diária (espelha 0242: reserva, cursor só avança, repetição, ciclo)
    reconcileClaim: async () => { const r = w.rc; if (r.lease) return { status: "ocupado" }; const open = r.started && !r.complete; if (!open && !r.retry.length && r.started && !r.expired) return { status: "em_dia" };
      if (!open && !r.retry.length) { r.started = Date.now(); r.complete = false; r.cursor = null; } r.lease = true; return { status: "ok", ciclo_aberto: !r.complete, since: new Date(Date.now() - 3 * 86400000).toISOString(), cursor: r.cursor, retry: r.retry }; },
    reconcileAccounts: async ({ after, limit }) => w.accounts.filter((a) => !after || a > after).slice(0, limit),
    reconcileAdvance: async ({ cursor, retry, finished, release }) => { const r = w.rc; if (finished) { r.cursor = null; r.complete = true; } else if (cursor) r.cursor = cursor; r.retry = retry ?? []; if (release) r.lease = false; },
  };
  w.rc = { started: null, complete: true, cursor: null, retry: [], lease: false }; w.accounts = ["acct_1", "acct_2"];
  w.adapter = { id: "stripe", mode, verifyWebhook: () => true,
    getCharge: async () => w.state.charge, getDispute: async () => { if (w.state.dispute instanceof Error) throw w.state.dispute; return w.state.dispute; }, getRefund: async () => w.state.rfObj,
    refundsOfCharge: async () => ({ items: w.state.refunds, complete: true }), feeRefunds: async () => ({ livemode: w.state.feeLivemode, items: w.state.feeRefunds, complete: true }),
    listSince: async ({ kind, account }) => (account === "acct_1" ? { items: kind === "refunds" ? w.state.refunds : w.state.dispute ? [w.state.dispute] : [], complete: true } : { items: [], complete: true }),
    refund: async () => { w.calls++; return refund; },
    getCheckout: async () => ({ ref: "cs_1", livemode: false, paid: true, status: "complete" }),
    parseEvent: (e) => { const o = e.data.object; const kind = classifyEvent(e.type); const base = { id: e.id, type: e.type, kind, account: e.account ?? "acct_1", livemode: e.livemode };
      if (kind === "refunded") return { ...base, chargeId: o.id, paymentId: o.metadata?.payment_id ?? null };
      if (kind === "refund_changed") return { ...base, refundId: o.id, chargeId: o.charge };
      if (kind === "dispute") return { ...base, disputeId: o.id, chargeId: o.charge };
      if (kind === "paid_candidate") return { ...base, ref: o.id, paid: true, paymentId: o.metadata?.payment_id };
      if (kind === "failed") return { ...base, ref: o.id, paymentId: o.metadata?.payment_id };
      return base; } };
  w.registry = { byId: () => w.adapter, forPayment: () => w.adapter };
  w.hook = (e) => processWebhook({ registry: w.registry, store: w.store, providerId: "stripe", rawBody: JSON.stringify(e), headers: {}, log: silent });
  return w;
}
const RF = (id, amount, o = {}) => ({ id, status: "succeeded", amount, charge: "ch_1", balance_transaction: `txn_${id}`, ...o });
const FE = (id, amount) => ({ id, amount, balance_transaction: `txn_${id}` });
let n = 0;
const CHG = (o = {}, livemode = false) => ({ id: "evt_" + ++n, type: "charge.refunded", livemode, account: "acct_1", data: { object: { id: "ch_1", amount: 10000, metadata: { payment_id: "p1" }, ...o } } });
const RFE = (id = "re_p0001", livemode = false) => ({ id: "evt_" + ++n, type: "refund.updated", livemode, account: "acct_1", data: { object: { id, charge: "ch_1" } } });
const DPE = (livemode = false) => ({ id: "evt_" + ++n, type: "charge.dispute.created", livemode, account: "acct_1", data: { object: { id: "dp_1", charge: "ch_1" } } });
const noChange = (w) => w.complete.length + w.cancel.length === 0 && w.ledger.size === 0 && w.movements.size === 0 && w.disputes.size === 0;

test("classificação, modo e prova de modo", () => {
  assert.equal(classifyEvent("charge.refunded"), "refunded"); assert.equal(classifyEvent("refund.updated"), "refund_changed"); assert.equal(classifyEvent("charge.refund.updated"), "refund_changed");
  assert.equal(classifyEvent("charge.dispute.created"), "dispute"); assert.equal(classifyEvent("charge.dispute.funds_withdrawn"), "dispute"); assert.equal(classifyEvent("customer.created"), "ignore");
  assert.equal(modeOfKey("sk_test_1"), "test"); assert.equal(modeOfKey("sk_live_1"), "live"); assert.equal(modeOfKey("pk_test_1"), null);
  assert.equal(modeMatches("test", { livemode: false }), true); assert.equal(modeMatches("test", { livemode: true }), false); assert.equal(modeMatches("test", {}), false);
  assert.equal(modeProof("test", { livemode: false }, { livemode: false }), "test"); assert.equal(modeProof("live", { livemode: true }), "live");
  for (const bad of [[null, { livemode: false }], ["test", { livemode: true }], ["test", { livemode: false }, {}], ["test", { livemode: "false" }], ["test", {}], ["desconhecido", { livemode: false }], ["test"]]) assert.equal(modeProof(...bad), null, JSON.stringify(bad));
  assert.deepEqual(["succeeded", "pending", "requires_action", "failed", "canceled", "x"].map(refundMovement), ["moved", "pending", "pending", "failed", "failed", "unknown"]);
});

// ---------- modo: nenhum evento incompatível gera alteração financeira ----------
for (const [nome, ev] of [["estorno", () => CHG()], ["reembolso", () => RFE()], ["contestação", () => DPE()]]) {
  test(`modo: aviso de ${nome} de outro modo (live na chave de teste) não altera nada financeiro`, async () => {
    const w = world({ charge: { amountRefunded: 10000 }, refunds: [RF("re_p0001", 10000)], dispute: { id: "dp_1", status: "needs_response", amount: 10000, livemode: false, charge: "ch_1", balance_transactions: [{ id: "txn_d0001", net: -11500, reporting_category: "dispute" }] } });
    const e = ev(); e.livemode = true; const r = await w.hook(e);
    assert.equal(r.status, 200); assert.equal(r.body.rejected, true); assert.ok(noChange(w)); assert.equal(w.div[0].kind, "modo_incompativel");
  });
  test(`modo: aviso de ${nome} SEM livemode falha de forma segura`, async () => {
    const w = world({ charge: { amountRefunded: 10000 }, refunds: [RF("re_p0001", 10000)], dispute: { id: "dp_1", status: "needs_response", amount: 10000, livemode: false, charge: "ch_1" } });
    const e = ev(); delete e.livemode; const r = await w.hook(e);
    assert.equal(r.body.rejected, true); assert.ok(noChange(w));
  });
}
test("modo: chave de modo desconhecido (nem test nem live) rejeita tudo e nunca assume test", async () => {
  const w = world({ mode: null, charge: { amountRefunded: 10000 }, refunds: [RF("re_p0001", 10000)] });
  for (const e of [CHG(), RFE(), DPE()]) { const r = await w.hook(e); assert.equal(r.body.rejected, true); }
  assert.ok(noChange(w)); assert.equal(w.div.length, 0, "sem modo conhecido nem divergência é gravada com modo presumido");
});
test("modo: evento correto mas cobrança relida de outro modo não altera nada", async () => {
  const w = world({ charge: { amountRefunded: 10000, livemode: true }, refunds: [RF("re_p0001", 10000)] });
  const r = await w.hook(CHG()); assert.equal(r.status, 200); assert.ok(noChange(w)); assert.equal(w.div[0].kind, "modo_incompativel");
  const w2 = world({ charge: { amountRefunded: 10000, livemode: undefined }, refunds: [RF("re_p0001", 10000)] }); await w2.hook(CHG()); assert.ok(noChange(w2), "livemode ausente na cobrança relida");
});
test("modo: comissão (application fee) de outro modo não altera nada", async () => {
  const w = world({ charge: { amountRefunded: 4000 }, refunds: [RF("re_p0001", 4000)] }); w.state.feeLivemode = true;
  await w.hook(CHG()); assert.ok(noChange(w)); assert.equal(w.div[0].kind, "modo_incompativel");
});
test("modo: contestação relida de outro modo (evento ok) não grava ciclo nem movimento", async () => {
  const w = world({ dispute: { id: "dp_1", status: "lost", amount: 10000, livemode: true, charge: "ch_1", balance_transactions: [{ id: "txn_d0001", net: -11500, reporting_category: "dispute" }] } });
  await w.hook(DPE()); assert.ok(noChange(w)); assert.equal(w.div[0].kind, "modo_incompativel");
});
test("modo: pagamento aprovado e falho — aviso incompatível, ausente ou sessão relida incompatível não confirmam nem falham", async () => {
  for (const [type, fn] of [["checkout.session.completed", "confirm"], ["checkout.session.expired", "fail"]]) {
    const mk = () => { const w = world(); w.confirmed = 0; w.failed = 0; w.store.confirm = async () => { w.confirmed++; return "confirmado"; }; w.store.failPending = async () => { w.failed++; }; w.store.paymentByRef = async () => ({ ...PAY, status: "pendente" }); w.store.recordFee = async () => {}; w.adapter.getCheckout = async () => ({ ref: "cs_1", livemode: false, paid: fn === "confirm", status: "complete" }); return w; };
    const ev = (live) => ({ id: "evt_" + ++n, type, livemode: live, account: "acct_1", data: { object: { id: "cs_1", payment_status: fn === "confirm" ? "paid" : "unpaid", metadata: { payment_id: "p1" } } } });
    let w = mk(); await w.hook(ev(true)); assert.equal(w.confirmed + w.failed, 0, `${type}: aviso live`);
    w = mk(); const e = ev(false); delete e.livemode; await w.hook(e); assert.equal(w.confirmed + w.failed, 0, `${type}: sem livemode`);
    w = mk(); w.adapter.getCheckout = async () => ({ ref: "cs_1", livemode: true, paid: fn === "confirm", status: "complete" }); await w.hook(ev(false)); assert.equal(w.confirmed + w.failed, 0, `${type}: sessão relida live`);
    w = mk(); w.adapter.getCheckout = async () => ({ ref: "cs_1", paid: fn === "confirm", status: "complete" }); await w.hook(ev(false)); assert.equal(w.confirmed + w.failed, 0, `${type}: sessão relida sem livemode`);
    w = mk(); await w.hook(ev(false)); assert.equal(w.confirmed + w.failed, 1, `${type}: tudo compatível altera uma vez`);
  }
});

// ---------- reembolsos ----------
test("estorno total com comissão devolvida: fecha o pagamento, sem divergência", async () => {
  const w = world({ charge: { amountRefunded: 10000, fee: { id: "fee_1", amount: 1500, amountRefunded: 1500, livemode: false } }, refunds: [RF("re_p0001", 10000)], feeRefunds: [FE("fr_0001", 1500)] });
  const r = await w.hook(CHG()); assert.equal(r.status, 200); assert.deepEqual(w.complete, ["rr1"]); assert.equal(w.div.length, 0);
});
test("estorno total feito no painel SEM devolver a comissão: fecha e registra a comissão retida, sem lançar nada a mais", async () => {
  const w = world({ charge: { amountRefunded: 10000 }, refunds: [RF("re_p0001", 10000)] }); w.rr.clear();
  assert.equal((await w.hook(CHG())).status, 200); assert.deepEqual(w.cancel, ["p1"]);
  const d = w.div.find((x) => x.kind === "comissao_nao_devolvida"); assert.ok(d); assert.equal(d.expected, 1500); assert.equal(w.ledger.size, 0);
});
test("estorno parcial CONCLUÍDO é lançado (estorno + comissão devolvida juntos); não fecha o pagamento", async () => {
  const w = world({ charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } }, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] });
  assert.equal((await w.hook(CHG())).status, 200);
  assert.equal(w.complete.length + w.cancel.length, 0); assert.equal(w.ledger.size, 2); assert.equal(w.ledger.get("test|re_p0001").amount, 4000); assert.equal(w.ledger.get("test|fr_0001").amount, 600);
  assert.equal(w.div.length, 0, "valores reais conferem: nenhuma divergência");
});
test("parcial sem devolução da comissão: lança o que é da casa só quando o saldo da casa comporta; senão divergência", async () => {
  const w = world({ charge: { amountRefunded: 4000 }, refunds: [RF("re_p0001", 4000)] });
  await w.hook(CHG()); assert.equal(w.ledger.size, 1); assert.ok(w.div.some((d) => d.kind === "comissao_nao_devolvida" && d.expected === 600));
  const w2 = world({ charge: { amountRefunded: 9000 }, refunds: [RF("re_p0001", 9000)] });
  await w2.hook(CHG()); assert.equal(w2.ledger.size, 0, "casa ficaria negativa: nada lançado"); assert.ok(w2.div.some((d) => d.kind === "estorno_sem_comissao_devolvida"));
});
test("parcial pendente, falho ou cancelado NÃO vira lançamento (só o 'succeeded' é dinheiro que saiu)", async () => {
  for (const status of ["pending", "requires_action", "failed", "canceled"]) {
    const w = world({ charge: { amountRefunded: 0 }, refunds: [RF("re_p0001", 4000, { status })] }); await w.hook(CHG());
    assert.equal(w.ledger.size, 0, status); assert.equal(w.complete.length + w.cancel.length, 0, status);
    if (status === "failed" || status === "canceled") assert.ok(w.div.some((d) => d.kind === "estorno_falhou"), status); else assert.equal(w.div.length, 0, status);
  }
});
test("repetição, fora de ordem e duas parciais: cada objeto do Stripe é lançado uma única vez", async () => {
  const w = world({ charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } }, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] });
  await w.hook(CHG()); await w.hook(CHG()); await w.hook(RFE()); await w.hook(RFE());
  assert.equal(w.ledger.size, 2);
  // segunda parcial chega antes do aviso da primeira ser reprocessado
  w.state.charge.amountRefunded = 6000; w.state.charge.fee.amountRefunded = 900; w.state.refunds = [RF("re_p0002", 2000), RF("re_p0001", 4000)]; w.state.feeRefunds = [FE("fr_0002", 300), FE("fr_0001", 600)];
  await w.hook(RFE("re_p0002")); await w.hook(CHG()); await w.hook(RFE("re_p0001"));
  assert.equal(w.ledger.size, 4); assert.equal([...w.ledger.values()].filter((x) => x.t === "refund").reduce((a, x) => a + x.amount, 0), 6000);
  assert.equal(w.div.filter((d) => d.kind.startsWith("livro_")).length, 0);
});
test("parcial concluída depois total: o fechamento é chamado uma vez e o parcial não é lançado de novo", async () => {
  const w = world({ charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } }, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] });
  await w.hook(CHG()); assert.equal(w.ledger.size, 2);
  w.state.charge.amountRefunded = 10000; w.state.charge.fee.amountRefunded = 1500; w.state.refunds = [RF("re_p0001", 4000), RF("re_p0002", 6000)]; w.state.feeRefunds = [FE("fr_0001", 600), FE("fr_0002", 900)];
  await w.hook(CHG()); await w.hook(CHG());
  assert.deepEqual(w.complete, ["rr1"], "fecha uma única vez"); assert.equal(w.ledger.size, 2, "o restante é lançado pelo fechamento, não aqui");
});
test("o livro que não bate com o Stripe vira divergência (nunca ajuste automático)", async () => {
  const w = world({ charge: { amountRefunded: 4000 }, refunds: [RF("re_p0001", 4000)] }); w.store.recordRefunds = async () => "registrado"; // o banco disse que lançou, mas os totais não batem
  await w.hook(CHG()); assert.ok(w.div.some((d) => d.kind === "livro_diverge_do_stripe_estorno" && d.expected === 4000 && d.ledger === 0));
});
test("estorno de pagamento desconhecido: divergência, sem lançamento", async () => {
  const w = world({ charge: { amountRefunded: 10000, metadata: {} }, refunds: [RF("re_p0001", 10000)] }); w.store.paymentByChargeRef = async () => null;
  await w.hook(CHG({ metadata: {} })); assert.equal(w.div[0].kind, "estorno_sem_pagamento"); assert.ok(noChange(w));
});
test("conta de origem diferente da registrada: rejeitado, sem lançamento", async () => {
  const w = world({ charge: { amountRefunded: 4000 }, refunds: [RF("re_p0001", 4000)] });
  const e = CHG(); e.account = "acct_OUTRA"; const r = await w.hook(e); assert.equal(r.body.rejected, true); assert.ok(noChange(w));
});
test("falha de leitura no Stripe: 500 (reenvio) e a repetição conclui sem duplicar", async () => {
  const w = world({ charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } }, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] });
  const orig = w.adapter.refundsOfCharge; w.adapter.refundsOfCharge = async () => { throw new Error("rede"); };
  const e = CHG(); assert.equal((await w.hook(e)).status, 500); assert.equal(w.ledger.size, 0);
  w.adapter.refundsOfCharge = orig; w.events.delete(e.id); assert.equal((await w.hook(e)).status, 200); assert.equal(w.ledger.size, 2);
});
test("concorrência: 10 entregas simultâneas do mesmo estorno lançam uma única vez", async () => {
  const w = world({ charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } }, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] });
  await Promise.all(Array.from({ length: 10 }, () => reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent })));
  assert.equal(w.ledger.size, 2);
});
test("reembolso mudou de estado: concluído parcial lança; pendente não faz nada; falho registra", async () => {
  let w = world({ charge: { amountRefunded: 3000 }, refunds: [RF("re_p0001", 3000)], rfObj: RF("re_p0001", 3000) }); await w.hook(RFE()); assert.equal(w.ledger.size, 1);
  w = world({ refunds: [RF("re_p0001", 3000, { status: "pending" })], rfObj: RF("re_p0001", 3000, { status: "pending" }) }); await w.hook(RFE()); assert.ok(noChange(w)); assert.equal(w.div.length, 0);
  w = world({ refunds: [RF("re_p0001", 3000, { status: "failed", failure_reason: "insufficient_funds" })], rfObj: RF("re_p0001", 3000, { status: "failed" }) }); await w.hook(RFE()); assert.equal(w.div[0].kind, "estorno_falhou"); assert.ok(noChange(w));
});

// ---------- contestações ----------
const DP = (o = {}) => ({ id: "dp_1", status: "needs_response", amount: 10000, reason: "fraudulent", livemode: false, charge: "ch_1", created: 1766000000, evidence_details: { due_by: 1766600000 }, balance_transactions: [], ...o });
test("contestação: ciclo persistido; sem transação real nada entra no livro; a comissão não é tocada", async () => {
  const w = world({ dispute: DP() }); assert.equal((await w.hook(DPE())).status, 200);
  assert.equal(w.disputes.get("dp_1").status, "needs_response"); assert.equal(w.movements.size, 0); assert.equal(w.ledger.size, 0); assert.equal(w.complete.length + w.cancel.length, 0);
  assert.ok(w.div.some((d) => d.kind === "disputa_needs_response" && d.detail.comissao_nao_devolvida_pelo_stripe === true));
});
test("contestação: retirada e devolução comprovadas por transações reais entram uma vez cada; repetição não duplica", async () => {
  const w = world({ dispute: DP({ status: "won", balance_transactions: [{ id: "txn_d0001", net: -11500, reporting_category: "dispute" }, { id: "txn_d0002", net: 10000, reporting_category: "dispute_reversal" }, { id: "txn_x0001", net: -5, reporting_category: "fee" }] }) });
  await w.hook(DPE()); await w.hook(DPE()); await reconcileDispute({ store: w.store, adapter: w.adapter, disputeId: "dp_1", account: "acct_1", log: silent });
  assert.equal(w.movements.size, 2); assert.equal(w.movements.get("txn_d0001").netCents, -11500); assert.equal(w.movements.get("txn_d0002").category, "dispute_reversal");
});
test("contestação fora de ordem: estado antigo não regride o ciclo", async () => {
  const w = world({ dispute: DP({ status: "lost" }) }); await w.hook(DPE());
  w.state.dispute = DP({ status: "needs_response" }); await w.hook(DPE());
  assert.equal(w.disputes.get("dp_1").status, "lost");
});
test("contestação sem pagamento: ciclo persistido sem vínculo e movimento NÃO entra no livro", async () => {
  const w = world({ dispute: DP({ balance_transactions: [{ id: "txn_d0001", net: -11500, reporting_category: "dispute" }] }) }); w.store.paymentByChargeRef = async () => null; w.state.charge.metadata = {};
  await w.hook(DPE()); assert.equal(w.movements.size, 0); assert.ok(w.div.some((d) => d.kind === "disputa_sem_pagamento"));
});
test("contestação: falha de leitura reenvia (500)", async () => {
  const w = world({ dispute: new Error("rede") }); assert.equal((await w.hook(DPE())).status, 500);
});

// ---------- conciliação diária independente de aviso ----------
test("conciliação diária: lê refunds e disputas por conta, lança o que faltou sem aviso e é idempotente", async () => {
  const w = world({ charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } }, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)], dispute: DP({ balance_transactions: [{ id: "txn_d0001", net: -11500, reporting_category: "dispute" }] }) });
  const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.accounts, 2); assert.equal(o.refunds_charges, 1); assert.equal(o.disputes, 1); assert.equal(o.errors.length, 0); assert.equal(w.ledger.size, 2); assert.equal(w.movements.size, 1); assert.equal(o.skipped, 0);
  await reconcileRecent({ registry: w.registry, store: w.store, log: silent }); assert.equal(w.ledger.size, 2); assert.equal(w.movements.size, 1);
});
test("conciliação diária: erro numa conta não derruba as outras; janela incompleta é reportada como parcial", async () => {
  const w = world({ refunds: [RF("re_p0001", 4000)], charge: { amountRefunded: 4000 } });
  const base = w.adapter.listSince; w.adapter.listSince = async (a) => { if (a.account === "acct_1") throw new Error("rede"); return { items: [], complete: false }; };
  const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.errors.length, 1); assert.equal(o.incomplete, true); assert.equal(o.skipped, 1); w.adapter.listSince = base;
});
test("conciliação diária: chave de modo desconhecido não executa; orçamento de tempo esgotado fica 'incompleto'", async () => {
  const w = world({ mode: null }); const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent }); assert.equal(o.accounts, 0); assert.equal(o.errors.length, 1);
  const w2 = world(); const o2 = await reconcileRecent({ registry: w2.registry, store: w2.store, budgetMs: -1, log: silent }); assert.equal(o2.incomplete, true); assert.equal(o2.accounts, 0);
});
test("rotina: sweep com action=reconcile executa a conciliação diária", async () => {
  const w = world({ refunds: [], charge: {} }); const o = await sweep({ registry: w.registry, store: w.store, action: "reconcile", log: silent }); assert.equal(o.accounts, 2);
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
  assert.deepEqual(await settleSource({ registry: w2.registry, store: w2.store, kind: "reserva", sourceId: "r1", log: silent }), { refunded: 1, failed: 0 }); assert.deepEqual([w2.complete, w2.cancel], [["rr1"], []], "conclui o pedido que o cancelamento abriu");
  const w3 = world(); w3.rr.clear(); w3.store.confirmedPaymentsOf = async () => [PAY];
  assert.deepEqual(await settleSource({ registry: w3.registry, store: w3.store, kind: "reserva", sourceId: "r1", log: silent }), { refunded: 1, failed: 0 }); assert.deepEqual([w3.complete, w3.cancel], [[], ["p1"]], "sem pedido aberto, caminho direto");
});

test("adaptador: modo pela chave, leitura da comissão/reembolsos na conta da casa e devoluções de comissão na plataforma; cobrança direta preservada", async () => {
  const reqs = []; const q = [
    { id: "ch_1", amount: 10000, amount_refunded: 4000, payment_intent: "pi_1", livemode: false, application_fee: { id: "fee_1", amount: 1500, amount_refunded: 600, livemode: false } },
    { data: [{ id: "re_1" }], has_more: false }, { id: "fee_1", livemode: false }, { data: [{ id: "fr_1", amount: 600 }], has_more: false },
    { id: "cs_1", payment_intent: "pi_1" }, { data: [] }, { id: "re_9", status: "pending" },
  ];
  const fetchImpl = async (u, o) => { reqs.push({ u, o }); return { ok: true, status: 200, json: async () => q.shift() }; };
  const a = createStripeAdapter({ secret: "sk_test_x", webhookSecret: "w", fetchImpl, log: silent }); assert.equal(a.mode, "test");
  const c = await a.getCharge({ chargeId: "ch_1", account: "acct_1" });
  assert.deepEqual(c.fee, { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false }); assert.equal(c.amountRefunded, 4000);
  assert.equal(reqs[0].o.headers["Stripe-Account"], "acct_1", "leitura na conta conectada (cobrança direta)");
  const rl = await a.refundsOfCharge({ chargeId: "ch_1", account: "acct_1" }); assert.equal(rl.items.length, 1); assert.equal(reqs[1].o.headers["Stripe-Account"], "acct_1");
  const fr = await a.feeRefunds({ feeId: "fee_1" }); assert.equal(fr.livemode, false); assert.equal(fr.items[0].id, "fr_1"); assert.equal(reqs[2].o.headers["Stripe-Account"], undefined, "comissão é objeto da plataforma");
  const r = await a.refund({ ref: "cs_1", account: "acct_1", idempotencyKey: "k" });
  assert.equal(r.status, "pending"); assert.match(reqs[6].o.body, /refund_application_fee=true/, "estorno do Connect devolve a comissão junto");
  assert.equal(createStripeAdapter({ secret: "nope", webhookSecret: "w", log: silent }).mode, null);
});

// ---------- prova de movimentação: balance_transaction real em cada estorno e devolução de comissão ----------
const PART = { charge: { amountRefunded: 4000, fee: { id: "fee_1", amount: 1500, amountRefunded: 600, livemode: false } } };
for (const [nome, ref, fee] of [
  ["estorno sem balance_transaction", RF("re_p0001", 4000, { balance_transaction: null }), FE("fr_0001", 600)],
  ["estorno com balance_transaction que não é txn_", RF("re_p0001", 4000, { balance_transaction: "re_p0001" }), FE("fr_0001", 600)],
  ["devolução de comissão sem balance_transaction", RF("re_p0001", 4000), { id: "fr_0001", amount: 600, balance_transaction: null }],
]) {
  test(`prova: ${nome} — nada é lançado, vira divergência e aguarda`, async () => {
    const w = world({ ...PART, refunds: [ref], feeRefunds: [fee] });
    const r = await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent });
    assert.equal(r.outcome, "aguarda_balance_transaction"); assert.equal(w.ledger.size, 0); assert.equal(w.complete.length + w.cancel.length, 0);
    assert.ok(w.div.some((d) => d.kind === "sem_balance_transaction"));
  });
}
test("prova: estorno TOTAL sem balance_transaction não fecha o pagamento; com a transação, fecha", async () => {
  const w = world({ charge: { amountRefunded: 10000, fee: { id: "fee_1", amount: 1500, amountRefunded: 1500, livemode: false } }, refunds: [RF("re_p0001", 10000, { balance_transaction: null })], feeRefunds: [FE("fr_0001", 1500)] });
  let r = await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent });
  assert.equal(r.outcome, "aguarda_balance_transaction"); assert.equal(w.complete.length, 0); assert.equal(w.pay.status, "confirmado");
  w.state.refunds = [RF("re_p0001", 10000)]; r = await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent });
  assert.equal(r.outcome, "total"); assert.equal(w.complete.length, 1);
});
test("prova: aguardando a transação, a repetição seguinte lança uma única vez (balance_transaction expandida também vale)", async () => {
  const w = world({ ...PART, refunds: [RF("re_p0001", 4000, { balance_transaction: null })], feeRefunds: [FE("fr_0001", 600)] });
  await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent }); assert.equal(w.ledger.size, 0);
  w.state.refunds = [RF("re_p0001", 4000, { balance_transaction: { id: "txn_re_p0001", net: -4000 } })];
  assert.equal((await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent })).outcome, "registrado"); assert.equal(w.ledger.size, 2);
  await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent }); assert.equal(w.ledger.size, 2);
});
test("prova: o banco também recusa (defesa em profundidade) e o núcleo registra divergência", async () => {
  const w = world({ ...PART, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] }); w.store.recordRefunds = async () => "sem_balance_transaction";
  assert.equal((await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent })).outcome, "sem_balance_transaction");
  assert.ok(w.div.some((d) => d.kind === "sem_balance_transaction"));
});

// ---------- completude da leitura: resultado parcial nunca é declarado conciliado ----------
test("paginação: lista de estornos incompleta → parcial, sem lançar nem fechar; completa → concilia", async () => {
  const w = world({ ...PART, refunds: [RF("re_p0001", 4000)], feeRefunds: [FE("fr_0001", 600)] });
  const ok = w.adapter.refundsOfCharge; w.adapter.refundsOfCharge = async () => ({ items: w.state.refunds, complete: false });
  const r = await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent });
  assert.equal(r.outcome, "parcial"); assert.equal(w.ledger.size, 0); assert.ok(w.div.some((d) => d.kind === "conciliacao_parcial"));
  w.adapter.refundsOfCharge = ok; assert.equal((await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent })).outcome, "registrado");
});
test("paginação: devoluções de comissão incompletas → parcial (nem total fecha)", async () => {
  const w = world({ charge: { amountRefunded: 10000, fee: { id: "fee_1", amount: 1500, amountRefunded: 1500, livemode: false } }, refunds: [RF("re_p0001", 10000)], feeRefunds: [FE("fr_0001", 1500)] });
  w.adapter.feeRefunds = async () => ({ livemode: false, items: w.state.feeRefunds, complete: false });
  const r = await reconcileCharge({ store: w.store, adapter: w.adapter, chargeId: "ch_1", account: "acct_1", log: silent });
  assert.equal(r.outcome, "parcial"); assert.equal(w.complete.length, 0); assert.equal(w.ledger.size, 0);
});
test("paginação (adaptador): segue starting_after até o fim; estoura o teto → complete:false; devolução de comissão sem conta conectada", async () => {
  const reqs = []; const mk = (n, more, from = 0) => ({ data: Array.from({ length: n }, (_, i) => ({ id: `re_${from + i}` })), has_more: more });
  const q = [mk(100, true, 0), mk(100, true, 100), mk(30, false, 200)];
  const a = createStripeAdapter({ secret: "sk_test_x", webhookSecret: "w", fetchImpl: async (u, o) => { reqs.push({ u, o }); return { ok: true, status: 200, json: async () => q.shift() }; }, log: silent });
  const r = await a.refundsOfCharge({ chargeId: "ch_1", account: "acct_1" });
  assert.equal(r.items.length, 230); assert.equal(r.complete, true); assert.match(reqs[1].u, /starting_after=re_99/); assert.match(reqs[2].u, /starting_after=re_199/); assert.equal(reqs[2].o.headers["Stripe-Account"], "acct_1");
  q.push(mk(100, true, 0), mk(100, true, 100)); const cut = await a.refundsOfCharge({ chargeId: "ch_1", account: "acct_1", maxPages: 2 }); assert.equal(cut.complete, false); assert.equal(cut.items.length, 200);
  reqs.length = 0; q.push({ id: "fee_1", livemode: false }, mk(100, true, 0), mk(5, false, 100));
  const f = await a.feeRefunds({ feeId: "fee_1" }); assert.equal(f.items.length, 105); assert.equal(f.complete, true); assert.ok(reqs.every((x) => x.o.headers["Stripe-Account"] === undefined));
  q.push(mk(100, true, 0), { data: [], has_more: true }); const bad = await a.listSince({ kind: "disputes", sinceSec: 1, account: "acct_1" }); assert.equal(bad.complete, false, "página vazia com has_more não é fim");
});

// ---------- conciliação diária: todas as contas, cursor, retomada, repetição ----------
const many = (n) => Array.from({ length: n }, (_, i) => `acct_${String(i + 10).padStart(3, "0")}`);
test("diária: percorre TODAS as contas elegíveis em várias rodadas, sem pular nem repetir, e depois fica em dia", async () => {
  const w = world(); w.accounts = many(25); const seen = []; w.adapter.listSince = async ({ account, kind }) => { if (kind === "refunds") seen.push(account); return { items: [], complete: true }; };
  let runs = 0, o;
  do { o = await reconcileRecent({ registry: w.registry, store: w.store, maxAccounts: 10, pageSize: 4, log: silent }); runs++; } while (!o.finished && runs < 10);
  assert.equal(runs, 3); assert.deepEqual(seen, w.accounts); assert.equal(o.skipped, 0);
  const again = await reconcileRecent({ registry: w.registry, store: w.store, log: silent }); assert.equal(again.status, "em_dia"); assert.equal(seen.length, 25);
});
test("diária: orçamento de tempo curto retoma do cursor (rodada incompleta é reportada como parcial)", async () => {
  const w = world(); w.accounts = many(6); const seen = []; w.adapter.listSince = async ({ account, kind }) => { if (kind === "refunds") seen.push(account); await new Promise((r) => setTimeout(r, 5)); return { items: [], complete: true }; };
  const a = await reconcileRecent({ registry: w.registry, store: w.store, budgetMs: 12, pageSize: 2, log: silent });
  assert.equal(a.incomplete, true); assert.equal(a.finished, false); assert.equal(a.skipped, 1); assert.ok(seen.length >= 1 && seen.length < 6);
  const before = seen.length; await reconcileRecent({ registry: w.registry, store: w.store, budgetMs: 10000, log: silent });
  assert.deepEqual(seen, w.accounts, "continuou do cursor: todas uma única vez"); assert.ok(before < 6);
});
test("diária: rodada simultânea é recusada (reserva) e não processa nada", async () => {
  const w = world(); w.rc.lease = true; const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.status, "ocupado"); assert.equal(o.accounts, 0); assert.equal(o.incomplete, true);
});
test("diária: conta com leitura parcial não é dada como conciliada — repete e, após 5 tentativas, vira divergência", async () => {
  const w = world(); w.accounts = ["acct_1"]; w.adapter.listSince = async () => ({ items: [], complete: false });
  let o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.incomplete, true); assert.equal(o.retry, 1); assert.equal(o.finished, false); assert.deepEqual(w.rc.retry, [{ a: "acct_1", n: 1 }]);
  for (let i = 0; i < 5; i++) { w.rc.expired = true; o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent }); }
  assert.ok(w.div.some((d) => d.kind === "conciliacao_conta_incompleta")); assert.equal(w.rc.retry.length, 0);
});
test("diária: cobrança parcial/sem prova numa conta mantém a conta na repetição; depois de corrigida, concilia", async () => {
  const w = world({ ...PART, refunds: [RF("re_p0001", 4000, { balance_transaction: null })], feeRefunds: [FE("fr_0001", 600)] }); w.accounts = ["acct_1"];
  let o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent }); assert.equal(o.retry, 1); assert.equal(w.ledger.size, 0);
  w.state.refunds = [RF("re_p0001", 4000)]; w.rc.expired = true; o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.retry, 0); assert.equal(w.ledger.size, 2); assert.equal(o.finished, true);
});
test("diária: erro numa conta não impede as seguintes; a conta com erro fica para repetir", async () => {
  const w = world(); w.accounts = many(3); const seen = []; w.adapter.listSince = async ({ account, kind }) => { if (kind === "refunds") seen.push(account); if (account === w.accounts[0]) throw new Error("rede"); return { items: [], complete: true }; };
  const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(seen.length, 3); assert.equal(o.errors.length, 1); assert.equal(o.retry, 1); assert.equal(o.finished, false);
});

test("diária: conta com cobrança antiga, sem pagamento recente, e disputa criada agora é encontrada e lançada", async () => {
  const w = world({ dispute: DP({ balance_transactions: [{ id: "txn_d0001", net: -11500, reporting_category: "dispute" }] }) });
  w.accounts = ["acct_1"]; // a única conta elegível não tem pagamento recente: a seleção não filtra por data
  const asked = []; w.store.reconcileAccounts = async (a) => { asked.push(Object.keys(a).sort().join()); return w.accounts.filter((x) => !a.after || x > a.after).slice(0, a.limit); };
  const base = w.adapter.listSince; let since = null; w.adapter.listSince = async (a) => { if (a.kind === "disputes") since = a.sinceSec; return base(a); };
  const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.disputes, 1); assert.equal(w.movements.size, 1); assert.equal(o.finished, true);
  assert.ok(asked.every((k) => k === "after,limit"), "a seleção de contas não recebe janela de data");
  assert.ok(since > Date.now() / 1000 - 5 * 86400, "a janela de tempo vale para a busca no Stripe");
});

test("diária: sessão paga no Stripe sem confirmação aqui é confirmada; sem pagamento ou de outra sessão vira divergência; outro modo não muda nada", async () => {
  const roda = async (sessao, pay) => { const w = world(); w.accounts = ["acct_1"]; const conf = [], base = w.adapter.listSince; let pedido = null;
    w.adapter.listSince = async (a) => { if (a.kind !== "checkout/sessions") return base(a); pedido = a; return { items: [sessao], complete: true }; };
    w.store.paymentById = async () => pay; w.store.paymentByRef = async () => pay; w.store.paymentByProviderRef = async () => pay; w.store.confirm = async (p) => { conf.push(p.id); return "confirmado"; };
    w.store.recordFee = async () => {}; w.store.recordReferences = async () => "registrada"; w.adapter.fetchFees = async () => null; w.adapter.fetchReferences = async () => null;
    const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent }); return { o, conf, w, pedido }; };
  const S = { id: "cs_1", livemode: false, payment_status: "paid", amount_total: 10000, metadata: { payment_id: "p1" } }, P = { id: "p1", provider: "stripe", provider_ref: "cs_1", stripe_account_id: "acct_1", status: "falhou" };
  let r = await roda(S, P); assert.deepEqual(r.conf, ["p1"]); assert.equal(r.o.recovered, 1); assert.equal(r.pedido.status, "complete"); assert.ok(r.pedido.sinceSec < Date.now() / 1000 - 3.9 * 86400, "a janela das sessões começa um dia antes");
  r = await roda(S, { ...P, status: "confirmado" }); assert.deepEqual(r.conf, []); assert.equal(r.o.recovered, 0);
  r = await roda({ ...S, payment_status: "unpaid" }, P); assert.deepEqual(r.conf, []);
  r = await roda({ ...S, livemode: true }, P); assert.deepEqual(r.conf, []);
  const dv = (w) => JSON.stringify(w.div);
  r = await roda(S, null); assert.deepEqual(r.conf, []); assert.match(dv(r.w), /sessao_paga_sem_pagamento/);
  r = await roda(S, { ...P, provider_ref: "cs_outra" }); assert.deepEqual(r.conf, []); assert.match(dv(r.w), /sessao_paga_divergente/);
});
test("Pix devolvido e ainda não concluído é espera normal: conta como pendente, sem virar erro no registro; recusa de verdade continua registrada", async () => {
  for (const [status, erros] of [["pending", 0], ["failed", 1]]) {
    const w = world({ refund: { refundRef: "re_1", status, reused: false } }), vistos = []; w.store.confirmedPaymentsOf = async () => [PAY];
    const log = { ...silent, error: (...a) => vistos.push(a[0]) };
    assert.deepEqual(await settleSource({ registry: w.registry, store: w.store, kind: "reserva", sourceId: "r1", log }), { refunded: 0, failed: 1 }); assert.equal(vistos.filter((x) => x === "settle_failed").length, erros, status);
  }
});

// EXEC-01 — contrato do provedor, registro e adaptador do Stripe (com fetch falso: nenhuma chamada real).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DivergenceError, PROVIDER_METHODS, ProviderError, assertProvider, assertSameTransaction, createRegistry,
} from "../supabase/functions/payments/provider.js";
import { createStripeAdapter } from "../supabase/functions/payments/stripeAdapter.js";
import { signStripePayload } from "./helpers/stripeSign.mjs";

const quiet = { error() {} };
const fakeAdapter = (id) => Object.fromEntries([["id", id], ...PROVIDER_METHODS.map((m) => [m, async () => ({})])]);

function fakeFetch(routes) {
  const calls = [];
  const f = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    calls.push({ key, url: String(url), headers: init.headers, body: init.body });
    const h = routes[key] ?? routes[`${init.method} *`];
    if (!h) return { ok: false, status: 404, json: async () => ({ error: { message: `sem rota ${key}` } }) };
    const out = typeof h === "function" ? h(init, u) : h;
    return { ok: out.ok !== false, status: out.status ?? 200, json: async () => out.body ?? out };
  };
  f.calls = calls;
  return f;
}
const adapterWith = (routes) => {
  const fetchImpl = fakeFetch(routes);
  return { a: createStripeAdapter({ secret: "sk_test", webhookSecret: "whsec", fetchImpl, log: quiet }), fetchImpl };
};

test("contrato: adaptador do Stripe implementa todos os métodos", () => {
  const { a } = adapterWith({});
  assert.equal(assertProvider(a).id, "stripe");
  for (const m of PROVIDER_METHODS) assert.equal(typeof a[m], "function", m);
});

test("contrato: adaptador incompleto é recusado", () => {
  assert.throws(() => assertProvider({ id: "x" }), ProviderError);
  assert.throws(() => assertProvider(null), ProviderError);
});

test("registro: provedor da transação, sem troca silenciosa", () => {
  const reg = createRegistry([fakeAdapter("stripe"), fakeAdapter("outro")], ["stripe"]);
  assert.equal(reg.forPayment({ provider: "outro" }).id, "outro");
  assert.equal(reg.forPayment({ provider: "stripe" }).id, "stripe");
  assert.throws(() => reg.forPayment({}), /sem provedor/);
  assert.throws(() => reg.forPayment({ provider: "inexistente" }), /não disponível/);
  assert.equal(reg.forNew("stripe").id, "stripe");
  assert.throws(() => reg.forNew("outro"), /não está ativo/);
  assert.throws(() => createRegistry([fakeAdapter("stripe")], ["efi"]), /não está registrado/);
  assert.throws(() => createRegistry([fakeAdapter("stripe"), fakeAdapter("stripe")], ["stripe"]), /duas vezes/);
});

test("identidade: provedor, referência e conta precisam bater", () => {
  const pay = { provider: "stripe", provider_ref: "cs_1", stripe_account_id: "acct_1", identity_strict: true };
  assert.doesNotThrow(() => assertSameTransaction(pay, { provider: "stripe", ref: "cs_1", account: "acct_1" }));
  assert.throws(() => assertSameTransaction(pay, { provider: "outro", ref: "cs_1", account: "acct_1" }), DivergenceError);
  assert.throws(() => assertSameTransaction(pay, { provider: "stripe", ref: "cs_2", account: "acct_1" }), DivergenceError);
  assert.throws(() => assertSameTransaction(pay, { provider: "stripe", ref: "cs_1", account: "acct_2" }), DivergenceError);
  assert.throws(() => assertSameTransaction(pay, { provider: "stripe", ref: "cs_1", account: null }), DivergenceError);
  assert.throws(() => assertSameTransaction(null, { provider: "stripe" }), DivergenceError);
});

test("identidade estrita: transação nova sem conta registrada nunca passa", () => {
  const nova = { provider: "stripe", provider_ref: "cs_1", stripe_account_id: null, identity_strict: true };
  for (const account of ["acct_1", null, undefined]) {
    assert.throws(() => assertSameTransaction(nova, { provider: "stripe", ref: "cs_1", account }), DivergenceError);
  }
  // campo ausente = estrito (nunca presume histórico)
  assert.throws(() => assertSameTransaction({ provider: "stripe", provider_ref: "cs_1", stripe_account_id: null }, { provider: "stripe", ref: "cs_1", account: "acct_1" }), DivergenceError);
});

test("identidade: histórico explicitamente marcado (identity_strict=false) sem conta registrada passa", () => {
  const historico = { provider: "stripe", provider_ref: "cs_1", stripe_account_id: null, identity_strict: false };
  assert.doesNotThrow(() => assertSameTransaction(historico, { provider: "stripe", ref: "cs_1", account: "acct_1" }));
  assert.doesNotThrow(() => assertSameTransaction(historico, { provider: "stripe", ref: "cs_1", account: null }));
  // mas provedor/ref continuam estritos
  assert.throws(() => assertSameTransaction(historico, { provider: "outro", ref: "cs_1", account: null }), DivergenceError);
  assert.throws(() => assertSameTransaction(historico, { provider: "stripe", ref: "cs_2", account: null }), DivergenceError);
});

test("isolamento: só o adaptador fala com o Stripe", () => {
  const read = (f) => readFileSync(new URL(`../supabase/functions/payments/${f}`, import.meta.url), "utf8");
  for (const f of ["index.ts", "core.js", "store.js", "provider.js"]) {
    const src = read(f);
    assert.ok(!/api\.stripe\.com|Stripe-Account|Stripe-Version|\/v1\/|\/v2\/core|Idempotency-Key/.test(src), `${f} fala direto com o Stripe`);
  }
  assert.ok(/api\.stripe\.com/.test(read("stripeAdapter.js")));
});

test("adaptador: checkout na conta da casa com chave de idempotência", async () => {
  const { a, fetchImpl } = adapterWith({ "POST /v1/checkout/sessions": { body: { id: "cs_new", url: "https://pay/x" } } });
  const r = await a.createCheckout({
    payment: { id: "p1", gross_cents: 10000, fee_cents: 1500, stage_no: null }, title: "Ritual", appUrl: "https://app", clientEmail: "a@b.c",
    account: "acct_1", expiresAt: 1999999999, idempotencyKey: "cs_p1_0",
  });
  assert.deepEqual(r, { ref: "cs_new", url: "https://pay/x" });
  const c = fetchImpl.calls[0];
  assert.equal(c.headers["Stripe-Account"], "acct_1");
  assert.equal(c.headers["Idempotency-Key"], "cs_p1_0");
  assert.match(c.body, /application_fee_amount/);
});

test("adaptador: reembolso reaproveita devolução existente (sem duplicar)", async () => {
  let created = 0;
  const { a } = adapterWith({
    "GET /v1/checkout/sessions/cs_1": { body: { id: "cs_1", payment_intent: "pi_1", amount_total: 10000 } },
    "GET /v1/refunds": { body: { data: [{ id: "re_old", status: "succeeded", amount: 10000 }] } },
    "POST /v1/refunds": () => { created++; return { body: { id: "re_new", status: "succeeded" } }; },
  });
  const r = await a.refund({ ref: "cs_1", account: "acct_1", correlation: { payment_id: "p1" }, idempotencyKey: "k" });
  assert.deepEqual(r, { refundRef: "re_old", status: "succeeded", reused: true });
  assert.equal(created, 0);
});

/** Mundo mínimo do reembolso: devolve o adaptador e o que foi criado. */
function refundWorld({ total = 10000, refunds = [], hasMore = false, newStatus = "succeeded" }) {
  const sent = [];
  const { a } = adapterWith({
    "GET /v1/checkout/sessions/cs_1": { body: { id: "cs_1", payment_intent: "pi_1", amount_total: total } },
    "GET /v1/refunds": { body: { data: refunds, has_more: hasMore } },
    "POST /v1/refunds": (init) => { sent.push(init.body); return { body: { id: "re_new", status: newStatus } }; },
  });
  return { sent, run: () => a.refund({ ref: "cs_1", account: "acct_1", correlation: { payment_id: "p1" }, idempotencyKey: "k" }) };
}

test("adaptador: reembolso PARCIAL anterior não conta como total — devolve o restante", async () => {
  const w = refundWorld({ refunds: [{ id: "re_p", status: "succeeded", amount: 3000 }] });
  assert.deepEqual(await w.run(), { refundRef: "re_new", status: "succeeded", reused: false });
  assert.equal(w.sent.length, 1);
  assert.ok(!/(^|&)amount=/.test(w.sent[0]), "sem amount: o Stripe devolve exatamente o que falta");
});

test("adaptador: parciais que somam o total são reaproveitados; um pendente mantém o estado pendente", async () => {
  const cheio = refundWorld({ refunds: [{ id: "re_a", status: "succeeded", amount: 3000 }, { id: "re_b", status: "succeeded", amount: 7000 }] });
  assert.deepEqual(await cheio.run(), { refundRef: "re_a", status: "succeeded", reused: true });
  const espera = refundWorld({ refunds: [{ id: "re_a", status: "succeeded", amount: 3000 }, { id: "re_b", status: "pending", amount: 7000 }] });
  assert.deepEqual(await espera.run(), { refundRef: "re_a", status: "pending", reused: true });
  const resto = refundWorld({ refunds: [{ id: "re_a", status: "pending", amount: 3000 }] });
  assert.deepEqual(await resto.run(), { refundRef: "re_new", status: "pending", reused: false }, "o restante saiu, mas o parcial ainda não: não fecha");
  assert.equal(cheio.sent.length + espera.sent.length, 0);
});

test("adaptador: parcial falho não abate nada; sem valor pago ou com lista incompleta não presume", async () => {
  const falho = refundWorld({ refunds: [{ id: "re_f", status: "failed", amount: 3000 }] });
  assert.equal((await falho.run()).refundRef, "re_new");
  for (const cfg of [{ total: null, refunds: [{ id: "re_a", status: "succeeded", amount: 3000 }] }, { refunds: [{ id: "re_a", status: "succeeded" }] }, { refunds: [], hasMore: true }]) {
    const w = refundWorld(cfg);
    await assert.rejects(w.run());
    assert.equal(w.sent.length, 0, "nada é criado sem prova");
  }
});

test("adaptador: reembolso ignora devolução falha/cancelada e cria com correlação", async () => {
  let sent;
  const { a, fetchImpl } = adapterWith({
    "GET /v1/checkout/sessions/cs_1": { body: { id: "cs_1", payment_intent: "pi_1" } },
    "GET /v1/refunds": { body: { data: [{ id: "re_f", status: "failed" }, { id: "re_c", status: "canceled" }] } },
    "POST /v1/refunds": (init) => { sent = init.body; return { body: { id: "re_new", status: "pending" } }; },
  });
  const r = await a.refund({ ref: "cs_1", account: "acct_1", correlation: { payment_id: "p1", refund_request_id: "rr1", x: undefined }, idempotencyKey: "refund_rr1" });
  assert.equal(r.refundRef, "re_new");
  assert.equal(r.reused, false);
  assert.match(sent, /refund_application_fee=true/);
  assert.match(sent, /metadata%5Bpayment_id%5D=p1/);
  assert.match(sent, /metadata%5Brefund_request_id%5D=rr1/);
  assert.ok(!/metadata%5Bx%5D/.test(sent));
  assert.equal(fetchImpl.calls.at(-1).headers["Idempotency-Key"], "refund_rr1");
});

test("adaptador: reembolso de pagamento não concluído falha com código", async () => {
  const { a } = adapterWith({ "GET /v1/checkout/sessions/cs_1": { body: { id: "cs_1", payment_intent: null } } });
  await assert.rejects(a.refund({ ref: "cs_1", account: "acct_1" }), (e) => e instanceof ProviderError && e.code === "not_paid");
});

test("adaptador: tarifa e forma de pagamento", async () => {
  const { a } = adapterWith({
    "GET /v1/checkout/sessions/cs_1": { body: { id: "cs_1", payment_intent: "pi_1" } },
    "GET /v1/payment_intents/pi_1": { body: { latest_charge: { payment_method_details: { type: "pix" }, balance_transaction: { fee_details: [{ type: "stripe_fee", amount: 120 }, { type: "application_fee", amount: 1500 }, { type: "stripe_fee", amount: 30 }] } } } },
  });
  assert.deepEqual(await a.fetchFees({ ref: "cs_1", account: "acct_1" }), { feeCents: 150, method: "pix" });
});

// ---- EXEC-01: conciliação de tarifa — desconhecida fica pendente (null), nunca zero ----
const feeAdapter = (pi) => adapterWith({
  "GET /v1/checkout/sessions/cs_f": { body: { id: "cs_f", payment_intent: "pi_f" } },
  "GET /v1/payment_intents/pi_f": pi,
}).a;
const feeOf = (pi) => feeAdapter(pi).fetchFees({ ref: "cs_f", account: "acct_1" });

test("tarifa 1/5: disponível (cartão) é lida e fecha com o total do lançamento", async () => {
  const r = await feeOf({ body: { latest_charge: { payment_method_details: { type: "card" }, balance_transaction: { fee: 1587, fee_details: [{ type: "stripe_fee", amount: 837 }, { type: "application_fee", amount: 750 }] } } } });
  assert.deepEqual(r, { feeCents: 837, method: "card" });
});

test("tarifa 2/5: balance_transaction nulo (ou ainda só um id) -> null, não zero", async () => {
  assert.equal(await feeOf({ body: { latest_charge: { payment_method_details: { type: "card" }, balance_transaction: null } } }), null);
  assert.equal(await feeOf({ body: { latest_charge: { payment_method_details: { type: "card" }, balance_transaction: "txn_123" } } }), null);
  assert.equal(await feeOf({ body: { latest_charge: null } }), null);
  assert.equal(await feeOf({ body: { latest_charge: "ch_123" } }), null);
});

test("tarifa 3/5: fee_details ausente, vazio sem total ou incompleto -> null; zero só com evidência", async () => {
  const card = (bt) => ({ body: { latest_charge: { payment_method_details: { type: "card" }, balance_transaction: bt } } });
  assert.equal(await feeOf(card({})), null, "sem fee_details");
  assert.equal(await feeOf(card({ fee_details: [] })), null, "vazio sem total = desconhecida");
  assert.equal(await feeOf(card({ fee: 837, fee_details: [] })), null, "total diz que há tarifa, detalhe vazio = incompleto");
  assert.equal(await feeOf(card({ fee: 2337, fee_details: [{ type: "application_fee", amount: 1500 }] })), null, "sem item stripe_fee e total não fecha");
  assert.equal(await feeOf(card({ fee_details: [{ type: "application_fee", amount: 1500 }] })), null, "só application_fee, sem stripe_fee nem total");
  assert.deepEqual(await feeOf(card({ fee: 0, fee_details: [] })), { feeCents: 0, method: "card" }, "zero com evidência (total 0)");
  assert.deepEqual(await feeOf(card({ fee_details: [{ type: "stripe_fee", amount: 0 }] })), { feeCents: 0, method: "card" }, "zero explícito do Stripe");
});

test("tarifa 4/5: falha temporária da API propaga erro; a conciliação não grava nada e não derruba", async () => {
  const a = adapterWith({
    "GET /v1/checkout/sessions/cs_f": { body: { id: "cs_f", payment_intent: "pi_f" } },
    "GET /v1/payment_intents/pi_f": { ok: false, status: 503, body: { error: { message: "indisponível" } } },
  }).a;
  await assert.rejects(() => a.fetchFees({ ref: "cs_f", account: "acct_1" }));
  const { reconcileFee } = await import("../supabase/functions/payments/core.js");
  const recorded = [];
  const store = { recordFee: async (...x) => recorded.push(x) };
  const ok = await reconcileFee({ registry: { forPayment: () => a }, store, pay: { id: "p1", provider_ref: "cs_f", stripe_account_id: "acct_1" }, log: quiet });
  assert.equal(ok, false); assert.equal(recorded.length, 0);
});

test("tarifa 5/5: reprocessamento posterior — null não grava; depois disponível, grava uma vez", async () => {
  const { reconcileFee } = await import("../supabase/functions/payments/core.js");
  let bt = null; const recorded = [];
  const adapter = { fetchFees: async () => (bt ? { feeCents: bt, method: "card" } : null) };
  const store = { recordFee: async (pay, f) => recorded.push(f) };
  const args = { registry: { forPayment: () => adapter }, store, pay: { id: "p1", provider_ref: "cs_f", stripe_account_id: "acct_1" }, log: quiet };
  assert.equal(await reconcileFee(args), false); assert.equal(recorded.length, 0);
  bt = 837;
  assert.equal(await reconcileFee(args), true); assert.deepEqual(recorded, [{ feeCents: 837, method: "card" }]);
});

test("adaptador: erro do Stripe vira ProviderError", async () => {
  const { a } = adapterWith({ "GET /v1/checkout/sessions/cs_x": { ok: false, status: 400, body: { error: { message: "No such session" } } } });
  await assert.rejects(a.getCheckout({ ref: "cs_x", account: "acct_1" }), (e) => e instanceof ProviderError && /No such session/.test(e.message));
});

test("adaptador: parseEvent neutro", () => {
  const { a } = adapterWith({});
  const paid = a.parseEvent({ id: "evt_1", type: "checkout.session.completed", account: "acct_1", data: { object: { id: "cs_1", payment_status: "paid", metadata: { payment_id: "p1" } } } });
  assert.deepEqual({ k: paid.kind, ref: paid.ref, paid: paid.paid, pid: paid.paymentId, acc: paid.account }, { k: "paid_candidate", ref: "cs_1", paid: true, pid: "p1", acc: "acct_1" });
  const wait = a.parseEvent({ id: "e", type: "checkout.session.completed", data: { object: { id: "cs_1", payment_status: "unpaid" } } });
  assert.equal(wait.paid, false);
  const full = a.parseEvent({ id: "e", type: "charge.refunded", data: { object: { amount: 100, amount_refunded: 100, metadata: { payment_id: "p1" } } } });
  assert.equal(full.fullyRefunded, true);
  const part = a.parseEvent({ id: "e", type: "charge.refunded", data: { object: { amount: 100, amount_refunded: 40, refunded: false, metadata: { payment_id: "p1" } } } });
  assert.equal(part.fullyRefunded, false);
  assert.equal(a.parseEvent({ id: "e", type: "outro.evento", data: {} }).kind, "ignore");
});

test("adaptador: assinatura do aviso", async () => {
  const { a } = adapterWith({});
  const raw = JSON.stringify({ id: "evt_1" });
  const good = await signStripePayload(raw, "whsec");
  assert.equal(await a.verifyWebhook(raw, { "stripe-signature": good }), true);
  assert.equal(await a.verifyWebhook(raw, new Headers({ "stripe-signature": good })), true);
  assert.equal(await a.verifyWebhook(raw, { "stripe-signature": "t=1,v1=00" }), false);
  assert.equal(await a.verifyWebhook(raw, {}), false);
});

// ---------- fetchReferences (Checkout -> PaymentIntent -> Charge) ----------
function refsAdapter({ intent = "pi_9", charge = "ch_9" } = {}) {
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    const ok = (b) => ({ ok: true, status: 200, json: async () => b });
    if (path.startsWith("/v1/checkout/sessions/")) return ok({ id: "cs_r", payment_intent: intent });
    if (path.startsWith("/v1/payment_intents/")) return ok({ id: intent, latest_charge: charge });
    return { ok: false, status: 404, json: async () => ({ error: { message: "x" } }) };
  };
  return createStripeAdapter({ secret: "sk", webhookSecret: "w", fetchImpl, log: { error() {} } });
}
test("fetchReferences: devolve PaymentIntent e Charge (latest_charge como id ou objeto)", async () => {
  assert.deepEqual(await refsAdapter().fetchReferences({ ref: "cs_r", account: "acct_1" }), { paymentRef: "pi_9", chargeRef: "ch_9" });
  assert.deepEqual(await refsAdapter({ charge: null }).fetchReferences({ ref: "cs_r", account: "acct_1" }), null);
  assert.deepEqual(await refsAdapter({ intent: null }).fetchReferences({ ref: "cs_r", account: "acct_1" }), null);
});

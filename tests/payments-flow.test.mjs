// EXEC-01 — fluxos do núcleo financeiro com banco em memória (mesma trava/lease do SQL) e o adaptador real do Stripe com fetch falso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRegistry, DivergenceError } from "../supabase/functions/payments/provider.js";
import { createStripeAdapter } from "../supabase/functions/payments/stripeAdapter.js";
import * as core from "../supabase/functions/payments/core.js";
import { signStripePayload } from "./helpers/stripeSign.mjs";

const quiet = { error() {} };
const SECRET = "whsec_test";

// ---------- banco em memória (espelha acquire/finish/confirm_*/record_*_fee da migração 0064) ----------
function memStore(seed = []) {
  const s = {
    now: 1_000_000,
    seq: 0,
    payments: new Map(seed.map((p) => [p.id, { status: "pendente", provider: "stripe", stripe_account_id: "acct_1", identity_strict: true, processor_fee_cents: null, member_due_id: null, ...p }])),
    events: new Map(),
    refundRequests: new Map(), // id -> { id, payment_id, status }
    log: { confirm: 0, ledger: 0, fee: 0, refs: 0, completeRefund: 0, completeCancel: 0 },
    fail: {}, // { finishEvent: n, confirm: n, recordFee: n, completeRefund: n, attach: n } -> quantas próximas chamadas falham
  };
  const boom = (k) => { if (s.fail[k] > 0) { s.fail[k]--; throw new Error(`falha simulada: ${k}`); } };
  return Object.assign(s, {
    async acquireEvent({ id, type, account, payload }) {
      await Promise.resolve(); // dá chance a outro concorrente de chegar junto; a decisão abaixo é atômica (como o INSERT ... ON CONFLICT)
      const e = s.events.get(id);
      if (!e) { s.events.set(id, { id, type, account, payload, processed_at: null, locked_until: s.now + 120_000, attempts: 1, error: null, lease_token: `tok${++s.seq}` }); return { outcome: "acquired", token: s.events.get(id).lease_token }; }
      if (e.processed_at) return { outcome: "done", token: null };
      if (e.locked_until === null || e.locked_until < s.now) { e.locked_until = s.now + 120_000; e.attempts++; e.lease_token = `tok${++s.seq}`; return { outcome: "acquired", token: e.lease_token }; }
      return { outcome: "busy", token: null };
    },
    async finishEvent(id, token, outcome, error) {
      boom("finishEvent");
      const e = s.events.get(id);
      if (!e || e.lease_token !== token || e.processed_at) return false; // só o dono da trava vigente (espelha finish_stripe_event)
      if (outcome === "done") Object.assign(e, { processed_at: s.now, error: null, locked_until: null });
      else if (outcome === "rejected") Object.assign(e, { processed_at: s.now, error: `rejeitado: ${error}`, locked_until: null });
      else Object.assign(e, { error, locked_until: null });
      return true;
    },
    async paymentById(id) { return s.payments.get(id) ?? null; },
    async paymentByRef(provider, ref) { return [...s.payments.values()].find((p) => p.provider === provider && p.provider_ref === ref) ?? null; },
    async confirm(pay) {
      boom("confirm");
      const p = s.payments.get(pay.id);
      if (!identityMatches(p, pay.provider, pay.provider_ref, pay.stripe_account_id)) throw new DivergenceError("banco: divergente");
      if (p.status === "confirmado") return "ja_confirmado";
      p.status = "confirmado"; s.log.confirm++; s.log.ledger += 3;
      return "confirmado";
    },
    async failPending(pay) { const p = s.payments.get(pay.id); if (p.status === "pendente" && p.provider === pay.provider) p.status = "falhou"; },
    async attachCheckout(pay, { provider, ref, account }) {
      boom("attach");
      const p = s.payments.get(pay.id);
      if (p.provider !== provider) throw new Error("provedor diferente");
      if (p.stripe_account_id && p.stripe_account_id !== account) throw new Error("gatilho: conta imutável");
      // compare-and-set (espelha store.js): só grava se a transação segue pendente e a referência é a que o chamador leu
      if (p.status !== "pendente" || (p.provider_ref ?? null) !== (pay.provider_ref ?? null)) return false;
      Object.assign(p, { provider_ref: ref, stripe_account_id: account });
      return true;
    },
    async recordReferences(pay, { paymentRef, chargeRef }) {
      boom("recordRefs");
      const p = s.payments.get(pay.id);
      if (!identityMatches(p, pay.provider, pay.provider_ref, pay.stripe_account_id)) throw new DivergenceError("banco: divergente");
      if (!["confirmado", "estornado"].includes(p.status)) return "nao_confirmada";
      if (p.provider_payment_ref || p.provider_charge_ref) return p.provider_payment_ref === paymentRef && p.provider_charge_ref === chargeRef ? "ja_registrada" : "conflito";
      if ([...s.payments.values()].some((o) => o.id !== p.id && (o.provider_charge_ref === chargeRef || o.provider_payment_ref === paymentRef))) return "duplicada";
      Object.assign(p, { provider_payment_ref: paymentRef, provider_charge_ref: chargeRef }); s.log.refs++;
      return "registrada";
    },
    async paymentsMissingRefs(limit) {
      return [...s.payments.values()].filter((p) => ["confirmado", "estornado"].includes(p.status) && !p.provider_charge_ref && p.provider === "stripe" && p.provider_ref && p.stripe_account_id).slice(0, limit);
    },
    async recordFee(pay, { feeCents }) {
      boom("recordFee");
      const p = s.payments.get(pay.id);
      if (p.processor_fee_cents !== null) return "ja_registrada";
      p.processor_fee_cents = feeCents; s.log.fee++;
      return "registrada";
    },
    async paymentsMissingFee(limit) {
      return [...s.payments.values()].filter((p) => p.status === "confirmado" && p.processor_fee_cents === null && p.provider === "stripe" && p.provider_ref && p.stripe_account_id).slice(0, limit);
    },
    async approvedRefundRequest(paymentId) { return [...s.refundRequests.values()].find((r) => r.payment_id === paymentId && r.status === "aprovado") ?? null; },
    async completeRefund(id) {
      boom("completeRefund");
      const r = s.refundRequests.get(id);
      if (r.status === "reembolsado") return;
      r.status = "reembolsado"; s.log.completeRefund++;
    },
    async completeCancelRefund(paymentId) { const p = s.payments.get(paymentId); if (p.status === "estornado") return; p.status = "estornado"; s.log.completeCancel++; },
    async confirmedPaymentsOf(kind, id) { const c = kind === "reserva" ? "reservation_id" : "order_id"; return [...s.payments.values()].filter((p) => p[c] === id && p.status === "confirmado"); },
    async pendingSources() { return s.sources ?? []; },
    async paymentByChargeRef(provider, ref) { return [...s.payments.values()].find((p) => p.provider === provider && p.provider_charge_ref === ref) ?? null; },
    async recordRefunds(a) { (s.partials ??= []).push(a); return s.recordRefundsResult ?? "registrado"; },
    async refundTotals() { return null; },
    async divergence(d) { (s.divergences ??= []).push(d); return true; },
    async disputeUpsert(d) { (s.disputes ??= []).push(d); return "novo"; },
    async disputeMovement(d) { (s.movements ??= []).push(d); return "registrado"; },
    async activeAccounts() { return ["acct_1"]; },
  });
}

// Espelha payment_identity_matches (0064): conta registrada deve ser igual; sem conta, só histórico marcado (identity_strict=false).
function identityMatches(p, provider, ref, account) {
  if (!p || p.provider !== provider || !p.provider_ref || p.provider_ref !== ref) return false;
  return p.stripe_account_id ? p.stripe_account_id === account : p.identity_strict === false;
}

// ---------- Stripe falso (fetch) ----------
function stripeFake(opts = {}) {
  const st = { refundsCreated: 0, refunds: [], calls: [], feeFail: false, ...opts };
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    st.calls.push(key);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    const bad = (msg) => ({ ok: false, status: 400, json: async () => ({ error: { message: msg } }) });
    let m;
    if (key === "GET /v1/refunds") return ok({ data: st.refunds });
    if ((m = key.match(/^GET \/v1\/charges\/(.+)$/))) return ok({ id: m[1], amount: 10000, amount_refunded: st.chargeRefunded ?? 0, livemode: st.chargeLivemode ?? false, refunded: (st.chargeRefunded ?? 0) >= 10000, metadata: { payment_id: "p1" }, payment_intent: "pi_1", application_fee: st.noFee ? null : { id: "fee_1", amount: 1500, amount_refunded: st.feeRefunded ?? 0, livemode: false } });
    if (key === "GET /v1/application_fees/fee_1") return ok({ id: "fee_1", livemode: st.feeLivemode ?? false });
    if (key === "GET /v1/application_fees/fee_1/refunds") return ok({ data: st.feeRefundsList ?? [] });
    if (key === "POST /v1/refunds") { st.refundsCreated++; const r = { id: `re_${st.refundsCreated}`, status: "succeeded", amount: 10000 }; st.refunds.push(r); return ok(r); }
    if (st.sessionError && key.startsWith("GET /v1/checkout/sessions/")) { if (st.sessionError === "network") throw new TypeError("fetch failed"); return { ok: false, status: st.sessionError, json: async () => ({ error: { message: `http ${st.sessionError}` } }) }; }
    if ((m = key.match(/^GET \/v1\/checkout\/sessions\/(.+)$/))) return ok({ id: m[1], amount_total: 10000, livemode: st.livemode ?? false, status: st.sessionStatus ?? "open", url: "https://pay/open", payment_status: st.paid === false ? "unpaid" : "paid", payment_intent: st.noIntent ? null : "pi_1" });
    if (key === "POST /v1/checkout/sessions") return ok({ id: "cs_new", url: "https://pay/new" });
    if (key.startsWith("GET /v1/payment_intents/")) return st.feeFail ? bad("fee api down") : ok({ latest_charge: { id: `ch_${st.chargeTag ?? "1"}`, payment_method_details: { type: "card" }, balance_transaction: { fee_details: [{ type: "stripe_fee", amount: 250 }] } } });
    return bad(`sem rota ${key}`);
  };
  return { st, adapter: createStripeAdapter({ secret: "sk_test_flow", webhookSecret: SECRET, fetchImpl, log: quiet }) };
}

const PAY = { id: "p1", provider_ref: "cs_1", gross_cents: 10000, fee_cents: 1500, reservation_id: "r1" };
function setup(seed = [PAY], fakeOpts) {
  const store = memStore(seed);
  const fake = stripeFake(fakeOpts);
  const registry = createRegistry([fake.adapter], ["stripe"]);
  return { store, registry, fake };
}
async function deliver(ctx, event) {
  const raw = JSON.stringify({ livemode: false, ...event });
  const headers = { "stripe-signature": await signStripePayload(raw, SECRET) };
  return core.processWebhook({ registry: ctx.registry, store: ctx.store, providerId: "stripe", rawBody: raw, headers, log: quiet });
}
const paidEvent = (over = {}) => ({ id: "evt_1", type: "checkout.session.completed", account: "acct_1", data: { object: { id: "cs_1", payment_status: "paid", metadata: { payment_id: "p1" } } }, ...over });

// ---------- avisos ----------
test("aviso pago: confirma uma vez, concilia a tarifa e fecha o evento", async () => {
  const c = setup();
  const r = await deliver(c, paidEvent());
  assert.equal(r.status, 200);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
  assert.equal(c.store.payments.get("p1").processor_fee_cents, 250);
  assert.equal(c.store.events.get("evt_1").processed_at !== null, true);
});

test("assinatura inválida é recusada sem tocar no banco", async () => {
  const c = setup();
  const raw = JSON.stringify(paidEvent());
  const r = await core.processWebhook({ registry: c.registry, store: c.store, providerId: "stripe", rawBody: raw, headers: { "stripe-signature": "t=1,v1=aa" }, log: quiet });
  assert.equal(r.status, 400);
  assert.equal(c.store.events.size, 0);
});

test("aviso duplicado depois de concluído não confirma de novo", async () => {
  const c = setup();
  await deliver(c, paidEvent());
  const r2 = await deliver(c, paidEvent());
  assert.equal(r2.status, 200);
  assert.equal(r2.body.duplicate, true);
  assert.equal(c.store.log.confirm, 1);
  assert.equal(c.store.log.ledger, 3);
});

test("entregas simultâneas do mesmo aviso: só uma processa, a outra espera (409)", async () => {
  const c = setup();
  // barreira: os três chegam à trava ao mesmo tempo, antes de qualquer um terminar
  const orig = c.store.acquireEvent; let arrived = 0; let release; const gate = new Promise((r) => { release = r; });
  c.store.acquireEvent = async (e) => { if (++arrived === 3) release(); await gate; return orig(e); };
  const rs = await Promise.all([deliver(c, paidEvent()), deliver(c, paidEvent()), deliver(c, paidEvent())]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(c.store.log.confirm, 1);
  assert.equal(c.store.events.get("evt_1").attempts, 1);
});

test("trava vencida: processo que caiu não bloqueia para sempre", async () => {
  const c = setup();
  // um processo adquiriu o evento e morreu sem fechar
  await c.store.acquireEvent({ id: "evt_1", type: "checkout.session.completed", account: "acct_1", payload: {} });
  assert.equal((await deliver(c, paidEvent())).status, 409); // ainda dentro da reserva
  c.store.now += 121_000; // reserva venceu
  const r = await deliver(c, paidEvent());
  assert.equal(r.status, 200);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
  assert.equal(c.store.events.get("evt_1").attempts, 2);
});

test("falha ao confirmar: 500, evento liberado e a próxima entrega conclui", async () => {
  const c = setup();
  c.store.fail.confirm = 1;
  assert.equal((await deliver(c, paidEvent())).status, 500);
  assert.equal(c.store.events.get("evt_1").processed_at, null);
  assert.equal(c.store.events.get("evt_1").locked_until, null);
  assert.equal((await deliver(c, paidEvent())).status, 200);
  assert.equal(c.store.log.confirm, 1);
});

test("falha ao fechar o evento: 500, e a repetição não duplica o efeito financeiro", async () => {
  const c = setup();
  c.store.fail.finishEvent = 1;
  assert.equal((await deliver(c, paidEvent())).status, 500);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
  c.store.now += 121_000;
  assert.equal((await deliver(c, paidEvent())).status, 200);
  assert.equal(c.store.log.confirm, 1);
  assert.equal(c.store.log.ledger, 3);
});

test("tarifa que falha não derruba a confirmação; a rotina concilia depois", async () => {
  const c = setup(undefined, { feeFail: true });
  const r = await deliver(c, paidEvent());
  assert.equal(r.status, 200);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
  assert.equal(c.store.payments.get("p1").processor_fee_cents, null);
  c.fake.st.feeFail = false;
  assert.deepEqual(await core.reconcileFees({ registry: c.registry, store: c.store, log: quiet }), { fees_done: 1, fees_failed: 0 });
  assert.equal(c.store.payments.get("p1").processor_fee_cents, 250);
  assert.deepEqual(await core.reconcileFees({ registry: c.registry, store: c.store, log: quiet }), { fees_done: 0, fees_failed: 0 });
  assert.equal(c.store.log.fee, 1);
});

test("falha ao gravar a tarifa também não derruba a confirmação", async () => {
  const c = setup();
  c.store.fail.recordFee = 1;
  assert.equal((await deliver(c, paidEvent())).status, 200);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
  assert.equal(c.store.payments.get("p1").processor_fee_cents, null);
});

test("Pix ainda aguardando: não confirma", async () => {
  const c = setup();
  const ev = paidEvent();
  ev.data.object.payment_status = "unpaid";
  assert.equal((await deliver(c, ev)).status, 200);
  assert.equal(c.store.payments.get("p1").status, "pendente");
});

// ---------- identificação da transação ----------
test("conta de origem diferente: rejeitado e nada é confirmado", async () => {
  const c = setup();
  const r = await deliver(c, paidEvent({ account: "acct_OUTRA" }));
  assert.equal(r.status, 200);
  assert.equal(r.body.rejected, true);
  assert.equal(c.store.payments.get("p1").status, "pendente");
  assert.match(c.store.events.get("evt_1").error, /^rejeitado:/);
  assert.notEqual(c.store.events.get("evt_1").processed_at, null);
});

test("aviso sem conta para transação com conta registrada: rejeitado", async () => {
  const c = setup();
  const ev = paidEvent(); delete ev.account;
  assert.equal((await deliver(c, ev)).body.rejected, true);
  assert.equal(c.store.payments.get("p1").status, "pendente");
});

test("referência diferente da registrada (achada pelo id): rejeitado", async () => {
  const c = setup();
  const ev = paidEvent(); ev.data.object.id = "cs_OUTRA";
  assert.equal((await deliver(c, ev)).body.rejected, true);
  assert.equal(c.store.payments.get("p1").status, "pendente");
});

test("pagamento de outro provedor não é confirmado por aviso do Stripe", async () => {
  const c = setup([{ ...PAY, provider: "asaas", provider_ref: "cs_1", stripe_account_id: null }]);
  assert.equal((await deliver(c, paidEvent())).body.rejected, true);
  assert.equal(c.store.payments.get("p1").status, "pendente");
  assert.equal(c.store.log.confirm, 0);
});

test("pagamento NOVO sem conta registrada: rejeitado, mesmo com conta no aviso", async () => {
  const c = setup([{ ...PAY, stripe_account_id: null }]); // identity_strict=true (padrão de linha nova)
  const r = await deliver(c, paidEvent({ account: "acct_1" }));
  assert.equal(r.body.rejected, true);
  assert.equal(c.store.payments.get("p1").status, "pendente");
  assert.equal(c.store.log.confirm, 0);
});

test("pagamento histórico sem conta registrada (marcado) continua confirmando (compatibilidade)", async () => {
  const c = setup([{ ...PAY, stripe_account_id: null, identity_strict: false }]);
  const r = await deliver(c, paidEvent({ account: "acct_1" }));
  assert.equal(r.status, 200);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
});

test("cobrança PAGA sem pagamento correspondente: nada confirmado e o evento fica rejeitado/visível (não é ignorado)", async () => {
  const c = setup();
  const ev = paidEvent(); ev.data.object = { id: "cs_x", payment_status: "paid" };
  const r = await deliver(c, ev);
  assert.equal(r.status, 200); assert.equal(r.body.rejected, true);
  assert.equal(c.store.log.confirm, 0);
  const e = [...c.store.events.values()].at(-1);
  assert.match(e.error, /^rejeitado: Cobrança paga sem pagamento correspondente \(ref=cs_x/);
  assert.ok(e.processed_at, "não fica reenviando");
});

test("sessão paga com referência diferente da registrada: rejeitado com os identificadores para investigação", async () => {
  const c = setup();
  const ev = paidEvent(); ev.data.object.id = "cs_OUTRA";
  const r = await deliver(c, ev);
  assert.equal(r.body.rejected, true);
  const e = [...c.store.events.values()].at(-1);
  assert.match(e.error, /ref do aviso=cs_OUTRA, pagamento=p1, ref registrada=cs_1/);
  assert.equal(c.store.payments.get("p1").status, "pendente");
});

// ---------- expiração ----------
test("sessão expirada: só falha o pagamento pendente correspondente", async () => {
  const c = setup([PAY, { id: "p2", provider_ref: "cs_2", status: "confirmado" }], { paid: false, sessionStatus: "expired" });
  const exp = (id) => ({ id: `evt_${id}`, type: "checkout.session.expired", account: "acct_1", data: { object: { id, metadata: {} } } });
  await deliver(c, exp("cs_1"));
  await deliver(c, exp("cs_2"));
  assert.equal(c.store.payments.get("p1").status, "falhou");
  assert.equal(c.store.payments.get("p2").status, "confirmado");
});

test("sessão expirada de conta divergente não derruba o pagamento", async () => {
  const c = setup();
  const r = await deliver(c, { id: "evt_x", type: "checkout.session.expired", account: "acct_OUTRA", data: { object: { id: "cs_1" } } });
  assert.equal(r.body.rejected, true);
  assert.equal(c.store.payments.get("p1").status, "pendente");
});

// ---------- reembolso ----------
const RR = { id: "rr1", payment_id: "p1", status: "aprovado" };
const confirmedPay = { ...PAY, status: "confirmado" };

test("reembolso: um único reembolso no Stripe e pedido concluído", async () => {
  const c = setup([confirmedPay]);
  c.store.refundRequests.set("rr1", { ...RR });
  assert.equal(await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet }), null);
  assert.equal(c.fake.st.refundsCreated, 1);
  assert.equal(c.store.refundRequests.get("rr1").status, "reembolsado");
});

test("reembolso: queda depois da devolução no Stripe é recuperada sem devolver duas vezes", async () => {
  const c = setup([confirmedPay]);
  c.store.refundRequests.set("rr1", { ...RR });
  c.store.fail.completeRefund = 1; // o Stripe devolve, mas o registro local falha
  const err = await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet });
  assert.match(err, /completeRefund/);
  assert.equal(c.fake.st.refundsCreated, 1);
  assert.equal(c.store.refundRequests.get("rr1").status, "aprovado");
  // nova tentativa (mesmo depois de a chave de idempotência do Stripe expirar): reaproveita a devolução existente
  assert.equal(await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet }), null);
  assert.equal(c.fake.st.refundsCreated, 1);
  assert.equal(c.store.refundRequests.get("rr1").status, "reembolsado");
  assert.equal(c.store.log.completeRefund, 1);
});

test("reembolso: repetir depois de concluído não devolve nem lança de novo", async () => {
  const c = setup([confirmedPay]);
  c.store.refundRequests.set("rr1", { ...RR });
  await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet });
  await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet });
  assert.equal(c.fake.st.refundsCreated, 1);
  assert.equal(c.store.log.completeRefund, 1);
});

test("reembolso: pagamento sem referência/conta não chama o provedor", async () => {
  const c = setup([{ ...confirmedPay, provider_ref: null }]);
  assert.match(await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet }), /sem registro/);
  assert.equal(c.fake.st.refundsCreated, 0);
});

test("reembolso: pagamento de provedor não registrado não é devolvido por outro", async () => {
  const c = setup([{ ...confirmedPay, provider: "asaas" }]);
  const err = await core.executeRefund({ registry: c.registry, store: c.store, rr: RR, log: quiet });
  assert.match(err, /não disponível/);
  assert.equal(c.fake.st.refundsCreated, 0);
});

test("cancelamento: devolve cada pagamento confirmado uma vez; falha de uma não trava as outras", async () => {
  const c = setup([
    { ...confirmedPay, id: "a", provider_ref: "cs_a", reservation_id: "r9" },
    { ...confirmedPay, id: "b", provider_ref: "cs_b", reservation_id: "r9" },
    { ...confirmedPay, id: "c", provider_ref: null, reservation_id: "r9" },
  ]);
  const x = await core.settleSource({ registry: c.registry, store: c.store, kind: "reserva", sourceId: "r9", log: quiet });
  assert.deepEqual(x, { refunded: 2, failed: 1 });
  assert.equal(c.store.log.completeCancel, 2);
});

test("cancelamento: queda após a devolução e nova rodada não duplica a devolução", async () => {
  const c = setup([{ ...confirmedPay, reservation_id: "r9" }]);
  const orig = c.store.completeCancelRefund;
  let first = true;
  c.store.completeCancelRefund = async (id) => { if (first) { first = false; throw new Error("queda"); } return orig(id); };
  assert.deepEqual(await core.settleSource({ registry: c.registry, store: c.store, kind: "reserva", sourceId: "r9", log: quiet }), { refunded: 0, failed: 1 });
  assert.deepEqual(await core.settleSource({ registry: c.registry, store: c.store, kind: "reserva", sourceId: "r9", log: quiet }), { refunded: 1, failed: 0 });
  assert.equal(c.fake.st.refundsCreated, 1);
});

test("charge.refunded total conclui o pedido aprovado; parcial é ignorado", async () => {
  const c = setup([confirmedPay]);
  c.store.refundRequests.set("rr1", { ...RR });
  const ev = (id) => ({ id, type: "charge.refunded", account: "acct_1", data: { object: { id: "ch_1", amount: 10000, metadata: { payment_id: "p1" } } } });
  c.fake.st.chargeRefunded = 4000; c.fake.st.refunds = [{ id: "re_part0001", status: "succeeded", amount: 4000, charge: "ch_1", balance_transaction: "txn_p0001" }];
  await deliver(c, ev("evt_r1"));
  assert.equal(c.store.refundRequests.get("rr1").status, "aprovado", "parcial não fecha o pedido");
  assert.equal(c.store.partials.length, 1, "parcial concluído é lançado (uma chamada ao livro)");
  assert.equal(c.store.partials[0].refunds[0].amount, 4000);
  c.fake.st.chargeRefunded = 10000; c.fake.st.refunds = [{ id: "re_part0001", status: "succeeded", amount: 4000, charge: "ch_1", balance_transaction: "txn_p0001" }, { id: "re_part0002", status: "succeeded", amount: 6000, charge: "ch_1", balance_transaction: "txn_p0002" }];
  await deliver(c, ev("evt_r2"));
  assert.equal(c.store.refundRequests.get("rr1").status, "reembolsado");
});

test("charge.refunded de cancelamento (sem pedido) conclui o estorno", async () => {
  const c = setup([confirmedPay]);
  c.fake.st.chargeRefunded = 10000; c.fake.st.refunds = [{ id: "re_full0001", status: "succeeded", amount: 10000, charge: "ch_1", balance_transaction: "txn_f0001" }];
  await deliver(c, { id: "evt_r3", type: "charge.refunded", account: "acct_1", data: { object: { id: "ch_1", amount: 10000, metadata: { payment_id: "p1" } } } });
  assert.equal(c.store.payments.get("p1").status, "estornado");
});

test("charge.refunded de outra conta é rejeitado", async () => {
  const c = setup([confirmedPay]);
  c.store.refundRequests.set("rr1", { ...RR });
  const r = await deliver(c, { id: "evt_r4", type: "charge.refunded", account: "acct_OUTRA", data: { object: { id: "ch_1", amount: 100, metadata: { payment_id: "p1" } } } });
  assert.equal(r.body.rejected, true);
  assert.equal(c.store.refundRequests.get("rr1").status, "aprovado");
});

test("mensalidade paga depois de marcada pela casa: devolve o valor inteiro", async () => {
  const c = setup([{ ...PAY, member_due_id: "d1" }]);
  c.store.refundRequests.set("rr1", { ...RR });
  const orig = c.store.confirm;
  c.store.confirm = async (p) => { await orig(p); return "reembolso_pendente"; };
  await deliver(c, paidEvent());
  assert.equal(c.fake.st.refundsCreated, 1);
  assert.equal(c.store.refundRequests.get("rr1").status, "reembolsado");
});

// ---------- cobrança ----------
const openArgs = (c, pay, over = {}) => ({ registry: c.registry, store: c.store, pay, providerId: "stripe", houseAccount: "acct_1", title: "T", email: "a@b.c", appUrl: "https://app", expiresAt: 1999999999, log: quiet, ...over });

test("checkout: cria sessão nova e grava referência/conta no mesmo provedor", async () => {
  const c = setup([{ id: "p1", gross_cents: 10000, fee_cents: 1500, provider_ref: null, stripe_account_id: null }]);
  const r = await core.openCheckout(openArgs(c, c.store.payments.get("p1")));
  assert.equal(r.url, "https://pay/new");
  assert.deepEqual([c.store.payments.get("p1").provider, c.store.payments.get("p1").provider_ref, c.store.payments.get("p1").stripe_account_id], ["stripe", "cs_new", "acct_1"]);
});

test("checkout: reaproveita sessão aberta (não cria cobrança duplicada)", async () => {
  const c = setup();
  const r = await core.openCheckout(openArgs(c, c.store.payments.get("p1")));
  assert.equal(r.url, "https://pay/open");
  assert.ok(!c.fake.st.calls.includes("POST /v1/checkout/sessions"));
});

test("checkout: sessão antiga encerrada gera nova, mantendo provedor e conta", async () => {
  const c = setup(undefined, { sessionStatus: "expired" });
  const r = await core.openCheckout(openArgs(c, c.store.payments.get("p1")));
  assert.equal(r.url, "https://pay/new");
  assert.equal(c.store.payments.get("p1").provider, "stripe");
  assert.equal(c.store.payments.get("p1").stripe_account_id, "acct_1");
});

test("checkout: recusa trocar a conta de origem em silêncio", async () => {
  const c = setup();
  await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"), { houseAccount: "acct_NOVA" })), DivergenceError);
  assert.equal(c.store.payments.get("p1").stripe_account_id, "acct_1");
  assert.equal(c.fake.st.calls.length, 0);
});

test("checkout: recusa pagamento de outro provedor", async () => {
  const c = setup([{ ...PAY, provider: "asaas" }]);
  await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"))), DivergenceError);
  assert.equal(c.store.payments.get("p1").provider, "asaas");
});

test("checkout: falha ao gravar a cobrança aberta é propagada", async () => {
  const c = setup([{ id: "p1", gross_cents: 10000, fee_cents: 1500, provider_ref: null, stripe_account_id: null }]);
  c.store.fail.attach = 1;
  await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"))), /attach/);
});

test("checkout CAS: outra sessão foi gravada no meio -> NÃO sobrescreve, 409 e a referência existente permanece", async () => {
  const c = setup(undefined, { sessionStatus: "expired" });
  const pay = { ...c.store.payments.get("p1") };
  const orig = c.store.attachCheckout;
  c.store.attachCheckout = async (p, a) => { c.store.payments.get("p1").provider_ref = "cs_CONCORRENTE"; return orig(p, a); }; // outra abertura grava primeiro
  await assert.rejects(core.openCheckout(openArgs(c, pay)), (e) => e.name === "CheckoutStateError" && /Outra cobrança já foi aberta/.test(e.message));
  assert.equal(c.store.payments.get("p1").provider_ref, "cs_CONCORRENTE");
});

test("dois toques em pagar, em segundos diferentes: o segundo vai para a página que ficou registrada, sem erro e sem trocar a referência", async () => {
  const base = { id: "p1", gross_cents: 10000, fee_cents: 1500, provider_ref: null, stripe_account_id: null };
  const corrida = (grava) => { const c = setup([{ ...base }]); const pay = { ...c.store.payments.get("p1") }, orig = c.store.attachCheckout; c.store.attachCheckout = async (p, a) => { Object.assign(c.store.payments.get("p1"), { stripe_account_id: a.account, provider_ref: "cs_PRIMEIRA" }, grava); return orig(p, a); }; return { c, abrir: () => core.openCheckout(openArgs(c, pay)) }; };
  const x = corrida({}); assert.deepEqual(await x.abrir(), { url: "https://pay/open" }); assert.equal(x.c.store.payments.get("p1").provider_ref, "cs_PRIMEIRA");
  for (const g of [{ status: "confirmado" }, { provider_ref: null, status: "falhou" }]) await assert.rejects(corrida(g).abrir(), /Outra cobrança já foi aberta/, JSON.stringify(g));
});

test("checkout CAS: mesma sessão gravada por abertura concorrente (idempotência) é benigna", async () => {
  const c = setup([{ id: "p1", gross_cents: 10000, fee_cents: 1500, provider_ref: null, stripe_account_id: null }]);
  const pay = { ...c.store.payments.get("p1") };
  const orig = c.store.attachCheckout;
  c.store.attachCheckout = async (p, a) => { c.store.payments.get("p1").provider_ref = a.ref; return orig(p, a); }; // a outra requisição gravou a MESMA sessão
  const r = await core.openCheckout(openArgs(c, pay));
  assert.equal(r.url, "https://pay/new");
  assert.equal(c.store.payments.get("p1").provider_ref, "cs_new");
});

test("checkout CAS: pagamento deixou de estar pendente durante a abertura -> 409, nada gravado", async () => {
  const c = setup([{ id: "p1", gross_cents: 10000, fee_cents: 1500, provider_ref: null, stripe_account_id: null }]);
  const pay = { ...c.store.payments.get("p1") };
  const orig = c.store.attachCheckout;
  c.store.attachCheckout = async (p, a) => { c.store.payments.get("p1").status = "confirmado"; return orig(p, a); };
  await assert.rejects(core.openCheckout(openArgs(c, pay)), (e) => e.name === "CheckoutStateError");
  assert.equal(c.store.payments.get("p1").provider_ref, null);
});

// ---------- conferência manual ----------
test("sync: confirma quando o provedor diz pago, uma única vez", async () => {
  const c = setup();
  assert.deepEqual(await core.syncPayment({ registry: c.registry, store: c.store, pay: c.store.payments.get("p1"), log: quiet }), { status: "confirmado" });
  assert.deepEqual(await core.syncPayment({ registry: c.registry, store: c.store, pay: c.store.payments.get("p1"), log: quiet }), { status: "confirmado" });
  assert.equal(c.store.log.confirm, 1);
});

test("sync: não pago continua pendente", async () => {
  const c = setup(undefined, { paid: false });
  const r = await core.syncPayment({ registry: c.registry, store: c.store, pay: c.store.payments.get("p1"), log: quiet });
  assert.equal(r.status, "pendente");
  assert.equal(c.store.log.confirm, 0);
});

test("rotina: reembolsos pendentes + tarifas faltantes", async () => {
  const c = setup([{ ...confirmedPay, reservation_id: "r9" }]);
  c.store.sources = [{ kind: "reserva", id: "r9" }];
  assert.deepEqual(await core.sweep({ registry: c.registry, store: c.store, log: quiet }), { recovered: 0, refunded: 1, failed: 0, fees_done: 0, fees_failed: 0, refs_done: 1, refs_failed: 0 });
});

test("rotina: quem pagou com o aviso perdido é confirmado; quem não pagou fica como está; erro em um não para os outros", async () => {
  for (const status of ["pendente", "falhou"]) {
    const c = setup(); const p = c.store.payments.get("p1"); p.status = status; c.store.paymentsToRecheck = async () => [{ ...p, id: "px", provider_ref: "cs_erro", stripe_account_id: null }, p];
    assert.equal((await core.recheckRecent({ registry: c.registry, store: c.store, log: quiet })).recovered, 1); assert.equal(c.store.log.confirm, 1);
  }
  const c = setup(undefined, { paid: false }); c.store.paymentsToRecheck = async () => [c.store.payments.get("p1")];
  assert.equal((await core.recheckRecent({ registry: c.registry, store: c.store, log: quiet })).recovered, 0); assert.equal(c.store.log.confirm, 0);
  const q = setup(); const bom = q.store.payments.get("p1"), real = q.registry.forPayment; q.registry = { ...q.registry, byId: q.registry.byId, forPayment: (p) => { if (p.id === "ruim") throw new Error("rede"); return real.call(q.registry, p); } };
  q.store.paymentsToRecheck = async () => { throw new Error("banco"); }; assert.equal((await core.sweep({ registry: q.registry, store: q.store, log: quiet })).recovered, 0, "a rotina segue com os reembolsos");
  q.store.paymentsToRecheck = async () => [{ ...bom, id: "ruim" }, bom]; assert.equal((await core.recheckRecent({ registry: q.registry, store: q.store, log: quiet })).recovered, 1);
});

// ---------- propriedade da trava (lease com dono) ----------
test("lease: worker antigo (lease vencida) não conclui o evento do novo dono", async () => {
  const c = setup();
  const old = await c.store.acquireEvent({ id: "evt_1", type: "checkout.session.completed", account: "acct_1", payload: {} });
  assert.equal(old.outcome, "acquired");
  c.store.now += 121_000; // a lease do worker antigo venceu
  const nw = await c.store.acquireEvent({ id: "evt_1", type: "checkout.session.completed", account: "acct_1", payload: {} });
  assert.equal(nw.outcome, "acquired");
  assert.notEqual(nw.token, old.token);
  // o worker antigo não consegue concluir, rejeitar nem liberar
  assert.equal(await c.store.finishEvent("evt_1", old.token, "done", null), false);
  assert.equal(await c.store.finishEvent("evt_1", old.token, "rejected", "x"), false);
  assert.equal(await c.store.finishEvent("evt_1", old.token, "retry", "x"), false);
  const e = c.store.events.get("evt_1");
  assert.equal(e.processed_at, null);
  assert.equal(e.lease_token, nw.token);
  assert.ok(e.locked_until > c.store.now); // trava do novo dono intacta
  assert.equal((await c.store.acquireEvent({ id: "evt_1", type: "t", account: null, payload: {} })).outcome, "busy");
  assert.equal(await c.store.finishEvent("evt_1", nw.token, "done", null), true);
});

test("lease: worker lento termina depois de outro assumir -> 409 e o evento do novo dono não é tocado", async () => {
  const c = setup();
  // o handler do worker A demora: durante a execução, a lease vence e B assume
  const origConfirm = c.store.confirm;
  let takeover;
  c.store.confirm = async (pay) => {
    c.store.now += 121_000;
    takeover = await c.store.acquireEvent({ id: "evt_1", type: "checkout.session.completed", account: "acct_1", payload: {} });
    return origConfirm(pay);
  };
  const r = await deliver(c, paidEvent());
  assert.equal(r.status, 409);
  const e = c.store.events.get("evt_1");
  assert.equal(e.processed_at, null);
  assert.equal(e.lease_token, takeover.token);
  assert.equal(c.store.log.confirm, 1); // efeito financeiro continua único
  // B conclui normalmente (confirmação idempotente)
  c.store.confirm = origConfirm;
  assert.equal(await c.store.finishEvent("evt_1", takeover.token, "done", null), true);
});

test("lease: worker antigo com divergência não rejeita o evento do novo dono", async () => {
  const c = setup();
  const origConfirm = c.store.confirm;
  c.store.confirm = async () => {
    c.store.now += 121_000;
    await c.store.acquireEvent({ id: "evt_1", type: "t", account: null, payload: {} });
    throw new DivergenceError("banco: divergente");
  };
  const r = await deliver(c, paidEvent());
  assert.equal(r.body.rejected, true);
  assert.equal(c.store.events.get("evt_1").processed_at, null); // o rejeito do worker antigo foi ignorado pelo banco
  c.store.confirm = origConfirm;
});

test("lease: duas entregas em lotes concorrentes após expiração — só uma assume", async () => {
  const c = setup();
  await c.store.acquireEvent({ id: "evt_1", type: "t", account: null, payload: {} });
  c.store.now += 121_000;
  const orig = c.store.acquireEvent; let arrived = 0; let release; const gate = new Promise((r) => { release = r; });
  c.store.acquireEvent = async (e) => { if (++arrived === 4) release(); await gate; return orig(e); };
  const rs = await Promise.all([1, 2, 3, 4].map(() => deliver(c, paidEvent())));
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409, 409]);
  assert.equal(c.store.log.confirm, 1);
});

// ---------- checkout: sem nova cobrança sem evidência ----------
test("checkout: erro de rede na consulta PROPAGA e não cria nova cobrança", async () => {
  const c = setup(undefined, { sessionError: "network" });
  await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"))), /fetch failed/);
  assert.ok(!c.fake.st.calls.includes("POST /v1/checkout/sessions"));
  assert.equal(c.store.payments.get("p1").provider_ref, "cs_1");
});

for (const code of [401, 403, 429, 500, 503]) {
  test(`checkout: HTTP ${code} do provedor propaga (autenticação/indisponibilidade) sem nova cobrança`, async () => {
    const c = setup(undefined, { sessionError: code });
    await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"))), (e) => e.name === "ProviderError");
    assert.ok(!c.fake.st.calls.includes("POST /v1/checkout/sessions"));
    assert.equal(c.store.payments.get("p1").provider_ref, "cs_1");
  });
}

test("checkout: sessão paga/em processamento não abre outra cobrança", async () => {
  for (const paid of [true, false]) {
    const c = setup(undefined, { sessionStatus: "complete", paid });
    await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"))), (e) => e.name === "CheckoutStateError");
    assert.ok(!c.fake.st.calls.includes("POST /v1/checkout/sessions"));
  }
});

test("checkout: estado desconhecido da sessão não abre outra cobrança", async () => {
  const c = setup(undefined, { sessionStatus: "algo_novo" });
  await assert.rejects(core.openCheckout(openArgs(c, c.store.payments.get("p1"))), (e) => e.name === "CheckoutStateError");
  assert.ok(!c.fake.st.calls.includes("POST /v1/checkout/sessions"));
});

test("checkout: só a evidência de sessão expirada autoriza nova cobrança", async () => {
  const c = setup(undefined, { sessionStatus: "expired" });
  const r = await core.openCheckout(openArgs(c, c.store.payments.get("p1")));
  assert.equal(r.url, "https://pay/new");
  assert.equal(c.fake.st.calls.filter((k) => k === "POST /v1/checkout/sessions").length, 1);
  assert.equal(c.store.payments.get("p1").provider_ref, "cs_new");
});

// ---------- identidade estrita no sync / fila de tarifas ----------
test("sync: transação nova sem conta registrada não confirma (divergência)", async () => {
  const c = setup([{ ...PAY, stripe_account_id: null }]);
  assert.deepEqual(await core.syncPayment({ registry: c.registry, store: c.store, pay: c.store.payments.get("p1"), log: quiet }), { status: "pendente" });
  assert.equal(c.store.log.confirm, 0);
});

// ---------- vínculo Checkout ↔ PaymentIntent ↔ Charge ----------
test("refs: aviso pago registra PaymentIntent e Charge uma única vez", async () => {
  const c = setup();
  await deliver(c, paidEvent());
  const p = c.store.payments.get("p1");
  assert.deepEqual([p.provider_payment_ref, p.provider_charge_ref], ["pi_1", "ch_1"]);
  await core.linkReferences({ registry: c.registry, store: c.store, pay: p, log: quiet });
  assert.equal(c.store.log.refs, 1);
});

test("refs: falha ao buscar/gravar as referências não derruba a confirmação; a rotina completa depois", async () => {
  const c = setup();
  c.store.fail.recordRefs = 1;
  assert.equal((await deliver(c, paidEvent())).status, 200);
  assert.equal(c.store.payments.get("p1").status, "confirmado");
  assert.equal(c.store.payments.get("p1").provider_charge_ref, undefined);
  assert.deepEqual(await core.linkMissingReferences({ registry: c.registry, store: c.store, log: quiet }), { refs_done: 1, refs_failed: 0 });
  assert.equal(c.store.payments.get("p1").provider_charge_ref, "ch_1");
  assert.deepEqual(await core.linkMissingReferences({ registry: c.registry, store: c.store, log: quiet }), { refs_done: 0, refs_failed: 0 });
});

test("refs: outra Charge para o mesmo pagamento é conflito visível e NADA é sobrescrito", async () => {
  const errors = [];
  const c = setup([{ ...PAY, status: "confirmado", provider_payment_ref: "pi_1", provider_charge_ref: "ch_ANTIGA" }]);
  const ok = await core.linkReferences({ registry: c.registry, store: c.store, pay: c.store.payments.get("p1"), log: { error: (...a) => errors.push(a) } });
  assert.equal(ok, false);
  assert.equal(c.store.payments.get("p1").provider_charge_ref, "ch_ANTIGA");
  assert.equal(errors[0][0], "provider_ref_conflict");
  assert.equal(errors[0][2], "conflito");
});

test("refs: Charge já vinculada a OUTRO pagamento é duplicada e visível", async () => {
  const errors = [];
  const c = setup([{ ...PAY, status: "confirmado", provider_payment_ref: "pi_0", provider_charge_ref: "ch_1" }, { id: "p2", provider_ref: "cs_2", status: "confirmado", reservation_id: "r2" }]);
  const ok = await core.linkReferences({ registry: c.registry, store: c.store, pay: c.store.payments.get("p2"), log: { error: (...a) => errors.push(a) } });
  assert.equal(ok, false);
  assert.equal(c.store.payments.get("p2").provider_charge_ref, undefined);
  assert.equal(errors[0][2], "duplicada");
});

test("refs: sessão sem PaymentIntent (ainda não paga) não grava nada", async () => {
  const c = setup([{ ...PAY, status: "confirmado" }]);
  c.fake.st.noIntent = true;
  assert.equal(await core.linkReferences({ registry: c.registry, store: c.store, pay: c.store.payments.get("p1"), log: quiet }), false);
  assert.equal(c.store.log.refs, 0);
});

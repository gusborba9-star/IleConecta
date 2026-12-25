// Estornos e contestações da Cobrança da Plataforma: só movimento real vira lançamento; pendente/falho/contestação não; repetição e ordem não importam.
import test from "node:test";
import assert from "node:assert/strict";
import { applyRefundObject, applyDisputeObject, reconcileProviderObjects, reconcileRecent, creditRefund, processWebhook } from "../supabase/functions/platform-billing/core.js";
import { planRefundObject, modeOfKey, modeMatches, refundState, interpretRefund } from "../supabase/functions/platform-billing/logic.js";
import { createStripeAdapter } from "../supabase/functions/platform-billing/stripeAdapter.js";
const createRegistry = (list) => ({ byId: (id) => list.find((a) => a.id === id) ?? null, all: () => list });

const silent = { error() {}, log() {} };
const RF = "33333333-3333-3333-3333-333333333333";
function world() {
  const w = { done: [], fail: [], ledger: new Map(), div: new Map(), charges: new Map([["pi_1", "c-1"], ["cs_2", "c-2"]]), events: new Set(), logs: [] };
  w.store = {
    refundDone: async (id, ref) => { w.done.push(["credit", id, ref]); }, refundFail: async (id, e) => { w.fail.push(["credit", id, e]); },
    planRefundDone: async (id, ref) => { w.done.push(["plan", id, ref]); }, planRefundFail: async (id, e) => { w.fail.push(["plan", id, e]); },
    promoRefundDone: async () => {}, promoRefundFail: async () => {}, seatRefundDone: async () => {}, seatRefundFail: async () => {},
    chargeIdByRef: async (_p, ref) => w.charges.get(ref) ?? null,
    ledgerExternal: async ({ chargeId, mode, objectId, amountCents }) => { const k = `${mode}:${objectId}`; if (w.ledger.has(k)) return false; w.ledger.set(k, { chargeId, amountCents }); return true; },
    divergence: async ({ mode, object, kind }) => { const k = `${mode}:${object}:${kind}`; const n = !w.div.has(k); w.div.set(k, 1); return n; },
    eventSeen: async (_p, id) => w.events.has(id), logEvent: async (r) => { w.events.add(r.event_id); w.logs.push(r); },
  };
  w.adapter = { id: "stripe", mode: "test", sessionOfPaymentIntent: async (pi) => (pi === "pi_cs" ? "cs_2" : null), verifyWebhook: () => true,
    parseEvent: (e) => ({ id: e.id, type: e.type, kind: e.type.startsWith("charge.dispute") ? "dispute" : e.type.includes("refund") ? "refund" : "ignore", ref: e.data.object.id, livemode: e.livemode }),
    objects: new Map(), getRefund: async (id) => w.adapter.objects.get(id), getDispute: async (id) => w.adapter.objects.get(id), refundsOfCharge: async (ch) => [...w.adapter.objects.values()].filter((o) => o.charge === ch) };
  w.registry = createRegistry([w.adapter]);
  return w;
}
const R = (o = {}) => ({ id: "re_1", object: "refund", status: "succeeded", amount: 500, payment_intent: "pi_1", balance_transaction: "txn_1", livemode: false, metadata: {}, ...o });

test("estado e modo: pendente não é concluído; modo vem da chave, nunca do segredo do webhook", () => {
  assert.equal(refundState("pending"), "pending"); assert.equal(refundState("requires_action"), "pending"); assert.equal(refundState("canceled"), "failed"); assert.equal(refundState("x"), "unknown");
  assert.equal(modeOfKey("sk_test_abc"), "test"); assert.equal(modeOfKey("rk_live_abc"), "live"); assert.equal(modeOfKey("whsec_abc"), null); assert.equal(modeOfKey(undefined), null);
  assert.equal(modeMatches("test", { livemode: false }), true); assert.equal(modeMatches("test", { livemode: true }), false); assert.equal(modeMatches("test", {}), false); assert.equal(modeMatches(null, { livemode: false }), false);
  assert.equal(interpretRefund({ ok: true, data: { id: "re", status: "failed" } }).outcome, "failed");
});

test("planRefundObject: próprio x externo, pendente/falho sem lançamento, modo incompatível", () => {
  assert.equal(planRefundObject(R(), "test").action, "external_done");
  assert.equal(planRefundObject(R({ status: "pending" }), "test").action, "wait");
  assert.equal(planRefundObject(R({ status: "failed" }), "test").action, "wait");
  assert.deepEqual(planRefundObject(R({ metadata: { pb_refund_id: RF, pb_kind: "plan" } }), "test"), { action: "own_done", refundId: RF, kind: "plan" });
  assert.equal(planRefundObject(R({ status: "canceled", metadata: { pb_refund_id: RF, pb_kind: "credit" } }), "test").action, "own_failed");
  assert.equal(planRefundObject(R({ metadata: { pb_refund_id: "x'; drop", pb_kind: "credit" } }), "test").action, "external_done", "id forjado não vira reembolso próprio");
  assert.equal(planRefundObject(R({ livemode: true }), "test").kind, "modo_incompativel");
  assert.equal(planRefundObject(R(), null).kind, "modo_incompativel", "sem modo conhecido, nada é aplicado");
});

test("estorno feito direto no painel: um lançamento por estorno, repetido e fora de ordem não duplica", async () => {
  const w = world();
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ status: "pending" }), log: silent }), "wait");
  assert.equal(w.ledger.size, 0, "pendente: nenhum lançamento");
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R(), log: silent }), "external_done");
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R(), log: silent }), "external_already");
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ status: "pending" }), log: silent }), "wait", "aviso atrasado (pendente) depois do concluído não desfaz nem duplica");
  assert.equal(w.ledger.size, 1); assert.equal(w.ledger.get("test:re_1").amountCents, 500);
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ id: "re_2", payment_intent: "pi_cs", amount: 70 }), log: silent }), "external_done", "acha a fatura pela sessão");
  assert.equal(w.ledger.get("test:re_2").chargeId, "c-2");
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ id: "re_3", payment_intent: "pi_desconhecido" }), log: silent }), "sem_fatura");
  assert.equal(w.ledger.size, 2, "estorno sem fatura não cria lançamento");
  assert.ok(w.div.has("test:re_3:estorno_sem_fatura"));
});

test("estorno próprio: pendente não conclui; concluído conclui; falho/cancelado devolve; falha depois do sucesso só registra divergência", async () => {
  const w = world(); const own = { pb_refund_id: RF, pb_kind: "plan" };
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ status: "pending", metadata: own }), log: silent }), "wait");
  assert.equal(w.done.length, 0);
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ metadata: own }), log: silent }), "own_done");
  assert.deepEqual(w.done[0], ["plan", RF, "re_1"]);
  assert.equal(w.ledger.size, 0, "o próprio estorno não entra como externo (a função do banco já lançou)");
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R({ status: "failed", failure_reason: "expired_or_canceled_card", metadata: own }), log: silent }), "own_failed");
  assert.equal(w.fail[0][2], "expired_or_canceled_card"); assert.ok(w.div.has("test:re_1:estorno_proprio_falhou"), "livro não é reescrito: vira divergência");
});

test("contestação: só estado e divergência, nunca lançamento; modo incompatível recusado", async () => {
  const w = world();
  const D = { id: "dp_1", status: "needs_response", amount: 1000, reason: "fraudulent", payment_intent: "pi_1", livemode: false, balance_transactions: [{ id: "txn_d", net: -1000, type: "adjustment" }] };
  assert.equal(await applyDisputeObject({ store: w.store, adapter: w.adapter, dispute: D }), "dispute_recorded");
  assert.equal(await applyDisputeObject({ store: w.store, adapter: w.adapter, dispute: { ...D, status: "won" } }), "dispute_recorded");
  assert.ok(w.div.has("test:dp_1:disputa_needs_response") && w.div.has("test:dp_1:disputa_won"));
  assert.equal(w.ledger.size, 0);
  assert.equal(await applyDisputeObject({ store: w.store, adapter: w.adapter, dispute: { ...D, livemode: true } }), "divergence");
});

test("aviso de estorno: relê o objeto (não confia no corpo), repetido não duplica, falha temporária devolve 500", async () => {
  const w = world(); w.adapter.objects.set("re_1", R());
  const body = JSON.stringify({ id: "evt_1", livemode: false, type: "refund.updated", data: { object: { id: "re_1", status: "pending", amount: 1 } } }); // corpo mente: estado real vem do Stripe
  const r1 = await processWebhook({ registry: w.registry, store: w.store, providerId: "stripe", rawBody: body, headers: {}, log: silent });
  assert.equal(r1.status, 200); assert.equal(w.ledger.get("test:re_1").amountCents, 500, "valor vem do Stripe, não do corpo");
  const r2 = await processWebhook({ registry: w.registry, store: w.store, providerId: "stripe", rawBody: body, headers: {}, log: silent });
  assert.equal(r2.body.duplicate, true); assert.equal(w.ledger.size, 1);
  w.adapter.getRefund = async () => { throw new Error("rede"); };
  const r3 = await processWebhook({ registry: w.registry, store: w.store, providerId: "stripe", rawBody: body.replace("evt_1", "evt_2"), headers: {}, log: silent });
  assert.equal(r3.status, 500);
});

test("charge.refunded: aplica todos os estornos da cobrança, parcial e total", async () => {
  const w = world(); w.adapter.objects.set("re_a", R({ id: "re_a", charge: "ch_1", amount: 300 })); w.adapter.objects.set("re_b", R({ id: "re_b", charge: "ch_1", amount: 200, status: "pending" }));
  const r = await reconcileProviderObjects({ store: w.store, adapter: w.adapter, kind: "refund", type: "charge.refunded", ref: "ch_1", log: silent });
  assert.match(r.summary, /external_done:1/); assert.match(r.summary, /wait:1/); assert.equal(w.ledger.size, 1);
});

test("conciliação independente de aviso: lê a janela no Stripe e aplica o mesmo tratamento; avisa se a janela veio incompleta", async () => {
  const w = world();
  w.adapter.listSince = async (kind) => (kind === "refunds" ? { items: [R(), R({ id: "re_9", status: "pending" })], complete: true } : { items: [{ id: "dp_9", status: "lost", amount: 5, payment_intent: "pi_1", livemode: false }], complete: false });
  const o = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(o.refunds, 2); assert.equal(o.disputes, 1); assert.equal(o.incomplete, true); assert.equal(w.ledger.size, 1);
  const o2 = await reconcileRecent({ registry: w.registry, store: w.store, log: silent });
  assert.equal(w.ledger.size, 1, "segunda rodada não duplica"); assert.equal(o2.errors.length, 0);
});

test("reembolso próprio: estorno pendente no Stripe NÃO conclui nem lança; 'já estornado' no painel fica pendente com divergência", async () => {
  const mk = (outcome) => { const done = []; const div = []; return { done, div, store: { houseOfOwner: async () => "h1", refundBegin: async () => ({ refund_id: RF, provider: "stripe", ref: "pi_1", amount_cents: 500 }), refundDone: async (...a) => done.push(a), refundFail: async () => {}, divergence: async (d) => div.push(d) },
    registry: createRegistry([{ id: "stripe", mode: "test", refund: async () => outcome }]) }; };
  let t = mk({ outcome: "pending", ref: "re_1" });
  assert.equal((await creditRefund({ registry: t.registry, store: t.store, userId: "u", chargeId: "c", log: silent })).status, "pending"); assert.equal(t.done.length, 0);
  t = mk({ outcome: "pending", ref: null, code: "charge_already_refunded" });
  assert.equal((await creditRefund({ registry: t.registry, store: t.store, userId: "u", chargeId: "c", log: silent })).status, "pending"); assert.equal(t.done.length, 0); assert.equal(t.div[0].kind, "estorno_proprio_ja_reembolsado");
  t = mk({ outcome: "done", ref: "re_2" });
  assert.equal((await creditRefund({ registry: t.registry, store: t.store, userId: "u", chargeId: "c", log: silent })).status, "done"); assert.deepEqual(t.done[0], [RF, "re_2"]);
});

test("adaptador: relê o estorno já criado (resposta repetida da chave seria antiga) e pagina a janela de conciliação", async () => {
  const reqs = []; const q = [
    { status: 200, body: { data: [{ id: "re_7", status: "succeeded", metadata: { pb_refund_id: RF } }] } },
    { status: 200, body: { data: [{ id: "re_a" }], has_more: true } }, { status: 200, body: { data: [{ id: "re_b" }], has_more: false } },
  ];
  const fetchImpl = async (u, o) => { reqs.push(u); const r = q.shift(); return { ok: true, status: 200, json: async () => r.body }; };
  const a = createStripeAdapter({ secret: "sk_test_x", webhookSecret: "w", fetchImpl, log: silent });
  assert.equal(a.mode, "test");
  assert.deepEqual(await a.refund({ ref: "pi_1", amountCents: 5, idempotencyKey: "k", refundId: RF }), { outcome: "done", ref: "re_7" });
  assert.equal(reqs.length, 1, "achou o estorno: não cria outro");
  const l = await a.listSince("refunds", 1000); assert.equal(l.items.length, 2); assert.equal(l.complete, true); assert.match(reqs[2], /starting_after=re_a/);
  assert.equal(createStripeAdapter({ secret: "xx", webhookSecret: "w", log: silent }).mode, null);
});

// ---------- modo: pagamentos aprovados/falhos, estornos e contestações (chave x aviso x objeto relido) ----------
function pbWorld({ mode = "test", session = {}, chargeLive = false } = {}) {
  const w = { confirm: 0, progress: [], logs: [], ledger: new Map(), div: [], events: new Set() };
  w.session = { ref: "cs_1", livemode: false, status: "complete", paid: true, pending: false, amountCents: 5000, currency: "brl", feeCents: 100, payerKey: null, ...session };
  w.store = {
    eventSeen: async (_p, id) => w.events.has(id), logEvent: async (r) => { w.events.add(r.event_id); w.logs.push(r); },
    chargeIdByRef: async () => "c-1", chargeById: async () => ({ id: "c-1", house_id: "h1", amount_cents: 5000 }), expected: async () => 5000,
    confirm: async () => { w.confirm++; return { duplicate: false }; }, progress: async (_p, _r, s) => { w.progress.push(s); },
    ledgerExternal: async ({ mode: m, objectId, chargeId, amountCents }) => { const k = `${m}:${objectId}`; if (w.ledger.has(k)) return false; w.ledger.set(k, { chargeId, amountCents }); return true; },
    divergence: async (d) => { w.div.push(d); return true; },
  };
  w.adapter = { id: "stripe", mode, verifyWebhook: () => true, getCheckout: async () => w.session, chargeLivemode: async () => chargeLive, sessionOfPaymentIntent: async () => null,
    parseEvent: (e) => ({ id: e.id, type: e.type, kind: e.type === "paid" ? "paid_candidate" : e.type === "failed" ? "failed" : e.type.includes("dispute") ? "dispute" : e.type.includes("refund") ? "refund" : "ignore", ref: e.ref ?? null, livemode: e.livemode }),
    getRefund: async () => w.refund, refundsOfCharge: async () => [w.refund], getDispute: async () => w.dispute };
  w.registry = createRegistry([w.adapter]);
  w.hook = (e) => processWebhook({ registry: w.registry, store: w.store, providerId: "stripe", rawBody: JSON.stringify(e), headers: {}, log: silent });
  return w;
}
const PE = (type, o = {}) => ({ id: "evt_" + Math.random().toString(36).slice(2), type, ref: "cs_1", livemode: false, ...o });

test("modo (platform-billing): pagamento aprovado e falho só alteram com chave, aviso e sessão relida no mesmo modo", async () => {
  for (const type of ["paid", "failed"]) {
    const mk = (o) => pbWorld({ session: type === "failed" ? { paid: false, status: "expired" } : {}, ...o });
    const changed = (w) => w.confirm + w.progress.length;
    let w = mk(); await w.hook(PE(type)); assert.equal(changed(w), 1, `${type}: tudo compatível altera uma vez`);
    w = mk(); await w.hook(PE(type, { livemode: true })); assert.equal(changed(w), 0, `${type}: aviso live na chave de teste`);
    w = mk(); const e = PE(type); delete e.livemode; await w.hook(e); assert.equal(changed(w), 0, `${type}: aviso sem livemode`);
    w = mk({ session: { livemode: true, ...(type === "failed" ? { paid: false, status: "expired" } : {}) } }); await w.hook(PE(type)); assert.equal(changed(w), 0, `${type}: sessão relida live`);
    w = mk({ session: { livemode: null, ...(type === "failed" ? { paid: false, status: "expired" } : {}) } }); await w.hook(PE(type)); assert.equal(changed(w), 0, `${type}: sessão relida sem livemode`);
    w = mk({ mode: null }); await w.hook(PE(type)); assert.equal(changed(w), 0, `${type}: chave de modo desconhecido`);
    w = mk({ mode: "live" }); await w.hook(PE(type)); assert.equal(changed(w), 0, `${type}: chave live com aviso/objeto de teste`);
  }
});

test("modo (platform-billing): estorno externo exige chave, aviso e cobrança relida no mesmo modo; desconhecido nunca vira test", async () => {
  const run = async (o, evMode = false) => { const w = pbWorld(o); w.refund = R({ charge: "ch_1" }); delete w.refund.livemode; await w.hook(PE("refund.updated", { ref: "re_1", livemode: evMode })); return w; };
  assert.equal((await run({})).ledger.size, 1, "tudo compatível lança");
  assert.equal((await run({ chargeLive: true })).ledger.size, 0, "cobrança relida de outro modo");
  assert.equal((await run({}, true)).ledger.size, 0, "aviso de outro modo");
  assert.equal((await run({ chargeLive: null })).ledger.size, 0, "cobrança relida sem livemode");
  const wu = await run({ mode: null }); assert.equal(wu.ledger.size, 0); assert.equal(wu.div.length, 0, "chave desconhecida: nenhuma divergência gravada com modo presumido");
  const wl = await run({ mode: "live" }); assert.equal(wl.ledger.size, 0, "chave live com objeto de teste");
  assert.ok(wl.div.every((d) => d.mode === "live"), "divergência usa o modo da CHAVE, nunca 'test' por omissão");
});

test("modo (platform-billing): contestação de outro modo ou sem livemode não grava nada", async () => {
  for (const [mode, dLive, eLive] of [["test", true, false], ["test", undefined, false], ["test", false, true], [null, false, false]]) {
    const w = pbWorld({ mode }); w.dispute = { id: "dp_1", status: "lost", amount: 5000, livemode: dLive, payment_intent: "pi_1" };
    await w.hook(PE("charge.dispute.created", { ref: "dp_1", livemode: eLive }));
    assert.equal(w.div.filter((d) => d.kind.startsWith("disputa_")).length, 0, JSON.stringify([mode, dLive, eLive]));
  }
});

// Valores do confronto real Stripe TEST × livro hospedado (25/12/2026): devolver Pix custou R$ 0,40; devolver cartão, zero.
const comTarifa = (fee) => { const w = world(); w.fees = new Map(); w.adapter.refundFee = async () => (fee === null ? null : { feeCents: fee, balanceTx: "txn_1" });
  w.store.refundFee = async (x) => { const k = `${x.mode}:${x.objectId}`; if (w.fees.has(k)) return false; w.fees.set(k, x); return true; }; return w; };
test("tarifa de devolver Pix entra uma vez, no estorno próprio e no feito pelo painel", async () => {
  const w = comTarifa(40);
  for (const r of [R({ id: "pyr_a1" }), R({ id: "pyr_a1" }), R({ id: "pyr_b2", metadata: { pb_refund_id: RF, pb_kind: "credit" } })]) await applyRefundObject({ store: w.store, adapter: w.adapter, refund: r, log: silent });
  assert.deepEqual([...w.fees.values()].map((x) => [x.objectId, x.chargeId, x.mode, x.feeCents, x.balanceTx]), [["pyr_a1", "c-1", "test", 40, "txn_1"], ["pyr_b2", "c-1", "test", 40, "txn_1"]]);
});
test("tarifa zero, desconhecida, estorno pendente ou modo errado não lançam nada; falha na tarifa não derruba o estorno", async () => {
  for (const [fee, o] of [[0, {}], [null, {}], [40, { status: "pending" }], [40, { livemode: true }]]) { const w = comTarifa(fee); await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R(o), log: silent }); assert.equal(w.fees.size, 0); }
  const w = comTarifa(40); w.store.refundFee = async () => { throw new Error("função ausente"); };
  assert.equal(await applyRefundObject({ store: w.store, adapter: w.adapter, refund: R(), log: silent }), "external_done");
  assert.equal(w.ledger.size, 1);
});
test("adaptador lê a tarifa no lançamento de saldo do estorno", async () => {
  const urls = []; const mk = (bt) => createStripeAdapter({ secret: "sk_test_x", webhookSecret: "whsec_x", log: silent, fetchImpl: async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => bt }; } });
  assert.deepEqual(await mk({ id: "txn_1", fee: 40, fee_details: [{ type: "stripe_fee", amount: 40 }] }).refundFee({ balance_transaction: "txn_1" }), { feeCents: 40, balanceTx: "txn_1" });
  assert.match(urls[0], /\/v1\/balance_transactions\/txn_1$/);
  assert.deepEqual(await mk({ id: "txn_2", fee: 0, fee_details: [] }).refundFee({ balance_transaction: "txn_2" }), { feeCents: 0, balanceTx: "txn_2" });
  assert.equal(await mk({}).refundFee({ balance_transaction: null }), null);
});

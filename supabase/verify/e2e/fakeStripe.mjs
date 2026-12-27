// API do Stripe SIMULADA (não é o Stripe real): serve os endpoints que stripeAdapter.js usa, valida cabeçalhos
// (chave de teste, Stripe-Account, Stripe-Version, Idempotency-Key) e permite injetar falhas/atrasos. Só para o harness E2E local.
import { createServer } from "node:http";

export const TEST_KEY = "sk_test_FAKE_e2e";

export function startFakeStripe() {
  const st = {
    sessions: new Map(), // id -> { id, status, payment_status, payment_intent, url, account, fee, method, params }
    refunds: [], feeRefunds: [], disputes: new Map(), calls: [], idem: new Map(), fail: [], delay: [], seq: 0,
  };
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    const u = new URL(req.url, "http://x");
    const call = { method: req.method, path: u.pathname, query: u.search, account: req.headers["stripe-account"] ?? null, auth: req.headers.authorization ?? null, version: req.headers["stripe-version"] ?? null, idem: req.headers["idempotency-key"] ?? null, body: raw };
    const key = `${req.method} ${u.pathname}`;
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (u.pathname.startsWith("/__ctl")) { // controle do harness (não é Stripe)
      const j = raw ? JSON.parse(raw) : {};
      if (u.pathname === "/__ctl/session") { const s = st.sessions.get(j.id) ?? { id: j.id, livemode: false, amount_total: 10000, url: `https://checkout.fake/${j.id}`, status: "open", payment_status: "unpaid", payment_intent: null, fee: 250, method: "card", account: null }; st.sessions.set(j.id, Object.assign(s, j)); return send(200, s); }
      if (u.pathname === "/__ctl/refund") { const s = [...st.sessions.values()].find((x) => x.payment_intent === j.pi); const n = ++st.seq; const total = s?.amount_total ?? 10000;
        const bt = (p) => (j.no_txn ? null : `txn_${p}_${n}0000`); const pix = s?.method === "pix"; const r = { id: `${pix ? "pyr" : "re"}_test_${n}`, object: "refund", status: j.status ?? "succeeded", amount: j.amount, charge: `${pix ? "py" : "ch"}_${j.pi}`, payment_intent: j.pi, created: Math.floor(Date.now() / 1000), balance_transaction: bt("re"), params: {} };
        st.refunds.push(r); if (j.fee !== false && r.status === "succeeded") st.feeRefunds.push({ id: `fr_test_${n}`, fee: `fee_${j.pi}`, amount: Math.round((1500 * j.amount) / total), created: r.created, balance_transaction: bt("fr") }); return send(200, r); }
      if (u.pathname === "/__ctl/refund_set") { const r = st.refunds.find((x) => x.id === j.id); Object.assign(r, j); for (const f of st.feeRefunds.filter((x) => x.id === j.id.replace("re_", "fr_"))) if (j.balance_transaction) f.balance_transaction = j.balance_transaction.replace("re", "fr"); return send(200, r); }
      if (u.pathname === "/__ctl/dispute") { const d = { object: "dispute", livemode: false, currency: "brl", reason: "fraudulent", created: Math.floor(Date.now() / 1000), balance_transactions: [], ...(st.disputes.get(j.id) ?? {}), ...j }; st.disputes.set(j.id, d); return send(200, d); }
      if (u.pathname === "/__ctl/fail") { st.fail.push({ re: new RegExp(j.match), mode: j.mode, once: j.once !== false }); return send(200, {}); }
      if (u.pathname === "/__ctl/delay") { st.delay.push({ re: new RegExp(j.match), ms: j.ms, once: j.once !== false }); return send(200, {}); }
      if (u.pathname === "/__ctl/reset") { st.fail = []; st.delay = []; st.calls = []; return send(200, {}); }
      if (u.pathname === "/__ctl/state") return send(200, { calls: st.calls, refunds: st.refunds, sessions: [...st.sessions.values()] });
      return send(404, {});
    }
    st.calls.push(call);
    if (call.auth !== `Bearer ${TEST_KEY}`) return send(401, { error: { message: "Invalid API Key provided (fake)" } });
    const d = st.delay.findIndex((x) => x.re.test(key));
    if (d >= 0) { const x = st.delay[d]; if (x.once) st.delay.splice(d, 1); await new Promise((r) => setTimeout(r, x.ms)); }
    const f = st.fail.findIndex((x) => x.re.test(key));
    if (f >= 0) {
      const x = st.fail[f]; if (x.once) st.fail.splice(f, 1);
      if (x.mode === "network") { req.socket.destroy(); return; }
      return send(Number(x.mode), { error: { message: `injected http ${x.mode}` } });
    }
    let m;
    // Contrato real: todo objeto (menos o Refund) traz `livemode`; listas são paginadas por limit/starting_after e filtráveis por created[gte].
    const AMOUNT = 10000, FEE = 1500, now = () => Math.floor(Date.now() / 1000);
    const byPi = (pi) => [...st.sessions.values()].find((x) => x.payment_intent === pi);
    const isPix = (pi) => byPi(pi)?.method === "pix"; const chOf = (pi) => `${isPix(pi) ? "py" : "ch"}_${pi}`;
    const amountOf = (s) => s.amount_total ?? AMOUNT;
    const moved = (pi) => st.refunds.filter((r) => r.payment_intent === pi && ["succeeded", "pending"].includes(r.status)).reduce((a, r) => a + r.amount, 0);
    const feeBack = (pi) => st.feeRefunds.filter((f) => f.fee === `fee_${pi}`).reduce((a, f) => a + f.amount, 0);
    const list = (rows) => { const lim = Number(u.searchParams.get("limit") ?? 10), after = u.searchParams.get("starting_after"), gte = Number(u.searchParams.get("created[gte]") ?? 0);
      const all = rows.filter((x) => (x.created ?? 0) >= gte); const from = after ? all.findIndex((x) => x.id === after) + 1 : 0; return { object: "list", data: all.slice(from, from + lim), has_more: from + lim < all.length }; };
    const addRefund = ({ pi, amount, fee = true, status = "succeeded", balance_transaction, params = {} }) => {
      const n = ++st.seq, r = { id: `${isPix(pi) ? "pyr" : "re"}_test_${n}`, object: "refund", status, amount, charge: chOf(pi), payment_intent: pi, created: now(), balance_transaction: balance_transaction === undefined ? `txn_re_${n}0000` : balance_transaction, params };
      const total = amountOf(byPi(pi) ?? {});
      if (fee && status === "succeeded") st.feeRefunds.push({ id: `fr_test_${n}`, object: "fee_refund", fee: `fee_${pi}`, amount: Math.min(Math.round((FEE * amount) / total), FEE - feeBack(pi)), created: now(), balance_transaction: balance_transaction === undefined ? `txn_fr_${n}0000` : balance_transaction });
      st.refunds.push(r); return r;
    };
    if (key === "POST /v1/checkout/sessions") {
      if (!call.account) return send(400, { error: { message: "direct charge requires Stripe-Account (fake)" } });
      if (call.idem && st.idem.has(call.idem)) return send(200, st.idem.get(call.idem));
      const params = Object.fromEntries(new URLSearchParams(raw));
      const id = `cs_test_new${++st.seq}`;
      const s = { id, livemode: false, amount_total: Number(params["line_items[0][price_data][unit_amount]"] ?? 10000), url: `https://checkout.fake/${id}`, status: "open", payment_status: "unpaid", payment_intent: null, account: call.account, fee: 250, method: "card", params };
      st.sessions.set(id, s); if (call.idem) st.idem.set(call.idem, s);
      return send(200, s);
    }
    if ((m = key.match(/^GET \/v1\/checkout\/sessions\/(.+)$/))) {
      const s = st.sessions.get(m[1]); if (!s) return send(404, { error: { message: `No such checkout.session: ${m[1]}` } });
      if (s.account && call.account !== s.account) return send(404, { error: { message: "No such checkout.session for this account (fake)" } });
      return send(200, s);
    }
    if (key === "GET /v1/refunds") {
      if (!call.account) return send(400, { error: { message: "refunds de cobrança direta exigem Stripe-Account (fake)" } });
      const pi = u.searchParams.get("payment_intent"), ch = u.searchParams.get("charge");
      return send(200, list(st.refunds.filter((r) => (!pi || r.payment_intent === pi) && (!ch || r.charge === ch) && (byPi(r.payment_intent)?.account ?? call.account) === call.account)));
    }
    if ((m = key.match(/^GET \/v1\/refunds\/(.+)$/))) { const r = st.refunds.find((x) => x.id === m[1]); return r ? send(200, r) : send(404, { error: { message: "No such refund (fake)" } }); }
    if (key === "POST /v1/refunds") {
      if (call.idem && st.idem.has(call.idem)) return send(200, st.idem.get(call.idem));
      const p = Object.fromEntries(new URLSearchParams(raw));
      if (p.refund_application_fee !== "true") return send(400, { error: { message: "refund_application_fee must be true (fake contract check)" } });
      const rest = amountOf(byPi(p.payment_intent) ?? {}) - moved(p.payment_intent); // sem `amount`, o Stripe devolve o restante
      const amount = p.amount ? Number(p.amount) : rest;
      if (rest <= 0 || amount > rest) return send(400, { error: { code: "charge_already_refunded", message: "Charge has already been refunded (fake)" } });
      const r = addRefund({ pi: p.payment_intent, amount, params: p });
      if (call.idem) st.idem.set(call.idem, r);
      return send(200, r);
    }
    if ((m = key.match(/^GET \/v1\/charges\/(?:ch|py)_(.+)$/))) {
      const s = byPi(m[1]); if (!s || (s.account && call.account !== s.account)) return send(404, { error: { message: "No such charge (fake)" } });
      const back = st.refunds.filter((r) => r.payment_intent === m[1] && r.status === "succeeded").reduce((a, r) => a + r.amount, 0);
      return send(200, { id: chOf(m[1]), object: "charge", livemode: s.livemode, amount: amountOf(s), amount_refunded: back, refunded: back >= amountOf(s), payment_intent: m[1], metadata: s.charge_metadata ?? {},
        application_fee: { id: `fee_${m[1]}`, object: "application_fee", livemode: s.livemode, amount: FEE, amount_refunded: feeBack(m[1]) } });
    }
    if ((m = key.match(/^GET \/v1\/application_fees\/([^/]+)(\/refunds)?$/))) {
      if (call.account) return send(400, { error: { message: "application_fee é objeto da plataforma: sem Stripe-Account (fake)" } });
      if (m[2]) return send(200, list(st.feeRefunds.filter((f) => f.fee === m[1])));
      return send(200, { id: m[1], object: "application_fee", livemode: byPi(m[1].slice(4))?.livemode ?? false, amount: FEE, amount_refunded: feeBack(m[1].slice(4)) });
    }
    if (key === "GET /v1/checkout/sessions" && call.query.includes("status=complete")) return send(200, list([...st.sessions.values()].filter((x) => x.payment_status === "paid" && (x.account ?? call.account) === call.account).map((x) => ({ ...x, livemode: x.livemode ?? false }))));
    if (key === "GET /v1/disputes") return send(200, list([...st.disputes.values()].filter((d) => (d.account ?? call.account) === call.account)));
    if ((m = key.match(/^GET \/v1\/disputes\/(.+)$/))) { const d = st.disputes.get(m[1]); return d ? send(200, d) : send(404, { error: { message: "No such dispute (fake)" } }); }
    if ((m = key.match(/^GET \/v1\/payment_intents\/(.+)$/))) {
      const s = [...st.sessions.values()].find((x) => x.payment_intent === m[1]);
      if (!s) return send(404, { error: { message: "No such payment_intent (fake)" } });
      // s.fee === null simula balance_transaction ainda indisponível (o Stripe devolve null quando a tarifa ainda não foi lançada)
      return send(200, { id: m[1], livemode: s.livemode, latest_charge: { id: `${s.method === "pix" ? "py" : "ch"}_${m[1]}`, payment_method_details: { type: s.method }, balance_transaction: s.fee === null ? null : { fee: s.fee + 1500, fee_details: [{ type: "stripe_fee", amount: s.fee }, { type: "application_fee", amount: 1500 }] } } });
    }
    return send(404, { error: { message: `sem rota ${key} (fake)` } });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ port: server.address().port, st, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) })));
}

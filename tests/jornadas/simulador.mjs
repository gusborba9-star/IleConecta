// Fornecedores externos SIMULADOS (Stripe Connect + conta da plataforma, OpenRouter, Resend, Daily) para a bancada das jornadas.
// Guarda estado de verdade (sessões, pagamentos, estornos, comissão devolvida) e o checkout é uma PÁGINA que a pessoa abre e paga no navegador;
// quem confirma é o aviso assinado, como no Stripe. NÃO é o Stripe: a homologação com o Stripe de teste é outra etapa (P9).
import { createHmac, randomBytes } from "node:crypto";
export const SEGREDOS = { payments: "whsec_jornada_pay", "platform-billing": "whsec_jornada_pb" };
const agora = () => Math.floor(Date.now() / 1000);
const pares = (raw) => Object.fromEntries(new URLSearchParams(raw));
export function criarSimulador({ funcoes }) {
  const st = { sessoes: new Map(), estornos: [], comissoes: [], contas: new Map(), idem: new Map(), emails: [], ia: { fila: [], padrao: "Claro! Posso ajudar com isso.", pedidos: [] }, chamadas: [], eventos: [], disputas: [], pms: new Map(), seq: 0 };
  const id = (p) => `${p}_j${++st.seq}${randomBytes(3).toString("hex")}`;
  const valor = (p) => Number(p["line_items[0][price_data][unit_amount]"] ?? 0);
  const porPi = (pi) => [...st.sessoes.values()].find((s) => s.payment_intent === pi);
  const vivos = (pi) => st.estornos.filter((r) => r.payment_intent === pi && r.status === "succeeded").reduce((a, r) => a + r.amount, 0);
  const lista = (data) => ({ object: "list", data, has_more: false });
  const bt = (s) => { const t = Math.round(s.amount_total * 0.0399) + 39; const itens = [{ type: "stripe_fee", amount: t }]; if (s.fee) itens.push({ type: "application_fee", amount: s.fee }); return { id: `txn_${s.payment_intent}`, fee: t + (s.fee ?? 0), fee_details: itens }; };
  const cobranca = (s) => ({ id: `ch_${s.payment_intent}`, object: "charge", livemode: false, amount: s.amount_total, amount_refunded: vivos(s.payment_intent), refunded: vivos(s.payment_intent) >= s.amount_total, payment_intent: s.payment_intent, metadata: s.meta_pi,
    payment_method_details: { type: "card", card: { fingerprint: "FpJornada0001" } }, balance_transaction: bt(s),
    application_fee: s.fee ? { id: `fee_${s.payment_intent}`, amount: s.fee, amount_refunded: st.comissoes.filter((f) => f.pi === s.payment_intent).reduce((a, f) => a + f.amount, 0), livemode: false } : null });
  /** Histórico de avisos da conta, como GET /v1/events. */
  const evento = (type, object, account) => { st.eventos.unshift({ id: id("evt"), object: "event", type, livemode: false, created: agora(), account, data: { object: structuredClone(object) } }); };
  async function aviso(fn, corpo) {
    const raw = JSON.stringify(corpo), t = agora(), v1 = createHmac("sha256", SEGREDOS[fn]).update(`${t}.${raw}`).digest("hex");
    const r = await fetch(funcoes[fn], { method: "POST", headers: { "content-type": "application/json", "stripe-signature": `t=${t},v1=${v1}` }, body: raw });
    return { status: r.status, corpo: await r.text() };
  }
  /** A pessoa pagou (ou deixou vencer) na página do provedor: muda o estado e manda o aviso assinado. */
  async function concluir(cs, { pagar = true, repetir = 1 } = {}) {
    const s = st.sessoes.get(cs); if (!s) return { status: 404 };
    if (s.status === "open") { if (pagar) Object.assign(s, { status: "complete", payment_status: s.mode === "setup" ? "no_payment_required" : "paid", payment_intent: s.mode === "setup" ? null : id("pi") }); else s.status = "expired"; }
    const ev = { id: id("evt"), type: pagar ? "checkout.session.completed" : "checkout.session.expired", livemode: false, created: agora(), ...(s.account ? { account: s.account } : {}), data: { object: publica(s) } };
    let r; for (let i = 0; i < repetir; i++) r = await aviso(s.account ? "payments" : "platform-billing", ev);
    return r;
  }
  const publica = (s) => ({ id: s.id, object: "checkout.session", created: s.created, livemode: false, mode: s.mode, status: s.status, payment_status: s.payment_status, payment_intent: s.payment_intent, amount_total: s.amount_total, currency: "brl", url: s.url, metadata: s.metadata, client_reference_id: s.ref, customer: s.customer ?? null });
  function stripe(metodo, caminho, query, raw, conta) {
    const p = pares(raw), k = `${metodo} ${caminho}`; let m;
    const meta = (pre) => Object.fromEntries(Object.entries(p).filter(([c]) => c.startsWith(`${pre}[`)).map(([c, v]) => [c.slice(pre.length + 1, -1), v]));
    if (k === "POST /v1/checkout/sessions") {
      const cs = id("cs_test"); const s = { id: cs, created: agora(), mode: p.mode ?? "payment", status: "open", payment_status: "unpaid", payment_intent: null, amount_total: valor(p), account: conta, fee: Number(p["payment_intent_data[application_fee_amount]"] ?? 0) || null, metadata: meta("metadata"),
        meta_pi: Object.fromEntries(Object.entries(p).filter(([c]) => c.startsWith("payment_intent_data[metadata]")).map(([c, v]) => [c.match(/\]\[(.+)\]$/)[1], v])), ref: p.client_reference_id ?? null, ok: String(p.success_url ?? "").replace("{CHECKOUT_SESSION_ID}", cs), nao: p.cancel_url, titulo: p["line_items[0][price_data][product_data][name]"] ?? "Cartão", customer: p.customer, params: p, url: `https://checkout.stripe.com/c/pay/${cs}` };
      st.sessoes.set(cs, s); return [200, publica(s)];
    }
    if (k === "GET /v1/checkout/sessions" && query.get("payment_intent")) return [200, lista([porPi(query.get("payment_intent"))].filter(Boolean).map(publica))];
    if (k === "GET /v1/checkout/sessions") return [200, lista([...st.sessoes.values()].filter((x) => (x.account ?? null) === conta && x.created >= Number(query.get("created[gte]") ?? 0) && (!query.get("status") || x.status === query.get("status"))).map(publica))];
    if ((m = k.match(/^GET \/v1\/checkout\/sessions\/(.+)$/))) {
      const s = st.sessoes.get(m[1]); if (!s || (s.account ?? null) !== conta) return [404, { error: { message: `No such checkout.session: ${m[1]}` } }];
      const o = publica(s); if (query.get("expand[0]")?.startsWith("payment_intent") && s.payment_intent) o.payment_intent = { id: s.payment_intent, latest_charge: cobranca(s) };
      if (s.mode === "setup" && s.status === "complete") o.setup_intent = { status: "succeeded", payment_method: { id: `pm_${s.id}`, card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030, fingerprint: "FpJornada0001" } } };
      return [200, o];
    }
    if (k !== "GET /v1/payment_intents/search" && (m = k.match(/^GET \/v1\/payment_intents\/(.+)$/))) { const s = porPi(m[1]); return s ? [200, { id: m[1], livemode: false, status: "succeeded", amount: s.amount_total, currency: "brl", latest_charge: cobranca(s) }] : [404, { error: { message: "No such payment_intent" } }]; }
    if ((m = k.match(/^GET \/v1\/charges\/ch_(.+)$/))) { const s = porPi(m[1]); return s ? [200, cobranca(s)] : [404, { error: { message: "No such charge" } }]; }
    if (k === "GET /v1/refunds") { const pi = query.get("payment_intent") ?? query.get("charge")?.replace("ch_", ""); return [200, lista(st.estornos.filter((r) => (pi ? r.payment_intent === pi : (porPi(r.payment_intent)?.account ?? null) === conta)))]; }
    if ((m = k.match(/^GET \/v1\/refunds\/(.+)$/))) { const r = st.estornos.find((x) => x.id === m[1]); return r ? [200, r] : [404, { error: { message: "No such refund" } }]; }
    if (k === "POST /v1/refunds") {
      const s = porPi(p.payment_intent ?? p.charge?.replace("ch_", "")); if (!s) return [404, { error: { message: "No such payment_intent" } }];
      const resta = s.amount_total - vivos(s.payment_intent), amount = p.amount ? Number(p.amount) : resta;
      if (amount <= 0 || amount > resta) return [400, { error: { code: "charge_already_refunded", message: "Charge has already been refunded." } }];
      const r = { id: id("re"), object: "refund", status: "succeeded", amount, currency: "brl", charge: `ch_${s.payment_intent}`, payment_intent: s.payment_intent, created: agora(), metadata: meta("metadata"), balance_transaction: id("txn") };
      st.estornos.push(r); if (p.refund_application_fee === "true" && s.fee) st.comissoes.push({ id: id("fr"), object: "fee_refund", pi: s.payment_intent, fee: `fee_${s.payment_intent}`, amount: Math.min(Math.round((s.fee * amount) / s.amount_total), s.fee - st.comissoes.filter((f) => f.pi === s.payment_intent).reduce((a, f) => a + f.amount, 0)) /* nunca devolve mais comissão do que cobrou */, created: agora(), balance_transaction: id("txn") });
      evento("charge.refunded", cobranca(s), s.account); evento("refund.created", r, s.account); return [200, r];
    }
    // ----- usados só pelo ensaio financeiro (tests/ensaio): pagar sem navegador, avisos, contestação e saldo da conta
    if (k === "GET /v1/accounts") return [200, lista([])];
    if (k === "GET /v1/balance") return [200, { object: "balance", livemode: false }];
    if (k === "GET /v1/events") { const tipos = query.getAll("types[]"), desde = Number(query.get("created[gte]") ?? 0); return [200, lista(st.eventos.filter((e) => e.account === conta && e.created >= desde && (!tipos.length || tipos.includes(e.type))))]; }
    if (k === "POST /v1/payment_methods") { const pm = id("pm"); st.pms.set(pm, p["card[token]"]); return [200, { id: pm, object: "payment_method", livemode: false }]; }
    if ((m = k.match(/^GET \/v1\/payment_pages\/([^/]+)$/)) && st.sessoes.has(m[1])) return [200, { id: m[1], livemode: false }];
    if ((m = k.match(/^POST \/v1\/payment_pages\/(.+)\/confirm$/))) {
      const s = st.sessoes.get(m[1]), tok = st.pms.get(p.payment_method); if (!s || s.account !== conta) return [404, { error: { message: "No such payment_page" } }];
      if (s.status !== "open") return [400, { error: { code: "payment_page_not_open", message: "This Checkout Session is no longer active." } }];
      if (Number(p.expected_amount) !== s.amount_total) return [400, { error: { code: "checkout_amount_mismatch", message: "Amount mismatch." } }];
      if (tok === "tok_chargeDeclined") return [402, { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } }];
      Object.assign(s, { status: "complete", payment_status: "paid", payment_intent: id("pi") }); evento("checkout.session.completed", publica(s), s.account);
      if (tok === "tok_createDispute") { const d = { id: id("dp"), object: "dispute", livemode: false, conta, charge: `ch_${s.payment_intent}`, payment_intent: s.payment_intent, amount: s.amount_total, currency: "brl", status: "needs_response", reason: "fraudulent", created: agora(), evidence_details: { due_by: agora() + 604800 }, is_charge_refundable: false, balance_transactions: [{ id: id("txn"), type: "adjustment", reporting_category: "dispute", net: -(s.amount_total + 5500) }] }; st.disputas.push(d); evento("charge.dispute.created", d, conta); evento("charge.dispute.funds_withdrawn", d, conta); }
      return [200, { id: s.id, livemode: false }];
    }
    if ((m = k.match(/^(GET|POST) \/v1\/disputes\/(.+)$/))) {
      const d = st.disputas.find((x) => x.id === m[2] && x.conta === conta); if (!d) return [404, { error: { message: "No such dispute" } }];
      if (m[1] === "POST") { d.status = p["evidence[uncategorized_text]"] === "winning_evidence" ? "won" : "lost"; if (d.status === "won") { d.balance_transactions.push({ id: id("txn"), type: "adjustment", reporting_category: "dispute_reversal", net: d.amount }); evento("charge.dispute.funds_reinstated", d, conta); } evento("charge.dispute.closed", d, conta); }
      return [200, d];
    }
    if (k === "GET /v1/balance_transactions") {
      const l = []; for (const s of st.sessoes.values()) if (s.account === conta && s.payment_intent) l.push({ id: `txn_${s.payment_intent}`, type: "charge", source: `ch_${s.payment_intent}`, net: s.amount_total - bt(s).fee });
      for (const x of st.estornos) if (porPi(x.payment_intent)?.account === conta) l.push({ id: x.balance_transaction, type: "refund", source: x.id, net: -x.amount }); for (const f of st.comissoes) if (porPi(f.pi)?.account === conta) l.push({ id: `${f.balance_transaction}c`, type: "application_fee_refund", source: f.id, net: f.amount });
      for (const d of st.disputas) if (d.conta === conta) l.push(...d.balance_transactions); return [200, lista(l)];
    }
    if (k === "GET /v1/webhook_endpoints") return [200, lista([])];
    if (k === "GET /v2/core/event_destinations") return [200, { data: [], next_page_url: null }];
    if ((m = k.match(/^GET \/v1\/balance_transactions\/(.+)$/))) return [200, { id: m[1], fee: 0, fee_details: [] }];
    if ((m = k.match(/^GET \/v1\/application_fees\/fee_([^/]+)(\/refunds)?$/))) { const s = porPi(m[1]); return m[2] ? [200, lista(st.comissoes.filter((f) => f.pi === m[1]))] : [200, { id: `fee_${m[1]}`, livemode: false, amount: s?.fee ?? 0 }]; }
    if (k === "POST /v1/payment_intents") { // cartão salvo, sem a pessoa presente. st.recusarCartao = recusa do banco emissor
      const pi = id("pi"); if (st.recusarCartao) return [402, { error: { type: "card_error", code: "card_declined", decline_code: "insufficient_funds", payment_intent: { id: pi } } }];
      const cs = id("cs_auto"), md = meta("metadata"); st.sessoes.set(cs, { id: cs, mode: "payment", status: "complete", payment_status: "paid", payment_intent: pi, amount_total: Number(p.amount), account: conta, fee: null, meta: md, meta_pi: md, auto: true });
      return [200, { id: pi, object: "payment_intent", livemode: false, status: "succeeded", amount: Number(p.amount), currency: "brl", metadata: md, latest_charge: `ch_${pi}` }];
    }
    if (k === "GET /v1/payment_intents/search") return [200, lista([])];
    if (k === "GET /v1/disputes") return [200, lista(st.disputas.filter((d) => d.conta === conta))];
    if (k === "POST /v1/customers") return [200, { id: id("cus") }];
    if (/^POST \/v1\/payment_methods\/.+\/detach$/.test(k)) return [200, {}];
    if (k === "GET /v1/payment_method_configurations") return [200, lista([])];
    if (k === "GET /v2/core/accounts") return [200, { data: [], next_page_url: null }];
    if (k === "POST /v2/core/accounts") { const a = id("acct"); st.contas.set(a, "pendente"); return [200, { id: a }]; }
    if (k === "POST /v2/core/account_links") { const b = JSON.parse(raw); return [200, { url: `https://connect.stripe.com/setup/${b.account}` }]; }
    if ((m = k.match(/^GET \/v2\/core\/accounts\/(.+)$/))) { const ativo = st.contas.get(m[1]) === "ativa"; return [200, { id: m[1], livemode: false, configuration: { merchant: { capabilities: { card_payments: { status: ativo ? "active" : "pending" }, stripe_balance: { payouts: { status: ativo ? "active" : "pending" } } } } }, requirements: { entries: [] } }]; }
    if (/^(GET|POST) \/v1\/accounts\//.test(k)) return [200, { id: caminho.split("/")[3], capabilities: { pix_payments: "active" } }];
    return [404, { error: { message: `simulador: sem rota ${k}` } }];
  }
  async function atender(caminho, metodo, query, raw, h) {
    if (caminho.startsWith("/stripe/")) {
      const conta = h["stripe-account"] ?? null, ch = `${conta}:${h["idempotency-key"]}`; const c = caminho.slice(7); st.chamadas.push({ metodo, caminho: c, conta, raw: raw.slice(0, 2000) });
      if (h["idempotency-key"] && st.idem.has(ch)) return [200, st.idem.get(ch)];
      const r = stripe(metodo, c, query, raw, conta); if (h["idempotency-key"] && r[0] === 200) st.idem.set(ch, r[1]);
      if (r[0] === 404) console.error("STRIPE 404", metodo, c);
      return r;
    }
    if (caminho.startsWith("/ia/")) { // item da fila: texto, ou { status, corpo, texto, usage, espera } para imitar falha, custo não informado e demora
      st.ia.pedidos.push(raw); const x = st.ia.fila.length ? st.ia.fila.shift() : st.ia.padrao, o = typeof x === "string" ? { texto: x } : x;
      if (o.espera) await new Promise((z) => setTimeout(z, o.espera)); if (o.status && o.status !== 200) return [o.status, o.corpo ?? { error: { code: o.status } }]; if (o.corpo) return [200, o.corpo];
      const usage = { prompt_tokens: 100, completion_tokens: 20, cost: 0.0008, ...(o.usage ?? {}) }; if (o.usage === null) return [200, { model: "anthropic/claude-haiku-5.5", choices: [{ message: { content: o.texto } }] }];
      return [200, { model: "anthropic/claude-haiku-5.5", choices: [{ message: { content: o.texto }, finish_reason: "stop" }], usage }];
    }
    if (caminho.startsWith("/email/")) { st.emails.push(JSON.parse(raw)); return [200, { id: id("email") }]; }
    if (caminho.startsWith("/video/")) return [200, { id: id("sala"), name: "sala", url: "https://sala.daily.co/sala", token: "tok", data: [] }];
    return [404, {}];
  }
  return { st, atender, concluir, aviso };
}

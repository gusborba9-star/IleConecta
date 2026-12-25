// Adaptador do Stripe para a Cobrança da Plataforma: conta PRÓPRIA da plataforma (sem Stripe-Account, sem repasse).
// É o único arquivo desta função que fala com a API do Stripe. Sem Deno: tudo entra pela fábrica, então roda em Node nos testes.
import { modeOfKey, buildAutoChargeParams, buildCardSetupParams, buildCheckoutParams, classifyEvent, interpretAutoCharge, interpretRefund, feeFromBalanceTransaction, formBody, verifyStripeSignature } from "./logic.js";
import { ProviderError } from "./provider.js";

const BASE = "https://api.stripe.com";
export const STRIPE_API_VERSION = "2026-09-30.endive";

/** Impressão curta e estável de um texto (FNV-1a de 32 bits): serve só para diferenciar pedidos, não para segurança. */
export function fingerprint(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

/** Impressão do cartão (a mesma para o mesmo cartão). Só vale para pagamento em cartão; Pix e outros não têm. */
export function cardFingerprint(charge) {
  const f = charge?.payment_method_details?.card?.fingerprint;
  return typeof f === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(f) ? f : null;
}

export function createStripeAdapter({ secret, webhookSecret, apiVersion = STRIPE_API_VERSION, fetchImpl = fetch, log = console }) {
  const mode = modeOfKey(secret);
  async function call(path, opts = {}) {
    const headers = { Authorization: `Bearer ${secret}`, "Stripe-Version": apiVersion };
    if (opts.idem) headers["Idempotency-Key"] = opts.idem;
    let body;
    if (opts.form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = formBody(opts.form);
    }
    const res = await fetchImpl(`${BASE}${path}`, { method: opts.method ?? (body ? "POST" : "GET"), headers, body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      log.error("stripe_error", path, res.status, JSON.stringify(data?.error ?? data).slice(0, 500));
      throw new ProviderError(data?.error?.message ?? "Falha ao falar com o Stripe.", "stripe_error");
    }
    return data;
  }

  /** Como call(), mas devolve a resposta do Stripe também em erro (a recusa de cartão vem como 402 com o detalhe). Falha de rede = lança. */
  async function callRaw(path, opts) {
    const headers = { Authorization: `Bearer ${secret}`, "Stripe-Version": apiVersion, "Content-Type": "application/x-www-form-urlencoded" };
    if (opts.idem) headers["Idempotency-Key"] = opts.idem;
    const res = await fetchImpl(`${BASE}${path}`, { method: "POST", headers, body: formBody(opts.form ?? {}) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  return {
    id: "stripe",

    async createCheckout({ charge, methods, appUrl, email, expiresAtSec, idempotencyKey }) {
      const params = buildCheckoutParams({ charge, methods, appUrl, email, expiresAtSec });
      const s = await call("/v1/checkout/sessions", { form: params, idem: idempotencyKey });
      if (!s.id || !String(s.url ?? "").startsWith("https://")) throw new ProviderError("O Stripe não devolveu a página de pagamento.", "stripe_error");
      return { ref: String(s.id), url: String(s.url), method: (methods ?? []).length === 1 ? methods[0] : null };
    },

    /** Estado atual da página de pagamento (sempre consultado de novo: o aviso só diz ONDE olhar, não o que vale). */
    async getCheckout({ ref }) {
      if (String(ref).startsWith("pi_")) {
        // Cobrança automática: a referência é o próprio pagamento (sem página de checkout).
        const p = await call(`/v1/payment_intents/${encodeURIComponent(ref)}?expand[0]=latest_charge.balance_transaction`);
        const charge = p.latest_charge && typeof p.latest_charge === "object" ? p.latest_charge : null;
        const paid = p.status === "succeeded";
        return {
          ref: String(p.id),
          livemode: p.livemode,
          status: paid || p.status === "processing" ? "complete" : p.status === "canceled" || p.status === "requires_payment_method" ? "expired" : "open",
          url: null,
          paid,
          pending: p.status === "processing",
          amountCents: Number.isFinite(Number(p.amount)) ? Number(p.amount) : null,
          currency: String(p.currency ?? "").toLowerCase(),
          feeCents: paid ? feeFromBalanceTransaction(charge?.balance_transaction) : null,
          payerKey: paid ? cardFingerprint(charge) : null,
        };
      }
      const s = await call(`/v1/checkout/sessions/${encodeURIComponent(ref)}?expand[0]=payment_intent.latest_charge.balance_transaction`);
      const pi = s.payment_intent && typeof s.payment_intent === "object" ? s.payment_intent : null;
      const charge = pi?.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
      const paid = s.payment_status === "paid";
      return {
        ref: String(s.id),
        livemode: s.livemode,
        status: s.status === "complete" ? "complete" : s.status === "expired" ? "expired" : "open",
        url: s.url ?? null,
        paid,
        // concluída pelo cliente, mas o dinheiro ainda não chegou (Pix e outros assíncronos)
        pending: s.status === "complete" && !paid,
        amountCents: Number.isFinite(Number(s.amount_total)) ? Number(s.amount_total) : null,
        currency: String(s.currency ?? "").toLowerCase(),
        feeCents: paid ? feeFromBalanceTransaction(charge?.balance_transaction) : null,
        payerKey: paid ? cardFingerprint(charge) : null,
      };
    },

    // ---- cartão salvo da casa ----
    async ensureCustomer({ houseId, email, idempotencyKey }) {
      const c = await call("/v1/customers", { form: { email: email || undefined, metadata: { house_id: houseId } }, idem: idempotencyKey });
      if (!c.id) throw new ProviderError("O Stripe não criou o cadastro.", "stripe_error");
      return String(c.id);
    },

    async createCardSetup({ customer, houseId, appUrl, expiresAtSec }) {
      const s = await call("/v1/checkout/sessions", { form: buildCardSetupParams({ customer, houseId, appUrl, expiresAtSec }) });
      if (!s.id || !String(s.url ?? "").startsWith("https://")) throw new ProviderError("O Stripe não devolveu a página do cartão.", "stripe_error");
      return { ref: String(s.id), url: String(s.url) };
    },

    async getCardSetup({ ref }) {
      const s = await call(`/v1/checkout/sessions/${encodeURIComponent(ref)}?expand[0]=setup_intent.payment_method`);
      const si = s.setup_intent && typeof s.setup_intent === "object" ? s.setup_intent : null;
      const pm = si?.payment_method && typeof si.payment_method === "object" ? si.payment_method : null;
      const card = pm?.card ?? null;
      const complete = s.mode === "setup" && s.status === "complete" && si?.status === "succeeded" && Boolean(pm?.id) && Boolean(card);
      return {
        complete,
        houseId: s.metadata?.house_id ?? null,
        customer: typeof s.customer === "string" ? s.customer : s.customer?.id ?? null,
        method: complete ? { id: String(pm.id), brand: String(card.brand ?? "card"), last4: String(card.last4 ?? ""), expMonth: Number(card.exp_month), expYear: Number(card.exp_year), fingerprint: typeof card.fingerprint === "string" ? card.fingerprint : null } : null,
      };
    },

    /** Cobra o cartão salvo sem a pessoa presente. null = não sabemos o resultado (repete depois com a mesma chave). */
    async chargeSaved({ charge, customer, method, attempt, idempotencyKey }) {
      const form = buildAutoChargeParams({ charge, customer, method, attempt });
      // O Stripe prende a chave aos parâmetros do 1º pedido: sem a impressão deles, qualquer ajuste depois de uma falha travaria a tentativa.
      // Com ela, o MESMO pedido repete com a mesma chave (nunca cobra duas vezes) e um pedido diferente usa chave nova.
      const raw = await callRaw("/v1/payment_intents", { form, idem: `${idempotencyKey}:${fingerprint(formBody(form))}` });
      const r = interpretAutoCharge(raw);
      if (!r) {
        // Resposta que não sabemos interpretar: registra só o tipo/código/campo (nunca chaves nem dados do cartão) para diagnóstico.
        log.error("auto_charge_unknown", JSON.stringify({ status: raw.status, type: raw.data?.error?.type, code: raw.data?.error?.code, param: raw.data?.error?.param, message: String(raw.data?.error?.message ?? "").slice(0, 300) }));
        return null;
      }
      if (r.cancel) await call(`/v1/payment_intents/${encodeURIComponent(r.cancel)}/cancel`, { method: "POST", form: {} }).catch((e) => log.error("auto_cancel_failed", String(e?.message ?? e)));
      return { outcome: r.outcome, ref: r.ref, code: r.code };
    },

    /**
     * Procura no Stripe uma cobrança automática JÁ feita para esta fatura e tentativa (metadata charge_id + attempt).
     * Serve a repetição depois de falha/timeout: a chave de idempotência do Stripe pode expirar (~24 h); a busca não.
     * Devolve o mesmo formato de chargeSaved, ou null se nunca foi criada. Erro de rede/busca LANÇA (sem evidência não se cobra de novo).
     */
    async findAutoCharge({ chargeId, attempt }) {
      const q = `metadata['charge_id']:'${String(chargeId).replace(/[^0-9a-f-]/gi, "")}' AND metadata['attempt']:'${Number(attempt) | 0}'`;
      const r = await call(`/v1/payment_intents/search?query=${encodeURIComponent(q)}&limit=5`);
      const list = Array.isArray(r?.data) ? r.data : [];
      const rank = (x) => (x.status === "succeeded" ? 0 : x.status === "processing" ? 1 : 2);
      const pi = [...list].sort((a, b) => rank(a) - rank(b))[0];
      if (!pi) return null;
      if (pi.status === "canceled") return { outcome: "exige_acao", ref: String(pi.id), code: "authentication_required" };
      const i = interpretAutoCharge({ ok: true, status: 200, data: pi });
      if (!i) throw new ProviderError("Cobrança anterior em estado desconhecido.", "stripe_error");
      return { outcome: i.outcome, ref: i.ref, code: i.code };
    },

    mode,

    /** Estorno parcial ou total de um pagamento. ref pode ser a página de pagamento (cs_) ou o pagamento (pi_). null = não sabemos (repete com a mesma chave). */
    async refund({ ref, amountCents, idempotencyKey, refundId = null, kind = "credit" }) {
      let pi = String(ref);
      if (pi.startsWith("cs_")) {
        const s = await call(`/v1/checkout/sessions/${encodeURIComponent(pi)}`);
        pi = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id ?? "";
      }
      if (!pi.startsWith("pi_")) throw new ProviderError("Pagamento sem referência para estorno.", "stripe_error");
      // Antes de pedir de novo, lê o estorno que já criamos para este reembolso: a repetição da mesma chave devolveria a resposta ANTIGA (ainda "pending").
      if (refundId) {
        const list = await call(`/v1/refunds?payment_intent=${encodeURIComponent(pi)}&limit=100`);
        const mine = (list.data ?? []).find((x) => x?.metadata?.pb_refund_id === refundId);
        if (mine) return interpretRefund({ ok: true, status: 200, data: mine });
      }
      const raw = await callRaw("/v1/refunds", { form: { payment_intent: pi, amount: Number(amountCents), reason: "requested_by_customer", metadata: { source: "platform_billing", pb_kind: kind, ...(refundId ? { pb_refund_id: refundId } : {}) } }, idem: idempotencyKey });
      const r = interpretRefund(raw);
      if (!r) log.error("refund_unknown", JSON.stringify({ status: raw.status, type: raw.data?.error?.type, code: raw.data?.error?.code, message: String(raw.data?.error?.message ?? "").slice(0, 300) }));
      return r;
    },

    /** Leituras para conciliar sem depender de aviso: o estado real vem sempre do Stripe. */
    /** Tarifa do próprio estorno (lançamento de saldo dele). null = ainda desconhecida, nunca zero presumido. */
    async refundFee(refund) {
      const ref = refund?.balance_transaction;
      if (!ref) return null;
      const bt = typeof ref === "string" ? await call(`/v1/balance_transactions/${encodeURIComponent(ref)}`) : ref;
      const feeCents = feeFromBalanceTransaction(bt);
      return feeCents === null ? null : { feeCents, balanceTx: String(bt.id) };
    },
    getRefund: (id) => call(`/v1/refunds/${encodeURIComponent(id)}`),
    async refundsOfCharge(chargeId) {
      return ((await call(`/v1/refunds?charge=${encodeURIComponent(chargeId)}&limit=100`)).data ?? []);
    },
    /** O objeto Refund NÃO traz `livemode`: o modo vem da cobrança (charge) à qual ele pertence. */
    async chargeLivemode(chargeId) {
      const c = await call(`/v1/charges/${encodeURIComponent(chargeId)}`);
      return c.livemode;
    },
    getDispute: (id) => call(`/v1/disputes/${encodeURIComponent(id)}`),
    /** Janela de estornos/contestações criados desde `sinceSec` (paginada, no máximo `maxPages` páginas). */
    async listSince(kind, sinceSec, maxPages = 5) {
      const out = []; let after = null;
      for (let i = 0; i < maxPages; i++) {
        const page = await call(`/v1/${kind}?created[gte]=${Math.floor(sinceSec)}&limit=100${after ? `&starting_after=${after}` : ""}`);
        out.push(...(page.data ?? []));
        if (!page.has_more || !page.data?.length) return { items: out, complete: true };
        after = page.data[page.data.length - 1].id;
      }
      return { items: out, complete: false };
    },
    /** Pagamento (pi_) de um estorno ou contestação -> sessão (cs_), para achar a fatura quando o que guardamos é a sessão. */
    async sessionOfPaymentIntent(pi) {
      const r = await call(`/v1/checkout/sessions?payment_intent=${encodeURIComponent(pi)}&limit=1`);
      return r.data?.[0]?.id ?? null;
    },

    async detachCard({ method }) {
      await call(`/v1/payment_methods/${encodeURIComponent(method)}/detach`, { method: "POST", form: {} });
    },

    verifyWebhook(rawBody, headers) {
      const h = typeof headers?.get === "function" ? headers.get("stripe-signature") : headers?.["stripe-signature"];
      return verifyStripeSignature(rawBody, h ?? null, webhookSecret);
    },

    parseEvent(event) {
      const obj = event?.data?.object ?? {};
      return { id: String(event?.id ?? ""), type: String(event?.type ?? ""), kind: classifyEvent(event?.type, obj), ref: obj.id ? String(obj.id) : null, livemode: event?.livemode };
    },
  };
}

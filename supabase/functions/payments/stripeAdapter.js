// Adaptador do Stripe Connect (cobrança direta na conta da casa, comissão por application_fee_amount).
// É o ÚNICO lugar que fala com a API do Stripe. Sem Deno e sem acesso a segredos: tudo entra pela fábrica, então roda em Node nos testes.
import { modeOfKey, accountState, buildCheckoutParams, classifyEvent, formBody, verifyStripeSignature } from "./logic.js";
import { ProviderError } from "./provider.js";

const BASE = "https://api.stripe.com";
export const STRIPE_API_VERSION = "2026-09-30.endive";

/** Estados do reembolso no Stripe que contam como "já devolvido ou a caminho". */
const LIVE_REFUND = new Set(["succeeded", "pending", "requires_action"]);

export function createStripeAdapter({ secret, webhookSecret, apiVersion = STRIPE_API_VERSION, fetchImpl = fetch, log = console }) {
  /** Chamada à API. A mensagem de erro do Stripe é segura para mostrar (não traz segredos). */
  async function call(path, opts = {}) {
    const headers = { Authorization: `Bearer ${secret}`, "Stripe-Version": apiVersion };
    if (opts.account) headers["Stripe-Account"] = opts.account;
    if (opts.idem) headers["Idempotency-Key"] = opts.idem;
    let body;
    if (opts.body) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    } else if (opts.form) {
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

  /** Lista paginada (limit 100, starting_after) até o fim ou até o teto de páginas. `complete:false` = ficou página sem ler: o chamador NÃO pode declarar conciliado. */
  async function pageAll(path, { account, maxPages = 10 } = {}) {
    const items = []; let after = null;
    for (let i = 0; i < maxPages; i++) {
      const page = await call(`${path}${path.includes("?") ? "&" : "?"}limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ""}`, { account });
      const data = Array.isArray(page?.data) ? page.data : [];
      items.push(...data);
      if (page?.has_more !== true) return { items, complete: true };
      if (!data.length) return { items, complete: false };
      after = data[data.length - 1].id;
    }
    return { items, complete: false };
  }

  /** Liga o Pix nas configurações de formas de pagamento da conta da casa. */
  async function ensurePixOn(account) {
    try {
      const list = await call("/v1/payment_method_configurations", { account });
      for (const c of list.data ?? []) {
        if (!c.active || c.pix?.display_preference?.preference === "on") continue;
        await call(`/v1/payment_method_configurations/${c.id}`, { form: { pix: { display_preference: { preference: "on" } } }, account })
          .catch((e) => log.error("pix_pmc_failed", c.id, String(e)));
      }
    } catch (e) {
      log.error("pix_pmc_failed", String(e));
    }
  }

  return {
    id: "stripe",
    mode: modeOfKey(secret),

    // ---------- cobrança ----------
    async createCheckout({ payment, title, appUrl, clientEmail, account, expiresAt, idempotencyKey }) {
      const params = buildCheckoutParams({ payment, title, appUrl, clientEmail, expiresAt });
      const s = await call("/v1/checkout/sessions", { form: params, account, idem: idempotencyKey });
      return { ref: String(s.id), url: s.url ?? null };
    },

    async getCheckout({ ref, account }) {
      const s = await call(`/v1/checkout/sessions/${ref}`, { account });
      return { ref: String(s.id), livemode: s.livemode, status: s.status, url: s.url ?? null, paid: s.payment_status === "paid", paymentStatus: s.payment_status, paymentRef: s.payment_intent ?? null };
    },

    // ---------- reembolso ----------
    /**
     * Devolve o valor inteiro. Antes de criar, soma os reembolsos vivos da mesma cobrança: se eles já cobrem o valor pago (a chamada anterior
     * deu certo no Stripe mas não chegou a ser registrada aqui), o reenvio reaproveita em vez de duplicar (a chave de idempotência vale só 24 h).
     * Um reembolso PARCIAL anterior (feito no painel do Stripe) não conta como devolução total: devolve o RESTANTE (sem `amount`, o Stripe devolve
     * exatamente o que falta). Sem prova do valor pago ou com lista incompleta, não presume nada: erro, e a rotina/pessoa tenta de novo.
     */
    async refund({ ref, account, correlation = {}, idempotencyKey }) {
      const s = await call(`/v1/checkout/sessions/${ref}`, { account });
      if (!s.payment_intent) throw new ProviderError("Pagamento ainda não foi concluído no Stripe.", "not_paid");
      const existing = await pageAll(`/v1/refunds?payment_intent=${encodeURIComponent(s.payment_intent)}`, { account });
      if (existing.complete !== true) throw new ProviderError("Não foi possível conferir os reembolsos anteriores desta cobrança.", "refund_list_incomplete");
      const live = existing.items.filter((r) => LIVE_REFUND.has(r.status));
      const waiting = live.some((r) => r.status !== "succeeded");
      if (live.length) {
        const paid = Number(s.amount_total), back = live.reduce((a, r) => a + Number(r.amount), 0);
        if (!Number.isInteger(paid) || paid <= 0 || !Number.isInteger(back)) throw new ProviderError("Há reembolso anterior nesta cobrança e o valor não pôde ser conferido.", "refund_amount_unknown");
        if (back >= paid) return { refundRef: String(live[0].id), status: waiting ? "pending" : "succeeded", reused: true };
        log.error("refund_remaining", ref, `devolvido=${back}`, `pago=${paid}`);
      }
      const metadata = { provider: "stripe", ...Object.fromEntries(Object.entries(correlation).filter(([, v]) => v !== undefined && v !== null)) };
      const r = await call("/v1/refunds", { form: { payment_intent: s.payment_intent, refund_application_fee: true, metadata }, account, idem: idempotencyKey });
      return { refundRef: String(r.id), status: r.status === "succeeded" && waiting ? "pending" : r.status, reused: false };
    },

    /** Cobrança direta relida na conta da casa: quanto foi devolvido e o que aconteceu com a comissão (application fee). */
    async getCharge({ chargeId, account }) {
      const c = await call(`/v1/charges/${encodeURIComponent(chargeId)}?expand[]=application_fee`, { account });
      const fee = c.application_fee && typeof c.application_fee === "object" ? c.application_fee : null;
      return { id: String(c.id), amount: Number(c.amount), amountRefunded: Number(c.amount_refunded ?? 0), paymentIntent: typeof c.payment_intent === "string" ? c.payment_intent : c.payment_intent?.id ?? null,
        livemode: c.livemode, metadata: c.metadata ?? {}, fee: fee ? { id: String(fee.id), amount: Number(fee.amount), amountRefunded: Number(fee.amount_refunded ?? 0), livemode: fee.livemode } : null,
        refunded: c.refunded === true };
    },
    async getRefund({ id, account }) {
      return call(`/v1/refunds/${encodeURIComponent(id)}`, { account });
    },
    /** Todos os reembolsos de uma cobrança direta (relidos na conta da casa), PAGINADOS até o fim. `complete:false` = o teto de páginas foi atingido: o resultado é parcial. */
    async refundsOfCharge({ chargeId, account, maxPages = 10 }) {
      return pageAll(`/v1/refunds?charge=${encodeURIComponent(chargeId)}`, { account, maxPages });
    },
    /** Devoluções da comissão (application fee) de uma cobrança: objeto da PLATAFORMA (sem conta conectada), paginadas até o fim. `livemode` vem do objeto da comissão. */
    async feeRefunds({ feeId, maxPages = 10 }) {
      const fee = await call(`/v1/application_fees/${encodeURIComponent(feeId)}`);
      const r = await pageAll(`/v1/application_fees/${encodeURIComponent(feeId)}/refunds`, { maxPages });
      return { livemode: fee.livemode, items: r.items, complete: r.complete };
    },
    /** Janela independente de aviso: reembolsos ou contestações criados desde `sinceSec` na conta da casa (paginada, teto de páginas). */
    async listSince({ kind, sinceSec, account, maxPages = 10, status = null }) {
      return pageAll(`/v1/${kind}?created[gte]=${Math.floor(sinceSec)}${status ? `&status=${encodeURIComponent(status)}` : ""}`, { account, maxPages });
    },
    async getDispute({ id, account }) {
      return call(`/v1/disputes/${encodeURIComponent(id)}`, { account });
    },

    // ---------- conciliação de tarifas (separada da confirmação financeira) ----------
    async fetchFees({ ref, account }) {
      const s = await call(`/v1/checkout/sessions/${ref}`, { account });
      if (!s.payment_intent) return null;
      const pi = await call(`/v1/payment_intents/${s.payment_intent}?expand[0]=latest_charge.balance_transaction`, { account });
      const charge = pi.latest_charge, bt = charge?.balance_transaction;
      // Tarifa DESCONHECIDA nunca vira zero: sem cobrança expandida ou sem lançamento (balance_transaction nulo/ainda um id),
      // devolve null e o pagamento fica pendente para a rotina tentar de novo.
      if (!charge || typeof charge !== "object" || !bt || typeof bt !== "object") return null;
      const details = bt.fee_details;
      if (!Array.isArray(details)) return null;
      const known = details.every((d) => d && Number.isFinite(Number(d.amount)));
      if (!known) return null;
      const stripeEntries = details.filter((d) => d.type === "stripe_fee");
      const feeCents = stripeEntries.reduce((a, d) => a + Number(d.amount), 0);
      // Total do lançamento (quando informado) precisa fechar com o detalhamento; senão o detalhamento está incompleto.
      if (Number.isFinite(Number(bt.fee)) && details.reduce((a, d) => a + Number(d.amount), 0) !== Number(bt.fee)) return null;
      // Zero só com evidência: item stripe_fee explícito, ou lançamento com total (fee) igual a 0. Detalhamento vazio sem total = desconhecida.
      if (feeCents === 0 && !stripeEntries.length && !(typeof bt.fee === "number" && bt.fee === 0)) return null;
      const type = charge.payment_method_details?.type;
      return { feeCents, method: type === "pix" ? "pix" : type === "card" ? "card" : null };
    },

    // ---------- vínculo Checkout ↔ PaymentIntent ↔ Charge ----------
    async fetchReferences({ ref, account }) {
      const s = await call(`/v1/checkout/sessions/${ref}`, { account });
      const paymentRef = typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id;
      if (!paymentRef) return null;
      const pi = await call(`/v1/payment_intents/${paymentRef}`, { account });
      const chargeRef = typeof pi.latest_charge === "string" ? pi.latest_charge : pi.latest_charge?.id;
      if (!chargeRef) return null;
      return { paymentRef: String(paymentRef), chargeRef: String(chargeRef) };
    },

    // ---------- avisos ----------
    verifyWebhook(rawBody, headers) {
      const h = typeof headers?.get === "function" ? headers.get("stripe-signature") : headers?.["stripe-signature"];
      return verifyStripeSignature(rawBody, h ?? null, webhookSecret);
    },

    /** Aviso do Stripe -> forma neutra que o núcleo entende. */
    parseEvent(event) {
      const kind = classifyEvent(event?.type);
      const obj = event?.data?.object ?? {};
      const base = { id: String(event?.id ?? ""), type: String(event?.type ?? ""), kind, account: event?.account ?? null, livemode: event?.livemode };
      if (kind === "paid_candidate") {
        return { ...base, ref: String(obj.id ?? ""), paymentId: obj.metadata?.payment_id ?? obj.client_reference_id ?? null, paid: obj.payment_status === "paid" };
      }
      if (kind === "failed") {
        return { ...base, ref: String(obj.id ?? ""), paymentId: obj.metadata?.payment_id ?? obj.client_reference_id ?? null };
      }
      if (kind === "refunded") {
        // Só devolução total conta; devolução parcial não fecha nada.
        const full = obj.refunded === true || (Number(obj.amount_refunded) > 0 && Number(obj.amount_refunded) >= Number(obj.amount));
        return { ...base, ref: null, paymentId: obj.metadata?.payment_id ?? null, fullyRefunded: full, chargeId: String(obj.id ?? ""), amount: Number(obj.amount ?? 0), amountRefunded: Number(obj.amount_refunded ?? 0) };
      }
      if (kind === "refund_changed") {
        return { ...base, ref: null, refundId: String(obj.id ?? ""), chargeId: typeof obj.charge === "string" ? obj.charge : obj.charge?.id ?? null };
      }
      if (kind === "dispute") {
        return { ...base, ref: null, disputeId: String(obj.id ?? ""), chargeId: typeof obj.charge === "string" ? obj.charge : obj.charge?.id ?? null };
      }
      return base;
    },

    // ---------- conta de recebimento da casa ----------
    async onboardAccount({ existingAccount, house, userId, email, appUrl }) {
      let account = existingAccount ?? null;
      if (!account) {
        const base = {
          contact_email: email,
          display_name: house.name,
          dashboard: "full",
          identity: { country: "br" },
          defaults: { currency: "brl", locales: ["pt-BR"], responsibilities: { fees_collector: "stripe", losses_collector: "stripe" } },
          metadata: { house_id: house.id, owner_id: userId },
          include: ["configuration.merchant", "identity", "requirements"],
          // Pix não é capacidade da API v2: é pedido depois, pela API v1, em accountStatus.
          configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
        };
        const acct = await call("/v2/core/accounts", { body: base, idem: `acct_${house.id}_card` });
        account = String(acct.id);
      }
      const link = await call("/v2/core/account_links", {
        body: {
          account,
          use_case: { type: "account_onboarding", account_onboarding: { return_url: `${appUrl}/pagamento/conta?s=ok`, refresh_url: `${appUrl}/pagamento/conta?s=refresh` } },
        },
      });
      return { account, created: !existingAccount, url: link.url };
    },

    async accountStatus({ account }) {
      const acct = await call(`/v2/core/accounts/${account}?include[0]=configuration.merchant&include[1]=requirements`);
      const st = accountState(acct);
      let pix = null;
      if (st.charges_enabled) {
        try {
          const v1 = await call(`/v1/accounts/${account}`);
          pix = v1?.capabilities?.pix_payments ?? null;
          if (pix === null) {
            const upd = await call(`/v1/accounts/${account}`, { form: { capabilities: { pix_payments: { requested: true } } } });
            pix = upd?.capabilities?.pix_payments ?? "requested";
          }
        } catch (e) {
          log.error("pix_request_failed", String(e));
          pix = "error";
        }
      }
      if (pix === "active") await ensurePixOn(account);
      return { ...st, pix_status: pix };
    },
  };
}

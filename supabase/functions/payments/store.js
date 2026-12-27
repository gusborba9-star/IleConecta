// Portas do núcleo financeiro implementadas sobre o Supabase (cliente com a chave de serviço, injetado).
// Toda decisão de integridade (identidade da transação, trava do evento, tarifa idempotente) está nas funções SQL da migração 0064;
// aqui só se chamam essas funções.
import { DivergenceError } from "./provider.js";

export const PAYMENT_COLS = "id, provider, provider_ref, stripe_account_id, identity_strict, status, gross_cents, fee_cents, reservation_id, order_id, member_due_id, stage_no";
const LEASE_SECONDS = 120;

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

export function createStore(admin) {
  return {
    /** Divergência financeira (nunca vira lançamento sozinha). Idempotente por (origem, modo, objeto, tipo). */
    async divergence({ source, mode, object, kind, expected, ledger, detail }) {
      return must(await admin.rpc("ledger_divergence_record", { p_source: source, p_mode: mode, p_object_id: object, p_kind: kind, p_expected: expected ?? null, p_ledger: ledger ?? null, p_detail: detail ?? {} }), "divergence");
    },
    // ----- eventos (trava atômica) -----
    /** { outcome: "acquired" | "done" | "busy", token } — o token identifica o dono da trava. */
    async acquireEvent({ id, type, account, payload }) {
      const rows = must(await admin.rpc("acquire_stripe_event", { p_id: id, p_type: type ?? "", p_account: account, p_payload: payload, p_lease_seconds: LEASE_SECONDS }), "acquire_event");
      const row = Array.isArray(rows) ? rows[0] : rows;
      return { outcome: row?.outcome ?? "busy", token: row?.lease_token ?? null };
    },
    /** true só se este worker ainda é o dono da trava; false = a lease venceu e outro assumiu (nada foi alterado). */
    async finishEvent(id, token, outcome, error) {
      return must(await admin.rpc("finish_stripe_event", { p_id: id, p_token: token, p_outcome: outcome, p_error: error ?? null }), "finish_event") === true;
    },

    // ----- transações -----
    async paymentById(id) {
      return must(await admin.from("payments").select(PAYMENT_COLS).eq("id", id).maybeSingle(), "payment_by_id");
    },
    /** Cobranças abertas há pouco que seguem sem confirmação: a rotina confere no provedor se foram pagas (aviso perdido e cliente que não voltou). */
    async paymentsToRecheck({ nowMs = Date.now(), minMinutes = 20, maxMinutes = 100, limit = 50 } = {}) {
      const at = (m) => new Date(nowMs - m * 60000).toISOString();
      return must(await admin.from("payments").select(PAYMENT_COLS).in("status", ["pendente", "falhou"]).not("provider_ref", "is", null).not("stripe_account_id", "is", null)
        .gte("created_at", at(maxMinutes)).lte("created_at", at(minMinutes)).order("created_at", { ascending: true }).limit(limit), "payments_to_recheck") ?? [];
    },
    async paymentByChargeRef(provider, chargeRef) {
      return must(await admin.from("payments").select(PAYMENT_COLS).eq("provider", provider).eq("provider_charge_ref", chargeRef).maybeSingle(), "payment_by_charge");
    },
    /** Estorno parcial concluído + comissão devolvida, juntos e idempotentes (o banco confere o estado final). */
    async recordRefunds({ paymentId, mode, refunds, feeRefunds }) {
      return must(await admin.rpc("ledger_record_refunds", { p_payment: paymentId, p_mode: mode, p_refunds: refunds ?? [], p_fee_refunds: feeRefunds ?? [] }), "record_refunds");
    },
    async refundTotals(paymentId, mode) {
      const rows = must(await admin.rpc("ledger_refund_totals", { p_payment: paymentId, p_mode: mode }), "refund_totals");
      return Array.isArray(rows) ? rows[0] ?? null : rows;
    },
    async disputeUpsert({ mode, id, chargeId, paymentId, account, status, reason, amount, currency, evidenceDueBy, openedAt, detail }) {
      return must(await admin.rpc("payment_dispute_upsert", { p_mode: mode, p_dispute_id: id, p_charge: chargeId, p_payment: paymentId, p_account: account, p_status: status, p_reason: reason,
        p_amount: amount, p_currency: currency, p_evidence_due_by: evidenceDueBy, p_opened_at: openedAt, p_detail: detail ?? {} }), "dispute_upsert");
    },
    async disputeMovement({ paymentId, mode, disputeId, balanceTx, category, netCents }) {
      return must(await admin.rpc("ledger_record_dispute_movement", { p_payment: paymentId, p_mode: mode, p_dispute_id: disputeId, p_balance_tx: balanceTx, p_category: category, p_net_cents: netCents }), "dispute_movement");
    },
    /** Contas de recebimento elegíveis, em ordem estável e paginadas por chave (depois do cursor): a conciliação diária percorre TODAS. */
    async reconcileAccounts({ after, limit }) {
      const rows = must(await admin.rpc("payments_reconcile_accounts", { p_after: after ?? null, p_limit: limit }), "reconcile_accounts") ?? [];
      return rows.map((r) => (typeof r === "string" ? r : Object.values(r)[0]));
    },
    /** Reserva a rodada (cursor persistido, validade, intervalo mínimo entre ciclos). */
    async reconcileClaim({ job = "payments-reconcile", leaseSeconds = 120, minHours = 20 } = {}) {
      return must(await admin.rpc("payments_reconcile_claim", { p_job: job, p_lease_seconds: leaseSeconds, p_min_hours: minHours }), "reconcile_claim");
    },
    async reconcileAdvance({ job = "payments-reconcile", cursor, done, retry, finished, release }) {
      return must(await admin.rpc("payments_reconcile_advance", { p_job: job, p_cursor: cursor ?? null, p_done: done ?? 0, p_retry: retry ?? [], p_finished: finished === true, p_release: release === true }), "reconcile_advance");
    },
    async paymentByRef(provider, ref) {
      return must(await admin.from("payments").select(PAYMENT_COLS).eq("provider", provider).eq("provider_ref", ref).maybeSingle(), "payment_by_ref");
    },
    /** Confirmação financeira atômica; o banco confere provedor, referência e conta antes de qualquer lançamento. */
    async confirm(pay) {
      const res = must(await admin.rpc("confirm_payment_for", {
        p_payment: pay.id, p_provider: pay.provider, p_provider_ref: pay.provider_ref, p_account: pay.stripe_account_id,
      }), "confirm_payment");
      if (res === "divergente") throw new DivergenceError("O banco recusou a confirmação: identidade da transação divergente.");
      return res;
    },
    async failPending(pay) {
      must(await admin.from("payments").update({ status: "falhou" }).eq("id", pay.id).eq("provider", pay.provider).eq("status", "pendente"), "fail_pending");
    },
    /**
     * Grava a cobrança aberta com compare-and-set: só enquanto pendente, no mesmo provedor E se a referência ainda for a que
     * foi lida (null -> primeira cobrança; ref antiga -> substituição de sessão expirada). Assim uma segunda abertura concorrente
     * nunca sobrescreve em silêncio a referência de outra sessão (que ficaria paga e sem vínculo).
     * Devolve true se gravou, false se a transação mudou (o chamador decide). O gatilho do banco impede trocar provedor/conta.
     */
    async attachCheckout(pay, { provider, ref, account }) {
      let q = admin.from("payments")
        .update({ provider_ref: ref, stripe_account_id: account, payment_method: null })
        .eq("id", pay.id).eq("provider", provider).eq("status", "pendente");
      q = pay.provider_ref ? q.eq("provider_ref", pay.provider_ref) : q.is("provider_ref", null);
      const rows = must(await q.select("id"), "attach_checkout");
      return Boolean(rows?.length);
    },

    // ----- tarifa do processador (separada da confirmação) -----
    async recordFee(pay, { feeCents, method }) {
      const res = must(await admin.rpc("record_processor_fee_for", {
        p_payment: pay.id, p_provider: pay.provider, p_provider_ref: pay.provider_ref, p_account: pay.stripe_account_id,
        p_fee_cents: feeCents, p_method: method ?? null,
      }), "record_fee");
      if (res === "divergente") throw new DivergenceError("O banco recusou a tarifa: identidade da transação divergente.");
      return res;
    },
    async paymentsMissingFee(limit) {
      return must(await admin.rpc("payments_missing_processor_fee", { p_limit: limit }), "missing_fee") ?? [];
    },

    // ----- vínculo com PaymentIntent/Charge (grava uma vez; nunca sobrescreve) -----
    /** 'registrada' | 'ja_registrada' | 'conflito' | 'duplicada' | 'nao_confirmada'; divergência de identidade levanta DivergenceError. */
    async recordReferences(pay, { paymentRef, chargeRef }) {
      const res = must(await admin.rpc("record_provider_refs_for", {
        p_payment: pay.id, p_provider: pay.provider, p_provider_ref: pay.provider_ref, p_account: pay.stripe_account_id,
        p_payment_ref: paymentRef, p_charge_ref: chargeRef,
      }), "record_refs");
      if (res === "divergente") throw new DivergenceError("O banco recusou o vínculo: identidade da transação divergente.");
      return res;
    },
    async paymentsMissingRefs(limit) {
      return must(await admin.rpc("payments_missing_provider_refs", { p_limit: limit }), "missing_refs") ?? [];
    },

    // ----- reembolso -----
    async approvedRefundRequest(paymentId) {
      return must(await admin.from("refund_requests").select("id, payment_id").eq("payment_id", paymentId).eq("status", "aprovado").maybeSingle(), "approved_refund");
    },
    async completeRefund(id) {
      must(await admin.rpc("complete_refund", { p_id: id }), "complete_refund");
    },
    async completeCancelRefund(paymentId) {
      must(await admin.rpc("complete_cancel_refund", { p_payment: paymentId }), "complete_cancel_refund");
    },
    async confirmedPaymentsOf(kind, sourceId) {
      const col = kind === "reserva" ? "reservation_id" : "order_id";
      return must(await admin.from("payments").select(PAYMENT_COLS).eq(col, sourceId).eq("status", "confirmado").order("stage_no"), "confirmed_of") ?? [];
    },
    /** Reservas/pedidos em "reembolso_pendente" (de uma pessoa, ou de todas quando scope é null). */
    async pendingSources(scope, limit) {
      let rq = admin.from("reservations").select("id").eq("status", "reembolso_pendente").limit(limit);
      let oq = admin.from("service_orders").select("id").eq("status", "reembolso_pendente").limit(limit);
      if (scope) { rq = rq.eq("user_id", scope); oq = oq.eq("client_id", scope); }
      const [rs, os] = await Promise.all([rq, oq]);
      return [
        ...(must(rs, "pending_reservations") ?? []).map((r) => ({ kind: "reserva", id: r.id })),
        ...(must(os, "pending_orders") ?? []).map((o) => ({ kind: "pedido", id: o.id })),
      ];
    },
  };
}

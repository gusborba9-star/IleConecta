// Núcleo financeiro: fluxos de cobrança, aviso, reembolso e conciliação de tarifa.
// Não conhece Stripe nem Supabase: fala com o provedor REGISTRADO na transação (registry) e com o banco por "portas" (store).
// Pode ser testado em Node com um provedor e um banco falsos.
import { CheckoutStateError, DivergenceError, ProviderError, assertSameTransaction } from "./provider.js";
import { isMode, modeProof, refundMovement } from "./logic.js";

const msg = (e) => String(e?.message ?? e).slice(0, 500);

// ---------- avisos do provedor ----------
/**
 * Recebe um aviso: confere a assinatura, "adquire" o evento de forma atômica (só um processo por vez),
 * trata e fecha. Devolve { status, body } para a camada HTTP.
 *  - duplicado já concluído  -> 200
 *  - outro processo está tratando -> 409 (o provedor reenvia depois)
 *  - divergência (provedor/ref/conta) -> 200, evento fechado como rejeitado (não adianta reenviar)
 *  - falha de processamento ou de persistência -> 500 (o provedor reenvia)
 */
export async function processWebhook({ registry, store, providerId, rawBody, headers, log = console }) {
  const adapter = registry.byId(providerId);
  if (!adapter) return { status: 400, body: { error: "Provedor desconhecido." } };
  if (!(await adapter.verifyWebhook(rawBody, headers))) return { status: 400, body: { error: "Assinatura inválida." } };
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch (_) {
    return { status: 400, body: { error: "Aviso ilegível." } };
  }
  if (!event?.id) return { status: 400, body: { error: "Aviso sem identificador." } };

  let lease;
  try {
    lease = await store.acquireEvent({ id: event.id, type: event.type, account: event.account ?? null, payload: event });
  } catch (e) {
    log.error("acquire_failed", event.id, msg(e));
    return { status: 500, body: { error: "Falha ao registrar o aviso." } };
  }
  if (lease.outcome === "done") return { status: 200, body: { received: true, duplicate: true } };
  if (lease.outcome !== "acquired" || !lease.token) return { status: 409, body: { error: "Aviso em processamento." } };

  // Só o dono da trava (token desta aquisição) conclui, rejeita ou libera. Um worker cuja lease venceu não mexe no evento de outro.
  const finish = async (outcome, error) => {
    try {
      const owned = await store.finishEvent(event.id, lease.token, outcome, error);
      if (!owned) log.error("lease_lost", event.id, outcome);
      return owned;
    } catch (e) {
      log.error("finish_failed", event.id, msg(e));
      return null; // falha de persistência
    }
  };

  try {
    await handleEvent({ registry, store, adapter, event, log });
  } catch (e) {
    if (e instanceof DivergenceError) {
      log.error("event_rejected", event.id, msg(e));
      await finish("rejected", msg(e));
      return { status: 200, body: { received: true, rejected: true } };
    }
    await finish("retry", msg(e));
    return { status: 500, body: { error: "Falha ao processar." } };
  }
  // Os efeitos financeiros são idempotentes; se não for mais o dono, o worker atual é quem conclui (o provedor reenvia).
  const done = await finish("done", null);
  if (done === true) return { status: 200, body: { received: true } };
  return { status: done === false ? 409 : 500, body: { error: done === false ? "Aviso assumido por outro processo." : "Falha ao concluir o aviso." } };
}

async function handleEvent({ registry, store, adapter, event, log }) {
  const ev = adapter.parseEvent(event);
  if (ev.kind === "ignore") return;
  // Modo: chave x aviso. Aviso de outro modo, ou sem `livemode`, não altera NADA financeiro (rejeitado e visível).
  if (!modeProof(adapter.mode, ev)) {
    if (isMode(adapter.mode)) await dvRecord(store, adapter, ev.chargeId || ev.refundId || ev.disputeId || ev.ref || ev.id, "modo_incompativel", null, null, { event_livemode: ev.livemode ?? null, event_type: ev.type });
    throw new DivergenceError(`Aviso de modo incompatível com a chave (chave=${adapter.mode ?? "?"}, aviso=${typeof ev.livemode === "boolean" ? (ev.livemode ? "live" : "test") : "?"}).`);
  }
  if (ev.kind === "paid_candidate") {
    if (!ev.paid) return; // Pix ainda aguardando: vem outro aviso quando pagar
    const pay = await findPayment(store, adapter.id, ev);
    // Cobrança PAGA sem pagamento correspondente: nunca ignorar em silêncio. O evento é fechado como rejeitado (visível em
    // payments_provider_anomalies) para investigação; não há o que reenviar, e nenhum valor é lançado ou devolvido sozinho.
    if (!pay) throw new DivergenceError(`Cobrança paga sem pagamento correspondente (ref=${ev.ref || "?"}, pagamento=${ev.paymentId ?? "?"}).`);
    try {
      assertSameTransaction(pay, { provider: adapter.id, ref: ev.ref, account: ev.account });
    } catch (e) {
      if (e instanceof DivergenceError) throw new DivergenceError(`${e.message} (ref do aviso=${ev.ref || "?"}, pagamento=${pay.id}, ref registrada=${pay.provider_ref ?? "?"})`);
      throw e;
    }
    // O aviso só aponta: o estado e o modo vêm do objeto relido na API.
    const s = await adapter.getCheckout({ ref: ev.ref, account: pay.stripe_account_id ?? ev.account });
    assertObjectMode(adapter, s, "sessão paga");
    if (!s.paid) return; // a API não confirma o pagamento: nada muda
    await confirmAndReconcile({ registry, store, pay, log });
  } else if (ev.kind === "failed") {
    const pay = await findPayment(store, adapter.id, ev);
    if (!pay) return;
    assertSameTransaction(pay, { provider: adapter.id, ref: ev.ref, account: ev.account });
    const s = await adapter.getCheckout({ ref: ev.ref, account: pay.stripe_account_id ?? ev.account });
    assertObjectMode(adapter, s, "sessão falha");
    if (s.paid) return; // a API diz que foi pago: não falha por aviso (a confirmação cuida)
    await store.failPending(pay);
  } else if (ev.kind === "refunded" || ev.kind === "refund_changed") {
    // O aviso só diz ONDE olhar: a cobrança inteira é relida e conciliada (ordem e repetição não importam).
    let chargeId = ev.chargeId;
    if (ev.kind === "refund_changed") {
      const r = await adapter.getRefund({ id: ev.refundId, account: ev.account });
      chargeId = typeof r.charge === "string" ? r.charge : r.charge?.id ?? null;
    }
    if (!chargeId) { await dvRecord(store, adapter, ev.refundId || ev.id, "estorno_sem_cobranca"); return; }
    await reconcileCharge({ store, adapter, chargeId, account: ev.account, event: ev, log });
  } else if (ev.kind === "dispute") {
    await reconcileDispute({ store, adapter, disputeId: ev.disputeId, account: ev.account, event: ev, log });
  }
}

/** O objeto relido na API precisa provar o mesmo modo da chave; sem prova, nada financeiro muda. */
function assertObjectMode(adapter, obj, what) {
  if (!modeProof(adapter.mode, obj)) throw new DivergenceError(`Modo incompatível (${what}): chave=${adapter.mode ?? "?"}, objeto=${typeof obj?.livemode === "boolean" ? (obj.livemode ? "live" : "test") : "?"}.`);
}

/** Divergência só com modo conhecido (nunca presume "test"). */
const dvRecord = async (store, adapter, object, kind, expected, ledger, detail) => {
  if (!isMode(adapter.mode)) return false;
  return store.divergence?.({ source: "payments", mode: adapter.mode, object, kind, expected: expected ?? null, ledger: ledger ?? null, detail: detail ?? {} });
};

/** Id da balance_transaction (string ou objeto expandido) e prova de que é uma transação real do Stripe. */
const txnId = (o) => (typeof o?.balance_transaction === "string" ? o.balance_transaction : o?.balance_transaction?.id ?? null);
const hasTxn = (o) => /^txn_[A-Za-z0-9_]{4,}$/.test(String(txnId(o) ?? ""));

/**
 * Concilia UMA cobrança direta com o Stripe: relê a cobrança, os reembolsos e as devoluções de comissão e põe o livro de acordo.
 *  - Reembolso só vale como movimento quando `succeeded`; pendente = retenção operacional; falho/cancelado = nada saiu.
 *  - Parcial concluído: lançado (estorno + comissão devolvida juntos, uma vez por objeto do Stripe).
 *  - Total: fecha o pagamento (o fechamento lança só o que falta).
 *  - Qualquer diferença que não possa ser lançada com prova vira divergência (nunca lançamento automático).
 */
export async function reconcileCharge({ store, adapter, chargeId, account, event = null, log = console }) {
  const ch = await adapter.getCharge({ chargeId, account });
  const mode = modeProof(adapter.mode, ch, ...(event ? [event] : []));
  if (!mode) {
    await dvRecord(store, adapter, chargeId, "modo_incompativel", null, null, { charge_livemode: ch?.livemode ?? null, event_livemode: event?.livemode ?? null });
    return { outcome: "modo_incompativel" };
  }
  const pay = ch.metadata?.payment_id ? await store.paymentById(ch.metadata.payment_id) : await store.paymentByChargeRef?.(adapter.id, chargeId);
  if (!pay) { await dvRecord(store, adapter, chargeId, "estorno_sem_pagamento", ch.amountRefunded); return { outcome: "sem_pagamento" }; }
  assertSameTransaction(pay, { provider: adapter.id, account });

  const rl = await adapter.refundsOfCharge({ chargeId, account });
  if (rl.complete !== true) { await dvRecord(store, adapter, chargeId, "conciliacao_parcial", ch.amountRefunded, null, { payment_id: pay.id, lido: rl.items.length, parte: "estornos" }); return { outcome: "parcial" }; }
  const moved = rl.items.filter((r) => refundMovement(r.status) === "moved");
  for (const r of rl.items) {
    if (refundMovement(r.status) === "failed") await dvRecord(store, adapter, r.id, "estorno_falhou", Number(r.amount), null, { payment_id: pay.id, status: r.status, failure_reason: r.failure_reason ?? null });
  }
  const totalMoved = moved.reduce((a, r) => a + Number(r.amount), 0);
  // Comissão devolvida: objetos reais da plataforma (a prova de modo vem do objeto da comissão).
  let feeItems = [];
  if (ch.fee) {
    const fr = await adapter.feeRefunds({ feeId: ch.fee.id });
    if (!modeProof(adapter.mode, fr)) { await dvRecord(store, adapter, ch.fee.id, "modo_incompativel", null, null, { fee_livemode: fr?.livemode ?? null }); return { outcome: "modo_incompativel" }; }
    if (fr.complete !== true) { await dvRecord(store, adapter, chargeId, "conciliacao_parcial", ch.fee.amountRefunded, null, { payment_id: pay.id, lido: fr.items.length, parte: "devolucoes_de_comissao" }); return { outcome: "parcial" }; }
    feeItems = fr.items;
  }
  // PROVA DE MOVIMENTAÇÃO: o id de um estorno ou de uma devolução de comissão NÃO prova que o dinheiro se moveu. Sem balance_transaction real (txn_…) em cada um,
  // nada é lançado nem fechado: registra divergência e aguarda (a próxima leitura do Stripe traz a transação).
  const semProva = [...moved.map((r) => ["estorno", r]), ...feeItems.map((f) => ["devolucao_de_comissao", f])].filter(([, o]) => !hasTxn(o));
  if (semProva.length) {
    for (const [tipo, o] of semProva) await dvRecord(store, adapter, String(o.id), "sem_balance_transaction", Number(o.amount), null, { payment_id: pay.id, tipo, charge: chargeId });
    return { outcome: "aguarda_balance_transaction", pendentes: semProva.length };
  }
  const full = totalMoved > 0 && totalMoved >= ch.amount;
  const out = { outcome: "sem_movimento", moved: totalMoved };
  if (full) {
    // Estorno total concluído: fecha pelo caminho de sempre (o fechamento já desconta o que parciais reais lançaram).
    const rr = await store.approvedRefundRequest(pay.id);
    if (rr) await store.completeRefund(rr.id);
    else if (pay.status === "confirmado") await store.completeCancelRefund(pay.id);
    out.outcome = "total";
  } else if (moved.length) {
    const res = await store.recordRefunds({ paymentId: pay.id, mode, refunds: moved.map((r) => ({ id: String(r.id), balance_tx: txnId(r), amount: Number(r.amount) })),
      feeRefunds: feeItems.map((f) => ({ id: String(f.id), balance_tx: txnId(f), amount: Number(f.amount) })) });
    out.outcome = res;
    if (res === "aguarda_comissao") await dvRecord(store, adapter, chargeId, "estorno_sem_comissao_devolvida", totalMoved, null, { payment_id: pay.id, fee_refunded: ch.fee?.amountRefunded ?? 0 });
    else if (res === "sem_balance_transaction") await dvRecord(store, adapter, chargeId, "sem_balance_transaction", totalMoved, null, { payment_id: pay.id, origem: "banco" });
    else if (res === "excede_pago" || res === "excede_comissao" || res === "total") await dvRecord(store, adapter, chargeId, `livro_${res}`, totalMoved, null, { payment_id: pay.id });
  }
  // Conferência final Stripe x livro (só enquanto o pagamento está aberto no livro; fechado por total o livro já assume o integral).
  if (!full && pay.status === "confirmado" && (moved.length || feeItems.length)) {
    const t = await store.refundTotals(pay.id, mode);
    if (t && Number(t.refunded_cents) !== totalMoved) await dvRecord(store, adapter, chargeId, "livro_diverge_do_stripe_estorno", totalMoved, Number(t.refunded_cents), { payment_id: pay.id });
    const feeSum = feeItems.reduce((a, f) => a + Number(f.amount), 0);
    if (t && Number(t.fee_refunded_cents) !== feeSum) await dvRecord(store, adapter, chargeId, "livro_diverge_do_stripe_comissao", feeSum, Number(t.fee_refunded_cents), { payment_id: pay.id });
  }
  // Comissão que o Stripe não devolveu junto (reembolso feito sem refund_application_fee): o livro não presume; registra o valor proporcional esperado.
  if (ch.fee && totalMoved > 0) {
    const expected = full ? ch.fee.amount : Math.floor((ch.fee.amount * totalMoved) / ch.amount);
    if (ch.fee.amountRefunded < expected) await dvRecord(store, adapter, chargeId, "comissao_nao_devolvida", expected - ch.fee.amountRefunded, null, { payment_id: pay.id, fee: ch.fee.amount, devolvida: ch.fee.amountRefunded, estorno: totalMoved });
    const feeSum = feeItems.reduce((a, f) => a + Number(f.amount), 0);
    if (feeSum !== ch.fee.amountRefunded) await dvRecord(store, adapter, chargeId, "comissao_divergente_objetos", ch.fee.amountRefunded, feeSum, { payment_id: pay.id });
  }
  return out;
}

/**
 * Contestação (cobrança direta): persiste o ciclo operacional e só trata MOVIMENTO DE DINHEIRO provado por transação real do Stripe
 * (retirada e devolução). A comissão da plataforma NUNCA volta sozinha numa contestação: nada é lançado para ela.
 */
export async function reconcileDispute({ store, adapter, disputeId, account, event = null, log = console }) {
  const d = await adapter.getDispute({ id: disputeId, account });
  const mode = modeProof(adapter.mode, d, ...(event ? [event] : []));
  if (!mode) {
    await dvRecord(store, adapter, disputeId, "modo_incompativel", null, null, { dispute_livemode: d?.livemode ?? null, event_livemode: event?.livemode ?? null });
    return { outcome: "modo_incompativel" };
  }
  const chargeId = typeof d.charge === "string" ? d.charge : d.charge?.id ?? null;
  let pay = null;
  if (chargeId) {
    pay = await store.paymentByChargeRef?.(adapter.id, chargeId);
    if (!pay) {
      const ch = await adapter.getCharge({ chargeId, account });
      if (!modeProof(adapter.mode, ch)) { await dvRecord(store, adapter, chargeId, "modo_incompativel", null, null, { charge_livemode: ch?.livemode ?? null }); return { outcome: "modo_incompativel" }; }
      pay = ch.metadata?.payment_id ? await store.paymentById(ch.metadata.payment_id) : null;
    }
  }
  if (pay) assertSameTransaction(pay, { provider: adapter.id, account });
  const sec = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? new Date(Number(v) * 1000).toISOString() : null);
  await store.disputeUpsert({ mode, id: String(d.id), chargeId, paymentId: pay?.id ?? null, account: account ?? null, status: String(d.status ?? "desconhecido"), reason: d.reason ?? null,
    amount: Number(d.amount ?? 0), currency: d.currency ?? null, evidenceDueBy: sec(d.evidence_details?.due_by), openedAt: sec(d.created), detail: { is_charge_refundable: d.is_charge_refundable ?? null, payment_intent: d.payment_intent ?? null } });
  await dvRecord(store, adapter, String(d.id), `disputa_${String(d.status ?? "desconhecida").slice(0, 40)}`, Number(d.amount ?? 0), null, { reason: d.reason ?? null, charge: chargeId, comissao_nao_devolvida_pelo_stripe: true });
  let booked = 0;
  if (pay) {
    for (const bt of d.balance_transactions ?? []) {
      const cat = bt?.reporting_category ?? bt?.type;
      if ((cat === "dispute" || cat === "dispute_reversal") && typeof bt.id === "string" && Number.isFinite(Number(bt.net)) && Number(bt.net) !== 0) {
        const r = await store.disputeMovement({ paymentId: pay.id, mode, disputeId: String(d.id), balanceTx: bt.id, category: cat, netCents: Number(bt.net) });
        if (r === "registrado") booked++;
      }
    }
  } else if ((d.balance_transactions ?? []).length) {
    await dvRecord(store, adapter, String(d.id), "disputa_sem_pagamento", Number(d.amount ?? 0));
  }
  return { outcome: "registrada", booked };
}

/**
 * Conciliação DIÁRIA independente de aviso. Percorre TODAS as contas conectadas elegíveis (pagamento recente), com cursor persistido no banco:
 * cada rodada tem orçamento de tempo e de contas; o que não coube continua do cursor na rodada seguinte (rodada interrompida retoma do último cursor, nunca do zero).
 * A janela de leitura é fixa por ciclo e contígua com o ciclo anterior. Conta com leitura parcial ou com erro NÃO é dada como conciliada: entra na lista
 * de repetição (até 5 tentativas; depois vira divergência visível). O resultado só é "completo" quando o ciclo chegou ao fim e nada ficou para repetir.
 */
export async function reconcileRecent({ registry, store, nowMs = Date.now(), budgetMs = 20000, maxAccounts = 200, pageSize = 50, maxAttempts = 5, log = console }) {
  const out = { accounts: 0, recovered: 0, refunds_charges: 0, disputes: 0, incomplete: false, finished: false, retry: 0, errors: [], status: "ok" };
  const adapter = registry.byId?.("stripe");
  if (!adapter || typeof adapter.listSince !== "function") return out;
  if (!isMode(adapter.mode)) { out.errors.push("modo da chave desconhecido: conciliação não executada"); out.incomplete = true; out.skipped = 1; return out; }
  const st = await store.reconcileClaim({ leaseSeconds: 120, minHours: 20 });
  if (!st || st.status !== "ok") { out.status = st?.status ?? "indisponivel"; out.incomplete = st?.status === "ocupado"; out.skipped = out.incomplete ? 1 : 0; return out; }
  const sinceSec = new Date(st.since).getTime() / 1000;
  const started = Date.now();
  const overBudget = () => Date.now() - started > budgetMs;
  let retry = (Array.isArray(st.retry) ? st.retry : []).map((r) => ({ a: String(r.a), n: Number(r.n) || 1 }));
  const nextRetry = [];
  let cursor = st.cursor ?? null, doneSinceSave = 0;

  const processAccount = async (account) => {
    let complete = true;
    const rs = await adapter.listSince({ kind: "refunds", sinceSec, account });
    const ds = await adapter.listSince({ kind: "disputes", sinceSec, account });
    // sessão pode ser paga até um dia depois de criada: a janela dela começa um dia antes
    const ss = await adapter.listSince({ kind: "checkout/sessions", sinceSec: sinceSec - 86400, account, status: "complete" });
    if (rs.complete !== true || ds.complete !== true || ss.complete !== true) complete = false;
    for (const session of ss.items) {
      try { if (await recoverPaidSession({ registry, store, adapter, session, account, log })) out.recovered++; }
      catch (e) { complete = false; out.errors.push(`sessão ${session?.id}: ${msg(e)}`); }
    }
    const charges = new Set(rs.items.map((r) => (typeof r.charge === "string" ? r.charge : r.charge?.id)).filter(Boolean));
    for (const ch of charges) {
      try { const r = await reconcileCharge({ store, adapter, chargeId: ch, account, log }); out.refunds_charges++; if (r?.outcome === "parcial" || r?.outcome === "aguarda_balance_transaction" || r?.outcome === "modo_incompativel") complete = false; }
      catch (e) { complete = false; out.errors.push(`cobrança ${ch}: ${msg(e)}`); }
    }
    for (const d of ds.items) {
      try { const r = await reconcileDispute({ store, adapter, disputeId: d.id, account, log }); out.disputes++; if (r?.outcome === "modo_incompativel") complete = false; }
      catch (e) { complete = false; out.errors.push(`disputa ${d.id}: ${msg(e)}`); }
    }
    return complete;
  };
  const settle = async (account, attempts) => {
    out.accounts++;
    let ok = false;
    try { ok = await processAccount(account); } catch (e) { out.errors.push(`conta ${String(account).slice(0, 12)}: ${msg(e)}`); }
    if (ok) return;
    if (attempts >= maxAttempts) {
      await dvRecord(store, adapter, String(account), "conciliacao_conta_incompleta", null, null, { tentativas: attempts });
      out.errors.push(`conta ${String(account).slice(0, 12)}: ${maxAttempts} tentativas sem conciliar por completo`);
    } else nextRetry.push({ a: account, n: attempts + 1 });
    out.incomplete = true;
  };
  const save = async (finished, release) => {
    await store.reconcileAdvance({ cursor, done: doneSinceSave, retry: [...nextRetry, ...retry], finished, release });
    doneSinceSave = 0;
  };

  // 1) contas a repetir (leitura parcial ou erro de rodadas anteriores)
  const pending = retry; retry = []; let stop = false;
  for (let i = 0; i < pending.length; i++) {
    if (overBudget() || out.accounts >= maxAccounts) { retry = pending.slice(i); stop = true; out.incomplete = true; break; }
    await settle(pending[i].a, pending[i].n);
  }
  // 2) ciclo aberto: próximas contas depois do cursor, até o fim, o orçamento ou o teto de contas
  let finished = !st.ciclo_aberto;
  if (st.ciclo_aberto && retry.length === 0) {
    for (;;) {
      if (overBudget() || out.accounts >= maxAccounts) { stop = true; out.incomplete = true; break; }
      const batch = await store.reconcileAccounts({ after: cursor, limit: Math.min(pageSize, maxAccounts - out.accounts) });
      if (!batch.length) { finished = true; break; }
      for (const account of batch) {
        if (overBudget()) { stop = true; out.incomplete = true; break; }
        await settle(account, 0); cursor = account; doneSinceSave++;
      }
      await save(false, false);
      if (stop) break;
    }
  } else if (st.ciclo_aberto) { finished = false; }
  out.finished = finished && !stop && retry.length === 0 && nextRetry.length === 0;
  await save(finished && retry.length === 0, true);
  out.retry = nextRetry.length + retry.length;
  out.skipped = out.incomplete || !finished || out.retry > 0 ? 1 : 0; // ficou para a próxima rodada (cursor/repetição persistidos)
  return out;
}

/** Acha a transação pelo provedor + referência; se não achar, pelo id da própria transação (e a conferência pega qualquer divergência). */
async function findPayment(store, provider, ev) {
  const byRef = ev.ref ? await store.paymentByRef(provider, ev.ref) : null;
  if (byRef) return byRef;
  return ev.paymentId ? await store.paymentById(ev.paymentId) : null;
}

/**
 * Confirmação financeira primeiro (atômica no banco, não depende de tarifa); conciliação da tarifa do processador depois,
 * sem poder derrubar a confirmação. Uma tarifa que falhar fica para a rotina (reconcileFees).
 */
async function confirmAndReconcile({ registry, store, pay, log }) {
  const res = await store.confirm(pay);
  await linkReferences({ registry, store, pay, log });
  await reconcileFee({ registry, store, pay, log });
  if (res === "reembolso_pendente" && pay.member_due_id) await refundMemberPayment({ registry, store, paymentId: pay.id, log });
  return res;
}

// ---------- conciliação de tarifa ----------
export async function reconcileFee({ registry, store, pay, log = console }) {
  try {
    if (!pay.provider_ref || !pay.stripe_account_id) return false;
    const adapter = registry.forPayment(pay);
    const fees = await adapter.fetchFees({ ref: pay.provider_ref, account: pay.stripe_account_id });
    if (!fees) return false;
    await store.recordFee(pay, fees);
    return true;
  } catch (e) {
    log.error("record_fee_failed", pay.id, msg(e)); // informativo: não impede a confirmação; a rotina tenta de novo
    return false;
  }
}

// ---------- vínculo Checkout ↔ PaymentIntent ↔ Charge ----------
/**
 * Registra o PaymentIntent e a Charge do pagamento confirmado. Melhor esforço: nunca derruba a confirmação financeira;
 * o que falhar fica para a rotina. Um conflito (outra Charge já registrada) ou referência duplicada em outro pagamento é
 * sinal de cobrança em dobro e fica no log para investigação — nada é sobrescrito.
 */
export async function linkReferences({ registry, store, pay, log = console }) {
  try {
    if (!pay.provider_ref || !pay.stripe_account_id) return false;
    const refs = await registry.forPayment(pay).fetchReferences({ ref: pay.provider_ref, account: pay.stripe_account_id });
    if (!refs) return false;
    const res = await store.recordReferences(pay, refs);
    if (res === "conflito" || res === "duplicada") log.error("provider_ref_conflict", pay.id, res, refs.paymentRef, refs.chargeRef);
    return res === "registrada" || res === "ja_registrada";
  } catch (e) {
    log.error("link_references_failed", pay.id, msg(e));
    return false;
  }
}

/** Rotina: confirmados/estornados ainda sem PaymentIntent/Charge registrados. */
export async function linkMissingReferences({ registry, store, limit = 25, log = console }) {
  const list = await store.paymentsMissingRefs(limit);
  let done = 0, failed = 0;
  for (const pay of list) (await linkReferences({ registry, store, pay, log })) ? done++ : failed++;
  return { refs_done: done, refs_failed: failed };
}

/** Rotina: confirmados sem tarifa registrada. */
export async function reconcileFees({ registry, store, limit = 25, log = console }) {
  const list = await store.paymentsMissingFee(limit);
  let done = 0, failed = 0;
  for (const pay of list) (await reconcileFee({ registry, store, pay, log })) ? done++ : failed++;
  return { fees_done: done, fees_failed: failed };
}

// ---------- cobrança ----------
/**
 * Abre (ou reaproveita) a cobrança de um pagamento pendente. Regras:
 *  - o provedor e a conta registrados na transação mandam; nada é trocado em silêncio;
 *  - cobrança nova só por provedor ativo e só quando o pagamento nasceu nesse provedor;
 *  - a conta registrada precisa ser a da casa hoje.
 */
export async function openCheckout({ registry, store, pay, providerId, houseAccount, title, email, appUrl, expiresAt, log = console }) {
  if (pay.provider !== providerId) throw new DivergenceError("Este pagamento pertence a outro provedor.");
  if (pay.stripe_account_id && pay.stripe_account_id !== houseAccount) throw new DivergenceError("A conta de recebimento da casa mudou depois da cobrança aberta.");
  const account = pay.stripe_account_id ?? houseAccount;
  if (pay.provider_ref) {
    // Erros de consulta (rede, autenticação, indisponibilidade) PROPAGAM: sem evidência não se abre outra cobrança.
    const s = await registry.forPayment(pay).getCheckout({ ref: pay.provider_ref, account });
    if (s.status === "open" && s.url) return { url: s.url };
    if (s.status !== "expired") {
      if (s.status === "complete") throw new CheckoutStateError(s.paid ? "Este pagamento já foi realizado; aguarde a confirmação." : "O pagamento está em processamento; aguarde a confirmação.");
      throw new CheckoutStateError("Não foi possível confirmar o estado da cobrança anterior.");
    }
    // Evidência: o provedor informa que a sessão anterior expirou — só então cria outra.
  }
  const adapter = registry.forNew(providerId);
  const created = await adapter.createCheckout({
    payment: pay, title, appUrl, clientEmail: email, account, expiresAt, idempotencyKey: `cs_${pay.id}_${pay.provider_ref ?? "0"}_${expiresAt}`,
  });
  const attached = await store.attachCheckout(pay, { provider: adapter.id, ref: created.ref, account });
  if (attached === false) {
    // A transação mudou entre a leitura e a gravação. Mesma sessão (chave de idempotência igual) = abertura concorrente benigna.
    const cur = await store.paymentById(pay.id);
    if (cur?.provider_ref === created.ref) return { url: created.url };
    // Dois toques em "pagar" quase juntos: o outro gravou primeiro. A pessoa vai para a página registrada, a única que vale.
    if (cur?.status === "pendente" && cur.provider_ref && cur.provider_ref !== pay.provider_ref && cur.stripe_account_id === account) {
      const other = await registry.forPayment(cur).getCheckout({ ref: cur.provider_ref, account }).catch(() => null);
      if (other?.status === "open" && other.url) return { url: other.url };
    }
    // Outra sessão ficou registrada (ou o pagamento deixou de estar pendente): esta sessão nova NÃO é gravada. Fica sem vínculo,
    // mas não paga nada por si; expira sozinha. O registro abaixo permite localizar a sessão órfã.
    log.error("checkout_orphan_session", pay.id, created.ref, cur?.provider_ref ?? null, cur?.status ?? null);
    throw new CheckoutStateError("Outra cobrança já foi aberta para este pagamento. Atualize a página e tente novamente.");
  }
  return { url: created.url };
}

/** Rede de segurança: confere no provedor se foi pago. */
export async function syncPayment({ registry, store, pay, log = console }) {
  // "falhou" também é conferido: a reserva pode ter vencido DEPOIS de a pessoa pagar e antes de o aviso chegar.
  if ((pay.status !== "pendente" && pay.status !== "falhou") || !pay.provider_ref || !pay.stripe_account_id) return { status: pay.status };
  const adapter = registry.forPayment(pay);
  const s = await adapter.getCheckout({ ref: pay.provider_ref, account: pay.stripe_account_id });
  assertObjectMode(adapter, s, "sessão paga (rede de segurança)");
  if (!s.paid) return { status: pay.status, provider_status: s.paymentStatus };
  assertSameTransaction(pay, { provider: adapter.id, ref: s.ref, account: pay.stripe_account_id });
  const res = await confirmAndReconcile({ registry, store, pay, log });
  if (res === "reembolso_pendente" && pay.member_due_id) return { status: "reembolsado" };
  return { status: "confirmado" };
}

// ---------- reembolso ----------
export const REFUND_PENDING = "Reembolso aceito, mas ainda não concluído no Stripe."; // normal no Pix e quando falta saldo na casa: a rotina conclui

/**
 * Devolve ao pagador um pedido de reembolso aprovado e fecha o pedido. Devolve a mensagem de erro, ou null.
 * Se o provedor já devolveu numa tentativa anterior (queda entre a devolução e o registro), reaproveita a devolução existente.
 */
export async function executeRefund({ registry, store, rr, log = console }) {
  const pay = await store.paymentById(rr.payment_id);
  if (!pay?.provider_ref || !pay.stripe_account_id) return "Pagamento sem registro no provedor.";
  let result;
  try {
    result = await registry.forPayment(pay).refund({
      ref: pay.provider_ref, account: pay.stripe_account_id,
      correlation: { payment_id: pay.id, refund_request_id: rr.id }, idempotencyKey: `refund_${rr.id}`,
    });
  } catch (e) {
    return msg(e);
  }
  if (result.reused) log.error("refund_reused", pay.id, result.refundRef);
  // Só o reembolso CONCLUÍDO no Stripe fecha o pedido e lança no livro. Pendente (saldo da casa insuficiente) ou falho: o pedido segue "aprovado"
  // e a rotina/aviso conclui quando o Stripe confirmar.
  const mv = refundMovement(result.status);
  if (mv !== "moved") return mv === "pending" ? REFUND_PENDING : mv === "failed" ? "O Stripe não concluiu o reembolso." : "Estado do reembolso desconhecido.";
  try {
    await store.completeRefund(rr.id);
  } catch (e) {
    return msg(e);
  }
  return null;
}

/** Devolve todos os pagamentos confirmados de uma reserva/pedido em "reembolso_pendente". */
export async function settleSource({ registry, store, kind, sourceId, log = console }) {
  const pays = await store.confirmedPaymentsOf(kind, sourceId);
  let refunded = 0, failed = 0;
  for (const pay of pays) {
    try {
      if (!pay.provider_ref || !pay.stripe_account_id) { failed++; continue; }
      // O banco abre sozinho um pedido aprovado quando a pessoa cancela: é ele que se conclui aqui, na hora. Sem isto o dinheiro voltava, mas o
      // registro ficava à espera do aviso do provedor, e a rotina que deveria socorrer um aviso perdido também era recusada.
      const rr = await store.approvedRefundRequest(pay.id);
      if (rr) {
        const err = await executeRefund({ registry, store, rr, log });
        if (err) { if (err !== REFUND_PENDING) log.error("settle_failed", pay.id, err); failed++; } else refunded++;
        continue;
      }
      const r = await registry.forPayment(pay).refund({
        ref: pay.provider_ref, account: pay.stripe_account_id,
        correlation: { payment_id: pay.id, reason: "cancelamento" }, idempotencyKey: `cancel_refund_${pay.id}`,
      });
      if (refundMovement(r?.status) !== "moved") { failed++; continue; } // pendente/falho: nada lançado; a rotina repete
      await store.completeCancelRefund(pay.id);
      refunded++;
    } catch (e) {
      log.error("settle_failed", pay.id, msg(e));
      failed++;
    }
  }
  return { refunded, failed };
}

/** Pix de mensalidade que chegou depois de a casa marcar o mês: devolve o valor inteiro. */
export async function refundMemberPayment({ registry, store, paymentId, log = console }) {
  try {
    const rr = await store.approvedRefundRequest(paymentId);
    if (rr) {
      const err = await executeRefund({ registry, store, rr, log });
      if (err) log.error("member_refund_failed", paymentId, err);
    }
  } catch (e) {
    log.error("member_refund_failed", paymentId, msg(e)); // fica "aprovado" no painel do admin para reenviar
  }
}

/**
 * Conclui os reembolsos de cancelamento pendentes. `scope` limita a uma pessoa (null = todos).
 * @param {{ registry: any, store: any, scope?: string | null, log?: any }} args
 */
export async function settlePending({ registry, store, scope = null, log = console }) {
  const sources = await store.pendingSources(scope, 50);
  let refunded = 0, failed = 0;
  for (const s of sources) {
    const x = await settleSource({ registry, store, kind: s.kind, sourceId: s.id, log });
    refunded += x.refunded; failed += x.failed;
  }
  return { refunded, failed };
}

/** Rotina de 10 em 10 minutos: cobranças da última hora e meia sem confirmação. Quem pagou, com o aviso perdido e sem voltar ao app, é confirmado aqui. */
export async function recheckRecent({ registry, store, log = console }) {
  if (typeof store.paymentsToRecheck !== "function") return { recovered: 0 };
  let recovered = 0, list = [];
  try { list = await store.paymentsToRecheck(); } catch (e) { log.error("recheck_list_failed", msg(e)); } // não derruba os reembolsos desta rodada
  for (const pay of list) {
    const before = pay.status;
    try {
      const s = await syncPayment({ registry, store, pay, log });
      if (s.status !== before) { recovered++; log.error("payment_recovered", pay.id, before); }
    } catch (e) { log.error("recheck_failed", pay.id, msg(e)); }
  }
  return { recovered };
}

/**
 * Conciliação diária: sessão PAGA no Stripe cujo pagamento não está confirmado aqui. Rede final para aviso que nunca chegou.
 * Sem pagamento correspondente, ou com outra sessão registrada, nada é confirmado sozinho: vira divergência visível.
 */
async function recoverPaidSession({ registry, store, adapter, session, account, log }) {
  if (session?.payment_status !== "paid" || !modeProof(adapter.mode, session)) return false;
  const ref = String(session.id), pay = await findPayment(store, adapter.id, { ref, paymentId: session.metadata?.payment_id ?? null });
  if (!pay) { await dvRecord(store, adapter, ref, "sessao_paga_sem_pagamento", Number(session.amount_total ?? 0)); return false; }
  try { assertSameTransaction(pay, { provider: adapter.id, ref, account }); } catch (e) {
    await dvRecord(store, adapter, ref, "sessao_paga_divergente", Number(session.amount_total ?? 0), null, { payment_id: pay.id, motivo: msg(e) }); return false;
  }
  const before = pay.status, s = await syncPayment({ registry, store, pay, log });
  if (s.status === before) return false;
  log.error("payment_recovered", pay.id, before);
  return true;
}

/** Rotina agendada: reembolsos pendentes de qualquer pessoa + tarifas e vínculos que ficaram sem registro. */
export async function sweep({ registry, store, log = console, action = null }) {
  if (action === "reconcile") return reconcileRecent({ registry, store, log });
  const p = await recheckRecent({ registry, store, log }); // antes dos reembolsos: um pagamento atrasado pode virar devolução nesta mesma rodada
  const r = await settlePending({ registry, store, scope: null, log });
  const f = await reconcileFees({ registry, store, log });
  const k = await linkMissingReferences({ registry, store, log });
  return { ...p, ...r, ...f, ...k };
}

export { ProviderError, DivergenceError, CheckoutStateError };

// Núcleo da Cobrança da Plataforma: abre o pagamento de uma fatura, trata avisos do provedor e roda a rotina diária.
// Não conhece Stripe nem Supabase: fala com o provedor REGISTRADO (registry) e com o banco por "portas" (store). Testável em Node.
// Regras que valem aqui: o valor vem sempre da fatura; o aviso do provedor só diz ONDE olhar, a verdade é consultada de novo;
// a confirmação financeira é uma função atômica do banco; tarifa desconhecida fica nula (nunca zero).
import { ChargeStateError, DivergenceError } from "./provider.js";
import { checkoutExpiry, isMode, modeProof, planRefundObject, refundState } from "./logic.js";

const msg = (e) => String(e?.message ?? e).slice(0, 300);
const DB_DIVERGENCE = /valor_divergente|cobranca_cancelada|cobranca_desconhecida|tarifa_invalida|referencia_de_outra_fatura/;

// ---------- pagar uma fatura (ação da casa) ----------
export async function openPayment({ registry, store, chargeId, userId, method = null, email, appUrl, nowMs = Date.now(), log = console }) {
  const cfg = await store.config();
  if (cfg?.enabled !== true) throw new ChargeStateError("A cobrança da plataforma ainda não está ativa.", "disabled");
  const charge = await store.chargeById(chargeId);
  if (!charge) throw new ChargeStateError("Fatura não encontrada.", "not_found");
  if ((await store.houseOwner(charge.house_id)) !== userId) throw new ChargeStateError("Esta fatura não é da sua casa.", "forbidden");
  if (charge.status === "paga") throw new ChargeStateError("Esta fatura já foi paga.", "paid");
  if (charge.status === "cancelada" || charge.status === "estornada") throw new ChargeStateError("Esta fatura foi cancelada.", "cancelled");
  if (charge.status === "em_processamento") throw new ChargeStateError("Seu pagamento está em análise. Assim que for confirmado, a fatura é baixada sozinha.", "processing");

  const providerId = cfg.provider?.[charge.kind];
  const adapter = providerId ? registry.byId(providerId) : null;
  if (!adapter) throw new ChargeStateError("O meio de pagamento está indisponível no momento. Tente de novo mais tarde.", "provider_unavailable");
  const allowed = Array.isArray(cfg.methods?.[charge.kind]) ? cfg.methods[charge.kind] : [];
  if (method && !allowed.includes(method)) throw new ChargeStateError("Esse meio de pagamento não está disponível para esta fatura.", "method_unavailable");
  const methods = method ? [method] : allowed;
  if (!methods.length) throw new ChargeStateError("Nenhum meio de pagamento disponível para esta fatura.", "method_unavailable");

  // Valor desta página: o banco decide (cheio, ou com o desconto do Pix dentro do prazo). Nunca vem de fora.
  const amountCents = Number(await store.payable(charge.id, methods.length === 1 ? methods[0] : null));
  if (!Number.isInteger(amountCents) || amountCents < 100) throw new ChargeStateError("Não foi possível calcular o valor da fatura. Tente de novo.", "amount_unavailable");

  // Página já aberta e ainda válida para a mesma escolha: reaproveita (clique repetido não cria outra).
  if (charge.provider_ref && charge.provider === adapter.id) {
    const cur = await adapter.getCheckout({ ref: charge.provider_ref });
    if (cur.paid || cur.pending) {
      await settleRef({ store, adapter, ref: charge.provider_ref, hint: null, log });
      throw new ChargeStateError(cur.paid ? "Esta fatura já foi paga." : "Seu pagamento está em análise. Assim que for confirmado, a fatura é baixada sozinha.", cur.paid ? "paid" : "processing");
    }
    if (cur.status === "open" && cur.url && (charge.provider_method ?? null) === (methods.length === 1 ? methods[0] : null) && (cur.amountCents === undefined || Number(cur.amountCents) === amountCents)) return { url: cur.url, reused: true };
  }

  const attempt = await store.refCount(charge.id);
  // A validade (expires_at) faz parte do pedido e muda a cada segundo. O Stripe recusa a mesma chave com parâmetros
  // diferentes, então a validade entra na chave: repetir o mesmo pedido (mesma validade) continua idempotente,
  // e uma nova tentativa depois de uma falha antes de gravar a página nunca bate no erro "chave já usada".
  const expiresAtSec = checkoutExpiry(nowMs);
  const session = await adapter.createCheckout({
    charge: { ...charge, amount_cents: amountCents }, methods, appUrl, email, expiresAtSec,
    idempotencyKey: `pb:${charge.id}:${attempt}:${methods.join("+")}:${amountCents}:${expiresAtSec}`,
  });
  try {
    await store.attach(charge.id, adapter.id, session.ref, session.method ?? (methods.length === 1 ? methods[0] : null), session.url, amountCents);
  } catch (e) {
    log.error("attach_failed", charge.id, msg(e));
    throw new ChargeStateError("Não foi possível abrir o pagamento agora. Tente de novo.", "attach_failed");
  }
  return { url: session.url, reused: false };
}

// ---------- chave do cartão do pagador (sinal contra várias contas; nunca bloqueia nem atrapalha o pagamento) ----------
/** Guarda só o hash da impressão do cartão, ligado à dona da casa. Qualquer falha é só registrada: o pagamento já foi confirmado. */
export async function rememberPayerKey({ store, houseId, fingerprint, log = console }) {
  if (!fingerprint || !houseId) return false;
  try {
    const owner = await store.houseOwner(houseId);
    return owner ? (await store.payerKey(owner, fingerprint)) === true : false;
  } catch (e) {
    log.error("payer_key_failed", msg(e));
    return false;
  }
}

// ---------- conferir uma referência no provedor e refletir no banco ----------
/** hint: "failed" quando o aviso diz que a tentativa falhou. Devolve { outcome }. */
export async function settleRef({ store, adapter, ref, hint = null, log = console }) {
  const chargeId = await store.chargeIdByRef(adapter.id, ref);
  if (!chargeId) throw new DivergenceError(`cobranca_desconhecida: ${String(ref).slice(0, 80)}`);
  const s = await adapter.getCheckout({ ref });
  // Modo: chave + objeto relido na API. Sem prova, nada financeiro muda (nem pago, nem falho, nem em processamento).
  if (!modeProof(adapter.mode, s)) throw new DivergenceError(`modo_incompativel: chave=${adapter.mode ?? "?"}, objeto=${typeof s.livemode === "boolean" ? (s.livemode ? "live" : "test") : "?"}`);
  try {
    if (s.paid) {
      const charge = await store.chargeById(chargeId);
      // o valor esperado é o pedido naquela página (cheio ou com o desconto do Pix); o banco confere de novo ao confirmar
      const expected = Number(await store.expected(adapter.id, ref));
      if (s.currency !== "brl" || !Number.isFinite(expected) || s.amountCents !== expected) throw new DivergenceError(`valor_divergente: provedor ${s.amountCents} ${s.currency}, esperado ${expected}, fatura ${charge.amount_cents}`);
      const res = await store.confirm(adapter.id, ref, s.amountCents, s.feeCents ?? null);
      await rememberPayerKey({ store, houseId: charge.house_id, fingerprint: s.payerKey, log });
      return { outcome: res?.duplicate ? "duplicate" : "paid", charge: chargeId };
    }
    if (hint === "failed" || s.status === "expired") {
      await store.progress(adapter.id, ref, "failed");
      return { outcome: "failed", charge: chargeId };
    }
    if (s.pending) {
      await store.progress(adapter.id, ref, "processing");
      return { outcome: "processing", charge: chargeId };
    }
    return { outcome: "open", charge: chargeId };
  } catch (e) {
    if (e instanceof DivergenceError) throw e;
    if (DB_DIVERGENCE.test(msg(e))) throw new DivergenceError(msg(e));
    log.error("settle_failed", chargeId, msg(e));
    throw e;
  }
}

/** A casa voltou da página de pagamento: confere agora, sem esperar o aviso (rede de segurança). */
export async function syncCharge({ registry, store, chargeId, userId, log = console }) {
  const charge = await store.chargeById(chargeId);
  if (!charge) throw new ChargeStateError("Fatura não encontrada.", "not_found");
  if ((await store.houseOwner(charge.house_id)) !== userId) throw new ChargeStateError("Esta fatura não é da sua casa.", "forbidden");
  const adapter = charge.provider ? registry.byId(charge.provider) : null;
  if (adapter && charge.provider_ref && (charge.status === "aberta" || charge.status === "vencida" || charge.status === "em_processamento")) {
    try {
      await settleRef({ store, adapter, ref: charge.provider_ref, log });
    } catch (e) {
      if (!(e instanceof DivergenceError)) throw e;
    }
  }
  const now = await store.chargeById(chargeId);
  return { status: now.status };
}

// ---------- avisos do provedor ----------
/**
 * Confere a assinatura, registra o aviso (uma linha por aviso, imutável) e trata. Tratar duas vezes é seguro:
 * a confirmação no banco é atômica e idempotente. Devolve { status, body } para a camada HTTP.
 *  - assinatura ruim -> 400; ilegível -> 400
 *  - já concluído antes -> 200 (duplicado)
 *  - divergência (fatura desconhecida, valor ou moeda diferentes) -> 200, registrada como rejeitada (reenviar não resolve)
 *  - falha temporária -> 500 (o provedor reenvia)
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
  const ev = adapter.parseEvent(event);
  if (!ev.id) return { status: 400, body: { error: "Aviso sem identificador." } };
  if (await store.eventSeen(adapter.id, `${ev.id}:ok`) || await store.eventSeen(adapter.id, `${ev.id}:rej`)) return { status: 200, body: { received: true, duplicate: true } };
  await store.logEvent({ provider: adapter.id, event_id: ev.id, kind: ev.type || "aviso", outcome: "recebido" }).catch((e) => log.error("log_received_failed", msg(e)));
  if (ev.kind === "ignore" || !ev.ref) return { status: 200, body: { received: true, ignored: true } };
  // Modo: chave x aviso. Aviso de outro modo (ou sem `livemode`) é rejeitado sem tocar em nada financeiro.
  if (!modeProof(adapter.mode, ev)) {
    log.error("event_mode_mismatch", ev.id);
    await store.logEvent({ provider: adapter.id, event_id: `${ev.id}:rej`, kind: ev.type, outcome: "rejeitado", reason: "modo_incompativel" }).catch(() => {});
    return { status: 200, body: { received: true, rejected: true } };
  }
  if (ev.kind === "refund" || ev.kind === "dispute") {
    try {
      const r = await reconcileProviderObjects({ store, adapter, kind: ev.kind, type: ev.type, ref: ev.ref, event: ev, log });
      await store.logEvent({ provider: adapter.id, event_id: `${ev.id}:ok`, kind: ev.type, outcome: "processado", reason: r.summary });
      return { status: 200, body: { received: true, outcome: r.summary } };
    } catch (e) {
      log.error("event_failed", ev.id, msg(e));
      return { status: 500, body: { error: "Falha ao processar." } }; // o provedor reenvia; tratar de novo é seguro (idempotente)
    }
  }
  // Cartão cadastrado: vale mesmo que a pessoa feche a página do provedor sem voltar ao app.
  if (ev.kind === "card_setup") {
    try {
      const r = await saveCardFromProvider({ adapter, store, ref: ev.ref, log });
      await store.logEvent({ provider: adapter.id, event_id: `${ev.id}:ok`, kind: ev.type, outcome: "processado", reason: r.already ? "cartao_ja_salvo" : "cartao_salvo" });
      return { status: 200, body: { received: true, outcome: "card_saved" } };
    } catch (e) {
      log.error("card_event_failed", ev.id, msg(e));
      if (!(e instanceof ChargeStateError)) return { status: 500, body: { error: "Falha ao processar." } };
      await store.logEvent({ provider: adapter.id, event_id: `${ev.id}:rej`, kind: ev.type, outcome: "rejeitado", reason: msg(e) }).catch(() => {});
      return { status: 200, body: { received: true, rejected: true } };
    }
  }
  try {
    const r = await settleRef({ store, adapter, ref: ev.ref, hint: ev.kind === "failed" ? "failed" : null, log });
    await store.logEvent({ provider: adapter.id, event_id: `${ev.id}:ok`, kind: ev.type, charge_id: r.charge, outcome: "processado", reason: r.outcome });
    return { status: 200, body: { received: true, outcome: r.outcome } };
  } catch (e) {
    if (e instanceof DivergenceError) {
      log.error("event_rejected", ev.id, msg(e));
      await store.logEvent({ provider: adapter.id, event_id: `${ev.id}:rej`, kind: ev.type, outcome: "rejeitado", reason: msg(e) }).catch(() => {});
      return { status: 200, body: { received: true, rejected: true } };
    }
    log.error("event_failed", ev.id, msg(e));
    return { status: 500, body: { error: "Falha ao processar." } };
  }
}

// ---------- reembolso de créditos em 7 dias ----------
const REFUND_OK = /prazo de 7 dias|Esta compra não está ativa|Todos os dias desta compra|primeiro pagamento do plano|já foi usado por esta casa|já foram usados|já foi reembolsada|não pode ser reembolsada|Nada a reembolsar|Pacote não encontrado|Pagamento sem referência|Há mais pessoas na equipe do que vagas|reembolso desta vaga/;
const refundError = (e) => (REFUND_OK.test(msg(e)) ? new ChargeStateError(msg(e), "refund_denied") : e);

/** Pede o estorno ao provedor (mesma chave sempre) e conclui no banco. Sem resposta do provedor: fica pendente e a rotina repete. */
async function runRefund({ registry, store, b, log = console, kind = "credit" }) {
  const adapter = registry.byId(b.provider);
  if (!adapter || typeof adapter.refund !== "function") throw new ChargeStateError("O meio de pagamento está indisponível no momento. Tente de novo mais tarde.", "provider_unavailable");
  let r = null;
  try {
    r = await adapter.refund({ ref: b.ref, amountCents: Number(b.amount_cents), idempotencyKey: `pbrefund:${b.refund_id}`, refundId: b.refund_id, kind });
  } catch (e) {
    log.error("refund_failed_call", b.refund_id, msg(e));
  }
  if (!r) return { status: "pending", amount_cents: Number(b.amount_cents) };
  // Aceito pelo provedor mas o dinheiro ainda não saiu: NÃO lança no livro nem encerra o reembolso. O aviso do Stripe ou a rotina conclui depois.
  if (r.outcome === "pending") {
    if (r.code === "charge_already_refunded") {
      if (isMode(adapter.mode)) await store.divergence?.({ source: "platform-billing", mode: adapter.mode, object: `pbrefund:${b.refund_id}`, kind: "estorno_proprio_ja_reembolsado", expected: Number(b.amount_cents), ledger: 0, detail: { kind } }).catch((e) => log.error("divergence_failed", msg(e)));
    }
    return { status: "pending", amount_cents: Number(b.amount_cents) };
  }
  if (r.outcome === "failed") {
    await (kind === "plan" ? store.planRefundFail : kind === "promo" ? store.promoRefundFail : kind === "seat" ? store.seatRefundFail : store.refundFail)(b.refund_id, r.code ?? "recusado");
    throw new ChargeStateError(`Não foi possível concluir o reembolso agora. ${kind === "plan" ? "Sua assinatura foi mantida." : kind === "promo" ? "Os seus dias foram mantidos." : kind === "seat" ? "Sua vaga foi mantida." : "Seus créditos foram mantidos."} Tente de novo em instantes ou fale com o suporte.`, "refund_failed");
  }
  await (kind === "plan" ? store.planRefundDone : kind === "promo" ? store.promoRefundDone : kind === "seat" ? store.seatRefundDone : store.refundDone)(b.refund_id, r.ref ?? null);
  return { status: "done", amount_cents: Number(b.amount_cents) };
}

/** A casa pede o reembolso de um pacote pago há até 7 dias: devolve o valor proporcional às respostas não usadas. */
export async function creditRefund({ registry, store, userId, chargeId, log = console }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa pede reembolso.", "forbidden");
  let b;
  try {
    b = await store.refundBegin(houseId, chargeId, userId);
  } catch (e) {
    throw refundError(e);
  }
  return runRefund({ registry, store, b, log });
}

/** A casa pede o reembolso integral do primeiro pagamento do plano (até 7 dias): cancela a assinatura. */
export async function planRefund({ registry, store, userId, chargeId, log = console }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa pede reembolso.", "forbidden");
  let b;
  try {
    b = await store.planRefundBegin(houseId, chargeId, userId);
  } catch (e) {
    throw refundError(e);
  }
  return runRefund({ registry, store, b, log, kind: "plan" });
}

/** A casa pede o reembolso de um destaque ou impulsionamento pago há até 7 dias: devolve os dias que ainda não começaram. */
export async function promoRefund({ registry, store, userId, chargeId, log = console }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa pede reembolso.", "forbidden");
  let b;
  try {
    b = await store.promoRefundBegin(houseId, chargeId, userId);
  } catch (e) {
    throw refundError(e);
  }
  return runRefund({ registry, store, b, log, kind: "promo" });
}

/** A casa pede o reembolso integral da PRIMEIRA contratação de uma vaga extra (até 7 dias): a vaga é retirada quando o estorno é aprovado. */
export async function seatRefund({ registry, store, userId, chargeId, log = console }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa pede reembolso.", "forbidden");
  let b;
  try {
    b = await store.seatRefundBegin(houseId, chargeId, userId);
  } catch (e) {
    throw refundError(e);
  }
  return runRefund({ registry, store, b, log, kind: "seat" });
}

/** Rotina: refaz reembolsos (de créditos, de plano, de vaga extra e de destaque/impulsionamento) que ficaram sem resposta do provedor. */
export async function settleRefunds({ registry, store, log = console }) {
  const out = { pending: 0, done: 0, errors: [] };
  const jobs = [
    ...(((await store.refundsPending()) ?? []).map((p) => [p, "credit"])),
    ...(((await store.planRefundsPending()) ?? []).map((p) => [p, "plan"])),
    ...(((await store.promoRefundsPending?.()) ?? []).map((p) => [p, "promo"])),
    ...(((await store.seatRefundsPending?.()) ?? []).map((p) => [p, "seat"])),
  ];
  for (const [p, kind] of jobs) {
    out.pending++;
    try {
      const r = await runRefund({ registry, store, b: { refund_id: p.refund_id, provider: p.provider, ref: p.ref, amount_cents: p.amount_cents }, log, kind });
      if (r.status === "done") out.done++;
    } catch (e) {
      out.errors.push(`reembolso ${p.refund_id}: ${msg(e)}`);
    }
  }
  return out;
}

// ---------- reativação da casa cancelada por reembolso (a casa paga e volta sozinha) ----------
const REACTIVATE_OK = /não está cancelada|não tem mensalidade|Plano inválido|fatura vencida|Informe o CPF ou CNPJ/;
/** Emite (ou reaproveita) a fatura de reativação do plano atual e abre o pagamento. Ao pagar, o banco reativa a casa. */
export async function reactivate({ registry, store, userId, plan = null, method = null, email, appUrl, log = console }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa pode reativar.", "forbidden");
  let chargeId;
  try {
    chargeId = await store.reactivationIssue(houseId, plan);
  } catch (e) {
    throw REACTIVATE_OK.test(msg(e)) ? new ChargeStateError(msg(e), "reactivation_denied") : e;
  }
  if (typeof chargeId !== "string") throw new ChargeStateError("Não foi possível preparar a reativação agora. Tente de novo.", "reactivation_denied");
  return openPayment({ registry, store, chargeId, userId, method, email, appUrl, log });
}

// ---------- contratação de plano dentro do app (primeira assinatura e upgrade) ----------
// Só as recusas conhecidas do banco viram mensagem para a casa; qualquer outro erro segue como erro interno (não vaza detalhe).
const PLAN_CHANGE_OK = /^(A cobrança da plataforma ainda não está ativa|A casa não tem assinatura ativa|A casa já tem assinatura ativa|A assinatura está cancelada|Há uma fatura em atraso|Há um pagamento em processamento|Há um reembolso do plano|Escolha um plano|A fatura da próxima renovação|A fatura de vagas da próxima renovação|Há uma redução de vagas agendada|A casa já está no limite|Este plano não tem vaga adicional|Informe o CPF ou CNPJ|Nos 7 dias do primeiro pagamento|A renovação está muito próxima|Este plano não tem mensalidade)/;
// Quem está no Grátis assina qualquer plano pago (Essencial = base); quem já assina só sobe para Profissional ou Premium.
const SUBSCRIBE_PLANS = ["base", "intermediario", "maximo", "plus"];
const UPGRADE_PLANS = ["intermediario", "maximo", "plus"];
async function planChange({ registry, store, userId, plan, method, email, appUrl, log, issue, allowed }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa contrata plano.", "forbidden");
  if (!allowed.includes(plan)) throw new ChargeStateError("Escolha um plano com mensalidade.", "plan_change_denied");
  let chargeId;
  try {
    chargeId = await issue(houseId, plan);
  } catch (e) {
    throw PLAN_CHANGE_OK.test(msg(e)) ? new ChargeStateError(msg(e), "plan_change_denied") : e;
  }
  if (typeof chargeId !== "string") throw new ChargeStateError("Não foi possível preparar a troca de plano agora. Tente de novo.", "plan_change_denied");
  return openPayment({ registry, store, chargeId, userId, method, email, appUrl, log });
}
/** Casa sem assinatura ativa assina um plano: paga a mensalidade cheia; ao confirmar, o plano muda e o vencimento passa a ser o dia do pagamento. */
export function subscribe({ store, ...rest }) {
  return planChange({ store, ...rest, allowed: SUBSCRIBE_PLANS, issue: (h, p) => store.subscribeIssue(h, p) });
}
/** Casa assinante sobe de plano: paga só a diferença proporcional aos dias que faltam no ciclo; ao confirmar, o plano sobe na hora. */
export function upgrade({ store, ...rest }) {
  return planChange({ store, ...rest, allowed: UPGRADE_PLANS, issue: (h, p) => store.upgradeIssue(h, p) });
}

/** Casa assinante contrata uma vaga extra de equipe: paga só os dias que faltam do ciclo; a vaga é liberada pelo banco quando o pagamento é confirmado. */
export async function seat({ registry, store, userId, method, email, appUrl, log }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa contrata vaga de equipe.", "forbidden");
  let chargeId;
  try {
    chargeId = await store.seatIssue(houseId);
  } catch (e) {
    throw PLAN_CHANGE_OK.test(msg(e)) ? new ChargeStateError(msg(e), "plan_change_denied") : e;
  }
  if (typeof chargeId !== "string") throw new ChargeStateError("Não foi possível preparar a vaga agora. Tente de novo.", "plan_change_denied");
  return openPayment({ registry, store, chargeId, userId, method, email, appUrl, log });
}

// ---------- cartão salvo da casa ----------
const CARD_ERRORS = [
  [/Cadastre um cartão/, "Cadastre um cartão antes de ligar a cobrança automática."],
  [/não confere|desconhecido|outra casa/, "Não foi possível confirmar o cartão. Tente cadastrar de novo."],
];
const cardError = (e) => {
  for (const [re, text] of CARD_ERRORS) if (re.test(msg(e))) return new ChargeStateError(text, "card_state");
  return e;
};

async function cardContext({ registry, store, userId }) {
  const houseId = await store.houseOfOwner(userId);
  if (!houseId) throw new ChargeStateError("Somente a casa cadastra cartão.", "forbidden");
  const cfg = await store.config();
  const adapter = cfg?.provider?.plan ? registry.byId(cfg.provider.plan) : null;
  if (!adapter || typeof adapter.createCardSetup !== "function") throw new ChargeStateError("O meio de pagamento está indisponível no momento. Tente de novo mais tarde.", "provider_unavailable");
  return { houseId, adapter };
}

const AUTH_TEXT = "Marque a autorização de cobrança automática para continuar.";
/** A casa precisa ter marcado a autorização (caixa desmarcada, com plano, valor e periodicidade) nos últimos 60 minutos. */
async function requireAuthorization(store, houseId) {
  if ((await store.cardAuthOk(houseId)) !== true) throw new ChargeStateError(AUTH_TEXT, "authorization_required");
}

/** Passo 1: abre a página segura do provedor para a casa cadastrar o cartão (nada é cobrado). */
export async function cardSetup({ registry, store, userId, email, appUrl, nowMs = Date.now() }) {
  if ((await store.autoEnabled()) !== true) throw new ChargeStateError("A cobrança automática no cartão não está disponível.", "disabled");
  const { houseId, adapter } = await cardContext({ registry, store, userId });
  await requireAuthorization(store, houseId);
  const current = await store.cardGet(houseId);
  let customer = current?.customer ?? null;
  if (!customer) customer = await adapter.ensureCustomer({ houseId, email, idempotencyKey: `pbcus:${houseId}` });
  try {
    customer = await store.cardCustomer(houseId, adapter.id, customer); // o banco guarda o primeiro e devolve sempre o mesmo
  } catch (e) {
    throw cardError(e);
  }
  const s = await adapter.createCardSetup({ customer, houseId, appUrl, expiresAtSec: checkoutExpiry(nowMs) });
  await store.cardSetupOpen(houseId, adapter.id, s.ref);
  return { url: s.url };
}

/** Passo 2: a casa voltou da página do provedor; confere lá (não confia no endereço de retorno) e guarda o cartão. */
export async function cardSync({ registry, store, userId, sessionRef, log = console }) {
  const { houseId, adapter } = await cardContext({ registry, store, userId });
  await saveCardFromProvider({ adapter, store, ref: sessionRef, onlyHouse: houseId, log });
  return { ok: true };
}

/**
 * Lê o cadastro no provedor e guarda o cartão. Serve à volta da página e ao aviso assinado: o que chegar primeiro grava, o segundo não faz nada.
 * A casa vem do provedor e o banco só aceita se a própria plataforma abriu aquele cadastro para ela.
 */
async function saveCardFromProvider({ adapter, store, ref, onlyHouse = null, log }) {
  const s = await adapter.getCardSetup({ ref });
  if (!s.complete || !s.method || !s.customer) throw new ChargeStateError("O cadastro do cartão não foi concluído.", "card_state");
  if (!s.houseId || (onlyHouse && s.houseId !== onlyHouse)) throw new ChargeStateError("Este cadastro não é da sua casa.", "forbidden");
  const houseId = s.houseId;
  let saved;
  try {
    saved = await store.cardSave(houseId, adapter.id, ref, s.customer, s.method);
  } catch (e) {
    throw cardError(e);
  }
  await rememberPayerKey({ store, houseId, fingerprint: s.method.fingerprint, log });
  if (saved?.previous_method && saved.previous_method !== s.method.id) await adapter.detachCard({ method: saved.previous_method }).catch((e) => log.error("detach_failed", msg(e)));
  return { already: saved?.already === true };
}

export async function cardSetAuto({ registry, store, userId, enabled }) {
  const { houseId } = await cardContext({ registry, store, userId });
  if (enabled === true) await requireAuthorization(store, houseId); // desligar nunca exige autorização
  try {
    return { auto_enabled: await store.cardSetAuto(houseId, enabled === true) };
  } catch (e) {
    throw cardError(e);
  }
}

export async function cardRemove({ registry, store, userId, log = console }) {
  const { houseId, adapter } = await cardContext({ registry, store, userId });
  const method = await store.cardRemove(houseId); // o banco limpa primeiro: mesmo que o provedor falhe, nada mais é cobrado
  if (method) await adapter.detachCard({ method }).catch((e) => log.error("detach_failed", msg(e)));
  return { ok: true };
}

// ---------- cobrança automática (cartão salvo) ----------
/** Uma tentativa por fatura por dia, no máximo 3. Falha de rede deixa a tentativa aberta e repete com a MESMA chave (nunca cobra duas vezes). */
export async function autoCharge({ registry, store, nowMs = Date.now(), limit = 50, log = console }) {
  const out = { due: 0, approved: 0, declined: 0, pending: 0, errors: [] };
  const nowIso = new Date(nowMs).toISOString();
  const list = (await store.autoDue(nowIso)) ?? [];
  for (const d of list.slice(0, limit)) {
    out.due++;
    const adapter = registry.byId(d.provider);
    if (!adapter || typeof adapter.chargeSaved !== "function") continue;
    try {
      // Retomada = a tentativa já existia "iniciada" (uma rodada anterior pode ter cobrado e caído antes de registrar). Só nesse caso a busca é obrigatória.
      // (Se a função do banco ainda não existe — função publicada antes da migration 0235 — assume retomada: o caminho conservador.)
      const resumed = typeof store.autoIsResume === "function" ? (await store.autoIsResume(d.charge_id, d.attempt).then((v) => v === true, () => true)) : true;
      if ((await store.autoBegin(d.charge_id, d.attempt, nowIso)) !== true) continue;
      const charge = await store.chargeById(d.charge_id);
      if (!charge || Number(charge.amount_cents) !== Number(d.amount_cents)) throw new Error("valor_divergente");
      // Repetição segura: se esta tentativa já gerou cobrança no provedor (timeout/queda depois de cobrar), usa o resultado dela e NÃO cobra de novo.
      // A chave de idempotência do provedor expira; a busca por fatura+tentativa não. Falha na busca = sem evidência = não cobra nesta rodada.
      const prior = resumed && typeof adapter.findAutoCharge === "function" ? await adapter.findAutoCharge({ chargeId: charge.id, attempt: d.attempt }) : null;
      const r = prior ?? await adapter.chargeSaved({ charge, customer: d.customer_ref, method: d.method_ref, attempt: d.attempt, idempotencyKey: `pbauto:${charge.id}:${d.attempt}` });
      if (!r) { out.errors.push(`fatura ${d.charge_id}: sem resposta do provedor`); continue; }
      if ((r.outcome === "aprovada" || r.outcome === "processando") && r.ref) {
        try {
          await store.attach(charge.id, adapter.id, r.ref, "card_recurring", null);
          await settleRef({ store, adapter, ref: r.ref, log });
        } catch (e) {
          // O dinheiro foi cobrado, mas a fatura não pôde ser baixada.
          log.error("auto_settle_failed", charge.id, msg(e));
          // Falha passageira (fatura ainda aberta): NÃO decide a tentativa. Ela continua "iniciada"; a próxima rodada acha a cobrança no provedor
          // (findAutoCharge), liga à fatura e baixa — sem cobrar de novo e sem deixar a fatura aberta com o dinheiro já recebido.
          const now = await store.chargeById(charge.id).catch(() => null);
          if (now && (now.status === "aberta" || now.status === "vencida")) { out.errors.push(`fatura ${d.charge_id}: baixa adiada (${msg(e)})`); continue; }
          // Fatura já paga/cancelada por outro meio no meio da tentativa: pagamento em dobro, vai para investigação.
          await store.logEvent({ provider: adapter.id, event_id: `auto:${r.ref}:dup`, kind: "pagamento_duplicado", charge_id: charge.id, outcome: "rejeitado", reason: msg(e) }).catch(() => {});
          out.errors.push(`fatura ${d.charge_id}: cobrança sem baixa (${msg(e)})`);
        }
      }
      await store.autoResult(charge.id, d.attempt, r.outcome, r.ref ?? null, r.code ?? null);
      if (r.outcome === "aprovada") out.approved++;
      else if (r.outcome === "processando") out.pending++;
      else out.declined++;
    } catch (e) {
      out.errors.push(`fatura ${d.charge_id}: ${msg(e)}`);
    }
  }
  return out;
}

// ---------- estornos e contestações (inclusive feitos direto no painel do Stripe) ----------
const OWN_DONE = { credit: "refundDone", plan: "planRefundDone", promo: "promoRefundDone", seat: "seatRefundDone" };
const OWN_FAIL = { credit: "refundFail", plan: "planRefundFail", promo: "promoRefundFail", seat: "seatRefundFail" };

/** Acha a fatura de um pagamento (pi_) tentando o pagamento e, depois, a sessão (cs_) em que o guardamos. */
async function chargeOfPayment({ store, adapter, pi }) {
  if (!pi) return null;
  const direct = await store.chargeIdByRef(adapter.id, pi);
  if (direct) return direct;
  const cs = await adapter.sessionOfPaymentIntent?.(pi);
  return cs ? (await store.chargeIdByRef(adapter.id, cs)) ?? null : null;
}

/**
 * Tarifa que o Stripe cobra para devolver (ex.: Pix). A plataforma arca, então entra no livro como custo, uma vez por estorno.
 * Nunca atrapalha o estorno: se falhar, a conciliação diária (janela de 3 dias) passa de novo pelo mesmo estorno.
 */
async function recordRefundFee({ store, adapter, refund, mode, chargeId, log }) {
  if (typeof adapter.refundFee !== "function" || typeof store.refundFee !== "function") return;
  try {
    const f = await adapter.refundFee(refund);
    if (!f || !(f.feeCents > 0)) return;
    const pi = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id ?? null;
    const id = chargeId ?? (await chargeOfPayment({ store, adapter, pi }));
    if (id) await store.refundFee({ chargeId: id, mode, objectId: refund.id, balanceTx: f.balanceTx, feeCents: f.feeCents });
  } catch (e) {
    log.error("refund_fee_failed", refund.id, msg(e));
  }
}

/** Trata UM estorno já relido no Stripe. Idempotente: pode ser chamado por aviso, repetição ou conciliação, em qualquer ordem. */
export async function applyRefundObject({ store, adapter, refund, event = null, log = console }) {
  const keyMode = adapter.mode ?? null;
  // O objeto Refund não traz `livemode`: a prova vem da chave + da cobrança relida (+ do aviso, quando houver). Nunca se presume "test".
  const chargeRef = typeof refund?.charge === "string" ? refund.charge : refund?.charge?.id ?? null;
  const chargeLive = chargeRef && typeof adapter.chargeLivemode === "function" ? await adapter.chargeLivemode(chargeRef) : refund?.livemode;
  const mode = modeProof(keyMode, { livemode: chargeLive }, ...(event ? [event] : []));
  const plan = mode ? planRefundObject(refund, mode) : { action: "divergence", kind: "modo_incompativel" };
  const dv = (kind, extra = {}) => store.divergence({ source: "platform-billing", mode: mode ?? keyMode, object: refund.id, kind, expected: Number(refund.amount ?? 0), ledger: extra.ledger ?? null, detail: { status: refund.status, ...extra.detail, ...(mode ? {} : { event_livemode: event?.livemode ?? null, charge_livemode: chargeLive ?? null }) } });
  if (plan.action === "skip" || plan.action === "wait") return plan.action;
  if (plan.action === "divergence") { if (isMode(keyMode)) await dv(plan.kind); return "divergence"; }
  if (plan.action === "own_done") {
    await store[OWN_DONE[plan.kind]](plan.refundId, refund.id);
    await recordRefundFee({ store, adapter, refund, mode, chargeId: null, log });
    return "own_done";
  }
  if (plan.action === "own_failed") {
    await store[OWN_FAIL[plan.kind]](plan.refundId, plan.code);
    // Se o reembolso já tinha sido concluído e o Stripe diz que falhou depois, o livro NÃO é reescrito: fica registrado para decisão.
    await dv("estorno_proprio_falhou", { detail: { pb_refund_id: plan.refundId, code: plan.code } });
    return "own_failed";
  }
  // estorno concluído por fora (painel): dinheiro que de fato saiu
  const pi = typeof refund.payment_intent === "string" ? refund.payment_intent : refund.payment_intent?.id ?? null;
  const chargeId = await chargeOfPayment({ store, adapter, pi });
  if (!chargeId) { await dv("estorno_sem_fatura", { detail: { payment_intent: pi } }); return "sem_fatura"; }
  const bt = typeof refund.balance_transaction === "string" ? refund.balance_transaction : refund.balance_transaction?.id ?? null;
  const inserted = await store.ledgerExternal({ chargeId, mode, objectId: refund.id, balanceTx: bt, amountCents: Number(refund.amount) });
  await recordRefundFee({ store, adapter, refund, mode, chargeId, log });
  if (inserted) await dv("estorno_externo", { detail: { charge_id: chargeId } });
  return inserted ? "external_done" : "external_already";
}

/** Contestação: só estado. Valores e movimentos (retirada/devolução de fundos) não viram lançamento sem decisão do dono: ficam em divergências. */
export async function applyDisputeObject({ store, adapter, dispute, event = null }) {
  const keyMode = adapter.mode ?? null;
  const mode = modeProof(keyMode, dispute, ...(event ? [event] : []));
  if (!mode) {
    if (isMode(keyMode) && dispute?.id) await store.divergence({ source: "platform-billing", mode: keyMode, object: dispute.id, kind: "modo_incompativel", expected: null, ledger: null, detail: { dispute_livemode: dispute?.livemode ?? null, event_livemode: event?.livemode ?? null } });
    return "divergence";
  }
  const pi = typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id ?? null;
  const chargeId = await chargeOfPayment({ store, adapter, pi }).catch(() => null);
  await store.divergence({ source: "platform-billing", mode, object: dispute.id, kind: `disputa_${String(dispute.status ?? "desconhecida").slice(0, 40)}`, expected: Number(dispute.amount ?? 0), ledger: null,
    detail: { reason: dispute.reason ?? null, status: dispute.status ?? null, charge_id: chargeId, balance_transactions: (dispute.balance_transactions ?? []).map((t) => ({ id: t.id, net: t.net, type: t.type })).slice(0, 5) } });
  return "dispute_recorded";
}

/** O aviso só diz ONDE olhar: relê o objeto no Stripe e aplica o estado atual (ordem e repetição não importam). */
export async function reconcileProviderObjects({ store, adapter, kind, type, ref, event = null, log = console }) {
  const counts = {};
  const bump = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
  if (kind === "dispute") {
    bump(await applyDisputeObject({ store, adapter, dispute: await adapter.getDispute(ref), event }));
  } else {
    const refunds = type === "charge.refunded" ? await adapter.refundsOfCharge(ref) : [await adapter.getRefund(ref)];
    for (const r of refunds) bump(await applyRefundObject({ store, adapter, refund: r, event, log }));
  }
  return { summary: Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(",") || "nada" };
}

/** Conciliação independente de aviso: lê no Stripe os estornos e contestações recentes e aplica o mesmo tratamento do aviso. */
export async function reconcileRecent({ registry, store, nowMs = Date.now(), windowDays = 3, log = console }) {
  const out = { refunds: 0, disputes: 0, incomplete: false, errors: [] };
  for (const adapter of registry.all?.() ?? []) {
    if (typeof adapter.listSince !== "function") continue;
    const since = nowMs / 1000 - windowDays * 86400;
    try {
      const rs = await adapter.listSince("refunds", since);
      const ds = await adapter.listSince("disputes", since);
      if (!rs.complete || !ds.complete) out.incomplete = true;
      for (const r of rs.items) { try { await applyRefundObject({ store, adapter, refund: r, log }); out.refunds++; } catch (e) { out.errors.push(`estorno ${r.id}: ${msg(e)}`); } }
      for (const d of ds.items) { try { await applyDisputeObject({ store, adapter, dispute: d }); out.disputes++; } catch (e) { out.errors.push(`disputa ${d.id}: ${msg(e)}`); } }
    } catch (e) {
      out.errors.push(`${adapter.id}: ${msg(e)}`);
    }
  }
  return out;
}

// ---------- rotina diária ----------
/** Emite/avisa/suspende (banco), confere no provedor o que ficou sem resposta e completa a tarifa dos pagamentos já feitos. */
export async function sweep({ registry, store, limit = 50, nowMs = Date.now(), log = console, skipAuto = false }) {
  const out = { tick: null, promo: null, auto: null, refunds: null, reconcile: null, checked: 0, settled: 0, fees: 0, errors: [] };
  try {
    out.tick = await store.tick();
  } catch (e) {
    out.errors.push(`tick: ${msg(e)}`);
  }
  try {
    out.promo = (await store.promoTick?.()) ?? null;
  } catch (e) {
    out.errors.push(`promo: ${msg(e)}`);
  }
  try {
    out.refunds = await settleRefunds({ registry, store, log });
    for (const x of out.refunds.errors) out.errors.push(`refund: ${x}`);
  } catch (e) {
    out.errors.push(`refund: ${msg(e)}`);
  }
  try {
    out.reconcile = await reconcileRecent({ registry, store, nowMs, log });
    for (const x of out.reconcile.errors) out.errors.push(`conciliação: ${x}`);
  } catch (e) {
    out.errors.push(`conciliação: ${msg(e)}`);
  }
  try {
    // Pagamentos em manutenção (interruptor de emergência): não cobra cartões salvos automaticamente; o resto da conferência segue.
    out.auto = skipAuto ? { skipped: "manutencao", due: 0, approved: 0, declined: 0, pending: 0, errors: [] } : await autoCharge({ registry, store, nowMs, log });
    for (const x of out.auto.errors) out.errors.push(`auto: ${x}`);
  } catch (e) {
    out.errors.push(`auto: ${msg(e)}`);
  }
  try {
    for (const c of await store.openWithRef(limit)) {
      const adapter = registry.byId(c.provider);
      if (!adapter) continue;
      out.checked++;
      try {
        const r = await settleRef({ store, adapter, ref: c.provider_ref, log });
        if (r.outcome !== "open") out.settled++;
      } catch (e) {
        out.errors.push(`fatura ${c.id}: ${msg(e)}`);
      }
    }
    for (const c of await store.paidWithoutFee(limit)) {
      const adapter = registry.byId(c.provider);
      if (!adapter || !c.paid_ref) continue;
      try {
        const s = await adapter.getCheckout({ ref: c.paid_ref });
        if (s.paid && s.feeCents != null && (await store.recordFee(adapter.id, c.paid_ref, s.feeCents))) out.fees++;
      } catch (e) {
        out.errors.push(`tarifa ${c.id}: ${msg(e)}`);
      }
    }
  } catch (e) {
    out.errors.push(`varredura: ${msg(e)}`);
  }
  return out;
}

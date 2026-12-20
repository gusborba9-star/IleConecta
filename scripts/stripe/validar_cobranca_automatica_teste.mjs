// Validação ISOLADA da cobrança automática contra a API REAL do Stripe em modo TESTE (nunca produção, nunca o Supabase hospedado).
// Prova o que a simulação local não prova: cobrança real do cartão salvo, queda DEPOIS de cobrar, retomada com a chave de idempotência "expirada",
// busca do PaymentIntent por metadata (findAutoCharge), ausência de segundo PaymentIntent e baixa da fatura.
// Uso (máquina do proprietário ou o workflow manual `stripe-teste-idempotencia`):  STRIPE_TEST_SECRET=sk_test_... node scripts/stripe/validar_cobranca_automatica_teste.mjs
//        Autoteste sem rede/segredo (valida a própria lógica do script):          node scripts/stripe/validar_cobranca_automatica_teste.mjs --selftest
// Trava: recusa qualquer chave que não comece com sk_test_ e qualquer resposta com livemode=true. O segredo nunca é impresso.
import { autoCharge } from "../../supabase/functions/platform-billing/core.js";
import { createRegistry } from "../../supabase/functions/platform-billing/provider.js";
import { createStripeAdapter } from "../../supabase/functions/platform-billing/stripeAdapter.js";
import { formBody } from "../../supabase/functions/platform-billing/logic.js";

const SELF = process.argv.includes("--selftest");
const secret = SELF ? "sk_test_selftest" : (process.env.STRIPE_TEST_SECRET ?? "");
if (!/^sk_test_[A-Za-z0-9_]+$/.test(secret)) { console.error("Recusado: informe STRIPE_TEST_SECRET com uma chave de TESTE (sk_test_...). Chave de produção nunca é aceita."); process.exit(2); }

let bad = 0, total = 0;
const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 200) : ""}`); if (!c) bad++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, SELF ? 0 : ms));
const silent = { error() {}, log() {} };
const runId = Date.now().toString(36);

// ---- cliente HTTP do Stripe (real, ou simulado no autoteste) ----
const stripeFetch = SELF ? makeFakeStripe() : fetch;
async function api(path, form, method) {
  const r = await stripeFetch(`https://api.stripe.com${path}`, { method: method ?? (form ? "POST" : "GET"), headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/x-www-form-urlencoded", "Stripe-Version": "2025-04-30.basil" }, body: form ? formBody(form) : undefined });
  const data = await r.json().catch(() => ({}));
  if (data?.livemode === true) { console.error("ABORTADO: o Stripe respondeu livemode=true. Nada mais será feito."); process.exit(3); }
  if (!r.ok) throw new Error(`${path} ${r.status} ${data?.error?.code ?? ""}`);
  return data;
}

// ---- mundo mínimo (banco simulado só para a fatura; o Stripe é REAL) ----
function world(chargeId) {
  const w = { charge: { id: chargeId, house_id: "22222222-2222-2222-2222-222222222222", kind: "plan", amount_cents: "1799", description: "Teste de idempotência", status: "aberta", provider: null, provider_ref: null }, attempts: [], paid: 0, results: [], crashAfterCharge: false };
  const store = {
    autoDue: async () => { if (w.charge.status !== "aberta") return []; const a = w.attempts.at(-1); if (a && a.outcome !== "iniciada") return []; return [{ charge_id: chargeId, house_id: w.charge.house_id, attempt: a ? a.attempt : 1, amount_cents: "1799", due_date: "2026-12-01", provider: "stripe", customer_ref: w.customer, method_ref: w.method, last4: "4242" }]; },
    autoIsResume: async (id, n) => w.attempts.some((t) => t.attempt === n && t.outcome === "iniciada"),
    autoBegin: async (id, n) => { const a = w.attempts.find((t) => t.attempt === n); if (a) return a.outcome === "iniciada"; w.attempts.push({ attempt: n, outcome: "iniciada" }); return true; },
    autoResult: async (id, n, outcome, ref) => { const a = w.attempts.find((t) => t.attempt === n); if (a.outcome !== "iniciada") return; a.outcome = outcome; a.ref = ref; w.results.push(outcome); },
    chargeById: async () => w.charge, expected: async () => 1799, payable: async () => 1799,
    attach: async (id, prov, ref) => { if (w.crashAfterCharge) { w.crashAfterCharge = false; throw new Error("queda simulada depois de cobrar"); } w.charge.provider = prov; w.charge.provider_ref = ref; },
    chargeIdByRef: async (p, ref) => (ref === w.charge.provider_ref ? chargeId : null),
    confirm: async () => { if (w.charge.status === "paga") return { duplicate: true }; w.charge.status = "paga"; w.paid++; return { duplicate: false }; },
    progress: async () => {}, logEvent: async () => {},
  };
  return { w, store };
}
const countPIs = async (chargeId, attempt) => (await api(`/v1/payment_intents/search?query=${encodeURIComponent(`metadata['charge_id']:'${chargeId}' AND metadata['attempt']:'${attempt}'`)}&limit=10`)).data.length;
async function waitIndexed(chargeId, attempt, want) { for (let i = 0; i < 18; i++) { if ((await countPIs(chargeId, attempt)) >= want) return true; await sleep(5000); } return false; }
const uuid = () => crypto.randomUUID();

async function novoCliente(pm) {
  const c = await api("/v1/customers", { name: `TESTE idempotencia ${runId}`, metadata: { teste: "idempotencia_0235", run: runId } });
  await api(`/v1/payment_methods/${pm}/attach`, { customer: c.id });
  return { customer: c.id, method: (await api(`/v1/customers/${c.id}`)).invoice_settings?.default_payment_method ?? null, pm };
}
async function attachedPm(customer, token) { const p = await api(`/v1/payment_methods/${token}/attach`, { customer }); return p.id; }

// "expira" a chave de idempotência: o provedor recebe uma chave nova a cada chamada, exatamente o que acontece depois de ~24 h
function expiringKeys(real) { let n = 0; return { ...real, id: "stripe", chargeSaved: (a) => real.chargeSaved({ ...a, idempotencyKey: `${a.idempotencyKey}:expirada${++n}` }) }; }

async function cenario(nome, token, fn) {
  console.log(`\n== ${nome}`);
  const cust = await api("/v1/customers", { name: `TESTE idempotencia ${runId}`, metadata: { teste: "idempotencia_0235", run: runId } });
  const pmId = await attachedPm(cust.id, token);
  const chargeId = uuid();
  const { w, store } = world(chargeId); w.customer = cust.id; w.method = pmId;
  await fn({ w, store, chargeId });
}

const real = createStripeAdapter({ secret, webhookSecret: "whsec_nao_usado", fetchImpl: (u, o) => stripeFetch(u, o), log: silent });
const run = (adapter, store) => autoCharge({ registry: createRegistry([adapter]), store, log: silent });

// A) cobrança normal + repetição
await cenario("A) cartão aprovado: cobra uma vez, baixa a fatura, repetir não cobra", "pm_card_visa", async ({ w, store, chargeId }) => {
  await run(real, store); await run(real, store);
  ok("A1 fatura baixada uma vez", w.paid === 1 && w.charge.status === "paga");
  ok("A2 resultado registrado uma vez (aprovada)", w.results.length === 1 && w.results[0] === "aprovada", w.results.join());
  ok("A3 no Stripe existe 1 PaymentIntent para fatura+tentativa", await waitIndexed(chargeId, 1, 1) && (await countPIs(chargeId, 1)) === 1);
});

// B) queda DEPOIS de cobrar + chave expirada na retomada
await cenario("B) queda depois de cobrar + chave de idempotência expirada: a retomada acha o PaymentIntent e NÃO cobra de novo", "pm_card_visa", async ({ w, store, chargeId }) => {
  w.crashAfterCharge = true;
  const r1 = await run(expiringKeys(real), store);
  ok("B1 1ª rodada cobrou e caiu antes de baixar (erro registrado, fatura aberta, tentativa 'iniciada')", r1.errors.length > 0 && w.charge.status === "aberta" && w.attempts[0].outcome === "iniciada");
  ok("B2 o Stripe já tem 1 PaymentIntent (aguarda a busca indexar)", await waitIndexed(chargeId, 1, 1));
  await run(expiringKeys(real), store); await run(expiringKeys(real), store);   // retomada: toda chamada de cobrança teria chave nova
  ok("B3 a retomada baixou a fatura exatamente uma vez", w.paid === 1 && w.charge.status === "paga");
  await sleep(8000);
  ok("B4 NENHUM segundo PaymentIntent foi criado no Stripe (duplicidade evitada)", (await countPIs(chargeId, 1)) === 1, `PIs=${await countPIs(chargeId, 1)}`);
  ok("B5 resultado registrado uma vez", w.results.length === 1 && w.results[0] === "aprovada");
});

// C) recusado
await cenario("C) cartão recusado: tentativa decidida, sem baixa, sem nova cobrança no mesmo dia", "pm_card_chargeDeclined", async ({ w, store, chargeId }) => {
  await run(real, store); await run(real, store);
  ok("C1 fatura continua aberta, resultado 'recusada' uma vez", w.charge.status === "aberta" && w.results.length === 1 && w.results[0] === "recusada", w.results.join());
  ok("C2 1 PaymentIntent no Stripe", await waitIndexed(chargeId, 1, 1) && (await countPIs(chargeId, 1)) === 1);
});

// D) exige autenticação (3DS)
await cenario("D) cartão que exige autenticação: 'exige_acao', PaymentIntent cancelado, sem baixa", "pm_card_authenticationRequired", async ({ w, store, chargeId }) => {
  await run(real, store);
  ok("D1 resultado 'exige_acao' e fatura aberta", w.results[0] === "exige_acao" && w.charge.status === "aberta", w.results.join());
  ok("D2 busca da cobrança anterior devolve o PaymentIntent (cancelado => exige_acao)", await waitIndexed(chargeId, 1, 1) && (await real.findAutoCharge({ chargeId, attempt: 1 }))?.outcome === "exige_acao");
});

// E) busca de algo inexistente
{
  console.log("\n== E) busca sem resultado");
  ok("E1 fatura que nunca foi cobrada => null (nada a retomar)", (await real.findAutoCharge({ chargeId: uuid(), attempt: 1 })) === null);
}

console.log(`\n${total - bad}/${total} verificações passaram${SELF ? " (autoteste, sem rede)" : " (Stripe TESTE real)"}`);
process.exit(bad ? 1 : 0);

// ---- Stripe simulado SÓ para o autoteste da lógica do script ----
function makeFakeStripe() {
  const pis = [], customers = new Map(), keys = new Map(); let n = 0;
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
  return async (url, opts = {}) => {
    const u = new URL(String(url)); const p = u.pathname; const m = opts.method ?? "GET";
    const form = Object.fromEntries(new URLSearchParams(opts.body ?? ""));
    const flat = (o) => { const out = {}; for (const [k, v] of Object.entries(o)) { const mm = k.match(/^metadata\[(.+)\]$/); if (mm) (out.metadata ??= {})[mm[1]] = v; else out[k] = v; } return out; };
    if (p === "/v1/customers" && m === "POST") { const id = "cus_" + ++n; customers.set(id, {}); return res(200, { id, livemode: false, invoice_settings: {} }); }
    if (/^\/v1\/customers\/cus_/.test(p)) return res(200, { id: p.split("/").pop(), livemode: false, invoice_settings: {} });
    let t = p.match(/^\/v1\/payment_methods\/(pm_card_\w+)\/attach$/);
    if (t) return res(200, { id: `${t[1]}__${form.customer}`, livemode: false });
    if (p === "/v1/payment_intents" && m === "POST") {
      const idem = opts.headers?.["Idempotency-Key"]; if (idem && keys.has(idem)) return res(200, keys.get(idem));
      const f = flat(form); const tok = String(f.payment_method).split("__")[0]; const id = "pi_" + ++n;
      const base = { id, livemode: false, metadata: f.metadata };
      let out;
      if (tok === "pm_card_visa") out = { ok: true, st: 200, body: { ...base, status: "succeeded" } };
      else if (tok === "pm_card_chargeDeclined") out = { ok: false, st: 402, body: { error: { type: "card_error", code: "card_declined", decline_code: "generic_decline", payment_intent: { id } } } };
      else out = { ok: false, st: 402, body: { error: { type: "card_error", code: "authentication_required", payment_intent: { id } } } };
      pis.push({ ...base, status: out.ok ? "succeeded" : tok === "pm_card_chargeDeclined" ? "requires_payment_method" : "requires_action" });
      if (idem) keys.set(idem, out.body);
      return { ok: out.ok, status: out.st, json: async () => out.body };
    }
    t = p.match(/^\/v1\/payment_intents\/(pi_\d+)$/);
    if (t && m === "GET") { const x = pis.find((q) => q.id === t[1]); return x ? res(200, { ...x, amount: 1799, currency: "brl", latest_charge: null }) : res(404, { error: { code: "resource_missing" } }); }
    t = p.match(/^\/v1\/payment_intents\/(pi_\d+)\/cancel$/);
    if (t) { const x = pis.find((q) => q.id === t[1]); if (x) x.status = "canceled"; return res(200, { id: t[1], livemode: false }); }
    if (p === "/v1/payment_intents/search") {
      const q = u.searchParams.get("query"); const cid = q.match(/charge_id'\]:'([^']+)'/)?.[1]; const at = q.match(/attempt'\]:'(\d+)'/)?.[1];
      return res(200, { object: "search_result", livemode: false, data: pis.filter((x) => x.metadata?.charge_id === cid && x.metadata?.attempt === at) });
    }
    return res(404, { error: { code: "nao_simulado" } });
  };
}

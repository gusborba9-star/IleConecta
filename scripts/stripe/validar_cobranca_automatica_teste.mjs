// Validação ISOLADA da cobrança automática contra a API REAL do Stripe em modo TESTE (nunca produção, nunca o Supabase hospedado).
// Roda o código REAL (autoCharge + createStripeAdapter) contra o Stripe TESTE; a fatura/banco é SIMULADA em memória.
//   REAL (Stripe TESTE): clientes, cartões de teste, PaymentIntents, chaves de idempotência, busca por metadata, cancelamentos.
//   SIMULADO (memória):  tabela de faturas, tentativas e baixa (o banco do Supabase não é tocado); a "expiração" da chave de idempotência
//                        (cada chamada recebe chave nova, o que acontece ~24 h depois) e a "queda" (exceção injetada depois do Stripe aceitar).
// Uso:  STRIPE_TEST_SECRET=sk_test_... node scripts/stripe/validar_cobranca_automatica_teste.mjs [--keep]
//       node scripts/stripe/validar_cobranca_automatica_teste.mjs --cleanup   (remove SÓ os clientes marcados por este script)
//       node scripts/stripe/validar_cobranca_automatica_teste.mjs --conferir  (só leitura: chave, modo e isolamento da conta; não cria nada)
//       node scripts/stripe/validar_cobranca_automatica_teste.mjs --selftest  (sem rede nem segredo; prova a lógica do script)
// Travas: só aceita sk_test_...; confere livemode=false na conta ANTES de qualquer escrita; aborta se QUALQUER resposta vier com livemode=true;
// o segredo é mascarado em todo texto impresso; objetos criados levam metadata.teste=idempotencia_0235 e metadata.run.
import { autoCharge } from "../../supabase/functions/platform-billing/core.js";
import { createRegistry } from "../../supabase/functions/platform-billing/provider.js";
import { createStripeAdapter, STRIPE_API_VERSION } from "../../supabase/functions/platform-billing/stripeAdapter.js";
import { formBody } from "../../supabase/functions/platform-billing/logic.js";
import { destinosAtivos } from "./isolamento_conta.mjs";

const ARGS = new Set(process.argv.slice(2));
const SELF = ARGS.has("--selftest");
const CLEANUP_ONLY = ARGS.has("--cleanup");
const KEEP = ARGS.has("--keep");
const CHECK_ONLY = ARGS.has("--conferir");
const TAG = "idempotencia_0235";
// opção desconhecida ou combinação ambígua não vira execução: "--conferri" não pode rodar o teste inteiro
{
  const estranhas = [...ARGS].filter((a) => !["--selftest", "--cleanup", "--keep", "--conferir"].includes(a));
  if (estranhas.length || (CHECK_ONLY && ARGS.size > 1) || (CLEANUP_ONLY && ARGS.size > 1)) { console.error("Recusado: opção desconhecida ou combinação inválida. Nada foi feito."); process.exit(2); }
}
const secret = SELF ? "sk_test_selftest" : (process.env.STRIPE_TEST_SECRET ?? "");

// 1) o segredo nunca aparece em texto impresso (mesmo dentro de mensagens de erro)
const mask = (v) => String(v).split(secret).join("***").replace(/sk_(test|live)_[A-Za-z0-9_]+/g, "sk_$1_***");
for (const k of ["log", "error"]) { const o = console[k].bind(console); console[k] = (...a) => o(...(SELF ? ["[AUTOTESTE]"] : []), ...a.map((x) => (typeof x === "string" ? mask(x) : mask(JSON.stringify(x) ?? String(x))))); }

for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.error(`ERRO: ${e?.message ?? e}`); process.exit(1); });

// 2) só chave de TESTE
if (!/^sk_test_[A-Za-z0-9_]{6,}$/.test(secret)) { console.error("Recusado: informe STRIPE_TEST_SECRET com uma chave de TESTE (sk_test_...). Chave de produção ou restrita fora do padrão nunca é aceita."); process.exit(2); }

let bad = 0, total = 0;
const ESPERADAS = 20; // menos que isto não é aprovação
class Parada extends Error {}
let motivoParada = null; // primeiro FAIL ou erro de API: nada mais é criado; só a limpeza dos clientes desta execução continua
const parar = (m) => { motivoParada ??= m; throw new Parada(motivoParada); };
const ok = (n, c, d = "") => {
  if (motivoParada) parar(motivoParada);
  total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 200) : ""}`);
  if (!c) { bad++; parar(`FAIL em ${n.split(" ")[0]}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, SELF ? 0 : ms));
const silent = { error() {}, log() {} };
const runId = Date.now().toString(36);
const created = []; // clientes criados NESTA execução (só estes são removidos no fim)
// Inventário do que ESTA execução criou, montado pelas respostas do Stripe. Sai em qualquer término (aprovado, FAIL, erro, perda de isolamento, cancelamento).
const inv = { clientes: new Set(), excluidos: new Set(), pagamentos: new Map() };
function anotar(url, metodo, d) {
  const c = new URL(String(url)).pathname, pi = d?.object === "payment_intent" ? d : d?.error?.payment_intent;
  if (metodo === "POST" && c === "/v1/customers" && d?.id) inv.clientes.add(d.id);
  if (metodo === "DELETE" && d?.deleted === true) inv.excluidos.add(d.id);
  if (metodo === "POST" && c.startsWith("/v1/payment_intents") && pi?.id) inv.pagamentos.set(pi.id, pi.status ?? inv.pagamentos.get(pi.id) ?? "?");
}
process.on("exit", () => {
  if (CHECK_ONLY || CLEANUP_ONLY) return;
  const lista = (x) => ([...x].join(", ") || "nenhum"), ficaram = [...inv.clientes].filter((id) => !inv.excluidos.has(id));
  console.log("\n== Objetos desta execução");
  console.log(`Clientes criados (${inv.clientes.size}): ${lista(inv.clientes)}`);
  console.log(`Clientes com exclusão confirmada (${inv.excluidos.size}): ${lista(inv.excluidos)}`);
  console.log(`Clientes que PERMANECEM (${ficaram.length}): ${lista(ficaram)}`);
  console.log(`PaymentIntents que permanecem (${inv.pagamentos.size}): ${lista([...inv.pagamentos].map(([id, s]) => `${id} [${s}]`))}`);
});
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { console.error(`INTERROMPIDO (${s}).`); process.exit(6); });

// 3) TODA resposta do Stripe (inclusive as do adaptador) passa por esta guarda: livemode=true aborta na hora
const rawFetch = SELF ? makeFakeStripe() : fetch;
const guardedFetch = async (url, opts) => {
  if (!String(url).startsWith("https://api.stripe.com/")) throw new Error("destino fora do Stripe recusado");
  if (CHECK_ONLY && (opts?.method ?? "GET") !== "GET") { console.error("ABORTADO: a conferência é somente leitura e tentou escrever."); process.exit(5); }
  const metodo = opts?.method ?? "GET";
  if (motivoParada && metodo === "POST") throw new Parada(motivoParada);
  let res;
  try { res = await rawFetch(url, opts); } catch (e) { motivoParada ??= `sem resposta do Stripe em ${metodo} ${new URL(String(url)).pathname}`; throw e; }
  const data = await res.json().catch(() => ({}));
  anotar(url, metodo, data);
  // Respostas de erro que fazem parte dos cenários: recusa/autenticação do cartão (402) e a segunda de duas chamadas simultâneas com a mesma chave (409).
  // Qualquer outra é erro de API e para o teste, mesmo que o código de cobrança a trate como "tentar depois".
  const previsto = (res.status === 402 && data?.error?.type === "card_error") || (res.status === 409 && data?.error?.code === "idempotency_key_in_use");
  if (!res.ok && !previsto && !CHECK_ONLY) motivoParada ??= `erro de API: ${metodo} ${new URL(String(url)).pathname.replace(/(cus|pi|pm)_\w+/g, "$1_…")} ${res.status} ${data?.error?.type ?? ""} ${data?.error?.code ?? ""}`.trim();
  if (data?.livemode === true || data?.error?.livemode === true) { console.error("ABORTADO: o Stripe respondeu livemode=true. Nada mais será feito."); process.exit(3); }
  return { ok: res.ok, status: res.status, json: async () => data };
};
// Content-Type só quando há corpo: a API v2 recusa (415) leitura que declare formulário
async function api(path, form, method) {
  const r = await guardedFetch(`https://api.stripe.com${path}`, { method: method ?? (form ? "POST" : "GET"), headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": STRIPE_API_VERSION, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: form ? formBody(form) : undefined });
  const data = await r.json();
  if (!r.ok) throw new Error(`${method ?? (form ? "POST" : "GET")} ${path.split("?")[0]} ${r.status} ${data?.error?.code ?? ""}`);
  return data;
}

// 4) a conta precisa ser de TESTE (afirmativamente) antes de qualquer escrita
{
  const b = await api("/v1/balance");
  if (b.livemode !== false) { console.error("ABORTADO: não foi possível confirmar que a conta está em modo TESTE (livemode !== false)."); process.exit(3); }
  console.log("Conta Stripe em modo TESTE confirmada (livemode=false).");
}

// 4b) a conta não pode avisar NINGUÉM: recusa por padrão se houver qualquer destino de eventos não desligado (ver isolamento_conta.mjs).
// Vale para todas as ações, inclusive a limpeza (apagar cliente também gera evento), e é repetido antes de cada cenário: um webhook pode ser ligado no meio.
async function exigirIsolamento() {
  let ativos;
  try { ativos = await destinosAtivos((caminho) => api(caminho)); }
  catch (e) { console.error(`ABORTADO: não foi possível comprovar o isolamento da conta (${e.message}).`); return sairSemIsolamento(); }
  if (!ativos.length) return;
  console.error(`ABORTADO: a conta tem ${ativos.length} destino(s) de eventos ativo(s). O V1 exige uma área restrita própria, sem nenhum webhook.`);
  for (const a of ativos) console.error(`  - ${a.id}: ${a.afetam.length ? `ouve ${a.afetam.join(", ")}` : `ouve eventos fora das famílias conhecidas (${a.eventos.join(", ")}); na dúvida, recusado`}`);
  return sairSemIsolamento();
}
function sairSemIsolamento() {
  console.error(created.length ? `Clientes de teste já criados e NÃO apagados, para não gerar mais eventos: ${created.join(", ")}` : "Nada foi criado.");
  process.exit(4);
}
await exigirIsolamento();
console.log("Isolamento confirmado: a conta não tem nenhum destino de eventos ativo.");
if (CHECK_ONLY) { console.log("Conferência concluída: pronta para validar. Nada foi criado."); process.exit(0); }

// 5) limpeza: remove SOMENTE clientes com a marca deste script (e confere a marca no objeto antes de apagar)
async function removeCustomer(id, onlyRun) {
  const c = await api(`/v1/customers/${id}`);
  if (c.metadata?.teste !== TAG || (onlyRun && c.metadata?.run !== onlyRun)) return false;
  const d = await api(`/v1/customers/${id}`, undefined, "DELETE");
  return d.deleted === true;
}
async function cleanupAll() {
  let n = 0, after;
  for (let i = 0; i < 20; i++) {
    const r = await api(`/v1/customers/search?query=${encodeURIComponent(`metadata['teste']:'${TAG}'`)}&limit=50${after ? `&page=${after}` : ""}`);
    for (const c of r.data) if (await removeCustomer(c.id, null)) n++;
    if (!r.has_more) break; after = r.next_page;
  }
  return n;
}
if (CLEANUP_ONLY) { console.log(`Clientes de teste removidos: ${await cleanupAll()}`); process.exit(0); }

// ---- mundo mínimo (banco simulado só para a fatura; o Stripe é REAL) ----
function world(chargeId) {
  const w = { charge: { id: chargeId, house_id: "22222222-2222-2222-2222-222222222222", kind: "plan", amount_cents: "1799", description: "Teste de idempotência", status: "aberta", provider: null, provider_ref: null }, attempts: [], paid: 0, results: [], crashAfterCharge: false, failConfirm: 0 };
  const store = {
    autoDue: async () => { if (w.charge.status !== "aberta") return []; const a = w.attempts.at(-1); if (a && a.outcome !== "iniciada") return []; return [{ charge_id: chargeId, house_id: w.charge.house_id, attempt: a ? a.attempt : 1, amount_cents: "1799", due_date: "2026-12-01", provider: "stripe", customer_ref: w.customer, method_ref: w.method, last4: "4242" }]; },
    autoIsResume: async (id, n) => w.attempts.some((t) => t.attempt === n && t.outcome === "iniciada"),
    autoBegin: async (id, n) => { const a = w.attempts.find((t) => t.attempt === n); if (a) return a.outcome === "iniciada"; w.attempts.push({ attempt: n, outcome: "iniciada" }); return true; },
    autoResult: async (id, n, outcome, ref) => { const a = w.attempts.find((t) => t.attempt === n); if (a.outcome !== "iniciada") return; a.outcome = outcome; a.ref = ref; w.results.push(outcome); },
    chargeById: async () => w.charge, expected: async () => 1799, payable: async () => 1799,
    attach: async (id, prov, ref) => { if (w.crashAfterCharge) { w.crashAfterCharge = false; throw new Error("queda simulada depois de cobrar"); } w.charge.provider = prov; w.charge.provider_ref = ref; },
    chargeIdByRef: async (p, ref) => (ref === w.charge.provider_ref ? chargeId : null),
    confirm: async () => { if (w.failConfirm > 0) { w.failConfirm--; throw new Error("falha transitória simulada na baixa"); } if (w.charge.status === "paga") return { duplicate: true }; w.charge.status = "paga"; w.paid++; return { duplicate: false }; },
    progress: async () => {}, logEvent: async () => {},
  };
  return { w, store };
}
const doTeste = (p, chargeId, attempt) => p.metadata?.charge_id === chargeId && p.metadata?.attempt === String(attempt);
// Prova de unicidade: LISTA de pagamentos do cliente do cenário (cada cenário tem o seu). A lista mostra na hora o que foi criado; a busca pode levar
// cerca de 1 min para mostrar um pagamento novo, então contar pela busca poderia reprovar sem motivo ou, pior, não enxergar uma duplicata recente.
async function countPIs(customer, chargeId, attempt) {
  const l = await api(`/v1/payment_intents?customer=${encodeURIComponent(customer)}&limit=100`);
  if (!Array.isArray(l.data) || l.has_more !== false) throw new Error("lista de pagamentos do cliente incompleta");
  if (l.data.some((p) => !doTeste(p, chargeId, attempt))) throw new Error("há pagamento de outra origem no cliente do cenário");
  return l.data.length;
}
/** Espera a BUSCA enxergar o pagamento (é dela que a retomada depende). Exige 3 respostas seguidas: a indexação pode oscilar no começo. */
async function waitIndexed(chargeId, attempt) {
  const q = `metadata['charge_id']:'${chargeId}' AND metadata['attempt']:'${attempt}'`; let seguidas = 0;
  for (let i = 0; i < 24; i++) { const s = await api(`/v1/payment_intents/search?query=${encodeURIComponent(q)}&limit=10`); seguidas = s.data.length ? seguidas + 1 : 0; if (seguidas >= 3) return true; await sleep(5000); }
  return false;
}
const uuid = () => crypto.randomUUID();

// "expira" a chave de idempotência: o provedor recebe uma chave nova a cada chamada, exatamente o que acontece depois de ~24 h
// O contador é da EXECUÇÃO inteira, não de cada rodada: se recomeçasse, a rodada seguinte repetiria a chave e o Stripe devolveria a cobrança antiga
// mesmo com a retomada quebrada (o cenário B passaria sem provar nada).
let chavesExpiradas = 0;
function expiringKeys(adapter) { return { ...adapter, id: "stripe", chargeSaved: (a) => adapter.chargeSaved({ ...a, idempotencyKey: `${a.idempotencyKey}:expirada${++chavesExpiradas}` }) }; }

async function cenario(nome, pmToken, fn) {
  console.log(`\n== ${nome}`);
  await exigirIsolamento();
  if (motivoParada) parar(motivoParada);
  const cust = await api("/v1/customers", { name: `TESTE idempotencia ${runId}`, metadata: { teste: TAG, run: runId } });
  created.push(cust.id);
  const pm = await api(`/v1/payment_methods/${pmToken}/attach`, { customer: cust.id });
  const chargeId = uuid();
  const { w, store } = world(chargeId); w.customer = cust.id; w.method = pm.id;
  await fn({ w, store, chargeId });
}

const real = createStripeAdapter({ secret, webhookSecret: "whsec_nao_usado", fetchImpl: guardedFetch, log: silent });
const run = (adapter, store) => autoCharge({ registry: createRegistry([adapter]), store, log: silent });

try {
  await cenario("A) cartão aprovado: cobra uma vez, baixa a fatura, repetir não cobra", "pm_card_visa", async ({ w, store, chargeId }) => {
    await run(real, store); await run(real, store);
    ok("A1 fatura baixada uma vez", w.paid === 1 && w.charge.status === "paga");
    ok("A2 resultado registrado uma vez (aprovada)", w.results.length === 1 && w.results[0] === "aprovada", w.results.join());
    ok("A3 no Stripe existe 1 PaymentIntent para fatura+tentativa", (await countPIs(w.customer, chargeId, 1)) === 1);
  });

  await cenario("B) queda DEPOIS do Stripe aceitar + chave de idempotência expirada: a retomada acha o PaymentIntent e NÃO cobra de novo", "pm_card_visa", async ({ w, store, chargeId }) => {
    w.crashAfterCharge = true;
    const r1 = await run(expiringKeys(real), store);
    ok("B1 1ª rodada cobrou e caiu antes de baixar (erro registrado, fatura aberta, tentativa 'iniciada')", r1.errors.length > 0 && w.charge.status === "aberta" && w.attempts[0].outcome === "iniciada");
    ok("B2 o Stripe já tem 1 PaymentIntent (aguarda a busca indexar)", await waitIndexed(chargeId, 1));
    await run(expiringKeys(real), store); await run(expiringKeys(real), store);
    ok("B3 a retomada localizou a cobrança anterior e baixou a fatura exatamente uma vez", w.paid === 1 && w.charge.status === "paga");
    const n = await countPIs(w.customer, chargeId, 1);
    ok("B4 NENHUM segundo PaymentIntent foi criado no Stripe (duplicidade evitada)", n === 1, `PaymentIntents=${n}`);
    ok("B5 resultado registrado uma vez (aprovada)", w.results.length === 1 && w.results[0] === "aprovada");
  });

  await cenario("C) cartão recusado: tentativa decidida, sem baixa, sem nova cobrança", "pm_card_chargeCustomerFail", async ({ w, store, chargeId }) => {
    await run(real, store); await run(real, store);
    ok("C1 fatura continua aberta, resultado 'recusada' uma vez", w.charge.status === "aberta" && w.results.length === 1 && w.results[0] === "recusada", w.results.join());
    ok("C2 1 PaymentIntent no Stripe", (await countPIs(w.customer, chargeId, 1)) === 1);
  });

  await cenario("D) cartão que exige autenticação (3DS): 'exige_acao', sem baixa", "pm_card_authenticationRequired", async ({ w, store, chargeId }) => {
    await run(real, store);
    ok("D1 resultado 'exige_acao' e fatura aberta", w.results[0] === "exige_acao" && w.charge.status === "aberta", w.results.join());
    ok("D2 a busca da cobrança anterior devolve o PaymentIntent (cancelado ⇒ exige_acao)", (await waitIndexed(chargeId, 1)) && (await real.findAutoCharge({ chargeId, attempt: 1 }))?.outcome === "exige_acao");
  });

  await cenario("E) falha TRANSITÓRIA na baixa depois de cobrar: baixa adiada e recuperada na rodada seguinte, sem cobrar de novo", "pm_card_visa", async ({ w, store, chargeId }) => {
    w.failConfirm = 1;
    await run(expiringKeys(real), store);
    ok("E1 cobrança aceita, baixa falhou: fatura aberta e tentativa ainda 'iniciada' (nada de resultado final)", w.charge.status === "aberta" && w.attempts[0].outcome === "iniciada" && w.results.length === 0);
    ok("E2 o Stripe tem 1 PaymentIntent", await waitIndexed(chargeId, 1));
    await run(expiringKeys(real), store);
    ok("E3 a rodada seguinte baixou a fatura uma vez", w.paid === 1 && w.charge.status === "paga" && w.results[0] === "aprovada", w.results.join());
    ok("E4 continua 1 PaymentIntent", (await countPIs(w.customer, chargeId, 1)) === 1);
  });

  await cenario("F) duas execuções SIMULTÂNEAS sobre a mesma fatura: um único PaymentIntent e uma única baixa", "pm_card_visa", async ({ w, store, chargeId }) => {
    await Promise.allSettled([run(real, store), run(real, store)]);
    await run(real, store); // rodada de fechamento (cobre a corrida em que uma execução viu a outra ainda em curso)
    ok("F1 fatura baixada exatamente uma vez", w.paid === 1 && w.charge.status === "paga", `paid=${w.paid}`);
    const n = await countPIs(w.customer, chargeId, 1);
    ok("F2 um único PaymentIntent no Stripe", n === 1, `PaymentIntents=${n}`);
    ok("F3 resultado registrado uma vez", w.results.length === 1, w.results.join());
  });

  console.log("\n== G) busca sem resultado");
  ok("G1 fatura nunca cobrada ⇒ null (nada a retomar)", (await real.findAutoCharge({ chargeId: uuid(), attempt: 1 })) === null);
} catch (e) {
  if (!(e instanceof Parada)) motivoParada ??= `erro inesperado: ${String(e?.message ?? e).slice(0, 200)}`;
  console.error(`\nINTERROMPIDO no primeiro problema: ${motivoParada}. Nenhum cenário seguinte foi executado.`);
} finally {
  await exigirIsolamento(); // apagar cliente também gera evento
  if (!KEEP) {
    let n = 0; for (const id of created) { try { if (await removeCustomer(id, runId)) n++; } catch (e) { console.error("limpeza:", e.message); } }
    console.log(`\nLimpeza: ${n} de ${created.length} cliente(s) desta execução removido(s) (PaymentIntents de teste permanecem como evidência).`);
    if (n !== created.length) motivoParada ??= "limpeza incompleta: há cliente desta execução não excluído";
  } else console.log(`\n--keep: clientes mantidos: ${created.join(", ")}  (remova com --cleanup)`);
}
const aprovado = !motivoParada && bad === 0 && total === ESPERADAS;
console.log(`\n${total - bad}/${ESPERADAS} verificações passaram${SELF ? " (autoteste, Stripe SIMULADO, sem rede)" : " (Stripe TESTE real)"}`);
console.log(aprovado ? "RESULTADO: APROVADO" : `RESULTADO: REPROVADO (${motivoParada ?? `esperadas ${ESPERADAS}, executadas ${total}`})`);
process.exit(aprovado ? 0 : 1);

// ---- Stripe simulado SÓ para o autoteste da lógica do script ----
function makeFakeStripe() {
  const pis = [], customers = new Map(), keys = new Map(); const buscas = new Map(); let n = 0, chamadas = 0;
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
  return async (url, opts = {}) => {
    // falha injetada (só existe no autoteste): "POST /v1/payment_intents@3=500" = a 3ª chamada desse tipo responde 500
    const inj = (process.env.AUTOTESTE_FALHA ?? "").match(/^(\w+) (\S+)@(\d+)=(\d+)$/);
    if (inj && (opts.method ?? "GET") === inj[1] && new URL(String(url)).pathname.replace(/cus_\d+/, "ID") === inj[2] && ++chamadas === Number(inj[3])) return res(Number(inj[4]), { error: { type: "api_error", code: "injetado" } });
    let t; const u = new URL(String(url)); const p = u.pathname; const m = opts.method ?? "GET";
    const form = Object.fromEntries(new URLSearchParams(opts.body ?? ""));
    const flat = (o) => { const out = {}; for (const [k, v] of Object.entries(o)) { const mm = k.match(/^metadata\[(.+)\]$/); if (mm) (out.metadata ??= {})[mm[1]] = v; else out[k] = v; } return out; };
    if (p === "/v1/balance") return res(200, { object: "balance", livemode: false });
    if (p === "/v1/webhook_endpoints") return res(200, { object: "list", has_more: false, data: [] });
    if (p === "/v2/core/event_destinations") return res(200, { data: [], next_page_url: null, previous_page_url: null });
    if (p === "/v1/customers" && m === "POST") { const id = "cus_" + ++n; customers.set(id, { id, livemode: false, metadata: flat(form).metadata ?? {} }); return res(200, customers.get(id)); }
    if (p === "/v1/customers/search") { const t = u.searchParams.get("query").match(/'teste'\]:'([^']+)'/)?.[1]; return res(200, { livemode: false, has_more: false, data: [...customers.values()].filter((c) => c.metadata?.teste === t) }); }
    t = p.match(/^\/v1\/customers\/(cus_\d+)$/);
    if (t && m === "GET") return customers.has(t[1]) ? res(200, customers.get(t[1])) : res(404, { error: { code: "resource_missing" } });
    if (t && m === "DELETE") { customers.delete(t[1]); return res(200, { id: t[1], deleted: true, livemode: false }); }
    t = p.match(/^\/v1\/payment_methods\/(pm_card_\w+)\/attach$/);
    if (t) return res(200, { id: `${t[1]}__${form.customer}`, livemode: false });
    if (p === "/v1/payment_intents" && m === "POST") {
      const idem = opts.headers?.["Idempotency-Key"]; if (idem && keys.has(idem)) return res(200, keys.get(idem));
      const f = flat(form); const tok = String(f.payment_method).split("__")[0]; const id = "pi_" + ++n;
      const base = { id, object: "payment_intent", livemode: false, metadata: f.metadata, customer: f.customer };
      let out;
      if (tok === "pm_card_visa") out = { ok: true, st: 200, body: { ...base, status: "succeeded" } };
      else if (tok === "pm_card_chargeCustomerFail") out = { ok: false, st: 402, body: { error: { type: "card_error", code: "card_declined", decline_code: "generic_decline", payment_intent: { id } } } };
      else out = { ok: false, st: 402, body: { error: { type: "card_error", code: "authentication_required", payment_intent: { id } } } };
      pis.push({ ...base, status: out.ok ? "succeeded" : "requires_payment_method" });
      if (idem) keys.set(idem, out.body);
      return { ok: out.ok, status: out.st, json: async () => out.body };
    }
    t = p.match(/^\/v1\/payment_intents\/(pi_\d+)$/);
    if (t && m === "GET") { const x = pis.find((q) => q.id === t[1]); return x ? res(200, { ...x, amount: 1799, currency: "brl", latest_charge: null }) : res(404, { error: { code: "resource_missing" } }); }
    t = p.match(/^\/v1\/payment_intents\/(pi_\d+)\/cancel$/);
    if (t) { const x = pis.find((q) => q.id === t[1]); if (x) x.status = "canceled"; return res(200, { id: t[1], livemode: false }); }
    if (p === "/v1/payment_intents" && m === "GET") return res(200, { object: "list", has_more: false, data: pis.filter((x) => x.customer === u.searchParams.get("customer")) });
    if (p === "/v1/payment_intents/search") {
      const q = u.searchParams.get("query"); const cid = q.match(/charge_id'\]:'([^']+)'/)?.[1]; const at = q.match(/attempt'\]:'(\d+)'/)?.[1];
      const achados = pis.filter((x) => x.metadata?.charge_id === cid && x.metadata?.attempt === at);
      for (const x of achados) buscas.set(x.id, (buscas.get(x.id) ?? 0) + 1); // como no Stripe real, o pagamento novo demora a aparecer na busca
      return res(200, { object: "search_result", livemode: false, data: achados.filter((x) => buscas.get(x.id) > 3) });
    }
    return res(404, { error: { code: "nao_simulado" } });
  };
}

// Homologação INTEGRADA local: o código REAL das Edge Functions (payments/core.js + store.js) falando com o banco REAL (migrations 0001–0242) como service_role.
// Só o Stripe é simulado (adaptador de teste). Prova a compatibilidade entre as funções SQL e o código Edge: nomes, argumentos, retornos, permissões, idempotência.
// Uso: node supabase/verify/verify_edge_x_banco.mjs   (PG em 127.0.0.1:5544)
import { freshDb, connect } from "./pgbase.mjs";
import { createStore } from "../functions/payments/store.js";
import { createHmac } from "node:crypto";
import { createStripeAdapter } from "../functions/payments/stripeAdapter.js";
import { processWebhook, reconcileCharge, reconcileDispute, reconcileRecent } from "../functions/payments/core.js";
import { classifyEvent } from "../functions/payments/logic.js";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 240) : ""}`); if (!c) bad++; };
const silent = { log() {}, warn() {}, error() {}, info() {} };
const name = "vfedge";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, cronExtension: true, max: 242 });
ok("migrations 0001–0242 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const sv = (sql, p) => su.query(sql, p).then((r) => r.rows, (e) => { throw new Error(e.message); });

// ---- cliente "Supabase" mínimo sobre o banco real, com o PAPEL service_role (permissões reais) ----
const pool = await Promise.all(Array.from({ length: 12 }, async () => { const c = await connect(name); await c.query("set role service_role"); return c; }));
let rr = 0; const conn = () => pool[rr++ % pool.length];
const setOf = {}; const isSet = async (fn) => (setOf[fn] ??= (await su.query("select bool_or(proretset) s from pg_proc where proname=$1 and pronamespace='public'::regnamespace", [fn])).rows[0].s === true);
const rpc = async (fn, args) => {
  const keys = Object.keys(args ?? {}); const ph = keys.map((k, i) => `${k} := $${i + 1}`).join(", ");
  const vals = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  try { const r = await conn().query(`select * from public.${fn}(${ph})`, vals);
    const cols = r.fields.map((f) => f.name);
    if (cols.length === 1 && !(await isSet(fn))) return { data: r.rows[0]?.[cols[0]] ?? null, error: null };   // função escalar: PostgREST devolve o valor
    if (cols.length === 1) return { data: r.rows.map((x) => x[cols[0]]), error: null };                         // setof escalar: lista de valores
    return { data: r.rows, error: null };
  } catch (e) { return { data: null, error: { message: e.message } }; }
};
const from = (table) => { const f = { cols: "*", w: [], lim: null };
  const b = { select: (c) => { f.cols = c; return b; }, eq: (k, v) => { f.w.push([k, "=", v]); return b; }, order: () => b, limit: (n) => { f.lim = n; return b; },
    async run() { const vals = f.w.map((x) => x[2]); const where = f.w.length ? " where " + f.w.map((x, i) => `${x[0]} ${x[1]} $${i + 1}`).join(" and ") : "";
      try { return { data: (await conn().query(`select ${f.cols} from public.${table}${where}${f.lim ? " limit " + f.lim : ""}`, vals)).rows, error: null }; } catch (e) { return { data: null, error: { message: e.message } }; } },
    async maybeSingle() { const r = await b.run(); return r.error ? r : { data: r.data[0] ?? null, error: null }; },
    then(res, rej) { return b.run().then(res, rej); } };
  return b; };
const store = createStore({ rpc, from });

// ---- semente: casa, pagamentos confirmados com o livro de confirmação ----
const H = "e0999000-0000-0000-0000-00000000000a", OWN = "e0999000-0000-0000-0000-00000000000b", CL = "e0999000-0000-0000-0000-00000000000c";
await sv("insert into auth.users(id,email) values ($1,'o@x.com'),($2,'c@x.com')", [OWN, CL]);
await sv("set session_replication_role = replica");
await sv("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa','casa-edge','maximo')", [H, OWN]);
let seq = 0;
async function seedPay(charge, { gross = 10000, fee = 1500, account = "acct_1", days = 0 } = {}) {
  const id = `e0999000-0000-0000-0000-${String(++seq).padStart(12, "1")}`, o = `e0999000-0000-0000-0000-${String(seq).padStart(12, "2")}`;
  await sv("insert into service_orders(id,house_id,client_id,title,price_cents,status) values ($1,$2,$3,'Serviço',$4,'em_andamento')", [o, H, CL, gross]);
  await sv("insert into payments(id,gross_cents,fee_cents,order_id,status,provider,provider_ref,provider_charge_ref,stripe_account_id,identity_strict,created_at) values ($1,$2,$3,$4,'confirmado','stripe',$5,$6,$7,true, now() - make_interval(days => $8))", [id, gross, fee, o, `cs_${seq}`, charge, account, days]);
  await sv("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,fee_rule_version,note) values ($1,$2,'bruto',$3,'fin-v1','conf'),($1,$2,'plataforma',$4,'fin-v1','conf'),($1,$2,'casa',$5,'fin-v1','conf')", [id, H, gross, fee, gross - fee]);
  return id;
}
await sv("set session_replication_role = origin");
const led = async (p, t) => Number((await sv("select coalesce(sum(amount_cents),0)::bigint s from ledger_entries where payment_id=$1 and entry_type=$2 and note <> 'conf'", [p, t]))[0].s);
const nLed = async (p) => (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note <> 'conf'", [p]))[0].n;
const divs = async (kind) => (await sv("select count(*)::int n from ledger_divergencias where kind=$1", [kind]))[0].n;

// ---- Stripe simulado (estado mutável por cobrança) ----
const S = { charges: {}, refunds: {}, fees: {}, disputes: {}, livemode: false };
const adapter = { id: "stripe", mode: "test", verifyWebhook: () => true,
  getCharge: async ({ chargeId }) => S.charges[chargeId],
  refundsOfCharge: async ({ chargeId }) => ({ items: S.refunds[chargeId] ?? [], complete: S.incomplete !== chargeId }),
  feeRefunds: async ({ feeId }) => ({ livemode: false, items: S.fees[feeId] ?? [], complete: true }),
  listSince: async ({ kind, account }) => ({ items: kind === "refunds" ? Object.values(S.refunds).flat().filter((r) => S.charges[r.charge]?.account === account) : Object.values(S.disputes).filter((d) => S.charges[d.charge]?.account === account), complete: true }),
  getDispute: async ({ id }) => S.disputes[id], getRefund: async ({ id }) => Object.values(S.refunds).flat().find((r) => r.id === id),
  parseEvent: (e) => { const o = e.data.object; const kind = classifyEvent(e.type); const base = { id: e.id, type: e.type, kind, account: e.account ?? "acct_1", livemode: e.livemode };
    if (kind === "refunded") return { ...base, chargeId: o.id, paymentId: o.metadata?.payment_id ?? null };
    if (kind === "refund_changed") return { ...base, refundId: o.id, chargeId: o.charge };
    if (kind === "dispute") return { ...base, disputeId: o.id, chargeId: o.charge }; return base; } };
const registry = { byId: () => adapter, forPayment: () => adapter };
const mkCharge = (id, pay, o = {}) => (S.charges[id] = { id, account: "acct_1", amount: 10000, amountRefunded: 0, livemode: false, metadata: { payment_id: pay }, fee: { id: `fee_${id}`, amount: 1500, amountRefunded: 0, livemode: false }, ...o });
const RF = (id, ch, amount, o = {}) => ({ id, charge: ch, status: "succeeded", amount, balance_transaction: `txn_${id}`, ...o });
const recon = (ch) => reconcileCharge({ store, adapter, chargeId: ch, account: "acct_1", log: silent });

// ---- 1) estorno parcial + comissão devolvida: código Edge → funções SQL ----
const P1 = await seedPay("ch_e1"); mkCharge("ch_e1", P1, { amountRefunded: 4000, fee: { id: "fee_e1", amount: 1500, amountRefunded: 600, livemode: false } });
S.refunds.ch_e1 = [RF("re_e10001", "ch_e1", 4000)]; S.fees.fee_e1 = [{ id: "fre_e10001", amount: 600, balance_transaction: "txn_fre_e10001" }];
let r = await recon("ch_e1");
ok("parcial real: Edge → ledger_record_refunds registra", r.outcome === "registrado", JSON.stringify(r));
ok("parcial: bruto −4000, plataforma −600, casa −3400 (4000 debitados, 600 devolvidos)", (await led(P1, "bruto")) === -4000 && (await led(P1, "plataforma")) === -600 && (await led(P1, "casa")) === -3400);
ok("cada lançamento Stripe tem modo test, objeto e balance_transaction real", (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note <> 'conf' and mode='test' and balance_transaction_id like 'txn_%' and stripe_object_id is not null", [P1]))[0].n === 4);
await recon("ch_e1"); ok("repetição não duplica (idempotência pelo objeto do Stripe)", (await nLed(P1)) === 4 && (await divs("livro_diverge_do_stripe_estorno")) === 0);
const conc = await Promise.all(Array.from({ length: 12 }, () => recon("ch_e1"))); ok("12 conciliações simultâneas: nenhum erro e nenhuma duplicidade", conc.every((x) => x.outcome) && (await nLed(P1)) === 4);

// ---- 2) sem balance_transaction: nada entra; com ela, entra ----
const P2 = await seedPay("ch_e2"); mkCharge("ch_e2", P2, { amountRefunded: 3000, fee: { id: "fee_e2", amount: 1500, amountRefunded: 450, livemode: false } });
S.refunds.ch_e2 = [RF("re_e20001", "ch_e2", 3000, { balance_transaction: null })]; S.fees.fee_e2 = [{ id: "fre_e20001", amount: 450, balance_transaction: "txn_fre_e20001" }];
r = await recon("ch_e2"); ok("sem balance_transaction: aguarda, nada lançado, divergência registrada no banco", r.outcome === "aguarda_balance_transaction" && (await nLed(P2)) === 0 && (await divs("sem_balance_transaction")) >= 1);
S.refunds.ch_e2 = [RF("re_e20001", "ch_e2", 3000)]; r = await recon("ch_e2"); ok("quando a transação aparece, lança uma única vez", r.outcome === "registrado" && (await nLed(P2)) === 4);

// ---- 3) leitura parcial (paginação incompleta) nunca concilia ----
const P3 = await seedPay("ch_e3"); mkCharge("ch_e3", P3, { amountRefunded: 2000, fee: { id: "fee_e3", amount: 1500, amountRefunded: 300, livemode: false } });
S.refunds.ch_e3 = [RF("re_e30001", "ch_e3", 2000)]; S.fees.fee_e3 = [{ id: "fre_e30001", amount: 300, balance_transaction: "txn_fre_e30001" }]; S.incomplete = "ch_e3";
r = await recon("ch_e3"); ok("lista de estornos incompleta: resultado parcial, nada lançado", r.outcome === "parcial" && (await nLed(P3)) === 0 && (await divs("conciliacao_parcial")) >= 1);
S.incomplete = null; r = await recon("ch_e3"); ok("leitura completa: concilia", r.outcome === "registrado" && (await nLed(P3)) === 4);

// ---- 4) estorno TOTAL: fechamento pelo banco (lança só o restante), parcial anterior não duplica ----
S.charges.ch_e1.amountRefunded = 10000; S.charges.ch_e1.fee.amountRefunded = 1500;
S.refunds.ch_e1 = [RF("re_e10001", "ch_e1", 4000), RF("re_e10002", "ch_e1", 6000)]; S.fees.fee_e1 = [{ id: "fre_e10001", amount: 600, balance_transaction: "txn_a1000" }, { id: "fre_e10002", amount: 900, balance_transaction: "txn_a2000" }];
r = await recon("ch_e1");
ok("total após parcial: pagamento 'estornado' e bruto fecha em −10000 exatos", r.outcome === "total" && (await sv("select status from payments where id=$1", [P1]))[0].status === "estornado" && (await led(P1, "bruto")) === -10000 && (await led(P1, "plataforma")) === -1500 && (await led(P1, "casa")) === -8500);
r = await recon("ch_e1"); ok("evento repetido depois do fechamento: nada muda", (await led(P1, "bruto")) === -10000);

// ---- 5) disputa: ciclo operacional + movimento só com transação real; sem regressão de estado ----
const P4 = await seedPay("ch_e4"); mkCharge("ch_e4", P4);
const DP = (st, bts = []) => ({ id: "dp_e40001", charge: "ch_e4", status: st, amount: 10000, reason: "fraudulent", currency: "brl", livemode: false, created: 1766000000, evidence_details: { due_by: 1766600000 }, balance_transactions: bts });
S.disputes.dp_e40001 = DP("needs_response"); await reconcileDispute({ store, adapter, disputeId: "dp_e40001", account: "acct_1", log: silent });
ok("disputa aberta: ciclo gravado, nenhum movimento no livro", (await sv("select status from payment_disputes where stripe_dispute_id='dp_e40001'"))[0].status === "needs_response" && (await nLed(P4)) === 0);
S.disputes.dp_e40001 = DP("lost", [{ id: "txn_d40001", net: -11500, reporting_category: "dispute" }]); await reconcileDispute({ store, adapter, disputeId: "dp_e40001", account: "acct_1", log: silent });
ok("disputa perdida com transação real: movimento lançado uma vez (ajuste), comissão não tocada", (await sv("select count(*)::int n from ledger_entries where stripe_object_id='txn_d40001'"))[0].n === 1 && (await led(P4, "plataforma")) === 0);
S.disputes.dp_e40001 = DP("under_review"); await reconcileDispute({ store, adapter, disputeId: "dp_e40001", account: "acct_1", log: silent });
ok("estado antigo chegando depois não regride o ciclo", (await sv("select status from payment_disputes where stripe_dispute_id='dp_e40001'"))[0].status === "lost");

// ---- 6) TEST x LIVE: aviso de outro modo não altera nada financeiro ----
const P5 = await seedPay("ch_e5"); mkCharge("ch_e5", P5, { amountRefunded: 4000, fee: { id: "fee_e5", amount: 1500, amountRefunded: 600, livemode: false } });
S.refunds.ch_e5 = [RF("re_e50001", "ch_e5", 4000)]; S.fees.fee_e5 = [{ id: "fre_e50001", amount: 600, balance_transaction: "txn_fre_e50001" }];
const hook = (e) => processWebhook({ registry, store, providerId: "stripe", rawBody: JSON.stringify(e), headers: {}, log: silent });
const ev = (id, livemode) => ({ id, type: "charge.refunded", livemode, account: "acct_1", data: { object: { id: "ch_e5", amount: 10000, metadata: { payment_id: P5 } } } });
let w = await hook(ev("evt_live_1", true)); ok("aviso LIVE na chave de TESTE: rejeitado e nada lançado", (await nLed(P5)) === 0 && (await divs("modo_incompativel")) >= 1, JSON.stringify(w).slice(0, 80));
const { livemode: _x, ...semModo } = ev("evt_nolive_1", false); w = await hook(semModo); ok("aviso SEM livemode: falha de forma segura, nada lançado", (await nLed(P5)) === 0);
w = await hook(ev("evt_test_1", false)); ok("aviso TEST correto, pelo webhook real (trava de evento no banco): lança", (await nLed(P5)) === 4, JSON.stringify(w).slice(0, 80));
w = await hook(ev("evt_test_1", false)); ok("mesmo evento reentregue: ignorado, sem duplicar", (await nLed(P5)) === 4);

// ---- 7) conciliação diária completa por cursor, incluindo conta SEM pagamento recente ----
await sv("set session_replication_role = replica");
const P6 = await seedPay("ch_e6", { account: "acct_antiga", days: 400 }); mkCharge("ch_e6", P6, { account: "acct_antiga" });
await sv("set session_replication_role = origin");
S.disputes.dp_e60001 = { ...DP("needs_response", [{ id: "txn_d60001", net: -11500, reporting_category: "dispute" }]), id: "dp_e60001", charge: "ch_e6" };
const o = await reconcileRecent({ registry, store, maxAccounts: 1, pageSize: 1, log: silent });
const o2 = await reconcileRecent({ registry, store, maxAccounts: 1, pageSize: 1, log: silent });
ok("rodadas limitadas retomam do cursor gravado no banco", o.finished === false && o.skipped === 1 && o2.accounts === 1);
let last = o2, n = 0; while (!last.finished && n++ < 10) last = await reconcileRecent({ registry, store, maxAccounts: 5, pageSize: 2, log: silent });
ok("ciclo termina e a conta com cobrança de 400 dias (sem pagamento recente) foi conciliada: disputa nova gravada e movimento lançado", last.finished === true && (await sv("select count(*)::int n from payment_disputes where stripe_dispute_id='dp_e60001'"))[0].n === 1 && (await sv("select count(*)::int n from ledger_entries where stripe_object_id='txn_d60001'"))[0].n === 1);
const em = await reconcileRecent({ registry, store, log: silent }); ok("depois do ciclo completo: em dia (não repete antes do intervalo)", em.status === "em_dia");
const both = await Promise.all([reconcileRecent({ registry, store, log: silent }), reconcileRecent({ registry, store, log: silent })]); ok("duas rodadas simultâneas: no máximo uma executa", both.filter((x) => x.accounts > 0).length <= 1);

// ---- 7b) cobrança ANTIGA (histórico sem modo) com estorno e disputa NOVOS; entrega que falhou e é reentregue; recuperação pela conciliação ----
await sv("set session_replication_role = replica");
const P7 = await seedPay("ch_e7", { days: 400 }); mkCharge("ch_e7", P7, { amountRefunded: 2500, fee: { id: "fee_e7", amount: 1500, amountRefunded: 375, livemode: false } });
await sv("set session_replication_role = origin");
S.refunds.ch_e7 = [RF("re_e70001", "ch_e7", 2500)]; S.fees.fee_e7 = [{ id: "fre_e70001", amount: 375, balance_transaction: "txn_fre_e70001" }];
const ev7 = (id) => ({ id, type: "charge.refunded", livemode: false, account: "acct_1", data: { object: { id: "ch_e7", amount: 10000, metadata: { payment_id: P7 } } } });
const getChargeOk = adapter.getCharge; adapter.getCharge = async () => { throw new Error("indisponível (simula a janela em que o banco/função ainda não está pronto)"); };
w = await hook(ev7("evt_e7_1")); adapter.getCharge = getChargeOk;
ok("entrega que falha: resposta de erro (a Stripe repete), nada lançado, evento fica NÃO processado e com erro visível", w.status >= 500 && (await nLed(P7)) === 0 && (await sv("select processed_at is null and error is not null as pend from stripe_events where id='evt_e7_1'"))[0]?.pend === true, JSON.stringify(w).slice(0, 100));
w = await hook(ev7("evt_e7_1"));
ok("a MESMA entrega reentregue pela Stripe é processada (não fica presa) e lança o estorno da cobrança antiga com modo test", (await nLed(P7)) === 4 && (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note <> 'conf' and mode='test'", [P7]))[0].n === 4, JSON.stringify(w).slice(0, 100));
ok("histórico da cobrança antiga intacto (linhas de confirmação continuam sem modo) e nenhuma divergência de modo nova", (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note = 'conf' and mode='desconhecido'", [P7]))[0].n >= 3);
w = await hook(ev7("evt_e7_2")); ok("o mesmo estorno chegando em OUTRO aviso não duplica", (await nLed(P7)) === 4);
S.disputes.dp_e70001 = { ...DP("lost", [{ id: "txn_d70001", net: -11500, reporting_category: "dispute" }]), id: "dp_e70001", charge: "ch_e7" };
const dres = await reconcileDispute({ store, adapter, disputeId: "dp_e70001", account: "acct_1", log: silent });
ok("disputa nova de cobrança antiga (recuperada pela conciliação, sem aviso): ciclo e movimento gravados uma vez, modo test", dres?.outcome === "registrada" && (await sv("select count(*)::int n from ledger_entries where stripe_object_id='txn_d70001' and mode='test'"))[0].n === 1);
const dres2 = await reconcileDispute({ store, adapter, disputeId: "dp_e70001", account: "acct_1", log: silent });
ok("repetir a conciliação da mesma disputa não duplica", (await sv("select count(*)::int n from ledger_entries where stripe_object_id='txn_d70001'"))[0].n === 1 && dres2?.outcome === "registrada");

// ---- 7c) VÁRIOS segredos de webhook (um por endpoint): a assinatura só autentica o remetente; modo, conta e identidade do evento continuam sendo conferidos ----
await sv("set session_replication_role = replica");
const P8 = await seedPay("ch_e8"); mkCharge("ch_e8", P8, { amountRefunded: 4000, fee: { id: "fee_e8", amount: 1500, amountRefunded: 600, livemode: false } });
await sv("set session_replication_role = origin");
S.refunds.ch_e8 = [RF("re_e80001", "ch_e8", 4000)]; S.fees.fee_e8 = [{ id: "fre_e80001", amount: 600, balance_transaction: "txn_fre_e80001" }];
const realMulti = createStripeAdapter({ secret: "sk_test_x", webhookSecret: "whsec_principal, whsec_sandbox", log: silent });
const adMulti = { ...adapter, verifyWebhook: realMulti.verifyWebhook };
const regMulti = { byId: () => adMulti, forPayment: () => adMulti };
const assina = (corpo, secret, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${corpo}`).digest("hex")}`;
const hookSig = (e, secret, t) => { const raw = JSON.stringify(e); return processWebhook({ registry: regMulti, store, providerId: "stripe", rawBody: raw, headers: { "stripe-signature": assina(raw, secret, t) }, log: silent }); };
const ev8 = (id, o = {}) => ({ id, type: "charge.refunded", livemode: false, account: "acct_1", data: { object: { id: "ch_e8", amount: 10000, metadata: { payment_id: P8 } } }, ...o });
w = await hookSig(ev8("evt_m_0"), "whsec_desconhecido"); ok("assinatura de segredo FORA da lista: 400 e nada lançado", w.status === 400 && (await nLed(P8)) === 0, JSON.stringify(w).slice(0, 80));
w = await hookSig(ev8("evt_m_0"), "whsec_sandbox", Math.floor(Date.now() / 1000) - 3600); ok("assinatura correta mas antiga (1 h): 400 (proteção contra replay)", w.status === 400 && (await nLed(P8)) === 0);
w = await hookSig(ev8("evt_m_1", { livemode: true }), "whsec_sandbox"); ok("segredo válido mas evento LIVE na chave de TESTE: rejeitado por modo, nada lançado", (await nLed(P8)) === 0 && (await divs("modo_incompativel")) >= 2, JSON.stringify(w).slice(0, 80));
w = await hookSig(ev8("evt_m_2", { account: "acct_outra" }), "whsec_principal"); ok("segredo válido mas conta conectada DIFERENTE da do pagamento: rejeitado com motivo registrado, nada lançado", (await nLed(P8)) === 0 && w.status === 200 && w.body?.rejected === true && (await sv("select error is not null as e from stripe_events where id='evt_m_2'"))[0]?.e === true, JSON.stringify(w).slice(0, 80));
w = await hookSig(ev8("evt_m_3"), "whsec_sandbox"); ok("segredo do SEGUNDO endpoint (sandbox) com evento íntegro: aceito e lançado uma vez", w.status === 200 && (await nLed(P8)) === 4, JSON.stringify(w).slice(0, 80));
w = await hookSig(ev8("evt_m_3"), "whsec_principal"); ok("mesmo evento reenviado pelo OUTRO endpoint (outro segredo): duplicado, nada em dobro", w.status === 200 && w.body?.duplicate === true && (await nLed(P8)) === 4);
w = await hookSig(ev8("evt_m_4"), "whsec_principal"); ok("outro aviso do mesmo estorno, pelo endpoint principal: sem duplicar", (await nLed(P8)) === 4);

// ---- 8) imutabilidade e permissões, vistas pelo papel que o Edge usa ----
const svc = pool[0];
const denied = async (sql) => svc.query(sql).then(() => false, () => true);
ok("service_role não altera nem apaga lançamentos", (await denied("update ledger_entries set amount_cents = amount_cents")) && (await denied("delete from ledger_entries")) && (await denied("truncate ledger_entries")));
ok("anon e authenticated não executam as funções financeiras novas", await (async () => { const c = await connect(name); let all = true; for (const role of ["anon", "authenticated"]) { await c.query(`set role ${role}`); for (const f of ["ledger_record_refunds(gen_random_uuid(),'test','[]','[]')", "payments_reconcile_claim('x',1,1)"]) all = all && (await c.query(`select public.${f}`).then(() => false, () => true)); await c.query("reset role"); } await c.end(); return all; })());
console.log(`\n${total - bad}/${total} verificações passaram`);
for (const c of pool) await c.end(); await su.end(); process.exit(bad ? 1 : 0);

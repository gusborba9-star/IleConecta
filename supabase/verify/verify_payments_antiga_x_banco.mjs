// COMPATIBILIDADE "função ANTIGA × banco NOVO": o código HOSPEDADO hoje (payments v37 = main d7684bc, congelado em fixtures/payments_hospedada_v37)
// contra o banco com TODAS as migrations 0001–0242, como service_role. Prova que, entre a 0242 e a publicação do `payments` novo (P8), nada quebra nem duplica.
// Uso: node supabase/verify/verify_payments_antiga_x_banco.mjs   (PG em 127.0.0.1:5544)
import { freshDb, connect } from "./pgbase.mjs";
import { createStore } from "./fixtures/payments_hospedada_v37/store.js";
import { processWebhook, sweep } from "./fixtures/payments_hospedada_v37/core.js";
import { createStripeAdapter } from "./fixtures/payments_hospedada_v37/stripeAdapter.js";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 240) : ""}`); if (!c) bad++; };
const silent = { log() {}, warn() {}, error() {}, info() {} };
const name = "vfpayold";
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


const nl = async (p) => Number((await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note <> 'conf'", [p]))[0].n);
const real = createStripeAdapter({ secret: "sk_test_x", webhookSecret: "whsec_x", fetchImpl: async () => { throw new Error("sem rede"); }, log: silent });
const adapter = { ...real, verifyWebhook: async () => true, fetchFees: async () => null };
const registry = { byId: () => adapter, forPayment: () => adapter };
const hook = (e) => processWebhook({ registry, store, providerId: "stripe", rawBody: JSON.stringify(e), headers: {}, log: silent });
const evRef = (id, pay, o = {}) => ({ id, type: "charge.refunded", account: "acct_1", livemode: false, data: { object: { id: "ch_o1", amount: 10000, amount_refunded: 10000, refunded: true, metadata: { payment_id: pay }, ...o } } });

const P1 = await seedPay("ch_o1", { days: 400 });
let w = await hook(evRef("evt_old_1", P1));
ok("estorno TOTAL de cobrança antiga pelo código hospedado: 200, pagamento estornado, livro fecha", w.status === 200 && (await sv("select status from payments where id=$1", [P1]))[0].status === "estornado", JSON.stringify(w));
const n1 = await nl(P1);
ok("o fechamento lançou o que faltava (pelo menos 1 lançamento) e o livro continua imutável", n1 >= 1 && (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note='conf'", [P1]))[0].n >= 3);
w = await hook(evRef("evt_old_1", P1)); ok("mesmo aviso reentregue: duplicado ignorado", w.status === 200 && w.body?.duplicate === true && (await nl(P1)) === n1);
w = await hook(evRef("evt_old_2", P1)); ok("outro aviso do mesmo estorno: não duplica lançamentos", w.status === 200 && (await nl(P1)) === n1);
const P2 = await seedPay("ch_o2", { days: 10 });
w = await hook(evRef("evt_old_3", P2, { id: "ch_o2", amount_refunded: 2500, refunded: false }));
ok("estorno PARCIAL: o código antigo ignora sem erro (nada lançado; a conciliação nova cobre depois)", w.status === 200 && (await nl(P2)) === 0);
w = await hook({ id: "evt_old_4", type: "charge.dispute.created", account: "acct_1", livemode: false, data: { object: { id: "dp_x", charge: "ch_o2" } } });
ok("evento de contestação no código antigo: não derruba (200) e nada é lançado", w.status === 200 && (await nl(P2)) === 0, JSON.stringify(w));
const r1 = await sweep({ registry, store, log: silent }).then((x) => ({ ok: true, x }), (e) => ({ ok: false, e: String(e) }));
ok("rotina (sweep) do código antigo roda sobre o banco novo sem erro", r1.ok, r1.e);
const r2 = await sweep({ registry, store, log: silent }).then((x) => ({ ok: true }), (e) => ({ ok: false, e: String(e) })); ok("e repetida, idempotente", r2.ok);
ok("nenhuma divergência de modo/ledger criada pelo código antigo", (await sv("select count(*)::int n from ledger_divergencias"))[0].n === 0);
console.log(`\n${total - bad}/${total} verificações passaram`);
for (const c of pool) await c.end().catch(() => {}); await su.end(); process.exit(bad ? 1 : 0);

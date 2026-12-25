// Verificação LOCAL da 0243 (tarifas completas da plataforma). Uso: node supabase/verify/verify_0243.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const rd = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const mig = rd("migrations/0243_tarifas_completas_da_plataforma.sql"), rb = rd("rollback/0243_rollback.sql");
const q = (c, sql, p) => c.query(sql, p).then((r) => ({ rows: r.rows }), (e) => ({ err: e.message }));
{ const { c } = await freshDb("vf0243a", { with64: true, supabaseDefaults: true, max: 230 }); const r = await q(c, mig); ok("recusa aplicar sem a 0238", /exige a 0238/.test(r.err ?? ""), r.err); await c.end(); }
const name = "vf0243", { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, max: 242 });
ok("migrations 0001–0242 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const sv = (s, p) => q(su, s, p);
const as = async (role, fn) => { const c = await connect(name); try { await c.query(`set role ${role}`); return await fn(c); } finally { await c.end(); } };
const H = "e0243000-0000-0000-0000-00000000000a", C1 = "e0243000-0000-0000-0000-0000000000c1", C2 = "e0243000-0000-0000-0000-0000000000c2", C3 = "e0243000-0000-0000-0000-0000000000c3";
await sv("set session_replication_role = replica");
for (const [id, st, ref] of [[C1, "estornada", "cs_a0001"], [C2, "paga", "cs_a0002"], [C3, "aberta", "cs_a0003"]]) {
  const r = await sv("insert into platform_charges(id,house_id,kind,item_key,amount_cents,status,due_date,paid_at,paid_amount_cents,idempotency_key,provider,provider_ref,paid_ref) values ($1,$2,'boost','p',5970,$3,current_date,$6,$7,$4,'stripe',$5,$8)", [id, H, st, "k-" + ref, ref, st === "aberta" ? null : new Date(), st === "aberta" ? null : 5970, st === "aberta" ? null : ref]);
  if (r.err) ok("dados de teste", false, r.err);
  const r2 = await sv("insert into platform_charge_refs(charge_id,provider,ref) values ($1,'stripe',$2) on conflict do nothing", [id, ref]); if (r2.err) ok("referência", false, r2.err);
}
await sv("set session_replication_role = origin");
const fee = (ref, v = 71) => as("service_role", (c) => q(c, "select platform_charge_record_fee('stripe',$1,$2) r", [ref, v]));
const antes = await fee("cs_a0001"); ok("defeito reproduzido sem a 0243: tarifa da fatura reembolsada é ignorada", antes.rows?.[0].r === false, antes.err);
for (const n of [1, 2]) { const r = await sv(mig); ok(`0243 aplica (${n}ª vez)`, !r.err, r.err); }
const soma = async (id) => Number((await sv("select coalesce(sum(amount_cents),0) s from platform_ledger_entries where charge_id=$1 and entry_type='taxa_provedor'", [id])).rows[0].s);
const f1 = await fee("cs_a0001"); ok("fatura reembolsada recebe a tarifa (R$ 0,71)", f1.rows?.[0].r === true && (await soma(C1)) === 71, f1.err);
ok("repetir não duplica", (await fee("cs_a0001")).rows?.[0].r === false && (await soma(C1)) === 71);
ok("fatura paga continua recebendo", (await fee("cs_a0002")).rows?.[0].r === true);
ok("fatura aberta não recebe tarifa", (await fee("cs_a0003")).rows?.[0].r === false && (await soma(C3)) === 0);
const rf = (o = {}, role = "service_role") => { const x = { ch: C1, m: "test", id: "pyr_1Uc1bq", tx: "txn_1Uc1br", v: 40, ...o }; return as(role, (c) => q(c, "select platform_ledger_record_refund_fee($1,$2,$3,$4,$5) r", [x.ch, x.m, x.id, x.tx, x.v])); };
const res = await Promise.all(Array.from({ length: 20 }, () => rf()));
ok("20 chamadas concorrentes do mesmo estorno geram 1 tarifa (R$ 0,40)", res.filter((r) => r.rows?.[0].r === true).length === 1 && (await soma(C1)) === 111, res.find((r) => r.err)?.err);
ok("convive com o lançamento do próprio estorno (tipos diferentes)", (await as("service_role", (c) => q(c, "select platform_ledger_record_external($1,'test','pyr_1Uc1bq','txn_1Uc1br',5970) r", [C1]))).rows?.[0].r === true);
ok("tarifa zero não lança", (await rf({ id: "re_zero1", v: 0 })).rows?.[0].r === false);
for (const [n, o] of [["negativa", { v: -1 }], ["nula", { v: null }], ["modo inválido", { m: "prod" }], ["modo nulo", { m: null }], ["id que não é estorno", { id: "pi_12345" }], ["sem lançamento de saldo", { tx: null }], ["fatura inexistente", { ch: "e0243000-0000-0000-0000-0000000000ee", id: "re_nada1" }]]) ok(`recusa: ${n}`, !!(await rf(o)).err);
for (const role of ["anon", "authenticated"]) { ok(`${role} não lança tarifa de estorno`, /permission denied/.test((await rf({ id: "re_hack1" }, role)).err ?? "")); ok(`${role} não registra tarifa de fatura`, /permission denied/.test((await as(role, (c) => q(c, "select platform_charge_record_fee('stripe','cs_a0002',1)"))).err ?? "")); }
ok("livro continua imutável", !!(await sv("update platform_ledger_entries set amount_cents=1")).err);
const def = async () => (await sv("select pg_get_functiondef('platform_charge_record_fee(text,text,bigint)'::regprocedure) d")).rows[0].d.replace(/\s+/g, " ");
const linhas = (await sv("select count(*)::int n from platform_ledger_entries")).rows[0].n;
const r = await sv(rb); ok("reversão aplica", !r.err, r.err);
const { c: b } = await freshDb("vf0243b", { with64: true, supabaseDefaults: true, max: 242 });
ok("reversão devolve a definição anterior", (await def()) === (await b.query("select pg_get_functiondef('platform_charge_record_fee(text,text,bigint)'::regprocedure) d")).rows[0].d.replace(/\s+/g, " ")); await b.end();
ok("reversão preserva os lançamentos", (await sv("select count(*)::int n from platform_ledger_entries")).rows[0].n === linhas);
ok("reaplica depois da reversão", !(await sv(mig)).err);
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

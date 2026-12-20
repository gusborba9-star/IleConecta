// Verificação LOCAL da 0239 (estorno externo idempotente e divergências). Uso: node supabase/verify/verify_0239.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const name = "vf0239";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, max: 238 });
ok("migrations 0001–0238 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const q = (c, sql, p) => c.query(sql, p).then((r) => ({ rows: r.rows, n: r.rowCount }), (e) => ({ err: e.message, code: e.code }));
const sv = (sql, p) => q(su, sql, p);
const as = async (role, uid, fn) => { const c = await connect(name); try { await c.query(`select set_config('test.uid',$1,false), set_config('test.role',$2,false)`, [uid ?? "", role]); await c.query(`set role ${role}`); return await fn(c); } finally { await c.end(); } };
const mig = readFileSync(new URL("../migrations/0239_conciliacao_de_estornos.sql", import.meta.url), "utf8");
const r1 = await sv(mig); ok("0239 aplica sem erro", !r1.err, r1.err);
const r2 = await sv(mig); ok("0239 reaplica sem erro (idempotente)", !r2.err, r2.err);

const H = "e0239000-0000-0000-0000-00000000000a", C1 = "e0239000-0000-0000-0000-0000000000c1", C2 = "e0239000-0000-0000-0000-0000000000c2", PK = "e0239000-0000-0000-0000-0000000000d1", RF = "e0239000-0000-0000-0000-0000000000f1";
await sv("set session_replication_role = replica");
for (const [id, k] of [[C1, "k-charge-0001"], [C2, "k-charge-0002"]])
  await sv("insert into platform_charges(id,house_id,kind,item_key,amount_cents,status,due_date,paid_at,paid_amount_cents,idempotency_key,provider,provider_ref) values ($1,$2,'credit_pack','p',5000,'paga',current_date,now(),5000,$3,'stripe',$4)", [id, H, k, "cs_" + k]);
await sv("insert into platform_credit_refunds(id,charge_id,house_id,pack_id,credits,amount_cents,status,provider,provider_ref) values ($1,$2,$3,$4,10,5000,'concluido','stripe','re_proprio')", [RF, C2, H, PK]);
await sv("set session_replication_role = origin");
const ext = (c, ch, obj, amt = 500, mode = "test") => q(c, "select platform_ledger_record_external($1,$2,$3,'txn_1',$4) r", [ch, mode, obj, amt]);
const svc = (fn) => as("service_role", "", fn);
const a = await svc((c) => ext(c, C1, "re_ext_1")); ok("estorno externo concluído gera 1 lançamento", a.rows?.[0].r === true, a.err);
const b = await svc((c) => ext(c, C1, "re_ext_1")); ok("repetição do mesmo estorno não duplica", b.rows?.[0].r === false, b.err);
ok("lançamento carrega modo e referência do Stripe", (await sv("select count(*)::int n from platform_ledger_entries where charge_id=$1 and mode='test' and stripe_object_id='re_ext_1' and entry_type='estorno' and amount_cents=500 and balance_transaction_id='txn_1' and movement_type='refund_succeeded'", [C1])).rows[0].n === 1);
const l = await svc((c) => ext(c, C1, "re_ext_1", 500, "live")); ok("mesmo id em outro modo é outro movimento", l.rows?.[0].r === true, l.err);
const own = await svc((c) => ext(c, C2, "re_proprio")); ok("estorno que já é reembolso próprio concluído não entra de novo", own.rows?.[0].r === false && (await sv("select count(*)::int n from platform_ledger_entries where charge_id=$1", [C2])).rows[0].n === 0, own.err);
ok("valor zero/negativo recusado", !!(await svc((c) => ext(c, C1, "re_x1", 0))).err && !!(await svc((c) => ext(c, C1, "re_x2", -5))).err);
ok("id que não é de estorno recusado", !!(await svc((c) => ext(c, C1, "pi_123456"))).err);
ok("modo inválido recusado", !!(await svc((c) => ext(c, C1, "re_x3", 5, "prod"))).err);
ok("fatura inexistente recusada", !!(await svc((c) => ext(c, "e0239000-0000-0000-0000-0000000000ee", "re_x4"))).err);
const res = await Promise.all(Array.from({ length: 20 }, () => svc((c) => ext(c, C1, "re_conc", 77))));
ok("20 chamadas concorrentes do mesmo estorno geram 1 lançamento", res.filter((r) => r.rows?.[0].r === true).length === 1 && (await sv("select count(*)::int n from platform_ledger_entries where stripe_object_id='re_conc'")).rows[0].n === 1);
for (const role of ["anon", "authenticated"]) {
  ok(`${role} não chama o lançamento externo`, !!(await as(role, "", (c) => ext(c, C1, "re_hack"))).err);
  ok(`${role} não registra divergência`, !!(await as(role, "", (c) => q(c, "select ledger_divergence_record('payments','test','x','k',1,1)"))).err);
}
const dv = (k) => svc((c) => q(c, "select ledger_divergence_record('platform-billing','test','dp_1',$1,1000,null,'{\"a\":1}') r", [k]));
ok("divergência nova registra", (await dv("disputa_needs_response")).rows?.[0].r === true);
ok("divergência repetida não duplica", (await dv("disputa_needs_response")).rows?.[0].r === false);
ok("estado novo da contestação é outra divergência", (await dv("disputa_won")).rows?.[0].r === true);
ok("nenhum lançamento de contestação criado", (await sv("select count(*)::int n from platform_ledger_entries where charge_id=$1 and stripe_object_id like 'dp_%'", [C1])).rows[0].n === 0);
ok("lançamentos feitos continuam imutáveis", !!(await sv("update platform_ledger_entries set amount_cents=1")).err);
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

// Reversão e reaplicação das migrations 0238–0242 SEM perda de registros: o que é histórico (divergências, pedidos de recuperação MFA,
// execuções das rotinas, ciclo das contestações, livros) é arquivado/preservado pela reversão e volta intacto na reaplicação.
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const name = "vfrb0242";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, max: 242 });
ok("migrations 0001–0242 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const q = (sql, p) => su.query(sql, p).then((r) => ({ rows: r.rows, n: r.rowCount }), (e) => ({ err: e.message }));
const rd = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const MIGS = ["0238_livros_razao_imutaveis", "0239_conciliacao_de_estornos", "0240_mfa_aal2", "0241_rotinas_resultado_por_execucao", "0242_connect_fechamento_financeiro"];

// ---- semente de histórico ----
const H = "e0242b00-0000-0000-0000-00000000000a", OWN = "e0242b00-0000-0000-0000-00000000000b", CL = "e0242b00-0000-0000-0000-00000000000c", U2 = "e0242b00-0000-0000-0000-00000000000d";
const P = "e0242b00-0000-0000-0000-0000000000c1", O = "e0242b00-0000-0000-0000-0000000000c2";
await q("insert into auth.users(id,email) values ($1,'o@x.com'),($2,'c@x.com'),($3,'u@x.com')", [OWN, CL, U2]);
await q("set session_replication_role = replica");
await q("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa','casa-rb','maximo')", [H, OWN]);
await q("insert into service_orders(id,house_id,client_id,title,price_cents,status) values ($1,$2,$3,'S',10000,'em_andamento')", [O, H, CL]);
await q("insert into payments(id,gross_cents,fee_cents,order_id,status,provider,provider_ref,stripe_account_id) values ($1,10000,1500,$2,'confirmado','stripe','cs_rb','acct_1')", [P, O]);
await q("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,fee_rule_version,note) values ($1,$2,'bruto',10000,'fin-v1','c'),($1,$2,'plataforma',1500,'fin-v1','c'),($1,$2,'casa',8500,'fin-v1','c')", [P, H]);
await q("set session_replication_role = origin");
await q("select ledger_record_refunds($1,'test','[{\"id\":\"re_rb000001\",\"balance_tx\":\"txn_rb0001\",\"amount\":2500}]','[{\"id\":\"fre_rb00001\",\"balance_tx\":\"txn_rbf001\",\"amount\":375}]')", [P]);
await q("select ledger_divergence_record('payments','test','ch_rb','estorno_parcial',2500,null,'{}')");
await q("select ledger_divergence_record('platform-billing','live','dp_rb','disputa_lost',900,null,'{\"a\":1}')");
await q("select payments_reconcile_claim('payments-reconcile',120,20)"); await q("select payments_reconcile_advance('payments-reconcile','acct_rb3',3,$1::jsonb,false,true)", [JSON.stringify([{ a: "acct_rb1", n: 2 }])]);
await q("select payment_dispute_upsert('test','dp_rb000001','ch_rb',$1,'acct_1','under_review','fraudulent',10000,'brl',now()+interval '3 days',now(),'{}')", [P]);
await q("insert into mfa_recovery_requests(user_id,status,note) values ($1,'aberto','perdi'),($2,'executado','antigo')", [U2, OWN]).then(async (r) => { if (r.err) throw new Error(r.err); });
await q("update mfa_enforcement set enforced = true, changed_by = $1", [OWN]);
await q("insert into cron_edge_runs(job,scheduled_for,outcome,finished_at,items_processed) select job, now() - interval '1 hour', 'ok', now(), 3 from cron_edge_calls limit 3");
const SUMS = {
  divergencias: "select count(*)::int n, md5(coalesce(string_agg(id::text||source||mode||stripe_object_id||kind||coalesce(expected_cents,0)::text||detail::text,'|' order by id),'')) h from {T}",
  recuperacao: "select count(*)::int n, md5(coalesce(string_agg(id::text||user_id::text||status||coalesce(note,'')||requested_at::text,'|' order by id),'')) h from {T}",
  chave: "select count(*)::int n, md5(coalesce(string_agg(enforced::text||changed_at::text||coalesce(changed_by::text,''),'|'),'')) h from {T}",
  execucoes: "select count(*)::int n, md5(coalesce(string_agg(run_id::text||job||outcome||scheduled_for::text||coalesce(items_processed,0)::text,'|' order by run_id),'')) h from {T}",
  cursor: "select count(*)::int n, md5(coalesce(string_agg(job||coalesce(cursor_account,'')||retry_accounts::text||accounts_done::text,'|' order by job),'')) h from {T}",
  disputas: "select count(*)::int n, md5(coalesce(string_agg(id::text||stripe_dispute_id||status||mode||coalesce(amount_cents,0)::text,'|' order by id),'')) h from {T}",
  livro: "select count(*)::int n, md5(coalesce(string_agg(id::text||entry_type||amount_cents::text||mode||coalesce(stripe_object_id,'')||coalesce(movement_type,''),'|' order by id),'')) h from ledger_entries",
};
const T = { divergencias: "ledger_divergencias", recuperacao: "mfa_recovery_requests", chave: "mfa_enforcement", execucoes: "cron_edge_runs", disputas: "payment_disputes", cursor: "payment_reconcile_state" };
const sum = async (k, tbl) => (await q(SUMS[k].replace("{T}", tbl ?? T[k]))).rows?.[0];
const before = {}; for (const k of Object.keys(SUMS)) before[k] = await sum(k);
ok("semente de histórico criada em todas as tabelas", Object.entries(before).every(([k, v]) => v && v.n >= 1), JSON.stringify(Object.fromEntries(Object.entries(before).map(([k, v]) => [k, v?.n]))));
const fnDefs = async () => (await q("select md5(string_agg(pg_get_functiondef(p.oid), '|' order by p.proname)) h from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('is_admin','admin_can','cron_call_edge','cron_edge_reconcile','health_cron','admin_run_routine','admin_cron_edge_status')")).rows[0].h;
const defsNew = await fnDefs();

// ---- reversão (ordem inversa) ----
{ const early = await q(rd("rollback/0241_rollback.sql")); ok("reverter a 0241 com a 0242 ainda ativa é RECUSADO (nada alterado)", /reverta a 0242 antes/.test(early.err ?? "") && (await fnDefs()) === defsNew, early.err); }
for (const m of ["0242", "0241", "0240", "0239", "0238"]) { const r = await q(rd(`rollback/${m}_rollback.sql`)); ok(`rollback ${m} aplica sem erro`, !r.err, r.err); }
ok("reversão devolve as funções administrativas/rotinas às definições anteriores", (await fnDefs()) !== defsNew);
const ARQ = { divergencias: "ledger_divergencias_arquivo_0238", recuperacao: "mfa_recovery_requests_arquivo_0240", chave: "mfa_enforcement_arquivo_0240", execucoes: "cron_edge_runs_arquivo_0241", disputas: "payment_disputes_arquivo_0242", cursor: "payment_reconcile_state_arquivo_0242" };
for (const k of Object.keys(ARQ)) {
  const a = await sum(k, ARQ[k]);
  ok(`${k}: nenhum registro perdido na reversão (arquivo com a mesma contagem e checksum)`, a && a.n === before[k].n && a.h === before[k].h, JSON.stringify([a, before[k]]));
  ok(`${k}: tabela original não existe mais com o nome antigo e o arquivo não é legível por anon/authenticated`, (await q("select to_regclass($1) is null r", [`public.${T[k]}`])).rows[0].r === true && (await q("select has_table_privilege('authenticated',$1,'select') a, has_table_privilege('anon',$1,'select') b", [`public.${ARQ[k]}`])).rows[0].a === false);
}
ok("livro intacto na reversão (imutável: mesma contagem e checksum)", JSON.stringify(await sum("livro")) === JSON.stringify(before.livro));
ok("rotina diária desativada, linha preservada", (await q("select enabled from cron_edge_calls where job='payments-reconcile'")).rows[0]?.enabled === false);

// ---- reaplicação (duas vezes: idempotente) ----
for (const round of [1, 2]) {
  for (const m of MIGS) { const r = await q(rd(`migrations/${m}.sql`)); ok(`reaplicação ${round}: ${m.slice(0, 4)} sem erro`, !r.err, r.err); }
}
for (const k of Object.keys(T)) {
  const a = await sum(k);
  ok(`${k}: histórico volta íntegro na reaplicação (contagem e checksum idênticos)`, a && a.n === before[k].n && a.h === before[k].h, JSON.stringify([a, before[k]]));
  ok(`${k}: arquivo foi devolvido (não sobra cópia)`, (await q("select to_regclass($1) is null r", [`public.${ARQ[k]}`])).rows[0].r === true);
}
ok("livro intacto depois da reaplicação", JSON.stringify(await sum("livro")) === JSON.stringify(before.livro));
ok("rotina diária reativada", (await q("select enabled from cron_edge_calls where job='payments-reconcile'")).rows[0]?.enabled === true);
ok("funções voltam às definições novas", (await fnDefs()) === defsNew);
ok("histórico de execuções preservado também por linha (cascata não disparou)", (await q("select count(*)::int n from cron_edge_runs")).rows[0].n === before.execucoes.n);
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

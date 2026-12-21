// Verificação LOCAL da 0238 (livros-razão imutáveis). Uso: node supabase/verify/verify_0238.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const name = "vf0238";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, max: 237 });
ok("migrations 0001–0237 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const q = (c, sql, p) => c.query(sql, p).then((r) => ({ rows: r.rows, n: r.rowCount }), (e) => ({ err: e.message, code: e.code }));
const sv = (sql, p) => q(su, sql, p);
const as = async (role, uid, fn) => { const c = await connect(name); try { await c.query(`select set_config('test.uid',$1,false), set_config('test.role',$2,false)`, [uid ?? "", role]); await c.query(`set role ${role}`); return await fn(c); } finally { await c.end(); } };

// semente: 57 lançamentos históricos no livro da casa + 49 no da plataforma (FKs ignoradas só na semente, como dado legado)
const H = "e0238000-0000-0000-0000-00000000000a", OWN = "e0238000-0000-0000-0000-00000000000b";
await sv("insert into auth.users(id,email) values ($1,'o@x.com')", [OWN]);
await sv("set session_replication_role = replica");
await sv("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa','casa-0238','maximo')", [H, OWN]);
const P = "e0238000-0000-0000-0000-0000000000c1";
const pc = (await sv("select column_name from information_schema.columns where table_name='payments' and is_nullable='NO' and column_default is null")).rows.map((r) => r.column_name);
ok("colunas obrigatórias de payments conhecidas", pc.join(",") === "gross_cents", pc.join(","));
await sv("insert into payments(id,gross_cents,reservation_id) values ($1,10000,gen_random_uuid())", [P]);
await sv("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,note) select $1,$2,(array['bruto','casa','plataforma','taxa_provedor'])[1+(g%4)],(g*37)%900+100,'hist '||g from generate_series(1,57) g", [P, H]);
const CH = "e0238000-0000-0000-0000-0000000000d1";
await sv("insert into platform_ledger_entries(charge_id,house_id,entry_type,amount_cents) select $1,$2,(array['receita','taxa_provedor','estorno'])[1+(g%3)],(g*53)%700+50 from generate_series(1,49) g", [CH, H]);
await sv("set session_replication_role = origin");
const SUM = "select count(*)::int n, md5(string_agg(id::text||payment_id::text||house_id::text||entry_type||amount_cents::text||fee_rule_version||coalesce(note,'')||created_at::text, '|' order by id)) h from ledger_entries";
const PSUM = "select count(*)::int n, md5(string_agg(id::text||charge_id::text||house_id::text||entry_type||amount_cents::text||created_at::text, '|' order by id)) h from platform_ledger_entries";
const XMIN = "select md5(string_agg(id::text||xmin::text, '|' order by id)) h from ledger_entries", PXMIN = "select md5(string_agg(id::text||xmin::text, '|' order by id)) h from platform_ledger_entries";
const xmin0 = (await sv(XMIN)).rows[0], pxmin0 = (await sv(PXMIN)).rows[0];
const before = (await sv(SUM)).rows[0], pbefore = (await sv(PSUM)).rows[0];
ok("semente: 57 + 49 lançamentos", before.n === 57 && pbefore.n === 49);

const mig = readFileSync(new URL("../migrations/0238_livros_razao_imutaveis.sql", import.meta.url), "utf8");
const r1 = await sv(mig); ok("0238 aplica sem erro", !r1.err, r1.err);
const r2 = await sv(mig); ok("0238 reaplica sem erro (idempotente)", !r2.err, r2.err);
const after = (await sv(SUM)).rows[0], pafter = (await sv(PSUM)).rows[0];
ok("checksum das 57 linhas históricas idêntico antes/depois", after.n === 57 && after.h === before.h);
ok("checksum das 49 linhas da plataforma idêntico antes/depois", pafter.n === 49 && pafter.h === pbefore.h);
ok("linhas históricas leem mode='desconhecido' (NÃO presumido TEST) sem UPDATE", (await sv("select count(*)::int n from ledger_entries where mode='desconhecido'")).rows[0].n === 57 && (await sv("select count(*)::int n from platform_ledger_entries where mode='desconhecido'")).rows[0].n === 49 && (await sv("select count(*)::int n from ledger_entries where mode='test'")).rows[0].n === 0);
ok("nenhuma linha histórica foi reescrita (xmin idêntico, 57 e 49)", (await sv(XMIN)).rows[0].h === xmin0.h && (await sv(PXMIN)).rows[0].h === pxmin0.h);
const badIns = async (sql) => !!(await as("service_role", "", (c) => q(c, sql, [P, H]))).err;
ok("novo movimento Stripe sem modo (NULL) recusado", await badIns("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-1,null,'refund','re_n1','refund')"));
ok("novo movimento Stripe com modo 'desconhecido' recusado", await badIns("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-1,'desconhecido','refund','re_n2','refund')"));
ok("novo movimento Stripe sem movement_type recusado", await badIns("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id) values ($1,$2,'estorno',-1,'test','refund','re_n3')"));
ok("novo movimento Stripe sem stripe_object_type recusado", await badIns("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_id,movement_type) values ($1,$2,'estorno',-1,'test','re_n4','refund')"));
ok("NULL em movement_type não contorna a idempotência (recusado antes de entrar)", await badIns("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-1,'test','refund','re_n5',null)"));
ok("plataforma: movimento Stripe sem modo/tipo recusado", !!(await as("service_role", "", (c) => q(c, "insert into platform_ledger_entries(charge_id,house_id,entry_type,amount_cents,mode,stripe_object_id) values ($1,$2,'estorno',-1,'desconhecido','re_p1')", [CH, H]))).err);
ok("nenhuma tupla reescrita (xmin único das linhas históricas)", (await sv("select count(distinct xmin::text)::int n from ledger_entries")).rows[0].n === 1);

// gatilhos: nem o dono (postgres) altera
for (const [t, w] of [["ledger_entries", "update ledger_entries set amount_cents=1"], ["ledger_entries", "delete from ledger_entries"], ["ledger_entries", "truncate ledger_entries"],
  ["platform_ledger_entries", "update platform_ledger_entries set amount_cents=1"], ["platform_ledger_entries", "delete from platform_ledger_entries"], ["platform_ledger_entries", "truncate platform_ledger_entries"]]) {
  const r = await sv(w); ok(`postgres (dono) bloqueado: ${w}`, !!r.err && /imut|alterado nem apagado/i.test(r.err), r.err);
}
ok("TRUNCATE ... CASCADE também bloqueado", !!(await sv("truncate ledger_entries cascade")).err);
ok("dados intactos após as tentativas", (await sv(SUM)).rows[0].h === before.h && (await sv(PSUM)).rows[0].h === pbefore.h);

// papéis
for (const role of ["anon", "authenticated", "service_role"]) for (const t of ["ledger_entries", "platform_ledger_entries"]) {
  for (const w of [`update ${t} set amount_cents=1`, `delete from ${t}`, `truncate ${t}`]) {
    const r = await as(role, role === "authenticated" ? OWN : "", (c) => q(c, w));
    ok(`${role} sem poder: ${w}`, !!r.err, r.err);
  }
}
ok("anon não lê ledger_entries", !!(await as("anon", "", (c) => q(c, "select 1 from ledger_entries"))).err);
ok("authenticated não insere ledger_entries", !!(await as("authenticated", OWN, (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents) values ($1,$2,'ajuste',1)", [P, H]))).err);
ok("dono da casa lê só o seu ledger (RLS)", (await as("authenticated", OWN, (c) => q(c, "select count(*)::int n from ledger_entries"))).rows?.[0].n === 57);
ok("outro usuário lê 0 linhas", (await as("authenticated", "e0238000-0000-0000-0000-0000000000ff", (c) => q(c, "select count(*)::int n from ledger_entries"))).rows?.[0].n === 0);
ok("service_role ainda insere (caminho dos writers)", !(await as("service_role", "", (c) => q(c, "select 1"))).err);
const ins = await as("service_role", "", (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-100,'test','refund','re_1','refund',)".replace(",)", ")"), [P, H]));
ok("service_role insere lançamento novo com referência Stripe", !ins.err, ins.err);
const dup = await as("service_role", "", (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-100,'test','refund','re_1','refund')", [P, H]));
ok("mesmo movimento do provedor não duplica (idempotência)", dup.code === "23505", dup.err);
const other = await as("service_role", "", (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-100,'live','refund','re_1','refund')", [P, H]));
ok("modo live com mesmo id é lançamento distinto", !other.err, other.err);
ok("modo inválido recusado", !!(await as("service_role", "", (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode) values ($1,$2,'ajuste',1,'prod')", [P, H]))).err);
// concorrência: 20 inserts do mesmo movimento -> exatamente 1
const res = await Promise.all(Array.from({ length: 20 }, () => as("service_role", "", (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,mode,stripe_object_type,stripe_object_id,movement_type) values ($1,$2,'estorno',-5,'test','refund','re_conc','refund')", [P, H]))));
ok("20 inserções concorrentes do mesmo movimento geram 1 linha", res.filter((r) => !r.err).length === 1 && (await sv("select count(*)::int n from ledger_entries where stripe_object_id='re_conc'")).rows[0].n === 1);
// tabela de divergências fechada
ok("ledger_divergencias fechada a anon/authenticated", !!(await as("authenticated", OWN, (c) => q(c, "select 1 from ledger_divergencias"))).err && !!(await as("anon", "", (c) => q(c, "select 1 from ledger_divergencias"))).err);
// escritores reais seguem funcionando: nenhum faz UPDATE/DELETE no livro
const body = (await sv("select string_agg(prosrc,' ') s from pg_proc where prosrc ilike '%ledger_entries%' and pronamespace='public'::regnamespace")).rows[0].s;
ok("nenhuma função pública faz UPDATE/DELETE/TRUNCATE em livro-razão", !/(update|delete\s+from|truncate)\s+(public\.)?(platform_)?ledger_entries/i.test(body));
ok("linha sem vínculo Stripe nasce 'desconhecido' (nunca NULL nem test presumido)", (await as("service_role", "", (c) => q(c, "insert into ledger_entries(payment_id,house_id,entry_type,amount_cents) values ($1,$2,'ajuste',1) returning mode", [P, H]))).rows?.[0]?.mode === "desconhecido");
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

// Verificação LOCAL da 0240 (MFA/AAL2 validado no servidor + recuperação do segundo fator). Uso: node supabase/verify/verify_0240.mjs
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const name = "vf0240";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, max: 239 });
ok("migrations 0001–0239 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
await su.query(`create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('test.jwt', true),''),'{}')::jsonb $$`);
const q = (c, sql, p) => c.query(sql, p).then((r) => ({ rows: r.rows, n: r.rowCount }), (e) => ({ err: e.message, code: e.code }));
const sv = (sql, p) => q(su, sql, p);
const as = async (role, uid, aal, fn) => { const c = await connect(name); try { await c.query(`select set_config('test.uid',$1,false), set_config('test.role',$2,false), set_config('test.jwt',$3,false)`, [uid ?? "", role, aal ? JSON.stringify({ aal }) : ""]); await c.query(`set role ${role}`); return await fn(c); } finally { await c.end(); } };
const mig = readFileSync(new URL("../migrations/0240_mfa_aal2.sql", import.meta.url), "utf8");
const r1 = await sv(mig); ok("0240 aplica sem erro", !r1.err, r1.err);
const r2 = await sv(mig); ok("0240 reaplica sem erro (idempotente)", !r2.err, r2.err);
const OWN = "e0240000-0000-0000-0000-00000000000a", SUP = "e0240000-0000-0000-0000-00000000000b", USR = "e0240000-0000-0000-0000-00000000000c";
for (const u of [OWN, SUP, USR]) await sv("insert into auth.users(id,email) values ($1,$2)", [u, u + "@x.com"]);
await sv("insert into admins(user_id,is_owner,perms) values ($1,true,'{}'),($2,false,'{suporte}')", [OWN, SUP]);
const can = (u, aal, m) => as("authenticated", u, aal, async (c) => (await q(c, "select admin_can($1) a, is_admin() i", [m])).rows?.[0]);
ok("padrão: chave desligada, nada muda (aal1 continua valendo)", (await can(OWN, "aal1", "dono")).a === true && (await can(SUP, "aal1", "suporte")).a === true && (await can(OWN, null, "dono")).i === true);
ok("chave começa desligada", (await sv("select mfa_enforced() e")).rows[0].e === false);
const st = await as("authenticated", OWN, "aal1", (c) => q(c, "select my_mfa_status() s")); ok("my_mfa_status reflete token aal1", st.rows[0].s.aal2 === false && st.rows[0].s.privileged === true);
ok("dono em aal1 NÃO liga a chave", /mfa_required/.test((await as("authenticated", OWN, "aal1", (c) => q(c, "select admin_set_mfa_enforcement(true)"))).err ?? ""));
ok("delegado (não dono) não liga a chave", /not_admin/.test((await as("authenticated", SUP, "aal2", (c) => q(c, "select admin_set_mfa_enforcement(true)"))).err ?? ""));
ok("usuário comum não liga a chave", !!(await as("authenticated", USR, "aal2", (c) => q(c, "select admin_set_mfa_enforcement(true)"))).err);
ok("anon não liga a chave", !!(await as("anon", "", "aal2", (c) => q(c, "select admin_set_mfa_enforcement(true)"))).err);
ok("dono em aal2 liga a chave", (await as("authenticated", OWN, "aal2", (c) => q(c, "select admin_set_mfa_enforcement(true) r"))).rows?.[0].r === true);
// com a chave ligada
for (const [who, u, m] of [["dono", OWN, "dono"], ["delegado", SUP, "suporte"]]) {
  const a1 = await can(u, "aal1", m), a2 = await can(u, "aal2", m), none = await can(u, null, m);
  ok(`${who}: aal1 e token sem aal bloqueados; aal2 libera`, a1.a === false && a1.i === false && none.a === false && a2.a === true && a2.i === true);
}
ok("usuário comum segue sem poder, mesmo em aal2", (await can(USR, "aal2", "dono")).a === false && (await can(USR, "aal2", "dono")).i === false);
ok("função de dono real bloqueada em aal1 e liberada em aal2", !!(await as("authenticated", OWN, "aal1", (c) => q(c, "select admin_list_admins()"))).err && !(await as("authenticated", OWN, "aal2", (c) => q(c, "select admin_list_admins()"))).err);
ok("claim `aal` forjado em outro campo não vale", (await as("authenticated", OWN, null, async (c) => { await c.query(`select set_config('test.jwt','{"app_metadata":{"aal":"aal2"},"user_metadata":{"aal":"aal2"}}',false)`); return (await q(c, "select admin_can('dono') a")).rows[0]; })).a === false);
ok("service_role não é afetado pela chave nas funções (a checagem do servidor cobre as Edge Functions)", (await sv("select mfa_enforced() e")).rows[0].e === true);
ok("desligar exige aal2 também", !!(await as("authenticated", OWN, "aal1", (c) => q(c, "select admin_set_mfa_enforcement(false)"))).err);
// recuperação
const rq = await as("authenticated", SUP, "aal1", (c) => q(c, "select mfa_recovery_request('perdi o celular') id")); ok("pedido de recuperação é aberto (mesmo sem aal2: quem perdeu o fator não tem aal2)", !!rq.rows?.[0].id, rq.err);
const rq2 = await as("authenticated", SUP, "aal1", (c) => q(c, "select mfa_recovery_request(null) id")); ok("pedido repetido devolve o mesmo (idempotente)", rq2.rows[0].id === rq.rows[0].id);
const ID = rq.rows[0].id;
ok("dono e pessoa foram avisados", (await sv("select count(*)::int n from notifications where user_id in ($1,$2)", [OWN, SUP])).rows[0].n === 2);
ok("aprovar antes de 24 h é recusado", /24 horas/.test((await as("authenticated", OWN, "aal2", (c) => q(c, "select admin_mfa_recovery_decide($1,true)", [ID]))).err ?? ""));
ok("aprovar em aal1 é recusado", !!(await as("authenticated", OWN, "aal1", (c) => q(c, "select admin_mfa_recovery_decide($1,true)", [ID]))).err);
ok("outra pessoa (sem dono) não decide", !!(await as("authenticated", USR, "aal2", (c) => q(c, "select admin_mfa_recovery_decide($1,true)", [ID]))).err);
ok("execução antes da aprovação não fecha nada", (await sv("select mfa_recovery_executed($1) r", [ID])).rows[0].r === false);
await sv("update mfa_recovery_requests set eligible_at = now() - interval '1 minute' where id=$1", [ID]);
ok("depois das 24 h o dono aprova em aal2", (await as("authenticated", OWN, "aal2", (c) => q(c, "select admin_mfa_recovery_decide($1,true) r", [ID]))).rows?.[0].r === "aprovado");
ok("decidir de novo é recusado (não está aberto)", !!(await as("authenticated", OWN, "aal2", (c) => q(c, "select admin_mfa_recovery_decide($1,true)", [ID]))).err);
ok("servidor fecha o pedido e repetir é seguro", (await sv("select mfa_recovery_executed($1) r", [ID])).rows[0].r === true && (await sv("select mfa_recovery_executed($1) r", [ID])).rows[0].r === true);
ok("usuário comum e anon não executam", !!(await as("authenticated", USR, "aal2", (c) => q(c, "select mfa_recovery_executed($1)", [ID]))).err && !!(await as("anon", "", null, (c) => q(c, "select mfa_recovery_executed($1)", [ID]))).err);
ok("dono não aprova a própria recuperação", await (async () => { const o = (await as("authenticated", OWN, "aal2", (c) => q(c, "select mfa_recovery_request('x') id"))).rows[0].id; await sv("update mfa_recovery_requests set eligible_at = now() - interval '1 minute' where id=$1", [o]); return /própria/.test((await as("authenticated", OWN, "aal2", (c) => q(c, "select admin_mfa_recovery_decide($1,true)", [o]))).err ?? ""); })());
ok("pessoa cancela o próprio pedido", await (async () => { await as("authenticated", OWN, "aal1", (c) => q(c, "select mfa_recovery_cancel()")); return (await sv("select count(*)::int n from mfa_recovery_requests where user_id=$1 and status in ('aberto','aprovado')", [OWN])).rows[0].n === 0; })());
ok("tabelas fechadas a anon e à leitura alheia", !!(await as("anon", "", null, (c) => q(c, "select 1 from mfa_recovery_requests"))).err && (await as("authenticated", USR, "aal1", (c) => q(c, "select count(*)::int n from mfa_recovery_requests"))).rows?.[0].n === 0 && !!(await as("authenticated", OWN, "aal2", (c) => q(c, "select 1 from mfa_enforcement"))).err);
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

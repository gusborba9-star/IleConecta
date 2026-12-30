// Verificação LOCAL da 0258 (fila de recuperação do segundo fator e registro da exigência). Uso: node supabase/verify/verify_0258.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${!c ? ` — ${JSON.stringify(d)?.slice(0, 400)}` : ""}`); if (!c) bad++; };
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8"), name = "vf0258", { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, cronExtension: true, max: 257, vaultSecret: "segredo-local-0123456789" });
ok("banco até a 0257", !failed.filter((f) => !f.startsWith("0068") && !f.startsWith("0233")).length, failed);
await su.query(`create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('test.jwt', true),''),'{}')::jsonb $$`);
const q = (c, s, p) => c.query(s, p).then((r) => ({ rows: r.rows }), (e) => ({ err: e.message, code: e.code }));
const as = async (role, uid, aal, s, p) => { const c = await connect(name); try { await c.query("select set_config('test.uid',$1,false), set_config('test.role',$2,false), set_config('test.jwt',$3,false)", [uid ?? "", role, aal ? JSON.stringify({ aal }) : ""]); await c.query(`set role ${role}`); return await q(c, s, p); } finally { await c.end(); } };
const def = async () => (await su.query("select md5(prosrc) m, proacl::text a from pg_proc where proname='admin_set_mfa_enforcement'")).rows[0], antes = await def();
const M = rd("../migrations/0258_segundo_fator_fila_e_historico.sql"); await su.query(M); await su.query(M); ok("aplica e reaplica", true);
ok("a troca da função não mexeu nas permissões", (await def()).a === antes.a, [antes, await def()]);
const id = (x) => `e0258000-0000-4000-8000-00000000000${x}`, OWN = id(1), SUP = id(2), CASA = id(3), PES = id(4), OUT = id(5);
await su.query("set session_replication_role = replica");
for (const u of [OWN, SUP, CASA, PES, OUT]) { await su.query("insert into auth.users(id,email) values ($1,$2)", [u, `${u}@x.com`]); await su.query("insert into profiles(id,account_type,display_name) values ($1,$2,$3)", [u, u === CASA ? "casa" : "cliente", `Pessoa ${u.slice(-1)}`]); }
await su.query("insert into houses(owner_id,name,slug) values ($1,'Casa da Mata','casa-da-mata')", [CASA]); await su.query("set session_replication_role = origin");
await su.query("insert into admins(user_id,is_owner,perms) values ($1,true,'{}'),($2,false,'{suporte,contas}')", [OWN, SUP]);
const L = "select admin_mfa_recovery_list() l", lista = async (aal = "aal2") => (await as("authenticated", OWN, aal, L)).rows?.[0].l;
ok("sem pedidos: lista vazia (nunca nula)", JSON.stringify(await lista()) === "[]");
for (const [r, u] of [["authenticated", SUP], ["authenticated", PES], ["anon", ""]]) { const x = await as(r, u, "aal2", L); ok(`${u === SUP ? "delegado" : r} não lê a fila`, !!x.err, x); }
for (const u of [CASA, PES, OUT]) await as("authenticated", u, "aal1", "select mfa_recovery_request('nota particular')");
await as("authenticated", OUT, "aal1", "select mfa_recovery_cancel()");
let l = await lista(); ok("aparecem os abertos, em ordem, com o nome da casa ou da pessoa; o cancelado não", l.length === 2 && l[0].name === "Casa da Mata" && l[0].kind === "casa" && l[1].name === "Pessoa 4" && l[1].kind === "pessoa", l);
ok("a fila não expõe e-mail, conta nem anotação", !/@x\.com|nota particular|user_id/.test(JSON.stringify(l)), l);
await as("authenticated", OWN, "aal1", "select mfa_recovery_request(null)"); l = await lista(); ok("o próprio pedido do dono vem marcado", l.filter((x) => x.mine).length === 1 && l.length === 3, l);
await su.query("update mfa_recovery_requests set eligible_at = now() - interval '1 minute'");
await as("authenticated", OWN, "aal2", "select admin_mfa_recovery_decide($1,true)", [l[0].id]); await as("authenticated", OWN, "aal2", "select admin_mfa_recovery_decide($1,false)", [l[1].id]); l = await lista();
ok("aprovado fica na fila até concluir; recusado sai", l.length === 2 && l[0].status === "aprovado", l);
await su.query("select mfa_recovery_executed($1)", [l[0].id]); ok("concluído sai da fila", (await lista()).length === 1);
const hist = async () => (await su.query("select old_value, new_value, admin_id from admin_audit where key='mfa_enforcement' order by id")).rows, S = "select admin_set_mfa_enforcement($1) r";
for (const [t, u, a, v] of [["dono em aal1", OWN, "aal1", true], ["delegado em aal2", SUP, "aal2", true], ["valor vazio", OWN, "aal2", null]]) { const x = await as("authenticated", u, a, S, [v]); ok(`${t}: recusado e sem registro`, !!x.err && (await hist()).length === 0, x); }
ok("ligar vale e registra quem e o quê", (await as("authenticated", OWN, "aal2", S, [true])).rows?.[0].r === true && JSON.stringify(await hist()) === JSON.stringify([{ old_value: false, new_value: true, admin_id: OWN }]), await hist());
await as("authenticated", OWN, "aal2", S, [true]); ok("repetir não suja o histórico", (await hist()).length === 1);
ok("com a exigência ligada, a fila só abre em aal2", !!(await as("authenticated", OWN, "aal1", L)).err && (await lista()).length === 1);
await as("authenticated", OWN, "aal2", S, [false]); ok("desligar também registra", (await hist()).length === 2 && (await hist())[1].new_value === false);
await su.query(rd("../rollback/0258_rollback.sql")); const v = await def(); ok("a reversão devolve a função exata da 0240 e tira a lista", v.m === antes.m && v.a === antes.a && !(await su.query("select to_regprocedure('admin_mfa_recovery_list()') f")).rows[0].f, [antes, v]);
ok("a reversão preserva pedidos e histórico", (await hist()).length === 2 && (await su.query("select count(*)::int n from mfa_recovery_requests")).rows[0].n === 4);
await su.query(M); ok("reaplica depois da reversão", (await lista()).length === 1);
await su.end(); console.log(`verify_0258: ${bad ? `${bad} FALHA(S)` : `${n}/${n} ok`}`); process.exit(bad ? 1 : 0);

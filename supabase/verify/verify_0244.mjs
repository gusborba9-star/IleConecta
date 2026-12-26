// Verificação LOCAL da 0244. Uso: node supabase/verify/verify_0244.mjs (PG em 127.0.0.1:5544). A prova contra o Realtime real é a fase tempo-real de pilha_real.mjs.
import { readFileSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${d ? ` — ${d}` : ""}`); if (!c) bad++; };
const rd = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8"), mig = rd("migrations/0244_tempo_real_sem_sinal_ao_visitante.sql"), rb = rd("rollback/0244_rollback.sql");
const { c } = await freshDb("vf0244", { with64: true, supabaseDefaults: true, max: 230 }); const q = async (s, p) => { try { return await c.query(s, p); } catch (e) { return { err: e.message }; } };
const U = "e0244000-0000-4000-8000-000000000001", V = "e0244000-0000-4000-8000-000000000002";
await c.query("set session_replication_role = replica"); await c.query("insert into public.live_pings(user_id, topic, at) values ($1,'messages',now()),($2,'orders',now())", [U, V]); await c.query("set session_replication_role = origin");
const como = async (papel, uid, s) => { await c.query("begin"); await c.query("select set_config('request.jwt.claims',$1,true), set_config('test.uid',$2,true)", [JSON.stringify(uid ? { sub: uid, role: papel } : { role: papel }), uid ?? ""]); await c.query(`set local role ${papel}`); const r = await q(s); await c.query("rollback"); return r; };
ok("antes: visitante não tem permissão (é o que gera o aviso vazio)", /permission denied/.test((await como("anon", null, "select 1 from public.live_pings")).err ?? ""));
for (const i of [1, 2]) { const r = await q(mig); ok(`aplica (${i}ª vez)`, !r.err, r.err); }
const a = await como("anon", null, "select * from public.live_pings"); ok("visitante consulta e não recebe nenhuma linha", a.rowCount === 0, a.err);
const u = await como("authenticated", U, "select user_id from public.live_pings"); ok("cada pessoa continua vendo só a própria linha", u.rowCount === 1 && u.rows[0].user_id === U, u.err);
for (const [t, s] of [["inserir", `insert into public.live_pings(user_id, topic) values ('${U}','refunds')`], ["alterar", "update public.live_pings set at = now()"], ["apagar", "delete from public.live_pings"]]) ok(`visitante não pode ${t}`, /permission denied/.test((await como("anon", null, s)).err ?? ""));
await c.query("alter table public.live_pings disable row level security"); ok("recusa aplicar se a regra de linha estiver desligada", /exige a RLS/.test((await q(mig)).err ?? "")); await c.query("alter table public.live_pings enable row level security");
ok("reversão volta ao estado anterior", !(await q(rb)).err && /permission denied/.test((await como("anon", null, "select 1 from public.live_pings")).err ?? ""));
console.log(`\n${n - bad}/${n} verificações passaram`); await c.end(); process.exit(bad ? 1 : 0);

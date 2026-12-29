// Verificação LOCAL da 0256 (espera do aviso no celular). Uso: node supabase/verify/verify_0256.mjs (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${!c ? ` — ${JSON.stringify(d).slice(0, 500)}` : ""}`); if (!c) bad++; };
const rd = (p) => readFileSync(new URL(p, import.meta.url), "utf8"), { c, failed } = await freshDb("vf0256", { with64: true, supabaseDefaults: true, cronExtension: true, max: 255, vaultSecret: "segredo-local-0123456789" });
ok("banco até a 0255", !failed.filter((f) => !f.startsWith("0068") && !f.startsWith("0233")).length, failed);
const U = "e0256000-0000-4000-8000-000000000001"; await c.query("set session_replication_role = replica"); await c.query("insert into auth.users(id,email) values ($1,'a@x.com')", [U]); await c.query("insert into profiles(id,account_type,display_name) values ($1,'cliente','Ana')", [U]); await c.query("insert into push_subscriptions(user_id,endpoint,p256dh,auth) values ($1,'https://push.local/a','p','a')", [U]); await c.query("set session_replication_role = origin");
// o pg_net local vira uma testemunha: guarda o que foi pedido
await c.query("create table pedidos(url text, headers jsonb, body jsonb, ms int)"); const args = (await c.query("select oid::regprocedure::text s from pg_proc where pronamespace='net'::regnamespace and proname='http_post'")).rows; for (const a of args) await c.query(`drop function ${a.s}`);
await c.query("create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into public.pedidos values (url, headers, body, timeout_milliseconds) returning 1::bigint $$");
const avisa = async (t) => { await c.query("delete from pedidos"); await c.query("insert into notifications(user_id, text, href) values ($1,$2,'/x')", [U, t]); return (await c.query("select * from pedidos")).rows; };
const sem = (r) => JSON.stringify(r.map(({ ms, ...x }) => x)), meta = async () => (await c.query("select prosecdef, proconfig, proacl::text, md5(regexp_replace(prosrc, ',\\s*timeout_milliseconds := 15000', '')) m from pg_proc where proname='notify_push'")).rows[0];
const a = await avisa("Oi"), m0 = await meta(); ok("antes: um pedido, com 5 s", a.length === 1 && a[0].ms === 5000, a);
await c.query(rd("../migrations/0256_aviso_no_celular_espera_15s.sql")); await c.query(rd("../migrations/0256_aviso_no_celular_espera_15s.sql"));
const b = await avisa("Oi"); ok("depois (e reaplicada): o mesmo pedido, com 15 s", b.length === 1 && b[0].ms === 15000 && sem(a) === sem(b), [a, b]); ok("nada mais mudou na função (corpo, dono do acesso, permissões)", JSON.stringify(await meta()) === JSON.stringify(m0), [m0, await meta()]);
await c.query("insert into notification_prefs(user_id, discreet) values ($1, true) on conflict (user_id) do update set discreet = true", [U]); const d = await avisa("Segredo"); ok("modo discreto continua sem revelar o texto", d[0]?.body.text === "Você tem uma novidade." && !JSON.stringify(d).includes("Segredo"), d);
await c.query(rd("../rollback/0256_rollback.sql")); const v = await avisa("Oi"); ok("a reversão volta aos 5 s", v[0]?.ms === 5000, v);
await c.end(); console.log(`verify_0256: ${bad ? `${bad} FALHA(S)` : `${n}/${n} ok`}`); process.exit(bad ? 1 : 0);

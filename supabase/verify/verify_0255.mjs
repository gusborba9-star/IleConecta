// Verificação LOCAL da 0255 e da ORDEM DAS JANELAS. Uso: node supabase/verify/verify_0255.mjs (PG em 127.0.0.1:5544)
// Aplica as etapas na ordem de scripts/promocao/plano.json e, em cada parada, procura função que cite tabela, visão, tipo ou função que ainda não existe:
// o plpgsql só acusa isso quando a linha roda. Depois prova o caso real: pagamento que chega tarde é confirmado, lançado e devolvido, antes e depois da 0242 e da reversão dela.
import { readFileSync, readdirSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; console.log(`${c ? "PASS" : "FAIL"} ${t}${!c && d ? ` — ${String(typeof d === "string" ? d : JSON.stringify(d)).slice(0, 600)}` : ""}`); if (!c) bad++; };
const raiz = new URL("../../", import.meta.url).pathname, rd = (p) => readFileSync(raiz + p, "utf8"), PLANO = JSON.parse(rd("scripts/promocao/plano.json"));
const arq = (dir, x) => `supabase/${dir}/${readdirSync(`${raiz}supabase/${dir}`).find((f) => f.startsWith(`${x}_`))}`, mig = (x) => rd(arq("migrations", x)).replace(/create extension[^;]*(pg_cron|pg_net|supabase_vault)[^;]*;/gi, "");
const { c, failed } = await freshDb("vf0255", { with64: true, supabaseDefaults: true, cronExtension: true, max: 230, vaultSecret: "segredo-local-0123456789" }); ok("banco até a 0230", !failed.filter((f) => !f.startsWith("0068")).length, failed.join());
await c.query("insert into vault.secrets(name, secret) values ('edge_base_url','https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/')");
// A citação que se protege sozinha: só roda depois de conferir com to_regclass que a tabela existe.
const PROTEGIDAS = new Set(["tax_id_keep_until>payment_disputes"]);
const soltas = async () => (await c.query(`select distinct p.proname || '>' || m[1] x from pg_proc p, regexp_matches(regexp_replace(p.prosrc, '--[^\\n]*', '', 'g'), '\\mpublic\\.([a-z_][a-z0-9_]*)', 'g') m where p.pronamespace = 'public'::regnamespace
  and not exists (select 1 from pg_proc q where q.pronamespace = p.pronamespace and q.proname = m[1]) and not exists (select 1 from pg_class k where k.relnamespace = p.pronamespace and k.relname = m[1]) and not exists (select 1 from pg_type t where t.typnamespace = p.pronamespace and t.typname = m[1]) order by 1`)).rows.map((r) => r.x).filter((x) => !PROTEGIDAS.has(x));
const antes = await soltas(); ok("0230: nenhuma função cita objeto que não existe", antes.length === 0, antes);
const id = (x) => `e0255000-0000-4000-8000-0000000000${x}`, H = id("a1"), rep = async (f) => { await c.query("set session_replication_role = replica"); try { await f(); } finally { await c.query("set session_replication_role = origin"); } };
const servico = async (sql, p) => { await c.query("begin"); try { await c.query("select set_config('request.jwt.claims','{\"role\":\"service_role\"}',true)"); const r = (await c.query(sql, p)).rows[0]; await c.query("commit"); return r; } catch (e) { await c.query("rollback"); return { r: `ERRO ${e.message}` }; } };
await rep(async () => { for (const [k, u] of [["casa", id("0a")], ["ana", id("0b")]]) { await c.query("insert into auth.users(id,email) values ($1,$2)", [u, `${k}@x.com`]); await c.query("insert into profiles(id,account_type,display_name) values ($1,$2,$3)", [u, k === "casa" ? "casa" : "cliente", k]); } await c.query("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa Prova','casa-prova-0255','maximo')", [H, id("0a")]); });
let s = 10; async function atrasado() {
  const src = id(++s), pid = id(++s), ref = `cs_${s}`; await rep(async () => { await c.query("insert into service_orders(id,house_id,client_id,title,price_cents,status) values ($1,$2,$3,'Banho',10000,'cancelado')", [src, H, id("0b")]); await c.query("insert into payments(id,order_id,provider,provider_ref,stripe_account_id,gross_cents,fee_cents,status,fee_rule_version) values ($1,$2,'stripe',$3,'acct_1',10000,400,'falhou','v2-2026-10')", [pid, src, ref]); });
  const conf = (await servico("select confirm_payment_for($1,'stripe',$2,'acct_1') r", [pid, ref])).r; if (conf !== "reembolso_pendente") return conf;
  const dev = await servico("select case when r.id is null then complete_cancel_refund($1) else complete_refund(r.id) end r from (select 1) z left join refund_requests r on r.payment_id=$1 and r.status='aprovado'", [pid]); if (String(dev.r).startsWith("ERRO")) return dev.r;
  return (await c.query("select string_agg(entry_type || ':' || v, ',' order by entry_type) x from (select entry_type, sum(amount_cents)::int v from ledger_entries where payment_id=$1 group by 1) z", [pid])).rows[0].x;
}
ok("antes de tudo, o pagamento atrasado é devolvido", !(await atrasado()).startsWith("ERRO"));
let certo = null; for (const e of PLANO.etapas) {
  for (const m of e.migrations) {
    if (m === "0255") { const f = await soltas(), r = await atrasado(); ok("o defeito existe sem a 0255, e a conferência o acha", f.join() === "ledger_open_late_payment>ledger_house_of_payment" && /ledger_house_of_payment\(uuid\) does not exist/.test(r), [f, r]); }
    let erro = ""; await c.query(mig(m)).catch((x) => { erro = x.message; }); if (erro) ok(`${m} aplica`, false, erro);
  }
  const f = await soltas(); ok(`${e.etapa} (${e.migrations.at(0)}…${e.migrations.at(-1)}): nenhuma função cita objeto que não existe`, f.length === 0, f);
  const r = await atrasado(); if (e.etapa === "P6") certo = r; ok(`${e.etapa}: pagamento atrasado é confirmado e devolvido${certo ? ", e o livro zera" : ""}`, certo ? r === certo && /(^|,)casa:0(,|$)/.test(r) && /(^|,)plataforma:0(,|$)/.test(r) : !r.startsWith("ERRO"), r);
}
const def = async () => (await c.query("select md5(pg_get_functiondef('public.ledger_house_of_payment(uuid)'::regprocedure)) || coalesce((select string_agg(a::text, ',' order by a::text) from unnest((select proacl from pg_proc where oid = 'public.ledger_house_of_payment(uuid)'::regprocedure)) a), '') x")).rows[0].x;
const da0242 = await def(); await c.query(mig("0255")); ok("a 0255 depois da 0242 não muda nada (função e permissões iguais)", (await def()) === da0242);
const p = (await c.query("select has_function_privilege('anon','ledger_house_of_payment(uuid)','execute') a, has_function_privilege('authenticated','ledger_house_of_payment(uuid)','execute') b, has_function_privilege('service_role','ledger_house_of_payment(uuid)','execute') c")).rows[0]; ok("só o servidor executa", !p.a && !p.b && p.c, p);
await c.query(rd(arq("rollback", "0257"))); // a 0257 depende da 0242 e sai antes dela
await c.query(rd(arq("rollback", "0242"))); ok("reverter a 0242 (janela C) não traz o defeito de volta", (await atrasado()) === certo && !(await soltas()).length, await soltas());
await c.query(mig("0242")); await c.query(rd(arq("rollback", "0255"))); ok("reverter a 0255 com a 0242 ativa não remove a função dela", (await atrasado()) === certo);
await c.query(rd(arq("rollback", "0242"))); await c.query(rd(arq("rollback", "0255"))); ok("reverter as duas volta ao estado de antes da 0255", (await soltas()).join() === "ledger_open_late_payment>ledger_house_of_payment"); await c.query(mig("0255")); ok("e reaplicar corrige de novo", (await atrasado()) === certo);
await c.end(); console.log(`verify_0255: ${bad ? `${bad} FALHA(S)` : `${n}/${n} ok`}`); process.exit(bad ? 1 : 0);

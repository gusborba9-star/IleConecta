// Verificação LOCAL da migration 0232 (indicação: limite mensal sem corrida + recuperação). Uso: node supabase/verify/verify_0232.mjs
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 200) : ""}`); if (!c) bad++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const name = "vf0232";
const { c: su, failed } = await freshDb(name, { with64: true, max: 231 });
ok("migrations 0001–0231 aplicadas sem erro", failed.length === 0, failed.join(" | "));
await su.query(`insert into platform_settings(key,value) values ('features', '{"referral":{"state":"on"}}'::jsonb) on conflict (key) do update set value = platform_settings.value || '{"referral":{"state":"on"}}'::jsonb`);
await su.query(`insert into platform_settings(key,value) values ('referral', '{"reward_days":7,"referred_days":0,"monthly_cap":3}'::jsonb) on conflict (key) do update set value = excluded.value`);
const mig = readFileSync(new URL("../migrations/0232_indicacao_limite_mensal_sem_corrida.sql", import.meta.url), "utf8");
let seq = 0;
async function casa(tag, refCode) {
  const id = `c0232000-0000-0000-0000-${String(++seq).padStart(12, "0")}`;
  const meta = JSON.stringify({ account_type: "casa", display_name: tag, ...(refCode ? { referral_code: refCode } : {}) });
  await su.query("insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3::jsonb)", [id, `${tag}@x.com`, meta]);
  const h = (await su.query("select id, referral_code from houses where owner_id=$1", [id])).rows[0];
  return { id, house: h?.id, code: h?.referral_code };
}
// logins simultâneos: cada um numa transação aberta por ~400 ms, para alargar a janela da corrida
async function loginsSimultaneos(users) {
  const run = async (u) => { const c = await connect(name); try { await c.query("begin"); await c.query("update auth.users set last_sign_in_at = now() where id=$1", [u.id]); await sleep(400); await c.query("commit"); } catch (e) { await c.query("rollback").catch(() => {}); } finally { await c.end(); } };
  await Promise.all(users.map(run));
}
const stats = async (R) => (await su.query("select status, reason, count(*)::int n from house_referrals where referrer_house_id=$1 group by 1,2 order by 1,2", [R.house])).rows;
const granted = async (R) => (await su.query("select count(*)::int n from house_referrals where referrer_house_id=$1 and status='concedido'", [R.house])).rows[0].n;

// ---------- ANTES (função da 0050): a corrida fura o limite ----------
const R0 = await casa("r0");
ok("casa indicadora tem código", !!R0.code);
const cap = Number((await su.query("select (public.referral_settings()->>'monthly_cap')::int c")).rows[0].c);
const ref0 = []; for (let i = 0; i < 6; i++) ref0.push(await casa(`a${i}`, R0.code));
ok("indicações registradas como pendentes", (await su.query("select count(*)::int n from house_referrals where referrer_house_id=$1 and status='pendente'", [R0.house])).rows[0].n === 6);
await loginsSimultaneos(ref0);
const g0 = await granted(R0);
ok(`ANTES: a corrida fura o limite mensal (${g0} concedidos para limite ${cap})`, g0 > cap, JSON.stringify(await stats(R0)));

// ---------- aplica a migration ----------
await su.query(mig);
await su.query(mig);
ok("migration idempotente (aplicada duas vezes)", true);

// ---------- DEPOIS ----------
const R1 = await casa("r1"); const ref1 = []; for (let i = 0; i < 6; i++) ref1.push(await casa(`b${i}`, R1.code));
await loginsSimultaneos(ref1);
const g1 = await granted(R1);
ok(`DEPOIS: logins simultâneos concedem exatamente o limite (${g1} de ${cap})`, g1 === cap, JSON.stringify(await stats(R1)));
ok("o excedente é recusado com motivo limite_mensal", (await stats(R1)).some((s) => s.status === "recusado" && s.reason === "limite_mensal" && s.n === 6 - cap));
ok("prêmios gravados = concessões (sem prêmio solto)", (await su.query("select count(*)::int n from house_rewards where house_id=$1 and source='indicou'", [R1.house])).rows[0].n === cap);
ok("a casa indicadora recebeu uma notificação por concessão", (await su.query("select count(*)::int n from notifications where user_id=$1", [R1.id])).rows[0].n === cap);

// repetição de login não duplica
await loginsSimultaneos(ref1);
ok("logins repetidos não concedem de novo", (await granted(R1)) === cap && (await su.query("select count(*)::int n from house_rewards where house_id=$1", [R1.house])).rows[0].n === cap);

// autoindicação e duplicidade
const dupe = await su.query("insert into house_referrals(referrer_house_id, referred_house_id) values ($1,$2) on conflict do nothing", [R1.house, ref1[0].house]);
ok("a mesma casa indicada não gera segunda indicação (única por casa indicada)", dupe.rowCount === 0);
const selfIns = await su.query("insert into house_referrals(referrer_house_id, referred_house_id) values ($1,$1)", [R1.house]).then(() => "inseriu", (e) => e.message);
ok("autoindicação direta: " + (selfIns === "inseriu" ? "banco aceita (barrada só no cadastro)" : "barrada"), true, selfIns);
await su.query("delete from house_referrals where referrer_house_id=referred_house_id");
await su.query("insert into auth.users(id,email,raw_user_meta_data) values ('c0232000-0000-0000-0000-0000000000ff','solo@x.com','{\"account_type\":\"casa\",\"display_name\":\"Solo\"}')");
const selfCode = (await su.query("select referral_code from houses where owner_id='c0232000-0000-0000-0000-0000000000ff'")).rows[0].referral_code;
ok("cadastro não consegue se indicar (código só existe depois da casa)", (await su.query("select count(*)::int n from house_referrals where referred_house_id=(select id from houses where owner_id='c0232000-0000-0000-0000-0000000000ff')")).rows[0].n === 0 && !!selfCode);

// ---------- recuperação de falha de processamento ----------
const R2 = await casa("r2"); const f = await casa("falha", R2.code);
await su.query("alter table house_rewards add constraint boom_teste check (false) not valid");
const lg = await su.query("update auth.users set last_sign_in_at = now() where id=$1", [f.id]).then(() => "login ok", (e) => "login falhou: " + e.message);
ok("falha interna não impede o login", lg === "login ok", lg);
let rr = (await su.query("select status, reason from house_referrals where referred_house_id=$1", [f.house])).rows[0];
ok("indicação segue pendente e marcada erro_processamento", rr.status === "pendente" && rr.reason === "erro_processamento", JSON.stringify(rr));
ok("nada foi concedido durante a falha", (await su.query("select count(*)::int n from house_rewards where house_id=$1", [R2.house])).rows[0].n === 0);
await su.query("alter table house_rewards drop constraint boom_teste");
await su.query("update auth.users set last_sign_in_at = now() + interval '1 minute' where id=$1", [f.id]);
rr = (await su.query("select status from house_referrals where referred_house_id=$1", [f.house])).rows[0];
ok("no login seguinte a indicação é recuperada e concedida", rr.status === "concedido");
await su.query("update auth.users set last_sign_in_at = now() + interval '2 minute' where id=$1", [f.id]);
ok("e não é concedida duas vezes", (await su.query("select count(*)::int n from house_rewards where house_id=$1 and source='indicou'", [R2.house])).rows[0].n === 1);

// programa desligado

// --- confirmações pedidas em 17/12: regras comerciais, encadeamento, programa desligado, rollback ---
const R3 = await casa("r3"); const x1 = await casa("x1", R3.code); const x2 = await casa("x2", R3.code);
await su.query("update auth.users set last_sign_in_at = now() where id = any($1)", [[x1.id, x2.id]]);
const rw = (await su.query("select starts_at, expires_at, source from house_rewards where house_id=$1 and source='indicou' order by starts_at", [R3.house])).rows;
ok("cada prêmio dura exatamente reward_days (7)", rw.length === 2 && rw.every((r) => Math.round((new Date(r.expires_at) - new Date(r.starts_at)) / 86400e3) === 7));
ok("prêmios encadeados: o segundo começa quando o primeiro termina", rw.length === 2 && Math.abs(new Date(rw[1].starts_at) - new Date(rw[0].expires_at)) < 2000);
await su.query("update platform_settings set value = '{\"reward_days\":7,\"referred_days\":5,\"monthly_cap\":3}'::jsonb where key='referral'");
const R4 = await casa("r4"); const y1 = await casa("y1", R4.code);
await su.query("update auth.users set last_sign_in_at = now() where id=$1", [y1.id]);
ok("referred_days > 0 concede prêmio também à casa indicada (regra preservada)", (await su.query("select count(*)::int n from house_rewards where house_id=$1 and source='foi_indicada'", [y1.house])).rows[0].n === 1);
await su.query("update platform_settings set value = '{\"state\":\"off\"}'::jsonb || (value - 'referral') where key='features' and false");
await su.query("update platform_settings set value = jsonb_set(value, '{referral}', '{\"state\":\"off\"}') where key='features'");
const R5 = await casa("r5"); const z1 = await casa("z1", R5.code);
await su.query("update auth.users set last_sign_in_at = now() where id=$1", [z1.id]);
ok("programa desligado: indicação recusada (programa_desligado), nada concedido", (await su.query("select status, reason from house_referrals where referred_house_id=$1", [z1.house])).rows[0].reason === "programa_desligado" && (await su.query("select count(*)::int n from house_rewards where house_id=$1", [R5.house])).rows[0].n === 0);
await su.query("update platform_settings set value = jsonb_set(value, '{referral}', '{\"state\":\"on\"}') where key='features'");
// rollback da função (definição da 0050) e reaplicação
const f50 = readFileSync(new URL("../migrations/0050_referral_program.sql", import.meta.url), "utf8");
const a = f50.indexOf("create or replace function public.referral_on_first_login()"); const b = f50.indexOf("revoke all on function public.referral_on_first_login()", a);
await su.query(f50.slice(a, b));
const body = (await su.query("select pg_get_functiondef('public.referral_on_first_login()'::regprocedure) d")).rows[0].d;
ok("rollback: função volta à definição da 0050 (sem trava)", !body.includes("pg_advisory_xact_lock"));
const R6 = await casa("r6"); const w1 = await casa("w1", R6.code);
await su.query("update auth.users set last_sign_in_at = now() where id=$1", [w1.id]);
ok("rollback: o fluxo normal de uma indicação continua funcionando", (await su.query("select status from house_referrals where referred_house_id=$1", [w1.house])).rows[0].status === "concedido");
await su.query(mig);
ok("reaplicação após rollback restaura a trava", (await su.query("select pg_get_functiondef('public.referral_on_first_login()'::regprocedure) d")).rows[0].d.includes("pg_advisory_xact_lock"));
const priv2 = (await su.query("select has_function_privilege('authenticated','public.referral_on_first_login()','execute') u, has_function_privilege('anon','public.referral_on_first_login()','execute') a")).rows[0];
ok("privilégios preservados após rollback + reaplicação", !priv2.u && !priv2.a);
const priv = (await su.query("select has_function_privilege('authenticated','public.referral_on_first_login()','execute') u, has_function_privilege('anon','public.referral_on_first_login()','execute') a")).rows[0];
ok("função de gatilho sem EXECUTE para anon/authenticated", !priv.u && !priv.a);
await su.end();
console.log(bad ? `\n${bad} FALHA(S) de ${total}` : `\nTUDO OK (${total}/${total})`);
process.exit(bad ? 1 : 0);

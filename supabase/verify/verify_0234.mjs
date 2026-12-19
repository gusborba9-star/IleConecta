// Verificação LOCAL da migration 0234 (rotinas de funções de borda robustas). Uso: node supabase/verify/verify_0234.mjs
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
import { maxSimultaneas, minutosDoDia } from "../../scripts/nivelamento/cronExpr.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 260) : ""}`); if (!c) bad++; };
const name = "vf0234";
const { c: su, failed } = await freshDb(name, { with64: true, max: 233, supabaseDefaults: true, cronExtension: true });
ok("migrations 0001–0233 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const MIG = readFileSync(new URL("../migrations/0234_rotinas_de_funcoes_robustas.sql", import.meta.url), "utf8");
const ROLL = readFileSync(new URL("../rollback/0234_rollback.sql", import.meta.url), "utf8");
const run = async (uid, role, sql, p) => { const c = await connect(name); try { await c.query(`select set_config('test.uid',$1,false), set_config('test.role',$2,false)`, [uid ?? "", role]); await c.query(`set role ${role}`); return await c.query(sql, p); } finally { await c.end(); } };
const err = (pr) => pr.then(() => null, (x) => x.message);
const q = async (sql, p) => (await su.query(sql, p)).rows;
const jobs = async () => Object.fromEntries((await q("select jobname, schedule, command from cron.job")).map((j) => [j.jobname, j]));

// O stub padrão do harness tem a assinatura curta; aqui usamos a assinatura REAL do pg_net (5 parâmetros) e registramos cada requisição.
await su.query(`drop function if exists net.http_post(text, jsonb, jsonb);
  create sequence net._stub_req_seq;
  create table net._stub_requests (id bigint primary key, url text, body jsonb, params jsonb, headers jsonb, timeout_milliseconds int, created timestamptz default now());
  create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds int default 5000) returns bigint language plpgsql as $$ declare v bigint := nextval('net._stub_req_seq'); begin insert into net._stub_requests(id,url,body,params,headers,timeout_milliseconds) values (v,url,body,params,headers,timeout_milliseconds); return v; end $$;`);

// ---------- estado antes
const antes = await jobs();
ok("antes: refund-sweep e promotions-tick só existem no hospedado (não são recriados pelas migrations)", !antes["refund-sweep"] && !antes["promotions-tick"]);
ok("antes: recovery-queue estava */10 no repositório", antes["recovery-queue"]?.schedule === "*/10 * * * *");

// ---------- aplica (duas vezes: idempotente)
await su.query(MIG); await su.query(MIG);
ok("0234 aplica e reaplica sem erro", true);
const J = await jobs();
const net6 = ["refund-sweep", "recovery-queue", "video-sweep", "run-account-deletions", "purge-expired-files", "platform-billing-sweep"];
ok("as 6 rotinas agora chamam cron_call_edge (sem net.http_post direto)", net6.every((n) => J[n] && new RegExp(`cron_call_edge\\('${n}'\\)`).test(J[n].command) && !/http_post/.test(J[n].command)));
ok("refund-sweep e promotions-tick passam a ser versionados", !!J["refund-sweep"] && !!J["promotions-tick"] && !!J["health-check"]);
ok("recovery-queue fica */5 como no hospedado", J["recovery-queue"].schedule === "2-59/5 * * * *");
const sim = maxSimultaneas(net6.map((n) => ({ nome: n, schedule: J[n].schedule })));
ok("nunca duas chamadas a funções de borda no mesmo minuto (24 h)", sim.max === 1, JSON.stringify(sim));
const sched = (n) => minutosDoDia(J[n].schedule);
ok("frequências preservadas: refund 144/dia, recovery e video 288/dia, deletions 24/dia, diárias 1/dia", sched("refund-sweep").length === 144 && sched("recovery-queue").length === 288 && sched("video-sweep").length === 288 && sched("run-account-deletions").length === 24 && sched("purge-expired-files").length === 1 && sched("platform-billing-sweep").length === 1);
const heavy = ["promotions-tick", "health-check"];
ok("promotions-tick e health-check fora de :00/:15/:30/:45", heavy.every((n) => sched(n).every((t) => ![0, 15, 30, 45].includes(t % 60))));
ok("frequências de promotions-tick (96/dia) e health-check (144/dia) preservadas", sched("promotions-tick").length === 96 && sched("health-check").length === 144);
const cfg = await q("select * from cron_edge_calls order by job");
ok("config: 6 rotinas, timeout 30 s, URLs https dos Supabase, segredos só por NOME", cfg.length === 6 && cfg.every((c) => c.timeout_ms === 30000 && /^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1\/[a-z-]+$/.test(c.url) && !/eyJ|sb_secret|sk_/.test(JSON.stringify(c))));
ok("os cabeçalhos/corpos equivalem aos comandos antigos", cfg.find((c) => c.job === "recovery-queue").body.action === "process_queue" && cfg.find((c) => c.job === "video-sweep").body.action === "sweep" && cfg.find((c) => c.job === "run-account-deletions").body.action === "run_deletions" && cfg.find((c) => c.job === "refund-sweep").header_name === "x-cron-secret");

// ---------- disparo
await su.query("insert into vault.secrets(name, secret) values ('cron_secret','segredo-de-teste-1')");
const id1 = (await q("select cron_call_edge('refund-sweep') id"))[0].id;
const rq = (await q("select * from net._stub_requests where id=$1", [id1]))[0];
ok("dispara com timeout_milliseconds explícito de 30000", rq.timeout_milliseconds === 30000);
ok("envia o segredo do cofre no cabeçalho certo e a URL da função", rq.headers["x-cron-secret"] === "segredo-de-teste-1" && /\/functions\/v1\/payments$/.test(rq.url) && rq.headers["Content-Type"] === "application/json");
let st = (await q("select * from cron_edge_state where job='refund-sweep'"))[0];
ok("estado fica 'pendente' com o id da requisição", st.last_outcome === "pendente" && String(st.last_request_id) === String(id1));
ok("rotina desconhecida ou desligada: nada dispara", (await q("select cron_call_edge('nao-existe') r"))[0].r === null);

// ---------- reconciliação: sucesso
await su.query("insert into net._http_response(id,status_code,timed_out) values ($1,200,false)", [id1]);
await su.query("select cron_edge_reconcile()");
st = (await q("select * from cron_edge_state where job='refund-sweep'"))[0];
ok("resposta 200 → ok, zera falhas, registra last_ok_at", st.last_outcome === "ok" && st.last_status === 200 && st.consecutive_failures === 0 && st.last_ok_at);
ok("sucesso não gera anomalia", (await q("select count(*)::int n from cron_edge_anomalies"))[0].n === 0);

// ---------- reconciliação: falhas (timeout, 401, 500, erro de rede) incrementam e deixam rastro
const falha = async (job, resp, esperado) => {
  const id = (await q("select cron_call_edge($1) id", [job]))[0].id;
  await su.query("insert into net._http_response(id,status_code,timed_out,error_msg) values ($1,$2,$3,$4)", [id, resp.s, resp.t ?? false, resp.e ?? null]);
  await su.query("select cron_edge_reconcile()");
  const s = (await q("select * from cron_edge_state where job=$1", [job]))[0];
  ok(`falha '${esperado}' é registrada e conta`, s.last_outcome === esperado && s.consecutive_failures >= 1, JSON.stringify(s));
  return s;
};
await falha("recovery-queue", { s: null, t: true, e: "Timeout of 30000 ms reached" }, "timeout");
await falha("video-sweep", { s: 401 }, "http_401");
await falha("run-account-deletions", { s: 500 }, "http_500");
await falha("purge-expired-files", { s: null, e: "Could not resolve host" }, "erro_rede");
ok("anomalias registradas: 4 (uma por falha)", (await q("select count(*)::int n from cron_edge_anomalies"))[0].n === 4, JSON.stringify(await q("select job,outcome from cron_edge_anomalies")));
// falhas consecutivas e recuperação
for (let i = 0; i < 2; i++) { const id = (await q("select cron_call_edge('video-sweep') id"))[0].id; await su.query("insert into net._http_response(id,status_code) values ($1,500)", [id]); await su.query("select cron_edge_reconcile()"); }
ok("falhas seguidas acumulam (3)", (await q("select consecutive_failures c from cron_edge_state where job='video-sweep'"))[0].c === 3);
{ const id = (await q("select cron_call_edge('video-sweep') id"))[0].id; await su.query("insert into net._http_response(id,status_code) values ($1,200)", [id]); await su.query("select cron_edge_reconcile()"); }
ok("um sucesso zera o contador (recuperação)", (await q("select consecutive_failures c, last_outcome o from cron_edge_state where job='video-sweep'"))[0].c === 0);

// ---------- sem resposta
{
  const id = (await q("select cron_call_edge('platform-billing-sweep') id"))[0].id;
  await su.query("select cron_edge_reconcile()");
  ok("sem resposta recente continua pendente (não vira falha cedo)", (await q("select last_outcome o from cron_edge_state where job='platform-billing-sweep'"))[0].o === "pendente");
  await su.query("update cron_edge_state set last_requested_at = now() - interval '10 minutes' where job='platform-billing-sweep'");
  await su.query("select cron_edge_reconcile()");
  const s = (await q("select last_outcome o, consecutive_failures c from cron_edge_state where job='platform-billing-sweep'"))[0];
  ok("sem resposta após timeout+2 min vira 'sem_resposta' (nada se perde em silêncio)", s.o === "sem_resposta" && s.c === 1);
}
// ---------- uma rotina reconcilia as demais (diárias não dependem do próprio ciclo)
{
  const id = (await q("select cron_call_edge('purge-expired-files') id"))[0].id;
  await su.query("insert into net._http_response(id,status_code) values ($1,200)", [id]);
  await q("select cron_call_edge('video-sweep')");
  ok("a chamada de OUTRA rotina reconcilia a pendência (rotinas diárias ficam em dia)", (await q("select last_outcome o from cron_edge_state where job='purge-expired-files'"))[0].o === "ok");
}
// ---------- falha de envio nunca derruba a rotina
{
  await su.query("alter table net._stub_requests rename to _stub_requests_x");
  const r = await err(q("select cron_call_edge('video-sweep') r"));
  await su.query("alter table net._stub_requests_x rename to _stub_requests");
  const s = (await q("select last_outcome o from cron_edge_state where job='video-sweep'"))[0];
  ok("erro ao enviar não propaga exceção e fica como 'erro_envio'", r === null && s.o === "erro_envio");
}
// ---------- teto de anomalias
await su.query("insert into cron_edge_anomalies(job,outcome) select 'x','http_500' from generate_series(1,700)");
{ const id = (await q("select cron_call_edge('refund-sweep') id"))[0].id; await su.query("insert into net._http_response(id,status_code) values ($1,500)", [id]); await su.query("select cron_edge_reconcile()"); }
ok("anomalias ficam limitadas a ~500 linhas", (await q("select count(*)::int n from cron_edge_anomalies"))[0].n <= 501);

// ---------- permissões
await su.query("insert into auth.users(id,email) values ('a0234000-0000-0000-0000-000000000001','dono@x.com'),('a0234000-0000-0000-0000-000000000002','comum@x.com')");
await su.query("insert into admins(user_id,is_owner,perms) values ('a0234000-0000-0000-0000-000000000001', true, '{}')");
for (const role of ["anon", "authenticated"]) {
  for (const fn of ["cron_call_edge('refund-sweep')", "cron_edge_reconcile()"]) ok(`${role} NÃO executa ${fn.split("(")[0]}`, (await err(run("a0234000-0000-0000-0000-000000000002", role, `select public.${fn}`))) !== null);
  for (const t of ["cron_edge_calls", "cron_edge_state", "cron_edge_anomalies"]) ok(`${role} NÃO lê ${t}`, (await err(run("a0234000-0000-0000-0000-000000000002", role, `select * from public.${t}`))) !== null);
}
ok("anon NÃO executa admin_cron_edge_status", (await err(run(null, "anon", "select public.admin_cron_edge_status()"))) !== null);
ok("pessoa comum autenticada é barrada no painel", /restrita/.test(await err(run("a0234000-0000-0000-0000-000000000002", "authenticated", "select public.admin_cron_edge_status()"))));
const painel = (await run("a0234000-0000-0000-0000-000000000001", "authenticated", "select public.admin_cron_edge_status() r")).rows[0].r;
ok("dono vê as 6 rotinas e a contagem de anomalias, sem segredos", painel.rotinas.length === 6 && typeof painel.anomalias_24h === "number" && !/segredo-de-teste|x-cron-secret|filsjhnf/.test(JSON.stringify(painel)));
const defs = (await q("select p.proname, p.prosecdef, p.proconfig::text cfg from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('cron_call_edge','cron_edge_reconcile','admin_cron_edge_status')"));
ok("funções SECURITY DEFINER com search_path fixo", defs.length === 3 && defs.every((d) => d.prosecdef && /search_path/.test(d.cfg)));
ok("RLS ligado nas 3 tabelas", (await q("select count(*)::int n from pg_class where relname in ('cron_edge_calls','cron_edge_state','cron_edge_anomalies') and relrowsecurity"))[0].n === 3);
// ---------- compatibilidade com o painel (admin_run_routine roda o comando do agendador)
await su.query("alter table cron.job add column if not exists dummy int; create table if not exists cron.job_run_details (jobid bigint, status text, start_time timestamptz default now())");
{
  const n0 = (await q("select count(*)::int n from net._stub_requests"))[0].n;
  const r = (await run("a0234000-0000-0000-0000-000000000001", "authenticated", "select admin_run_routine('refund-sweep') r")).rows[0].r;
  ok("'Rodar agora' do painel continua funcionando e dispara 1 chamada", r.ok === true && (await q("select count(*)::int n from net._stub_requests"))[0].n === n0 + 1, JSON.stringify(r));
}

// ---------- reversão
await su.query(ROLL); await su.query(ROLL);
const R = await jobs();
ok("reversão repetível devolve as 8 rotinas à definição hospedada", /http_post/.test(R["refund-sweep"].command) && R["refund-sweep"].schedule === "*/10 * * * *" && R["recovery-queue"].schedule === "*/5 * * * *" && R["video-sweep"].schedule === "*/5 * * * *" && R["promotions-tick"].schedule === "*/15 * * * *" && R["health-check"].schedule === "*/10 * * * *" && R["run-account-deletions"].schedule === "20 * * * *");
ok("reversão remove funções e tabelas novas", (await q("select count(*)::int n from pg_proc where proname in ('cron_call_edge','cron_edge_reconcile','admin_cron_edge_status')"))[0].n === 0 && (await q("select to_regclass('public.cron_edge_calls') r"))[0].r === null);
// reaplica depois da reversão: volta ao estado novo
await su.query(MIG);
ok("reaplicar depois da reversão funciona", (await jobs())["video-sweep"].schedule === "4-59/5 * * * *");
await su.end();
console.log(`\n${total - bad}/${total} verificações ok`);
process.exit(bad ? 1 : 0);

// Verificação LOCAL da 0241 (resultado persistente por execução das rotinas de borda). Uso: node supabase/verify/verify_0241.mjs
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 240) : ""}`); if (!c) bad++; };
const name = "vf0241";
const { c: su, failed } = await freshDb(name, { with64: true, max: 240, supabaseDefaults: true, cronExtension: true });
ok("migrations 0001–0240 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const MIG = readFileSync(new URL("../migrations/0241_rotinas_resultado_por_execucao.sql", import.meta.url), "utf8");
const ROLL = readFileSync(new URL("../rollback/0241_rollback.sql", import.meta.url), "utf8");
const q = async (sql, p) => (await su.query(sql, p)).rows;
const err = (pr) => pr.then(() => null, (x) => x.message);
const as = async (uid, role, sql, p, aal = "aal2") => { const c = await connect(name); try { await c.query(`select set_config('test.uid',$1,false), set_config('test.role',$2,false), set_config('test.jwt',$3,false)`, [uid ?? "", role, JSON.stringify({ aal })]); await c.query(`set role ${role}`); return await c.query(sql, p); } finally { await c.end(); } };
await su.query(`create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('test.jwt', true),''),'{}')::jsonb $$`);
// pg_net com a assinatura real (5 parâmetros), registrando cada requisição
await su.query(`drop function if exists net.http_post(text, jsonb, jsonb);
  create sequence net._stub_req_seq; create table net._stub_requests (id bigint primary key, url text, body jsonb, headers jsonb, timeout_milliseconds int);
  create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds int default 5000) returns bigint language plpgsql as $$ declare v bigint := nextval('net._stub_req_seq'); begin insert into net._stub_requests(id,url,body,headers,timeout_milliseconds) values (v,url,body,headers,timeout_milliseconds); return v; end $$;
  create table if not exists cron.job_run_details (jobid bigint, start_time timestamptz, status text);`);
await su.query(readFileSync(new URL("../migrations/0234_rotinas_de_funcoes_robustas.sql", import.meta.url), "utf8")).catch(() => {});
await su.query("insert into vault.secrets(name, secret) values ('cron_secret','segredo-de-teste-1'),('push_webhook_secret','x'),('platform_billing_cron_secret','y'),('recovery_cron_secret','z'),('edge_base_url','https://filsjhnfrpnqukedlkhf.supabase.co'),('video_cron_secret','w')");
const e1 = await err(su.query(MIG)); ok("0241 aplica sem erro", e1 === null, e1);
const e2 = await err(su.query(MIG)); ok("0241 reaplica sem erro (idempotente)", e2 === null, e2);
const reqCount = async () => Number((await q("select count(*)::int n from net._stub_requests"))[0].n);
const run = async (job) => (await q("select * from cron_edge_runs where job=$1 order by started_at desc limit 1", [job]))[0];
const resp = (id, s, t = false, e = null) => su.query("insert into net._http_response(id,status_code,timed_out,error_msg) values ($1,$2,$3,$4)", [id, s, t, e]);
const fresh = async () => { await su.query("delete from cron_edge_runs; update cron_edge_state set last_outcome=null, consecutive_failures=0, last_ok_at=null; delete from cron_edge_anomalies"); };
const minuteGuard = async () => { const s = (await q("select extract(second from now())::int s"))[0].s; if (s > 52) await new Promise((r) => setTimeout(r, (61 - s) * 1000)); };

// ---- disparo: uma execução por minuto, run_id enviado, trava com validade
await fresh(); await minuteGuard();
const n0 = await reqCount();
const id1 = (await q("select cron_call_edge('refund-sweep') id"))[0].id;
let r = await run("refund-sweep"); const rq = (await q("select * from net._stub_requests where id=$1", [id1]))[0]; const R1 = r;
ok("dispara e registra a execução como 'executando' com trava e id da requisição", r.outcome === "executando" && r.trigger === "cron" && String(r.request_id) === String(id1) && r.lease_until > new Date());
ok("a função recebe o run_id no corpo e o timeout de 30 s segue explícito", rq.body.run_id === r.run_id && rq.timeout_milliseconds === 30000 && rq.headers["x-cron-secret"] === "segredo-de-teste-1");
ok("disparo duplicado no mesmo minuto não repete a chamada", (await q("select cron_call_edge('refund-sweep') id"))[0].id === null && (await reqCount()) === n0 + 1 && (await q("select count(*)::int n from cron_edge_runs where job='refund-sweep'"))[0].n === 1);
await su.query("update cron_edge_runs set scheduled_for = scheduled_for - interval '5 minutes' where run_id=$1", [r.run_id]);
ok("execução anterior ainda com trava: nova é registrada como ignorada_sobreposicao e NÃO chama a função", (await q("select cron_call_edge('refund-sweep') id"))[0].id === null && (await reqCount()) === n0 + 1 && (await q("select count(*)::int n from cron_edge_runs where job='refund-sweep' and outcome='ignorada_sobreposicao'"))[0].n === 1);
ok("enfileirar NÃO é sucesso: estado segue 'pendente' e nenhum ok foi gravado", (await q("select last_outcome, last_ok_at from cron_edge_state where job='refund-sweep'"))[0].last_outcome === "pendente" && (await q("select last_ok_at from cron_edge_state where job='refund-sweep'"))[0].last_ok_at === null);

// ---- HTTP 2xx não conclui; o relatório da função conclui
await resp(id1, 200); await su.query("select cron_edge_reconcile()");
r = R1; ok("HTTP 200 sozinho mantém 'executando' (a função ainda não relatou)", (await q("select outcome, http_status from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "executando" && (await q("select http_status from cron_edge_runs where run_id=$1", [r.run_id]))[0].http_status === 200);
const fin = async (id, out, p = 5, f = 0, s = 1, d = "{}") => (await as(null, "service_role", "select cron_run_finish($1,$2,$3,$4,$5,$6) r", [id, out, p, f, s, d])).rows[0].r;
ok("a função relata conclusão: ok, duração e itens gravados, estado ok", await fin(r.run_id, "ok") === true);
let x = (await q("select * from cron_edge_runs where run_id=$1", [r.run_id]))[0];
ok("execução concluída com itens e sem trava", x.outcome === "ok" && x.items_processed === 5 && x.items_skipped === 1 && x.duration_ms >= 0 && x.lease_until === null && x.finished_at);
ok("estado: last_outcome ok, falhas zeradas, last_ok_at preenchido", await (async () => { const s = (await q("select * from cron_edge_state where job='refund-sweep'"))[0]; return s.last_outcome === "ok" && s.consecutive_failures === 0 && s.last_ok_at; })());
ok("relatório repetido não muda nada (idempotente)", await fin(r.run_id, "falhou") === false && (await q("select outcome from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "ok");
ok("relatório de execução desconhecida é recusado em silêncio", await fin("e0241000-0000-0000-0000-000000000001", "ok") === false);

// ---- falhas
const next = async (job) => { await su.query("update cron_edge_runs set scheduled_for = scheduled_for - interval '2 days' - make_interval(secs => (random()*1000000)::int) where job=$1 and scheduled_for > now() - interval '1 day'", [job]); return (await q("select cron_call_edge($1) id", [job]))[0].id; };
let id = await next("refund-sweep"); r = await run("refund-sweep");
await resp(id, 500); await su.query("select cron_edge_reconcile()");
ok("HTTP 500 → falhou, falha contada, anomalia registrada", (await q("select outcome, http_status from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "falhou" && (await q("select consecutive_failures from cron_edge_state where job='refund-sweep'"))[0].consecutive_failures === 1 && (await q("select count(*)::int n from cron_edge_anomalies where job='refund-sweep'"))[0].n === 1);
id = await next("refund-sweep"); r = await run("refund-sweep");
await resp(id, 0 || null, true, "Timeout reached"); await su.query("select cron_edge_reconcile()");
ok("timeout do chamador → timeout_do_chamador (a trava segue: a função pode ainda concluir)", (await q("select outcome, lease_until > now() l from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "timeout_do_chamador" && (await q("select lease_until > now() l from cron_edge_runs where run_id=$1", [r.run_id]))[0].l === true);
ok("função termina DEPOIS do timeout do chamador e relata: o resultado real corrige o registro", await fin(r.run_id, "ok", 3, 0, 0) === true && (await q("select outcome from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "ok" && (await q("select consecutive_failures from cron_edge_state where job='refund-sweep'"))[0].consecutive_failures === 0);
id = await next("refund-sweep"); r = await run("refund-sweep");
ok("relato com falhas parciais → parcial (não conta como falha seguida, mas não é ok)", await fin(r.run_id, "ok", 4, 2, 0) === true && (await q("select outcome from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "parcial");
id = await next("refund-sweep"); r = await run("refund-sweep");
ok("função relata falha → falhou com o motivo", await fin(r.run_id, "falhou", 0, 1, 0, '{"erro":"stripe fora do ar"}') === true && (await q("select outcome, error from cron_edge_runs where run_id=$1", [r.run_id]))[0].error === "stripe fora do ar");
id = await next("refund-sweep"); r = await run("refund-sweep"); await resp(id, 200);
await su.query("update cron_edge_runs set lease_until = now() - interval '1 second' where run_id=$1", [r.run_id]); await su.query("select cron_edge_reconcile()");
ok("função respondeu 2xx mas nunca relatou: trava vence → sem_conclusao (recuperação)", (await q("select outcome from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "sem_conclusao");
ok("depois da recuperação a rotina volta a disparar", (await next("refund-sweep")) !== null);
r = await run("refund-sweep"); await su.query("update cron_edge_runs set lease_until = now() - interval '1 second' where run_id=$1", [r.run_id]); await su.query("select cron_edge_reconcile()");
ok("sem nenhuma resposta e trava vencida → sem_resposta", (await q("select outcome from cron_edge_runs where run_id=$1", [r.run_id]))[0].outcome === "sem_resposta");
ok("relatório tardio de sem_resposta/sem_conclusao ainda vale", await fin(r.run_id, "ok", 1, 0, 0) === true);
// erro de envio
await su.query("alter function net.http_post(text, jsonb, jsonb, jsonb, int) rename to http_post_ok; create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language plpgsql as $$ begin raise exception 'rede caiu'; end $$");
await su.query("update cron_edge_runs set scheduled_for = scheduled_for - interval '2 days' - make_interval(secs => (random()*1000000)::int) where job='video-sweep' and scheduled_for > now() - interval '1 day'");
ok("falha ao enviar → erro_envio registrado (não derruba a rotina)", (await q("select cron_call_edge('video-sweep') id"))[0].id === null && (await run("video-sweep")).outcome === "erro_envio" && (await q("select consecutive_failures from cron_edge_state where job='video-sweep'"))[0].consecutive_failures >= 1);
await su.query("drop function net.http_post(text, jsonb, jsonb, jsonb, int); alter function net.http_post_ok(text, jsonb, jsonb, jsonb, int) rename to http_post");

// ---- concorrência: 12 conexões disparando a mesma rotina no mesmo minuto
await fresh(); await minuteGuard(); const nb = await reqCount();
const cs = await Promise.all(Array.from({ length: 12 }, async () => { const c = await connect(name); return c; }));
const res = await Promise.all(cs.map((c) => c.query("select cron_call_edge('platform-billing-sweep') id").then((r) => r.rows[0].id, (e) => "ERR " + e.message)));
await Promise.all(cs.map((c) => c.end()));
ok("12 disparos simultâneos geram exatamente 1 chamada e 1 execução", res.filter((v) => v !== null && !String(v).startsWith("ERR")).length === 1 && !res.some((v) => String(v).startsWith("ERR")) && (await reqCount()) === nb + 1 && (await q("select count(*)::int n from cron_edge_runs where job='platform-billing-sweep' and outcome='executando'"))[0].n === 1, JSON.stringify(res));
// manual x cron
await su.query("update cron_edge_runs set outcome='ok', lease_until=null, finished_at=now() where job='platform-billing-sweep'");
await su.query("select set_config('app.cron_trigger','manual',false)");
ok("execução manual convive com a do cron e fica marcada como manual", (await q("select cron_call_edge('platform-billing-sweep') id"))[0].id !== null && (await run("platform-billing-sweep")).trigger === "manual");
await su.query("select set_config('app.cron_trigger','',false)");
ok("manual com outra em andamento é ignorada (sobreposição)", await (async () => { await su.query("select set_config('app.cron_trigger','manual',false)"); const id = (await q("select cron_call_edge('platform-billing-sweep') id"))[0].id; await su.query("select set_config('app.cron_trigger','',false)"); return id === null; })());

// ---- botão "rodar agora" da Saúde: devolve enfileirada, não sucesso
const OWN = "e0241000-0000-0000-0000-00000000000a", USR = "e0241000-0000-0000-0000-00000000000b";
for (const u of [OWN, USR]) await su.query("insert into auth.users(id,email) values ($1,$2)", [u, u + "@x.com"]);
await su.query("insert into admins(user_id,is_owner,perms) values ($1,true,'{}')", [OWN]);
await fresh(); await su.query("delete from routine_runs");
await su.query("update cron.job set command = $1 where jobname='refund-sweep'", ["select public.cron_call_edge('refund-sweep')"]);
const man = (await as(OWN, "authenticated", "select admin_run_routine('refund-sweep') r")).rows[0].r;
ok("rodar à mão devolve 'enfileirada' com run_id e NÃO apresenta como concluída", man.ok === true && man.enfileirada === true && !!man.run_id && (await q("select note from routine_runs where routine='refund-sweep'"))[0].note === "enfileirada" && (await run("refund-sweep")).trigger === "manual");
ok("rotina que não é de borda segue como antes", (await as(OWN, "authenticated", "select admin_run_routine('health-check') r")).rows[0].r.enfileirada === undefined);
ok("quem não é dono não roda rotina", !!(await err(as(USR, "authenticated", "select admin_run_routine('refund-sweep')"))));

// ---- saúde e painel
await su.query("insert into cron.job_run_details(jobid,start_time,status) select jobid, now(), 'succeeded' from cron.job");
await su.query("update cron_edge_runs set outcome='falhou', finished_at=now(), lease_until=null where job='refund-sweep'");
const h = (await q("select health_cron() h"))[0].h.find((j) => j.name === "refund-sweep");
ok("a Saúde mostra falha da função mesmo com o pg_cron 'succeeded' (enfileirada ≠ sucesso)", h.last_status === "failed" && h.failed_24h >= 1 && h.last_edge_outcome === "falhou");
await su.query("update cron_edge_runs set outcome='ok' where job='refund-sweep'"); await su.query("select cron_run_close(run_id,'ok',200,null) from cron_edge_runs where job='refund-sweep'");
ok("com execução ok a Saúde volta a mostrar a situação do pg_cron", (await q("select health_cron() h"))[0].h.find((j) => j.name === "refund-sweep").last_status === "succeeded");
for (let i = 0; i < 20; i++) await su.query("insert into cron_edge_runs(job,scheduled_for,outcome,duration_ms,finished_at) values ('video-sweep', now() - ($1||' minutes')::interval, 'ok', $2, now())", [String(10 + i), 1000 + i * 100]);
const st = (await as(OWN, "authenticated", "select admin_cron_edge_status() s")).rows[0].s;
const vs = st.rotinas.find((j) => j.job === "video-sweep");
ok("painel do dono traz p50/p95/p99/máx. por rotina e as execuções recentes", vs.p50_ms > 0 && vs.p95_ms >= vs.p50_ms && vs.p99_ms >= vs.p95_ms && vs.max_ms === 2900 && st.recentes.length > 0 && st.recentes[0].job);
ok("painel exige dono e aal2 (quando a chave estiver ligada)", !!(await err(as(USR, "authenticated", "select admin_cron_edge_status()"))));

// ---- permissões e retenção
ok("anon e authenticated não chamam relatório nem disparo", (await Promise.all(["anon", "authenticated"].flatMap((role) => ["select cron_run_finish('e0241000-0000-0000-0000-000000000001','ok')", "select cron_call_edge('refund-sweep')", "select cron_edge_reconcile()"].map((s) => err(as(USR, role, s))))) ).every(Boolean));
ok("service_role só relata (não dispara nem reconcilia)", !(await err(as(null, "service_role", "select cron_run_finish('e0241000-0000-0000-0000-000000000001','ok')"))) && !!(await err(as(null, "service_role", "select cron_call_edge('refund-sweep')"))));
ok("tabela de execuções fechada a anon/authenticated", !!(await err(as(USR, "authenticated", "select 1 from cron_edge_runs"))) && !!(await err(as(USR, "anon", "select 1 from cron_edge_runs"))));
await su.query("insert into cron_edge_runs(job,scheduled_for,started_at,outcome) values ('video-sweep', now() - interval '40 days', now() - interval '40 days','ok')");
await su.query("select cron_edge_reconcile()");
ok("execuções com mais de 30 dias são descartadas", (await q("select count(*)::int n from cron_edge_runs where started_at < now() - interval '30 days'"))[0].n === 0);

// ---- reversão
// ---- isolamento de ambiente: o endereço-base vem do COFRE do projeto, nunca da migration ----
await su.query("set app.cron_trigger = 'manual'");
const freeIso = () => su.query("update cron_edge_runs set outcome='ok', finished_at=now(), lease_until=null where outcome in ('executando','timeout_do_chamador')");
const reqsIso = async () => (await su.query("select count(*)::int n from net._stub_requests")).rows[0].n;
const lastRunIso = async () => (await su.query("select outcome, error from cron_edge_runs order by started_at desc limit 1")).rows[0];
await freeIso(); let nIso = await reqsIso();
await su.query("update vault.secrets set secret='https://filsjhnfrpnqukedlkhf.supabase.co' where name='edge_base_url'"); await su.query("select cron_call_edge('refund-sweep')");
ok("base do cofre igual à do endereço da rotina: enviada ao endereço certo", (await reqsIso()) === nIso + 1 && (await su.query("select url from net._stub_requests order by id desc limit 1")).rows[0].url === "https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/payments");
await freeIso(); nIso = await reqsIso(); await su.query("delete from vault.secrets where name='edge_base_url'"); await su.query("select cron_call_edge('refund-sweep')");
let lrIso = await lastRunIso(); ok("SEM o segredo edge_base_url (ex.: banco local ou de homologação): nada é enviado e a falha fica visível", (await reqsIso()) === nIso && lrIso.outcome === "erro_envio" && /edge_base_url/.test(lrIso.error), JSON.stringify(lrIso));
await freeIso(); nIso = await reqsIso(); await su.query("insert into vault.secrets(name,secret) values ('edge_base_url','https://homologacaoabc.supabase.co')"); await su.query("select cron_call_edge('refund-sweep')");
lrIso = await lastRunIso(); ok("endereço gravado na rotina é de OUTRO projeto (produção) e o cofre aponta para a homologação: recusado, produção nunca é chamada", (await reqsIso()) === nIso && lrIso.outcome === "erro_envio" && /outro ambiente/.test(lrIso.error), JSON.stringify(lrIso));
await su.query("insert into cron_edge_calls(job,url,header_name,secret_name,body) values ('rel-test','/functions/v1/payments','x-cron-secret','cron_secret','{}') on conflict do nothing"); await freeIso(); nIso = await reqsIso(); await su.query("select cron_call_edge('rel-test')");
ok("endereço RELATIVO (0242) é montado sobre a base do projeto da homologação", (await reqsIso()) === nIso + 1 && (await su.query("select url from net._stub_requests order by id desc limit 1")).rows[0].url === "https://homologacaoabc.supabase.co/functions/v1/payments");
await freeIso(); nIso = await reqsIso(); await su.query("update vault.secrets set secret='http://localhost:54321' where name='edge_base_url'"); await su.query("select cron_call_edge('rel-test')");
ok("base fora do formato https://<projeto>.supabase.co é recusada", (await reqsIso()) === nIso && (await lastRunIso()).outcome === "erro_envio");
await su.query("delete from vault.secrets where name='edge_base_url'"); await su.query("insert into vault.secrets(name,secret) values ('edge_base_url','https://filsjhnfrpnqukedlkhf.supabase.co')");
await su.query("update cron_edge_calls set enabled=false where job='rel-test'"); // a reversão exige que nenhuma rotina de endereço relativo esteja ativa (ordem: 0242 antes da 0241)
const e3 = await err(su.query(ROLL)); const e4 = await err(su.query(ROLL));
ok("reversão aplica e repete sem erro", e3 === null && e4 === null, e3 ?? e4);
ok("após reverter: tabela some e cron_call_edge volta ao comportamento da 0234", (await q("select to_regclass('public.cron_edge_runs') t"))[0].t === null && (await q("select count(*)::int n from pg_proc where proname='cron_run_finish'"))[0].n === 0 && !/cron_edge_runs/.test((await q("select prosrc from pg_proc where proname='cron_call_edge'"))[0].prosrc));
const e5 = await err(su.query(MIG)); ok("reaplicar a 0241 depois de reverter funciona", e5 === null, e5);
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

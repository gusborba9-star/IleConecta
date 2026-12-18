// Verificação LOCAL da migration 0233 (health_cron leve): equivalência com a versão anterior sobre dados sintéticos. Uso: node supabase/verify/verify_0233.mjs
import { readFileSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const { c: su, failed } = await freshDb("vf0233", { with64: true, max: 231 });
ok("migrations 0001–0231 aplicadas sem erro", failed.length === 0, failed.join(" | "));
await su.query(`alter table cron.job add column if not exists active boolean default true;
 create table if not exists cron.job_run_details (runid bigserial primary key, jobid bigint, status text, start_time timestamptz, end_time timestamptz);`);
// dados sintéticos: 6 rotinas (minuto, hora, diária, parada há dias, sem nenhuma execução, com falha recente)
await su.query(`insert into cron.job(jobname, schedule, command, active) values
 ('r-minuto','* * * * *','x',true),('r-hora','7 * * * *','x',true),('r-diaria','0 11 * * *','x',true),('r-parada','*/5 * * * *','x',true),('r-nunca','*/10 * * * *','x',true),('r-falha','*/15 * * * *','x',true),('r-inativa','* * * * *','x',false),('r-3dias','*/5 * * * *','x',true),('r-8dias','*/5 * * * *','x',true)`);
await su.query(`insert into cron.job_run_details(jobid,status,start_time,end_time)
 select j.jobid, 'succeeded', now() - (g||' minutes')::interval, now() - (g||' minutes')::interval from cron.job j, generate_series(0, 1400, 7) g where j.jobname in ('r-minuto','r-hora','r-diaria','r-inativa');
 insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid,'succeeded', now() - interval '3 days', now() - interval '3 days' from cron.job where jobname in ('r-parada','r-3dias');
 insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid,'succeeded', now() - interval '8 days', now() - interval '8 days' from cron.job where jobname='r-8dias';
 insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid, case when g in (5,20) then 'failed' else 'succeeded' end, now() - (g||' minutes')::interval, now() - (g||' minutes')::interval from cron.job, generate_series(0,60,5) g where jobname='r-falha';
 insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid,'running', now() - interval '1 minute', null from cron.job where jobname='r-minuto';`);
const old = (await su.query("select public.health_cron() r")).rows[0].r;
await su.query(readFileSync(new URL("../migrations/0233_saude_cron_leve.sql", import.meta.url), "utf8"));
await su.query(readFileSync(new URL("../migrations/0233_saude_cron_leve.sql", import.meta.url), "utf8"));
ok("migration idempotente", true);
const neu = (await su.query("select public.health_cron() r")).rows[0].r;
const by = (a) => Object.fromEntries(a.map((x) => [x.name, x]));
const o = by(old), n = by(neu);
ok("mesmas rotinas", JSON.stringify(Object.keys(o)) === JSON.stringify(Object.keys(n)), Object.keys(n).join(","));
for (const k of Object.keys(o)) {
  const same = ["schedule", "active", "last_run", "last_status", "runs_24h", "failed_24h", "failed_30min", "can_run"].every((f) => JSON.stringify(o[k][f]) === JSON.stringify(n[k][f]));
  ok(`resultado idêntico para ${k}`, same, same ? "" : JSON.stringify([o[k], n[k]]));
}
ok("rotina parada há dias mantém last_run antigo (alerta 'parou' preservado)", n["r-parada"].last_run && new Date(n["r-parada"].last_run) < new Date(Date.now() - 2 * 86400e3));
ok("rotina sem execução: last_run nulo e contadores zero", n["r-nunca"].last_run === null && n["r-nunca"].runs_24h === 0);
ok("falhas recentes contadas", n["r-falha"].failed_24h === 2 && n["r-falha"].failed_30min === 2, JSON.stringify(n["r-falha"]));
ok("rotina parada há 3 dias: last_run de 3 dias", n["r-3dias"].last_run && Math.abs(Date.now() - new Date(n["r-3dias"].last_run) - 3 * 86400e3) < 3600e3);
ok("rotina parada há 8 dias: last_run de 8 dias (histórico inteiro consultado)", n["r-8dias"].last_run && Math.abs(Date.now() - new Date(n["r-8dias"].last_run) - 8 * 86400e3) < 3600e3);
// alertas: antiga x nova geram os mesmos códigos
const codes = async () => { await su.query("delete from health_alerts"); await su.query("select public.health_check()"); return (await su.query("select code from health_alerts order by 1")).rows.map((r) => r.code); };
const OLDFN = readFileSync(new URL("../migrations/0157_saude_rodar_rotina_e_marcar_visto.sql", import.meta.url), "utf8");
const a0 = OLDFN.indexOf("create or replace function public.health_cron()"); const oldDef = OLDFN.slice(a0, OLDFN.indexOf("end $$;", a0) + 7);
const mig = readFileSync(new URL("../migrations/0233_saude_cron_leve.sql", import.meta.url), "utf8");
await su.query(oldDef); const codesOld = await codes();
await su.query(mig); const codesNew = await codes();
ok("alertas idênticos entre a função antiga e a nova", JSON.stringify(codesOld) === JSON.stringify(codesNew), JSON.stringify(codesNew));
for (const j of ["r-parada", "r-3dias", "r-8dias"]) ok(`alerta "cron_parou" para ${j}`, codesNew.includes("cron_parou:" + j));
ok("rotina nunca executada não gera alerta de parada (igual à antiga)", !codesNew.includes("cron_parou:r-nunca"));
ok("rotina com falha recente gera alerta de falha", codesNew.includes("cron_falhou:r-falha"));
ok("rotina diária e rotina saudável não geram alerta", !codesNew.some((c) => c.endsWith("r-diaria") || c.endsWith("r-minuto") || c.endsWith("r-hora")));
// retenção (PROPOSTA, não aplicada): limpeza ingênua x limpeza que preserva a última execução de cada rotina
await su.query("create temp table bkp as select * from cron.job_run_details");
await su.query("delete from cron.job_run_details where start_time < now() - interval '7 days'");
const naive = (await su.query("select public.health_cron() r")).rows[0].r.find((x) => x.name === "r-8dias");
ok("PROPOSTA ingênua (apagar >7 dias) PERDERIA a última execução da rotina de 8 dias (por isso não será usada)", naive.last_run === null);
await su.query("delete from cron.job_run_details; insert into cron.job_run_details select * from bkp");
await su.query(`delete from cron.job_run_details d where d.start_time < now() - interval '7 days' and exists (select 1 from cron.job_run_details n where n.jobid = d.jobid and (n.start_time, n.runid) > (d.start_time, d.runid))`);
const safe = by((await su.query("select public.health_cron() r")).rows[0].r);
ok("PROPOSTA segura (preserva a última execução de cada rotina): last_run da rotina de 8 dias mantido", safe["r-8dias"].last_run && new Date(safe["r-8dias"].last_run) < new Date(Date.now() - 7 * 86400e3));
const codesSafe = await codes();
ok("PROPOSTA segura: alertas idênticos aos de antes da limpeza", JSON.stringify(codesSafe) === JSON.stringify(codesNew), JSON.stringify(codesSafe));
ok("PROPOSTA segura: mesmos resultados de health_cron para todas as rotinas", Object.keys(n).every((k) => ["last_run", "last_status", "runs_24h", "failed_24h", "failed_30min"].every((f) => JSON.stringify(n[k][f]) === JSON.stringify(safe[k][f]))));
await su.query("delete from cron.job_run_details; insert into cron.job_run_details select * from bkp");
// health_check roda sem erro com a nova função
const hc = await su.query("select public.health_check() v").then((r) => r.rows[0].v, (e) => "erro: " + e.message);
ok("health_check() continua executando", typeof hc === "number", hc);
await su.end();
console.log(bad ? `\n${bad} FALHA(S) de ${total}` : `\nTUDO OK (${total}/${total})`);
process.exit(bad ? 1 : 0);

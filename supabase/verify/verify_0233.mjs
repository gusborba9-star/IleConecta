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
 ('r-minuto','* * * * *','x',true),('r-hora','7 * * * *','x',true),('r-diaria','0 11 * * *','x',true),('r-parada','*/5 * * * *','x',true),('r-nunca','*/10 * * * *','x',true),('r-falha','*/15 * * * *','x',true),('r-inativa','* * * * *','x',false)`);
await su.query(`insert into cron.job_run_details(jobid,status,start_time,end_time)
 select j.jobid, 'succeeded', now() - (g||' minutes')::interval, now() - (g||' minutes')::interval from cron.job j, generate_series(0, 1400, 7) g where j.jobname in ('r-minuto','r-hora','r-diaria','r-inativa');
 insert into cron.job_run_details(jobid,status,start_time,end_time) select jobid,'succeeded', now() - interval '3 days', now() - interval '3 days' from cron.job where jobname='r-parada';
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
// health_check roda sem erro com a nova função
const hc = await su.query("select public.health_check() v").then((r) => r.rows[0].v, (e) => "erro: " + e.message);
ok("health_check() continua executando", typeof hc === "number", hc);
await su.end();
console.log(bad ? `\n${bad} FALHA(S) de ${total}` : `\nTUDO OK (${total}/${total})`);
process.exit(bad ? 1 : 0);

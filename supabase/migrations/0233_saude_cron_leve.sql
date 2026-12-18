-- 0233 — Verificação de saúde barata: health_check() demorava ~1,8 s por chamada (a cada 10 min; ~8.000 s de banco acumulados) e é a consulta que mais gasta o banco.
-- Causa: health_cron() fazia 5 consultas por rotina (38 rotinas ≈ 190 varreduras completas) em cron.job_run_details, que cresce sem limite (43 mil linhas em 17/12, sem índice, ~3.600 novas por dia).
-- 1) health_cron() passa a ler a tabela UMA vez, só as últimas 24 h, e agrega por rotina. O comportamento é idêntico: 'last_run' e 'last_status' só consultam o histórico inteiro
--    quando a rotina não rodou nas últimas 24 h (rotinas sem execução recente continuam com o mesmo alerta de "parou").
-- 2) Limpeza diária do histórico do pg_cron: guarda 7 dias (as telas e alertas usam no máximo 24 h).
-- Reversível: recriar health_cron() da migration 0157 e `select cron.unschedule('purge-cron-history')`. Sem mudança de dados do produto.
create or replace function public.health_cron() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := '[]'::jsonb;
begin
  if to_regclass('cron.job') is null or to_regclass('cron.job_run_details') is null then return r; end if;
  execute $q$
    with w as (
      select d.jobid,
             max(d.start_time) as last_run,
             (array_agg(d.status order by d.start_time desc))[1] as last_status,
             count(*) as runs_24h,
             count(*) filter (where d.status = 'failed') as failed_24h,
             count(*) filter (where d.status = 'failed' and d.start_time > now() - interval '30 minutes') as failed_30min
        from cron.job_run_details d
       where d.start_time > now() - interval '24 hours'
       group by d.jobid)
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', j.jobname, 'schedule', j.schedule, 'active', j.active,
      'last_run', coalesce(w.last_run, (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid)),
      'last_status', coalesce(w.last_status, (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1)),
      'runs_24h', coalesce(w.runs_24h, 0),
      'failed_24h', coalesce(w.failed_24h, 0),
      'failed_30min', coalesce(w.failed_30min, 0),
      'can_run', j.jobname = any (public.health_runnable())
    ) order by j.jobname), '[]'::jsonb)
    from cron.job j left join w on w.jobid = j.jobid $q$ into r;
  return r;
end $$;

do $$
begin
  perform cron.schedule('purge-cron-history', '50 4 * * *', 'delete from cron.job_run_details where start_time < now() - interval ''7 days''');
exception when others then
  raise notice 'pg_cron indisponível: agende a limpeza do histórico manualmente';
end $$;

-- Reverte a 0241: devolve cron_edge_reconcile/cron_call_edge/admin_cron_edge_status (0234), admin_run_routine (0157) e health_cron (0233) às definições anteriores.
-- O histórico de execuções (cron_edge_runs) NÃO é apagado: a tabela é arquivada (renomeada) e a reaplicação a devolve. Não toca em dados de produto.

-- Ordem de reversão: a rotina diária da 0242 usa endereço RELATIVO, que só a cron_call_edge da 0241 resolve. Com a 0242 ainda ativa, reverter a 0241 quebraria essa rotina:
-- recusa antes de alterar qualquer coisa (reverta a 0242 primeiro).
do $$ begin
  if exists (select 1 from public.cron_edge_calls where enabled and url like '/%') then
    raise exception 'reverta a 0242 antes da 0241: há rotina ativa com endereço relativo (resolvido só pela 0241)';
  end if;
end $$;

create or replace function public.cron_edge_reconcile() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s record; v_n int := 0; v_found boolean; v_status int; v_timed boolean; v_err text; v_out text; v_ok boolean;
begin
  if to_regclass('net._http_response') is null then return 0; end if;
  for s in
    select st.job, st.last_request_id, st.last_requested_at, c.timeout_ms
      from public.cron_edge_state st join public.cron_edge_calls c on c.job = st.job
     where st.last_outcome = 'pendente' and st.last_request_id is not null
     for update of st skip locked
  loop
    select true, r.status_code, coalesce(r.timed_out, false), r.error_msg
      into v_found, v_status, v_timed, v_err
      from net._http_response r where r.id = s.last_request_id;
    if v_found is not true then
      -- sem resposta: só vira falha depois do timeout + 2 min (a resposta pode ainda estar a caminho)
      if now() - s.last_requested_at <= make_interval(secs => s.timeout_ms / 1000.0 + 120) then continue; end if;
      v_out := 'sem_resposta'; v_ok := false; v_status := null; v_err := 'Sem resposta do pg_net (expirou do registro ou a chamada não saiu).';
    else
      v_ok := coalesce((not v_timed) and v_status between 200 and 299, false);  -- status nulo (erro de rede) = falha, nunca nulo
      v_out := case when v_timed then 'timeout' when v_status between 200 and 299 then 'ok' when v_status is null then 'erro_rede' else 'http_' || v_status end;
    end if;
    v_err := left(regexp_replace(coalesce(v_err, ''), '[\r\n\t]+', ' ', 'g'), 200);
    update public.cron_edge_state
       set last_outcome = v_out, last_status = v_status, last_error = nullif(v_err, ''),
           last_ok_at = case when v_ok then now() else last_ok_at end,
           consecutive_failures = case when v_ok then 0 else consecutive_failures + 1 end
     where job = s.job;
    if not v_ok then
      insert into public.cron_edge_anomalies (job, request_id, outcome, status_code, error) values (s.job, s.last_request_id, v_out, v_status, nullif(v_err, ''));
      delete from public.cron_edge_anomalies where id <= (select max(id) - 500 from public.cron_edge_anomalies);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.cron_call_edge(p_job text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; v_secret text; v_id bigint;
begin
  begin perform public.cron_edge_reconcile(); exception when others then null; end;  -- nunca impede o disparo
  select * into c from public.cron_edge_calls where job = p_job and enabled;
  if not found then return null; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = c.secret_name limit 1;
  v_id := net.http_post(url := c.url,
                        headers := jsonb_build_object('Content-Type', 'application/json', c.header_name, coalesce(v_secret, '')),
                        body := c.body, timeout_milliseconds := c.timeout_ms);
  insert into public.cron_edge_state (job, last_request_id, last_requested_at, last_outcome)
  values (p_job, v_id, now(), 'pendente')
  on conflict (job) do update set last_request_id = excluded.last_request_id, last_requested_at = excluded.last_requested_at, last_outcome = 'pendente';
  return v_id;
exception when others then
  insert into public.cron_edge_anomalies (job, outcome, error) values (p_job, 'erro_envio', left(regexp_replace(sqlerrm, '[\r\n\t]+', ' ', 'g'), 200));
  update public.cron_edge_state set last_outcome = 'erro_envio', consecutive_failures = consecutive_failures + 1, last_requested_at = now() where job = p_job;
  return null;
end $$;

create or replace function public.admin_cron_edge_status() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.admin_can('dono') then raise exception 'Área restrita ao dono da plataforma.' using errcode = '42501'; end if;
  perform public.cron_edge_reconcile();
  return jsonb_build_object(
    'rotinas', (select coalesce(jsonb_agg(jsonb_build_object('job', c.job, 'timeout_ms', c.timeout_ms, 'enabled', c.enabled, 'ultimo', s.last_outcome,
                  'http', s.last_status, 'ok_em', s.last_ok_at, 'falhas_seguidas', s.consecutive_failures) order by c.job), '[]'::jsonb)
                  from public.cron_edge_calls c left join public.cron_edge_state s on s.job = c.job),
    'anomalias_24h', (select count(*) from public.cron_edge_anomalies where at > now() - interval '24 hours'));
end $$;

create or replace function public.admin_run_routine(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cmd text; v_note text;
begin
  if not public.admin_can('dono') then raise exception 'Área restrita ao dono da plataforma.' using errcode = '42501'; end if;
  if p_name is null or not (p_name = any (public.health_runnable())) then raise exception 'Esta rotina não pode ser executada à mão.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('admin_run_routine', 0));
  if exists (select 1 from public.routine_runs where routine = p_name and at > now() - interval '1 minute') then
    raise exception 'Esta rotina acabou de rodar. Espere um minuto.' using errcode = '22023';
  end if;
  if (select count(*) from public.routine_runs where at > now() - interval '1 hour') >= 60 then
    raise exception 'Muitas execuções manuais na última hora. Tente mais tarde.' using errcode = '22023';
  end if;
  if to_regclass('cron.job') is null then raise exception 'O agendador não está disponível neste ambiente.' using errcode = '22023'; end if;
  execute 'select command from cron.job where jobname = $1' into v_cmd using p_name;
  if v_cmd is null then raise exception 'Rotina não encontrada no agendador.' using errcode = '22023'; end if;
  begin
    execute v_cmd;
  exception when others then
    v_note := public.system_text_clean(sqlerrm, 200);
    insert into public.routine_runs (routine, ok, note) values (p_name, false, v_note);
    return jsonb_build_object('ok', false, 'message', v_note);
  end;
  insert into public.routine_runs (routine, ok) values (p_name, true);
  return jsonb_build_object('ok', true);
end $$;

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

drop function if exists public.cron_run_finish(uuid, text, int, int, int, jsonb);
drop function if exists public.cron_run_close(uuid, text, int, text);
-- cron_edge_runs: ARQUIVADA (renomeada), nunca apagada. A reaplicação da migration devolve o nome original.
alter table if exists public.cron_edge_runs rename to cron_edge_runs_arquivo_0241;
-- A tabela arquivada deixa de depender de cron_edge_calls (a reversão encadeada da 0234 precisa poder apagá-la); os dados (inclusive o texto de `job`) ficam intactos.
do $$ declare k text; begin
  if to_regclass('public.cron_edge_runs_arquivo_0241') is not null then
    for k in select conname from pg_constraint where conrelid = 'public.cron_edge_runs_arquivo_0241'::regclass and contype = 'f' loop
      execute format('alter table public.cron_edge_runs_arquivo_0241 drop constraint %I', k);
    end loop;
  end if;
end $$;
revoke all on public.cron_edge_runs_arquivo_0241 from public, anon, authenticated;
revoke all on function public.cron_edge_reconcile(), public.cron_call_edge(text), public.admin_cron_edge_status() from public, anon, authenticated, service_role;
grant execute on function public.admin_cron_edge_status() to authenticated;

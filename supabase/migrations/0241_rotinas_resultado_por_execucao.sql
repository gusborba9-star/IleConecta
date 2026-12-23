-- 0241 — Resultado persistente POR EXECUÇÃO das rotinas que chamam funções de borda.
-- Distingue três momentos que o pg_cron mistura: ENFILEIRADA (a chamada saiu), EXECUTADA (a função respondeu HTTP) e CONCLUÍDA (a função relatou o que fez).
-- Uma rotina só conta como bem-sucedida quando a função RELATA a conclusão (cron_run_finish). Enfileirar não é sucesso.
-- Também: uma execução por minuto agendado (disparo duplicado não repete), trava com validade (sobreposição é registrada e ignorada) e recuperação (travas vencidas fecham sozinhas).
-- Ordem de promoção: publicar as funções de borda ANTES desta migration (função nova tolera banco sem a função; banco novo sem função nova marca "sem_conclusao"). Reversível: supabase/rollback/0241_rollback.sql.

-- Reaplicação depois de uma reversão: devolve o histórico arquivado pela reversão (histórico de execuções das rotinas); a reversão renomeia, nunca apaga.
do $$ begin
  if to_regclass('public.cron_edge_runs_arquivo_0241') is not null and to_regclass('public.cron_edge_runs') is null then
    alter table public.cron_edge_runs_arquivo_0241 rename to cron_edge_runs;
    -- a reversão soltou o vínculo com cron_edge_calls (para a 0234 poder ser revertida em seguida): refaz, validando só se todas as rotinas ainda existirem
    if not exists (select 1 from pg_constraint where conrelid = 'public.cron_edge_runs'::regclass and contype = 'f') then
      alter table public.cron_edge_runs add constraint cron_edge_runs_job_fkey foreign key (job) references public.cron_edge_calls(job) on delete cascade not valid;
      begin
        alter table public.cron_edge_runs validate constraint cron_edge_runs_job_fkey;
      exception when foreign_key_violation then
        raise warning 'cron_edge_runs: linhas de rotinas que não existem mais; vínculo mantido sem validar o histórico';
      end;
    end if;
  end if;
end $$;


create table if not exists public.cron_edge_runs (
  run_id          uuid primary key default gen_random_uuid(),
  job             text not null references public.cron_edge_calls(job) on delete cascade,
  scheduled_for   timestamptz not null,
  trigger         text not null default 'cron' check (trigger in ('cron','manual','recuperacao')),
  started_at      timestamptz not null default now(),
  request_id      bigint,
  finished_at     timestamptz,
  duration_ms     int,
  outcome         text not null default 'executando' check (outcome in ('executando','ok','parcial','falhou','timeout_do_chamador','sem_resposta','sem_conclusao','erro_envio','ignorada_sobreposicao')),
  http_status     int,
  error           text,
  items_processed int,
  items_failed    int,
  items_skipped   int,
  detail          jsonb not null default '{}'::jsonb,
  attempt         int not null default 1,
  parent_run_id   uuid,
  lease_until     timestamptz,
  unique (job, scheduled_for)
);
create index if not exists cron_edge_runs_job_started on public.cron_edge_runs (job, started_at desc);
create index if not exists cron_edge_runs_open on public.cron_edge_runs (outcome) where outcome in ('executando','timeout_do_chamador');
alter table public.cron_edge_runs enable row level security;
revoke all on public.cron_edge_runs from public, anon, authenticated;
grant select, insert, update on public.cron_edge_runs to service_role;

-- Resultado final que o dono vê (e o contador de falhas seguidas): atualiza o estado e registra a anomalia uma única vez por execução.
create or replace function public.cron_run_close(p_run uuid, p_outcome text, p_status int, p_error text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.cron_edge_runs; v_ok boolean := p_outcome in ('ok','parcial');
begin
  select * into r from public.cron_edge_runs where run_id = p_run;
  if not found then return; end if;
  update public.cron_edge_state
     set last_outcome = p_outcome, last_status = coalesce(p_status, last_status), last_error = left(nullif(regexp_replace(coalesce(p_error, ''), '[\r\n\t]+', ' ', 'g'), ''), 200),
         last_ok_at = case when p_outcome = 'ok' then now() else last_ok_at end,
         consecutive_failures = case when p_outcome = 'ok' then 0 when p_outcome = 'parcial' then consecutive_failures else consecutive_failures + 1 end
   where job = r.job;
  if not v_ok then
    insert into public.cron_edge_anomalies (job, request_id, outcome, status_code, error) values (r.job, r.request_id, p_outcome, p_status, left(nullif(regexp_replace(coalesce(p_error, ''), '[\r\n\t]+', ' ', 'g'), ''), 200));
    delete from public.cron_edge_anomalies where id <= (select max(id) - 500 from public.cron_edge_anomalies);
  end if;
end $$;

-- A função de borda relata o que fez. Idempotente: relatório repetido não muda nada; relatório tardio (depois do timeout do chamador) VALE e corrige o resultado.
create or replace function public.cron_run_finish(p_run uuid, p_outcome text, p_processed int default null, p_failed int default null, p_skipped int default null, p_detail jsonb default '{}'::jsonb) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.cron_edge_runs; v_out text;
begin
  v_out := case when p_outcome in ('ok','parcial','falhou') then p_outcome else 'falhou' end;
  select * into r from public.cron_edge_runs where run_id = p_run for update;
  if not found then return false; end if;
  if r.outcome not in ('executando','timeout_do_chamador','sem_resposta','sem_conclusao') then return false; end if;  -- já concluída: repetir não muda nada
  if v_out = 'ok' and coalesce(p_failed, 0) > 0 then v_out := 'parcial'; end if;
  update public.cron_edge_runs
     set outcome = v_out, finished_at = now(), duration_ms = least(2147483647, (extract(epoch from (now() - r.started_at)) * 1000)::bigint),
         items_processed = p_processed, items_failed = p_failed, items_skipped = p_skipped, detail = coalesce(p_detail, '{}'::jsonb), lease_until = null,
         error = case when v_out = 'falhou' then left(coalesce(p_detail ->> 'erro', 'a função relatou falha'), 200) else null end
   where run_id = r.run_id;
  perform public.cron_run_close(r.run_id, v_out, r.http_status, case when v_out = 'falhou' then coalesce(p_detail ->> 'erro', 'a função relatou falha') else null end);
  return true;
end $$;

-- Reconciliação: fecha execuções cuja resposta já chegou (ou cuja trava venceu). Substitui a da 0234, agora por execução.
create or replace function public.cron_edge_reconcile() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s record; v_n int := 0; v_found boolean; v_status int; v_timed boolean; v_err text; v_out text;
begin
  if to_regclass('net._http_response') is not null then
    for s in
      select r.run_id, r.job, r.request_id, r.started_at, r.outcome, r.lease_until, c.timeout_ms
        from public.cron_edge_runs r join public.cron_edge_calls c on c.job = r.job
       where r.outcome in ('executando','timeout_do_chamador') and r.request_id is not null
       order by r.started_at for update of r skip locked limit 500
    loop
      select true, x.status_code, coalesce(x.timed_out, false), x.error_msg into v_found, v_status, v_timed, v_err from net._http_response x where x.id = s.request_id;
      if v_found is true then
        update public.cron_edge_runs set http_status = v_status where run_id = s.run_id;
        if v_timed then
          if s.outcome = 'executando' then   -- o chamador desistiu; a função pode ainda concluir e relatar (vale), até a trava vencer
            update public.cron_edge_runs set outcome = 'timeout_do_chamador', error = 'O chamador expirou; aguardando o relatório da função.' where run_id = s.run_id;
            perform public.cron_run_close(s.run_id, 'timeout_do_chamador', null, 'Timeout do chamador (pg_net).'); v_n := v_n + 1;
          end if;
        elsif v_status is null then
          update public.cron_edge_runs set outcome = 'erro_envio', finished_at = now(), error = left(coalesce(v_err, 'erro de rede'), 200), lease_until = null where run_id = s.run_id;
          perform public.cron_run_close(s.run_id, 'erro_envio', null, v_err); v_n := v_n + 1;
        elsif v_status not between 200 and 299 then
          update public.cron_edge_runs set outcome = 'falhou', finished_at = now(), duration_ms = (extract(epoch from (now() - s.started_at)) * 1000)::int, error = 'HTTP ' || v_status, lease_until = null where run_id = s.run_id;
          perform public.cron_run_close(s.run_id, 'falhou', v_status, 'HTTP ' || v_status); v_n := v_n + 1;
        end if;  -- HTTP 2xx: a função respondeu, mas SÓ o relatório (cron_run_finish) conclui a execução
      end if;
    end loop;
  end if;
  -- trava vencida sem relatório: fecha (recuperação). 2xx sem relatório = sem_conclusao; sem resposta nenhuma = sem_resposta.
  for s in select r.run_id, r.http_status, r.outcome from public.cron_edge_runs r where r.outcome in ('executando','timeout_do_chamador') and r.lease_until < now() for update skip locked limit 500 loop
    v_out := case when s.http_status between 200 and 299 then 'sem_conclusao' when s.outcome = 'timeout_do_chamador' then 'timeout_do_chamador' else 'sem_resposta' end;
    if v_out = 'timeout_do_chamador' then
      update public.cron_edge_runs set outcome = 'sem_conclusao', finished_at = now(), lease_until = null, error = 'Sem relatório da função após o timeout.' where run_id = s.run_id; v_out := 'sem_conclusao';
    else
      update public.cron_edge_runs set outcome = v_out, finished_at = now(), lease_until = null, error = case v_out when 'sem_conclusao' then 'HTTP 2xx sem relatório de conclusão.' else 'Sem resposta do pg_net.' end where run_id = s.run_id;
    end if;
    perform public.cron_run_close(s.run_id, v_out, s.http_status, case v_out when 'sem_conclusao' then 'HTTP 2xx sem relatório de conclusão.' else 'Sem resposta do pg_net.' end); v_n := v_n + 1;
  end loop;
  delete from public.cron_edge_runs where started_at < now() - interval '30 days';
  return v_n;
end $$;

-- Ponto de entrada: um disparo por minuto agendado, trava com validade, run_id enviado à função (ela relata a conclusão).
create or replace function public.cron_call_edge(p_job text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare c record; v_secret text; v_id bigint; v_run uuid; v_trigger text := coalesce(nullif(current_setting('app.cron_trigger', true), ''), 'cron'); v_at timestamptz; v_base text; v_url text;
begin
  begin perform public.cron_edge_reconcile(); exception when others then null; end;  -- nunca impede o disparo
  select * into c from public.cron_edge_calls where job = p_job and enabled;
  if not found then return null; end if;
  if v_trigger not in ('cron','manual','recuperacao') then v_trigger := 'cron'; end if;
  perform pg_advisory_xact_lock(hashtextextended('cron_call_edge:' || p_job, 0));
  v_at := case when v_trigger = 'cron' then date_trunc('minute', now()) else clock_timestamp() end;  -- cron: um disparo por minuto; à mão: sempre distinto
  if exists (select 1 from public.cron_edge_runs where job = p_job and outcome in ('executando','timeout_do_chamador') and lease_until > now()) then
    insert into public.cron_edge_runs (job, scheduled_for, trigger, outcome, finished_at, error) values (p_job, v_at, v_trigger, 'ignorada_sobreposicao', now(), 'Execução anterior ainda em andamento.')
      on conflict (job, scheduled_for) do nothing;
    return null;
  end if;
  insert into public.cron_edge_runs (job, scheduled_for, trigger, lease_until) values (p_job, v_at, v_trigger, now() + make_interval(secs => c.timeout_ms / 1000.0 + 120))
    on conflict (job, scheduled_for) do nothing returning run_id into v_run;
  if v_run is null then return null; end if;  -- disparo duplicado no mesmo minuto
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = c.secret_name limit 1;
  -- ISOLAMENTO DE AMBIENTE: o endereço-base das funções vem do COFRE de cada projeto (segredo `edge_base_url`), nunca de uma constante da migration.
  -- Sem o segredo, ou com endereço de outro projeto gravado na rotina, a rotina NÃO é enviada (erro_envio visível na Saúde): um banco local ou de homologação jamais chama produção.
  select decrypted_secret into v_base from vault.decrypted_secrets where name = 'edge_base_url' limit 1;
  begin  -- bloco próprio: falha ao ENVIAR não desfaz o registro da execução (ela vira erro_envio)
    if v_base is null or v_base !~ '^https://[a-z0-9]{10,40}\.supabase\.co$' then raise exception 'segredo edge_base_url ausente ou inválido neste ambiente: rotina não enviada'; end if;
    v_url := case when c.url like '/%' then v_base || c.url when c.url like v_base || '/%' then c.url else null end;
    if v_url is null then raise exception 'endereço da rotina pertence a outro ambiente: não enviada'; end if;
    v_id := net.http_post(url := v_url,
                          headers := jsonb_build_object('Content-Type', 'application/json', c.header_name, coalesce(v_secret, '')),
                          body := c.body || jsonb_build_object('run_id', v_run), timeout_milliseconds := c.timeout_ms);
  exception when others then
    update public.cron_edge_runs set outcome = 'erro_envio', finished_at = now(), lease_until = null, error = left(regexp_replace(sqlerrm, '[\r\n\t]+', ' ', 'g'), 200) where run_id = v_run;
    perform public.cron_run_close(v_run, 'erro_envio', null, sqlerrm);
    return null;
  end;
  update public.cron_edge_runs set request_id = v_id where run_id = v_run;
  insert into public.cron_edge_state (job, last_request_id, last_requested_at, last_outcome)
  values (p_job, v_id, now(), 'pendente')
  on conflict (job) do update set last_request_id = excluded.last_request_id, last_requested_at = excluded.last_requested_at, last_outcome = 'pendente';
  return v_id;
exception when others then
  insert into public.cron_edge_anomalies (job, outcome, error) values (p_job, 'erro_envio', left(regexp_replace(sqlerrm, '[\r\n\t]+', ' ', 'g'), 200));
  update public.cron_edge_state set last_outcome = 'erro_envio', consecutive_failures = consecutive_failures + 1, last_requested_at = now() where job = p_job;
  return null;
end $$;

-- Execução à mão (Saúde): marca a origem e devolve o que de fato aconteceu, sem chamar de "sucesso" o que só foi enfileirado.
create or replace function public.admin_run_routine(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cmd text; v_note text; v_run uuid; v_edge boolean;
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
  v_edge := v_cmd ~ 'cron_call_edge\(';
  perform set_config('app.cron_trigger', 'manual', true);
  begin
    execute v_cmd;
  exception when others then
    perform set_config('app.cron_trigger', '', true);
    v_note := public.system_text_clean(sqlerrm, 200);
    insert into public.routine_runs (routine, ok, note) values (p_name, false, v_note);
    return jsonb_build_object('ok', false, 'message', v_note);
  end;
  perform set_config('app.cron_trigger', '', true);
  if v_edge then
    select run_id into v_run from public.cron_edge_runs where job = p_name and trigger = 'manual' order by started_at desc limit 1;
    -- só foi ENFILEIRADA: o resultado real aparece na lista de execuções quando a função relatar
    insert into public.routine_runs (routine, ok, note) values (p_name, true, 'enfileirada');
    return jsonb_build_object('ok', true, 'enfileirada', true, 'run_id', v_run);
  end if;
  insert into public.routine_runs (routine, ok) values (p_name, true);
  return jsonb_build_object('ok', true);
end $$;

-- Painel do dono: rotinas, últimas execuções e distribuição de duração (p50/p95/p99/máx. de 7 dias, só execuções concluídas pela função).
create or replace function public.admin_cron_edge_status() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.admin_can('dono') then raise exception 'Área restrita ao dono da plataforma.' using errcode = '42501'; end if;
  perform public.cron_edge_reconcile();
  return jsonb_build_object(
    'rotinas', (select coalesce(jsonb_agg(jsonb_build_object('job', c.job, 'timeout_ms', c.timeout_ms, 'enabled', c.enabled, 'ultimo', s.last_outcome,
                  'http', s.last_status, 'ok_em', s.last_ok_at, 'falhas_seguidas', s.consecutive_failures,
                  'execucoes_24h', (select count(*) from public.cron_edge_runs r where r.job = c.job and r.started_at > now() - interval '24 hours'),
                  'p50_ms', d.p50, 'p95_ms', d.p95, 'p99_ms', d.p99, 'max_ms', d.mx) order by c.job), '[]'::jsonb)
                  from public.cron_edge_calls c left join public.cron_edge_state s on s.job = c.job
                  left join lateral (select percentile_cont(0.5) within group (order by duration_ms) p50, percentile_cont(0.95) within group (order by duration_ms) p95,
                                            percentile_cont(0.99) within group (order by duration_ms) p99, max(duration_ms) mx
                                       from public.cron_edge_runs r where r.job = c.job and r.outcome in ('ok','parcial') and r.started_at > now() - interval '7 days') d on true),
    'recentes', (select coalesce(jsonb_agg(x order by (x ->> 'started_at') desc), '[]'::jsonb) from (select jsonb_build_object('job', job, 'outcome', outcome, 'trigger', trigger, 'started_at', started_at, 'duration_ms', duration_ms, 'http', http_status, 'processados', items_processed, 'falhas', items_failed, 'erro', error) x from public.cron_edge_runs order by started_at desc limit 50) t),
    'anomalias_24h', (select count(*) from public.cron_edge_anomalies where at > now() - interval '24 hours'));
end $$;

-- A saúde passa a contar o que a função relatou, não só o que o pg_cron enfileirou.
create or replace function public.health_cron() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb := '[]'::jsonb;
begin
  if to_regclass('cron.job') is null or to_regclass('cron.job_run_details') is null then return r; end if;
  execute $q$
    with w as (
      select d.jobid, max(d.start_time) as last_run, (array_agg(d.status order by d.start_time desc))[1] as last_status, count(*) as runs_24h,
             count(*) filter (where d.status = 'failed') as failed_24h,
             count(*) filter (where d.status = 'failed' and d.start_time > now() - interval '30 minutes') as failed_30min
        from cron.job_run_details d where d.start_time > now() - interval '24 hours' group by d.jobid),
    e as (
      select x.job, count(*) filter (where x.outcome in ('falhou','timeout_do_chamador','sem_resposta','sem_conclusao','erro_envio')) as f24,
             count(*) filter (where x.outcome in ('falhou','timeout_do_chamador','sem_resposta','sem_conclusao','erro_envio') and x.started_at > now() - interval '30 minutes') as f30,
             (array_agg(x.outcome order by x.started_at desc) filter (where x.outcome not in ('executando','ignorada_sobreposicao')))[1] as last_o
        from public.cron_edge_runs x where x.started_at > now() - interval '24 hours' group by x.job)
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', j.jobname, 'schedule', j.schedule, 'active', j.active,
      'last_run', coalesce(w.last_run, (select max(d.start_time) from cron.job_run_details d where d.jobid = j.jobid)),
      'last_status', case when e.last_o in ('falhou','timeout_do_chamador','sem_resposta','sem_conclusao','erro_envio') then 'failed'
                          else coalesce(w.last_status, (select d.status from cron.job_run_details d where d.jobid = j.jobid order by d.start_time desc limit 1)) end,
      'runs_24h', coalesce(w.runs_24h, 0),
      'failed_24h', coalesce(w.failed_24h, 0) + coalesce(e.f24, 0),
      'failed_30min', coalesce(w.failed_30min, 0) + coalesce(e.f30, 0),
      'last_edge_outcome', e.last_o,
      'can_run', j.jobname = any (public.health_runnable())
    ) order by j.jobname), '[]'::jsonb)
    from cron.job j left join w on w.jobid = j.jobid left join e on e.job = j.jobname $q$ into r;
  return r;
end $$;

revoke all on function public.cron_run_close(uuid, text, int, text), public.cron_run_finish(uuid, text, int, int, int, jsonb), public.cron_edge_reconcile(), public.cron_call_edge(text), public.admin_cron_edge_status() from public, anon, authenticated, service_role;
grant execute on function public.cron_run_finish(uuid, text, int, int, int, jsonb) to service_role;
grant execute on function public.admin_cron_edge_status() to authenticated;

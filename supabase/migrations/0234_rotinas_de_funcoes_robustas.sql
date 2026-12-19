-- 0234 — Rotinas que chamam funções de borda: timeout explícito, sem coincidência de horários, resultado rastreado.
-- Contexto (auditoria 19/12/2026): as 6 rotinas que chamam funções de borda por net.http_post usavam o limite padrão do pg_net (5 s) e
-- as funções levam 3,5 a 4,4 s em média (máx. 7,7 s); 32 de 186 respostas expiraram, concentradas em :00/:30 (rotinas coincidentes).
-- Pior: o pg_cron marca "succeeded" assim que a chamada é ENFILEIRADA, então uma função que falha (401, 500, timeout) ficava invisível.
-- O que esta migration faz (reversível por supabase/rollback/0234_rollback.sql):
--  1) cron_edge_calls (config por rotina: função, cabeçalho do segredo, nome do segredo no cofre, corpo, timeout 30 s) e cron_edge_state
--     (último resultado por rotina) + cron_edge_anomalies (somente falhas, com teto de 500 linhas; não há retenção do histórico do pg_cron aqui).
--  2) cron_call_edge(job): reconcilia as respostas pendentes de TODAS as rotinas (net._http_response guarda 6 h) e dispara a chamada com
--     timeout_milliseconds explícito. O disparo é "dispara e segue": sem retentativa automática no pg_net (as funções são varreduras por estado,
--     repetíveis; a próxima execução recupera). Falha vira registro e contador, nunca perda silenciosa.
--  3) admin_cron_edge_status(): painel/diagnóstico só para o dono.
--  4) Reagenda as 6 rotinas em minutos distintos (nunca duas chamadas a funções no mesmo minuto) e afasta promotions-tick e health-check de :00/:15/:30/:45.
--     Versiona também refund-sweep e promotions-tick (existiam só no hospedado) e fixa recovery-queue em */5 como no hospedado.
-- Não altera dados de produto, não toca em funções de borda e não altera as demais rotinas.
create table if not exists public.cron_edge_calls (
  job         text primary key,
  url         text not null,
  header_name text not null,
  secret_name text not null,
  body        jsonb not null default '{}'::jsonb,
  timeout_ms  int  not null default 30000 check (timeout_ms between 1000 and 120000),
  enabled     boolean not null default true
);
create table if not exists public.cron_edge_state (
  job                  text primary key references public.cron_edge_calls(job) on delete cascade,
  last_request_id      bigint,
  last_requested_at    timestamptz,
  last_outcome         text,
  last_status          int,
  last_error           text,
  last_ok_at           timestamptz,
  consecutive_failures int not null default 0
);
create table if not exists public.cron_edge_anomalies (
  id          bigserial primary key,
  job         text not null,
  request_id  bigint,
  at          timestamptz not null default now(),
  outcome     text not null,
  status_code int,
  error       text
);
create index if not exists cron_edge_anomalies_job_at_idx on public.cron_edge_anomalies (job, at desc);
alter table public.cron_edge_calls enable row level security;
alter table public.cron_edge_state enable row level security;
alter table public.cron_edge_anomalies enable row level security;
revoke all on public.cron_edge_calls, public.cron_edge_state, public.cron_edge_anomalies from public, anon, authenticated;
revoke all on sequence public.cron_edge_anomalies_id_seq from public, anon, authenticated;

insert into public.cron_edge_calls (job, url, header_name, secret_name, body) values
  ('refund-sweep',           'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/payments',         'x-cron-secret',              'cron_secret',                 '{}'::jsonb),
  ('purge-expired-files',    'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/purge-files',      'x-push-secret',              'push_webhook_secret',         '{}'::jsonb),
  ('run-account-deletions',  'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/support-admin',    'x-push-secret',              'push_webhook_secret',         '{"action":"run_deletions"}'::jsonb),
  ('platform-billing-sweep', 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/platform-billing', 'x-platform-billing-secret', 'platform_billing_cron_secret', '{}'::jsonb),
  ('recovery-queue',         'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/account-recovery', 'x-recovery-secret',          'recovery_cron_secret',        '{"action":"process_queue"}'::jsonb),
  ('video-sweep',            'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/video',            'x-video-cron-secret',        'video_cron_secret',           '{"action":"sweep"}'::jsonb)
on conflict (job) do nothing;
insert into public.cron_edge_state (job) select job from public.cron_edge_calls on conflict (job) do nothing;

-- Atualiza o resultado das chamadas pendentes (todas as rotinas) a partir das respostas do pg_net.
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

-- Ponto de entrada das rotinas: reconcilia o que ficou pendente e dispara a chamada desta rotina com timeout explícito.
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

revoke all on function public.cron_edge_reconcile(), public.cron_call_edge(text), public.admin_cron_edge_status() from public, anon, authenticated, service_role;
grant execute on function public.admin_cron_edge_status() to authenticated;

-- Agenda (pg_cron atualiza por nome). Minutos distintos para as 6 chamadas: refund ≡1, recovery ≡2, deletions ≡3, video ≡4 (mod 5); diárias em ≡0.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('refund-sweep',           '6-59/10 * * * *', $c$select public.cron_call_edge('refund-sweep')$c$);
    perform cron.schedule('recovery-queue',         '2-59/5 * * * *',  $c$select public.cron_call_edge('recovery-queue')$c$);
    perform cron.schedule('video-sweep',            '4-59/5 * * * *',  $c$select public.cron_call_edge('video-sweep')$c$);
    perform cron.schedule('run-account-deletions',  '13 * * * *',      $c$select public.cron_call_edge('run-account-deletions')$c$);
    perform cron.schedule('purge-expired-files',    '45 3 * * *',      $c$select public.cron_call_edge('purge-expired-files')$c$);
    perform cron.schedule('platform-billing-sweep', '35 9 * * *',      $c$select public.cron_call_edge('platform-billing-sweep')$c$);
    perform cron.schedule('promotions-tick',        '8-59/15 * * * *', $c$select public.promotions_tick()$c$);
    perform cron.schedule('health-check',           '1-59/10 * * * *', $c$select public.health_check()$c$);
  end if;
end $$;

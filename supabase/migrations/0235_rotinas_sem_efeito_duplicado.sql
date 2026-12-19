-- 0235 — Rotinas sem efeito duplicado: fecha as brechas achadas na auditoria de idempotência das 6 rotinas chamadas por cron_call_edge.
-- Nada de dado do produto muda. Só versionada: NÃO aplicar no Supabase hospedado sem autorização específica (pacote em docs/governanca/PACOTE_PROMOCAO_0234.md).
-- 1) sec_event_push: repetir a mesma chamada (mesmo usuário, tipo e pedido `req`) devolve o aviso que já existe em vez de criar outro.
--    Antes, se a recuperação de acesso falhasse depois do aviso e antes de marcar o e-mail, a próxima execução avisava de novo.
-- 2) account_deletions_due: duas execuções ao mesmo tempo não pegam o mesmo pedido (for update skip locked); a recusa por impedimento não notifica duas vezes.
-- 3) anonymize_account_and_queue: trava o pedido de exclusão antes de anonimizar; a segunda execução espera e encontra o pedido já executado (devolve lista vazia, sem repetir nada).
-- 4) a mesma função enfileira os arquivos da conta excluída dentro da transação (antes, a fila era preenchida por uma 2ª chamada; uma queda entre as duas perdia a lista).
-- 5) platform_auto_attempt_begin: não abre a tentativa N+1 enquanto a N ainda está 'iniciada' (sem decisão). Hoje a rotina nunca pede isso; fica como trava no banco contra duas cobranças com chaves diferentes.
-- 6) nova função platform_auto_attempt_resumed (somente leitura, só service_role).
-- Reversível: supabase/rollback/0235_rollback.sql (recria as definições das migrations 0193, 0079 e 0105).

create or replace function public.sec_event_push(p_user uuid, p_kind text, p_detail jsonb default '{}'::jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_req text := nullif(p_detail->>'req', ''); v_id uuid;
begin
  if p_kind not in ('recuperacao_pedida', 'recuperacao_aprovada', 'email_alterado') then raise exception 'Tipo inválido.'; end if;
  if not exists (select 1 from auth.users where id = p_user) then return null; end if;
  if v_req is not null then
    -- mesma chave = mesmo aviso (serializa chamadas simultâneas)
    perform pg_advisory_xact_lock(hashtextextended('sec_event_push:' || p_user::text || ':' || p_kind || ':' || v_req, 0));
    select e.id into v_id from public.security_events e
     where e.user_id = p_user and e.kind = p_kind and e.detail->>'req' = v_req order by e.created_at limit 1;
    if v_id is not null then return v_id; end if;
  end if;
  return public.sec_event_add(p_user, p_kind, p_detail);
end $$;

create or replace function public.account_deletions_due()
returns table (request_id uuid, user_id uuid)
language plpgsql security definer set search_path = public as $$
declare d record;
begin
  for d in select * from public.account_deletion_requests where status = 'pendente' and execute_after <= now() order by execute_after limit 20 for update skip locked loop
    if jsonb_array_length(public.account_deletion_blockers(d.user_id)) > 0 then
      update public.account_deletion_requests set status = 'recusada', decided_at = now(), decision_note = 'Impedimento surgiu antes da execução: ' || left(public.account_deletion_blockers(d.user_id) ->> 0, 300) where id = d.id and status = 'pendente';
      insert into public.notifications (user_id, text, href) values (d.user_id, 'Sua exclusão não foi feita: ' || left(public.account_deletion_blockers(d.user_id) ->> 0, 200), '/suporte');
    else
      request_id := d.id; user_id := d.user_id; return next;
    end if;
  end loop;
end $$;

create or replace function public.anonymize_account_and_queue(p_user uuid, p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare files jsonb; c record; v_status text;
begin
  select status into v_status from public.account_deletion_requests where id = p_request and user_id = p_user for update;
  if v_status = 'executada' then return '[]'::jsonb; end if;
  for c in select f.provider, f.customer_ref, f.method_ref from public.house_card_on_file f join public.houses h on h.id = f.house_id where h.owner_id = p_user loop
    if c.method_ref is not null then insert into public.provider_cleanup_pending (provider, kind, ref) values (c.provider, 'payment_method', c.method_ref) on conflict do nothing; end if;
    insert into public.provider_cleanup_pending (provider, kind, ref) values (c.provider, 'customer', c.customer_ref) on conflict do nothing;
  end loop;
  delete from public.house_card_on_file f using public.houses h where h.id = f.house_id and h.owner_id = p_user;
  files := public.anonymize_account(p_user, p_request);
  -- a lista de arquivos entra na fila NA MESMA transação da anonimização: se a função cair depois, nenhum arquivo da conta excluída fica órfão
  perform public.support_files_queue(files);
  insert into public.auth_cleanup_pending (user_id) values (p_user) on conflict do nothing;
  return files;
end $$;

create or replace function public.platform_auto_attempt_begin(p_charge uuid, p_attempt int, p_now timestamptz default now()) returns boolean
language plpgsql security definer set search_path = public as $$
declare c public.platform_charges; a public.platform_auto_attempts; f public.house_card_on_file;
begin
select * into c from public.platform_charges where id = p_charge for update;
if not found or c.status not in ('aberta', 'vencida') or c.kind not in ('plan', 'extra_seat') then return false; end if;
select * into f from public.house_card_on_file where house_id = c.house_id;
if not found or f.method_ref is null or not f.auto_enabled then return false; end if;
select * into a from public.platform_auto_attempts where charge_id = p_charge and attempt = p_attempt;
if found then
if a.outcome <> 'iniciada' then return false; end if;
update public.platform_auto_attempts set updated_at = now() where id = a.id;
return true;
end if;
if exists (select 1 from public.platform_auto_attempts t where t.charge_id = p_charge and t.outcome = 'iniciada') then return false; end if;
if p_attempt <> coalesce((select max(t.attempt) from public.platform_auto_attempts t where t.charge_id = p_charge), 0) + 1 then return false; end if;
if p_attempt > public.billing_auto_max_attempts() then return false; end if;
insert into public.platform_auto_attempts (charge_id, attempt, outcome, last4) values (p_charge, p_attempt, 'iniciada', f.last4);
return true;
end $$;

-- 6) A rotina precisa saber se a tentativa é uma RETOMADA (já existia "iniciada"): só nesse caso procura no provedor uma cobrança já feita antes de cobrar de novo.
create or replace function public.platform_auto_attempt_resumed(p_charge uuid, p_attempt int) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_auto_attempts t where t.charge_id = p_charge and t.attempt = p_attempt and t.outcome = 'iniciada')
$$;
revoke all on function public.platform_auto_attempt_resumed(uuid, int) from public, anon, authenticated;
grant execute on function public.platform_auto_attempt_resumed(uuid, int) to service_role;

-- 0249 — Exclusão de conta sem restos e guarda do CPF/CNPJ pelos prazos legais (LGPD, arts. 16 e 18, VI). Exige a 0247.
-- 1) A exclusão anonimiza o perfil em vez de apagá-lo (o registro financeiro precisa dele). Tudo que contava com "apagar em cascata" ficava para trás:
--    publicações salvas, tarefas sobre a pessoa, Momentos, palavra de segurança, aparelhos, avisos com o nome dela no sino dos outros, textos da casa encerrada.
-- 2) O CPF/CNPJ só pode sair quando NENHUM prazo corre mais. A 0247 contava 5 anos da última fatura; a cobrança de tributo pode ocorrer por 5 anos contados do
--    primeiro dia do ano seguinte (CTN, art. 173, I). Passa a valer: último movimento financeiro de qualquer tipo, fim daquele ano, mais 5 anos inteiros.
--    Suspende o descarte: plano pago, fatura em aberto, reembolso sem conclusão, contestação aberta e chamado aberto. Processo na Justiça: manter um chamado aberto da casa.
do $$ begin if to_regclass('public.house_tasks') is null then raise exception 'Aplique antes a 0247.'; end if; end $$;

CREATE OR REPLACE FUNCTION public.anonymize_account(p_user uuid, p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare files jsonb; hid uuid;
begin
  if exists (select 1 from public.admins where user_id = p_user) then raise exception 'Administrador não é excluído por aqui.'; end if;
  if not exists (select 1 from public.account_deletion_requests where id = p_request and user_id = p_user and status = 'pendente' and execute_after <= now()) then
    raise exception 'Pedido de exclusão inválido ou fora do prazo.';
  end if;
  if jsonb_array_length(public.account_deletion_blockers(p_user)) > 0 then raise exception 'Há impedimentos pendentes.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', f.bucket, 'path', f.path)), '[]'::jsonb) into files from public.account_files(p_user) f;

  -- identidade retida (só administrador, 5 anos): autoria de aceites e transações continua identificável
  insert into public.deleted_account_identity (user_id, account_type, display_name, email, houses, request_id)
    select p_user, pr.account_type, pr.display_name, (select u.email from auth.users u where u.id = p_user),
           coalesce((select array_agg(h.name order by h.created_at) from public.houses h where h.owner_id = p_user), '{}'), p_request
      from public.profiles pr where pr.id = p_user and pr.deleted_at is null
    on conflict (user_id) do nothing;
  delete from public.message_archive a where a.sender_id = p_user
    and not exists (select 1 from public.support_cases c where c.conversation_id = a.conversation_id and c.status not in ('resolvido','recusado'));

  -- conteúdo e vínculos pessoais
  delete from public.notifications where user_id = p_user;
  delete from public.push_subscriptions where user_id = p_user;
  delete from public.notification_prefs where user_id = p_user;
  delete from public.user_blocks where blocker_id = p_user or blocked_id = p_user;
  delete from public.follows where follower_id = p_user;
  delete from public.post_likes where user_id = p_user;
  delete from public.post_comments where user_id = p_user;
  delete from public.event_waitlist where user_id = p_user;
  delete from public.assistant_usage where user_id = p_user;
  delete from public.user_activity_days where user_id = p_user;
  delete from public.house_staff where user_id = p_user;
  delete from public.account_suspensions where user_id = p_user;
  update public.messages set text = '[mensagem removida]', attachment_path = null, attachment_type = null, attachment_name = null, attachment_size = null, action = null where sender_id = p_user;
  update public.reviews set comment = null, anonymous = true where author_id = p_user;
  update public.house_members set user_id = null, display_name = 'Conta excluída', note = null where user_id = p_user;
  -- respostas e observações podem conter dado sensível (convicção religiosa): saem, o registro financeiro fica
  update public.reservations set answers = '{}'::jsonb where user_id = p_user;
  update public.service_orders set note = null where client_id = p_user;
  update public.refund_requests set reason = null where client_id = p_user;
  update public.support_cases set subject_user = null where subject_user = p_user;

  -- 0249: o perfil é anonimizado, não apagado; por isso nenhuma exclusão em cascata acontece e cada resto pessoal precisa sair aqui
  delete from public.post_saves where user_id = p_user;
  delete from public.house_tasks where person_id = p_user;
  delete from public.moment_likes where user_id = p_user;
  delete from public.moment_comments where user_id = p_user;
  delete from public.moment_views where viewer_id = p_user;
  delete from public.member_requests where user_id = p_user;
  delete from public.notifications where actor_id = p_user; -- "Fulana comentou" no sino de outras pessoas
  delete from public.account_security_words where user_id = p_user;
  delete from public.security_devices where user_id = p_user;
  update public.security_events set detail = '{}'::jsonb, token_hash = null, token_expires = null where user_id = p_user; -- o aviso antigo levava o e-mail; tipo e data ficam 24 meses
  delete from public.video_waiting where user_id = p_user;
  delete from public.video_helpers where user_id = p_user;
  delete from public.video_invites where user_id = p_user;

  -- casas da pessoa: saem do ar
  for hid in select id from public.houses where owner_id = p_user loop
    update public.services set active = false where house_id = hid;
    update public.events set status = 'cancelado' where house_id = hid and status in ('rascunho','publicado');
    delete from public.posts where house_id = hid;
    delete from public.stories where house_id = hid;
    delete from public.house_catalog_items where house_id = hid;
    delete from public.house_staff_invites where house_id = hid;
    delete from public.house_quick_replies where house_id = hid;
    delete from public.house_calendar_items where house_id = hid;
    delete from public.follows where house_id = hid;
    update public.assistants set enabled = false, instructions = null, display_name = 'Assistente', profile = '{}'::jsonb, avatar_path = null where house_id = hid;
    delete from public.house_tasks where house_id = hid;
    delete from public.house_blocks where house_id = hid;
    delete from public.house_campaigns where house_id = hid;
    -- membros da casa encerrada: a anotação sai; o nome só fica onde há mensalidade (registro financeiro)
    update public.house_members set note = null where house_id = hid;
    delete from public.house_members m where m.house_id = hid and not exists (select 1 from public.member_dues d where d.member_id = m.id);
    update public.houses set name = 'Casa encerrada', slug = 'encerrada-' || replace(id::text, '-', ''), category = 'Encerrada', tags = '{}', cover_url = null, offerings = '', verified = false where id = hid;
  end loop;

  update public.profiles set display_name = 'Conta excluída', avatar_url = null, bio = null, city = null, state = null, last_seen_at = null, deleted_at = now() where id = p_user;
  update public.account_deletion_requests set status = 'executada', executed_at = now() where id = p_request;
  insert into public.support_case_log (case_id, actor, action, data) values (null, null, 'conta_excluida', jsonb_build_object('usuario', p_user, 'pedido', p_request));
  return files;
end $function$;

-- Último dia de guarda do CPF/CNPJ de uma casa; nulo = há algo em aberto e não existe data de descarte.
create or replace function public.tax_id_keep_until(p_house uuid)
returns date language plpgsql stable security definer set search_path = public as $$
declare v_last timestamptz; v_owner uuid; v_x timestamptz; v_open boolean;
begin
  select h.owner_id into v_owner from public.houses h where h.id = p_house and h.plan = 'gratis';
  if not found then return null; end if;
  if exists (select 1 from public.platform_charges c where c.house_id = p_house and c.status in ('aberta', 'vencida', 'em_processamento'))
     or exists (select 1 from public.refund_requests r where r.house_id = p_house and r.status in ('pendente', 'aprovado'))
     or exists (select 1 from public.platform_plan_refunds r where r.house_id = p_house and r.status <> 'concluido')
     or exists (select 1 from public.platform_seat_refunds r where r.house_id = p_house and r.status <> 'concluido')
     or exists (select 1 from public.platform_credit_refunds r where r.house_id = p_house and r.status <> 'concluido')
     or exists (select 1 from public.promo_refunds r where r.house_id = p_house and r.status <> 'concluido')
     or exists (select 1 from public.support_cases s where (s.house_id = p_house or s.opened_by = v_owner or s.subject_user = v_owner) and s.status not in ('resolvido', 'recusado')) then return null; end if;
  select greatest(t.set_at,
      (select max(greatest(c.created_at, c.updated_at, c.paid_at, c.due_date::timestamptz)) from public.platform_charges c where c.house_id = p_house),
      (select max(e.created_at) from public.platform_ledger_entries e where e.house_id = p_house),
      (select max(e.created_at) from public.ledger_entries e where e.house_id = p_house),
      (select max(greatest(r.updated_at, r.completed_at)) from public.refund_requests r where r.house_id = p_house))
    into v_last from public.house_tax_ids t where t.house_id = p_house;
  if v_last is null then return null; end if;
  if to_regclass('public.payment_disputes') is not null then -- chega com a 0242
    execute 'select max(coalesce(d.closed_at, d.last_seen_at)), coalesce(bool_or(d.closed_at is null), false) from public.payment_disputes d where d.payment_id in (select e.payment_id from public.ledger_entries e where e.house_id = $1)' into v_x, v_open using p_house;
    if v_open then return null; end if;
    v_last := greatest(v_last, v_x);
  end if;
  return make_date(extract(year from v_last at time zone 'America/Sao_Paulo')::int + 5, 12, 31);
end $$;
revoke all on function public.tax_id_keep_until(uuid) from public, anon, authenticated;

create or replace function public.purge_crm_and_tax_ids()
returns integer language plpgsql security definer set search_path = public as $$
declare v_n int; r record; v_until date;
begin
  delete from public.house_tasks where done_at < now() - interval '12 months';
  get diagnostics v_n = row_count;
  for r in select t.house_id from public.house_tax_ids t where t.set_at < now() - interval '5 years' for update skip locked loop
    v_until := public.tax_id_keep_until(r.house_id);
    continue when v_until is null or v_until >= (now() at time zone 'America/Sao_Paulo')::date;
    delete from public.house_tax_ids where house_id = r.house_id;
    insert into public.support_case_log (case_id, actor, action, data) values (null, null, 'cpf_cnpj_descartado', jsonb_build_object('casa', r.house_id, 'guardado_ate', v_until));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.purge_crm_and_tax_ids() from public, anon, authenticated;

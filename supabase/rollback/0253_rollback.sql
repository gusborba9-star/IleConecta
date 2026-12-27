-- Desfaz a 0253: funções como estavam (0230 e 0247), sem os gatilhos e funções novas. Avisos já enviados ficam.
drop trigger if exists a_server_fields on public.messages;
drop trigger if exists a_server_fields on public.posts;
drop trigger if exists a_server_fields on public.post_comments;
drop trigger if exists a_server_fields on public.events;
drop trigger if exists a_server_fields on public.services;
drop trigger if exists a_server_fields on public.follows;
drop trigger if exists a_server_fields on public.houses;
drop trigger if exists a_server_fields on public.profiles;
drop trigger if exists a_server_fields on public.house_staff;
drop trigger if exists trg_messages_rate on public.messages;
drop trigger if exists trg_post_comments_rate on public.post_comments;
drop trigger if exists trg_events_change_guard on public.events;
drop trigger if exists trg_events_change_notice on public.events;
CREATE OR REPLACE FUNCTION public.staff_messages(p_conv uuid)
 RETURNS TABLE(id uuid, from_house boolean, text text, created_at timestamp with time zone, staff_name text, from_assistant boolean, attachment_path text, attachment_type text, attachment_name text, attachment_size integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare o uuid;
begin
  if not public.staff_can_see_conversation(p_conv) then raise exception 'Conversa indisponível.'; end if;
  select h.owner_id into o from public.houses h where h.id = public.staff_perm('chat_read');
  return query
    select m.id, (m.sender_id = o), m.text, m.created_at, m.staff_name, coalesce(m.from_assistant, false),
           m.attachment_path, m.attachment_type, m.attachment_name, m.attachment_size
    from public.messages m where m.conversation_id = p_conv and m.deleted_at is null
    order by m.created_at limit 200;
end $function$;

CREATE OR REPLACE FUNCTION public.open_conversation(p_other uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cid uuid;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.'; end if;
  if p_other is null or p_other = auth.uid() then raise exception 'Conversa inválida.'; end if;
  if not exists (select 1 from public.profiles where id = p_other) then raise exception 'Pessoa não encontrada.'; end if;
  select a.conversation_id into cid
  from public.conversation_members a
  join public.conversation_members b on b.conversation_id = a.conversation_id
  where a.user_id = auth.uid() and b.user_id = p_other
    and (select count(*) from public.conversation_members m where m.conversation_id = a.conversation_id) = 2
  limit 1;
  if cid is null then
    insert into public.conversations default values returning id into cid;
    insert into public.conversation_members (conversation_id, user_id) values (cid, auth.uid()), (cid, p_other);
  end if;
  return cid;
end $function$;

CREATE OR REPLACE FUNCTION public.report_user(p_other uuid, p_reason text, p_details text DEFAULT NULL::text, p_evidence jsonb DEFAULT '[]'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cid uuid; snap jsonb; rid uuid; ev jsonb := '[]'::jsonb; e jsonb;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.'; end if;
  if p_other = auth.uid() then raise exception 'Operação inválida.'; end if;
  if p_reason not in ('spam','ofensa','golpe','conteudo_improprio','outro') then raise exception 'Motivo inválido.'; end if;
  if p_reason = 'outro' and length(trim(coalesce(p_details, ''))) < 10 then
    raise exception 'Descreva o que aconteceu (mínimo de 10 caracteres).';
  end if;
  select cm1.conversation_id into cid from public.conversation_members cm1
    join public.conversation_members cm2 on cm2.conversation_id = cm1.conversation_id
    where cm1.user_id = auth.uid() and cm2.user_id = p_other limit 1;
  select coalesce(jsonb_agg(x order by x.at), '[]'::jsonb) into snap from (
    select m.created_at as at, m.sender_id as sender, m.from_assistant as assistant,
           coalesce(a.original_text, m.text) as text, (m.deleted_at is not null) as deleted,
           case when m.attachment_path is null then null
                else jsonb_build_object('path', m.attachment_path, 'name', m.attachment_name, 'type', m.attachment_type) end as attachment
    from public.messages m left join public.message_archive a on a.message_id = m.id
    where m.conversation_id = cid order by m.created_at desc limit 30
  ) x;
  if jsonb_typeof(coalesce(p_evidence, '[]'::jsonb)) = 'array' then
    for e in select * from jsonb_array_elements(p_evidence) limit 5 loop
      if (e->>'path') like auth.uid()::text || '/%' then
        ev := ev || jsonb_build_array(jsonb_build_object('path', e->>'path', 'name', left(coalesce(e->>'name', 'arquivo'), 120), 'type', e->>'type'));
      end if;
    end loop;
  end if;
  insert into public.chat_reports (reporter_id, reported_id, conversation_id, reason, details, snapshot, evidence)
  values (auth.uid(), p_other, cid, p_reason, left(nullif(trim(coalesce(p_details, '')), ''), 1000), snap, ev)
  returning id into rid;
  insert into public.report_files (report_id, bucket, path)
    select rid, 'chat-files', m.attachment_path from public.messages m
    where m.conversation_id = cid and m.attachment_path is not null
      and m.created_at >= coalesce((select min((x->>'at')::timestamptz) from jsonb_array_elements(snap) x), now())
    on conflict do nothing;
  insert into public.report_files (report_id, bucket, path)
    select rid, 'report-evidence', x->>'path' from jsonb_array_elements(ev) x on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.late_orders_notice()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record; v_n int := 0;
begin
  for r in
    select o.id, o.client_id, o.title, o.status, o.scheduled_at, h.name house_name, h.owner_id
      from public.service_orders o join public.houses h on h.id = o.house_id
      cross join lateral (select case when o.status = 'em_andamento' then o.ends_at + make_interval(secs => public.house_pending_hours('atendimento_passou') * 3600)
                                      when o.scheduled_at is not null then o.scheduled_at + interval '30 minutes'
                                      else o.updated_at + make_interval(secs => public.house_pending_hours('pedido_para_iniciar') * 3600) end late_at) l
     where o.status in ('confirmado', 'em_andamento') and o.late_notice_at is null
       and l.late_at < now() and l.late_at > now() - interval '3 days' -- pedido antigo não gera aviso de uma vez quando a rotina começa
     order by l.late_at limit 200 for update of o skip locked
  loop
    update public.service_orders set late_notice_at = now() where id = r.id;
    insert into public.notifications (user_id, text, href) values (r.client_id,
      case when r.status = 'em_andamento' then left(r.house_name, 60) || ' ainda não registrou a conclusão de "' || left(r.title, 80) || '".'
           when r.scheduled_at is not null then left(r.house_name, 60) || ' ainda não registrou o início de "' || left(r.title, 80) || '", marcado para ' || to_char(r.scheduled_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI') || '.'
           else left(r.house_name, 60) || ' ainda não começou "' || left(r.title, 80) || '".' end
      || ' Fale com a casa pelo chat. Se não resolver, peça ajuda em Atividade.', '/atividade');
    v_n := v_n + 1;
  end loop;
  return v_n;
end $function$;

drop function if exists public.server_fields_guard();
drop function if exists public.messages_rate_guard();
drop function if exists public.post_comments_rate_guard();
drop function if exists public.events_change_guard();
drop function if exists public.events_change_notice();
drop function if exists public.schedule_reminders();
drop index if exists public.messages_sender_at;
drop index if exists public.notifications_lembrete;
update public.notifications set kind = null where kind in ('ritual_mudou', 'lembrete_dia', 'lembrete_hora');
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (((kind is null) or (kind = any (array['handoff'::text, 'like'::text, 'comment'::text, 'follow'::text]))));

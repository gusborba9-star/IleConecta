-- 0253 — Conversas íntegras, freio contra inundação, mudança de data avisada e lembrete de horário. Não depende de nenhuma migration pendente.
-- 1) Campos que são do servidor (datas de criação, entrega, leitura, exclusão, início e fim) eram aceitos de quem grava pela API. As conversas servem de prova em
--    denúncia e reembolso: dava para gravar mensagem com data antiga. Também dava para furar o limite mensal de publicações com data de outro mês.
-- 2) Não havia limite de envio: uma conta podia escrever para todo mundo, com aviso no celular de cada um.
-- 3) A equipe lia as 200 mensagens MAIS ANTIGAS da conversa: passou disso, as novas não apareciam.
-- 4) A casa mudava a data de um ritual vendido e ninguém era avisado; com data no passado, o comprador perdia o cancelamento com devolução.
-- 5) Lembrete de horário 1 dia e 1 hora antes, para cliente e casa (aprovado pelo proprietário em 29/10/2026).

-- ---------- 1) campos do servidor
-- Argumentos: coluna:valor (agora, nulo, falso). Na criação vale o valor; na alteração, o que já estava. Só para gravação direta pela API: função do banco e chave de serviço não passam por aqui.
create or replace function public.server_fields_guard()
returns trigger language plpgsql set search_path to 'public' as $function$
declare a text; col text; fix jsonb := '{}'::jsonb; ant jsonb;
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if tg_op = 'UPDATE' then ant := to_jsonb(old); end if;
  foreach a in array tg_argv loop
    col := split_part(a, ':', 1);
    fix := fix || jsonb_build_object(col, case when tg_op = 'UPDATE' then ant -> col
      else case split_part(a, ':', 2) when 'agora' then to_jsonb(now()) when 'falso' then 'false'::jsonb else 'null'::jsonb end end);
  end loop;
  return jsonb_populate_record(new, fix);
end $function$;
revoke all on function public.server_fields_guard() from public, anon, authenticated;

drop trigger if exists a_server_fields on public.messages;
create trigger a_server_fields before insert on public.messages for each row execute function public.server_fields_guard('created_at:agora', 'read:falso', 'delivered_at:nulo', 'deleted_at:nulo', 'staff_name:nulo');
drop trigger if exists a_server_fields on public.posts;
create trigger a_server_fields before insert or update on public.posts for each row execute function public.server_fields_guard('created_at:agora', 'staff_name:nulo', 'edited_at:nulo');
drop trigger if exists a_server_fields on public.post_comments;
create trigger a_server_fields before insert on public.post_comments for each row execute function public.server_fields_guard('created_at:agora');
drop trigger if exists a_server_fields on public.events;
create trigger a_server_fields before insert or update on public.events for each row execute function public.server_fields_guard('created_at:agora', 'started_at:nulo', 'finished_at:nulo');
drop trigger if exists a_server_fields on public.services;
create trigger a_server_fields before insert or update on public.services for each row execute function public.server_fields_guard('created_at:agora');
drop trigger if exists a_server_fields on public.follows;
create trigger a_server_fields before insert on public.follows for each row execute function public.server_fields_guard('created_at:agora');
drop trigger if exists a_server_fields on public.houses;
create trigger a_server_fields before insert or update on public.houses for each row execute function public.server_fields_guard('created_at:agora');
drop trigger if exists a_server_fields on public.profiles;
create trigger a_server_fields before insert or update on public.profiles for each row execute function public.server_fields_guard('created_at:agora', 'deleted_at:nulo', 'last_seen_at:nulo');
drop trigger if exists a_server_fields on public.house_staff;
create trigger a_server_fields before insert or update on public.house_staff for each row execute function public.server_fields_guard('created_at:agora');

-- ---------- 2) freios (só para gravação direta pela API; a assistente e as funções do servidor não passam por aqui)
create index if not exists messages_sender_at on public.messages (sender_id, created_at desc);
create or replace function public.messages_rate_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_min int; v_frias int;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or new.from_assistant then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('messages:' || new.sender_id::text, 0));
  select count(*) into v_min from public.messages m where m.sender_id = new.sender_id and m.created_at > now() - interval '1 minute';
  if v_min >= 30 then raise exception 'muitas_mensagens: Muitas mensagens em pouco tempo. Aguarde um minuto e continue.' using errcode = 'P0001'; end if;
  -- primeira mensagem para alguém: no máximo 40 conversas novas sem resposta em 24 horas. Quem já comprou, reservou, segue ou é membro não conta como desconhecido.
  if not exists (select 1 from public.messages m where m.conversation_id = new.conversation_id) then
    select count(*) into v_frias from (
      select m.conversation_id from public.messages m where m.sender_id = new.sender_id and m.created_at > now() - interval '24 hours' group by 1) c
     where not exists (select 1 from public.messages r where r.conversation_id = c.conversation_id and r.sender_id <> new.sender_id)
       and not exists (
         select 1 from public.conversation_members o join public.houses h on h.owner_id = new.sender_id
          where o.conversation_id = c.conversation_id and o.user_id <> new.sender_id
            and (exists (select 1 from public.service_orders s where s.house_id = h.id and s.client_id = o.user_id)
              or exists (select 1 from public.reservations rs join public.events e on e.id = rs.event_id where e.house_id = h.id and rs.user_id = o.user_id)
              or exists (select 1 from public.house_members hm where hm.house_id = h.id and hm.user_id = o.user_id and hm.left_at is null)
              or exists (select 1 from public.follows f where f.house_id = h.id and f.follower_id = o.user_id)));
    if v_frias >= 40 then raise exception 'muitas_mensagens: Você começou muitas conversas hoje. Espere as respostas para começar outras.' using errcode = 'P0001'; end if;
  end if;
  return new;
end $function$;
revoke all on function public.messages_rate_guard() from public, anon, authenticated;
drop trigger if exists trg_messages_rate on public.messages;
create trigger trg_messages_rate before insert on public.messages for each row execute function public.messages_rate_guard();

create or replace function public.post_comments_rate_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(auth.role(), '') <> 'authenticated' then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('post_comments:' || new.user_id::text, 0));
  if (select count(*) from public.post_comments c where c.user_id = new.user_id and c.created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'Muitos comentários em pouco tempo. Aguarde alguns minutos.' using errcode = 'P0001';
  end if;
  return new;
end $function$;
revoke all on function public.post_comments_rate_guard() from public, anon, authenticated;
drop trigger if exists trg_post_comments_rate on public.post_comments;
create trigger trg_post_comments_rate before insert on public.post_comments for each row execute function public.post_comments_rate_guard();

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
    -- conversa nunca escrita não avisa ninguém, mas não pode virar lixo sem fim
    if (select count(*) from public.conversation_members m where m.user_id = auth.uid() and not exists (select 1 from public.messages x where x.conversation_id = m.conversation_id)) >= 100 then
      raise exception 'Você abriu muitas conversas sem escrever. Continue uma delas antes de abrir outra.';
    end if;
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
  perform pg_advisory_xact_lock(hashtextextended('report_user:' || auth.uid()::text, 0));
  if (select count(*) from public.chat_reports r where r.reporter_id = auth.uid() and r.created_at > now() - interval '24 hours') >= 20 then
    raise exception 'Muitas denúncias hoje. Tente novamente amanhã.';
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

-- ---------- 3) a equipe lê as mais novas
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
    from (select x.* from public.messages x where x.conversation_id = p_conv and x.deleted_at is null order by x.created_at desc limit 300) m
    order by m.created_at;
end $function$;

-- tipos de aviso novos
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind is null or kind = any (array['handoff', 'like', 'comment', 'follow', 'ritual_mudou', 'lembrete_dia', 'lembrete_hora']));

-- ---------- 4) ritual com vaga vendida muda de data ou de formato: quem comprou fica sabendo
create or replace function public.events_change_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if coalesce(auth.role(), '') = 'authenticated' and old.status = 'publicado' and old.started_at is null and new.starts_at is distinct from old.starts_at
     and new.starts_at <= now() and exists (select 1 from public.reservations r where r.event_id = new.id and r.status = 'confirmada') then
    raise exception 'Este ritual já tem vagas vendidas: a nova data precisa ser no futuro.';
  end if;
  return new;
end $function$;
revoke all on function public.events_change_guard() from public, anon, authenticated;
drop trigger if exists trg_events_change_guard on public.events;
create trigger trg_events_change_guard before update of starts_at on public.events for each row execute function public.events_change_guard();

create or replace function public.events_change_notice()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_txt text; v_modo text;
begin
  if new.status <> 'publicado' or old.status <> 'publicado' or new.started_at is not null then return new; end if;
  if new.starts_at is not distinct from old.starts_at and new.mode is not distinct from old.mode then return new; end if;
  v_modo := case new.mode::text when 'presencial' then 'presencial' when 'distancia' then 'à distância' when 'hibrido' then 'presencial ou à distância' when 'sigilo' then 'em sigilo' else new.mode::text end;
  v_txt := 'Mudou: "' || left(new.title, 80) || '" agora é em ' || to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')
        || case when new.mode is distinct from old.mode then ', ' || v_modo else '' end
        || '. Se não puder, cancele em Atividade antes do início e receba tudo de volta.';
  insert into public.notifications (user_id, text, href, kind, ref_id)
    select r.user_id, v_txt, '/atividade', 'ritual_mudou', new.id from public.reservations r where r.event_id = new.id and r.status = 'confirmada';
  return new;
end $function$;
revoke all on function public.events_change_notice() from public, anon, authenticated;
drop trigger if exists trg_events_change_notice on public.events;
create trigger trg_events_change_notice after update of starts_at, mode on public.events for each row execute function public.events_change_notice();

-- ---------- 5) lembretes. O próprio aviso é a marca de "já enviado": o texto traz a data, então ritual remarcado é lembrado de novo.
create index if not exists notifications_lembrete on public.notifications (ref_id, user_id) where kind in ('lembrete_dia', 'lembrete_hora');
create or replace function public.schedule_reminders()
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_n int := 0;
begin
  with janelas as (
    select 'lembrete_dia' k, 'Amanhã' q, now() + interval '20 hours' de, now() + interval '24 hours' ate, interval '3 hours' folga
    union all select 'lembrete_hora', 'Daqui a pouco', now() + interval '15 minutes', now() + interval '75 minutes', interval '20 minutes'),
  itens as (
    select j.*, e.id ref, e.starts_at em, e.title, r.user_id, r.updated_at desde, '/atividade' href, null::int n
      from janelas j join public.events e on e.starts_at > j.de and e.starts_at <= j.ate and e.status = 'publicado' and e.started_at is null
      join public.reservations r on r.event_id = e.id and r.status = 'confirmada'
    union all
    select j.*, e.id, e.starts_at, e.title, h.owner_id, e.created_at, '/casa/' || h.owner_id || '?aba=rituais', c.n
      from janelas j join public.events e on e.starts_at > j.de and e.starts_at <= j.ate and e.status = 'publicado' and e.started_at is null
      join public.houses h on h.id = e.house_id cross join lateral (select count(*)::int n from public.reservations r where r.event_id = e.id and r.status = 'confirmada') c where c.n > 0
    union all
    select j.*, o.id, o.scheduled_at, o.title, x.uid, o.updated_at, x.href, null
      from janelas j join public.service_orders o on o.scheduled_at > j.de and o.scheduled_at <= j.ate and o.status = 'confirmado'
      join public.houses h on h.id = o.house_id cross join lateral (values (o.client_id, '/atividade'), (h.owner_id, '/casa/' || h.owner_id || '?aba=servicos')) x(uid, href)),
  textos as (
    select k, ref, user_id, href, case when k = 'lembrete_dia' and (em at time zone 'America/Sao_Paulo')::date = (now() at time zone 'America/Sao_Paulo')::date then 'Hoje' else q end
        || ' às ' || to_char(em at time zone 'America/Sao_Paulo', 'HH24:MI (DD/MM)') || ': ' || left(title, 80) || case when n is null then '.' when n = 1 then ', com 1 pessoa.' else ', com ' || n || ' pessoas.' end txt, em
      from itens where desde < now() - folga)
  insert into public.notifications (user_id, text, href, kind, ref_id)
    select t.user_id, t.txt, t.href, t.k, t.ref from textos t
     where not exists (select 1 from public.notifications x where x.ref_id = t.ref and x.user_id = t.user_id and x.kind = t.k and x.text like '%' || to_char(t.em at time zone 'America/Sao_Paulo', 'HH24:MI (DD/MM)') || '%')
     order by t.em limit 2000;
  get diagnostics v_n = row_count;
  return v_n;
end $function$;
revoke all on function public.schedule_reminders() from public, anon, authenticated;
grant execute on function public.schedule_reminders() to service_role;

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
  -- mesma rodada de 15 minutos; uma falha aqui não derruba o aviso de atraso
  begin perform public.schedule_reminders(); exception when others then raise warning 'lembretes: %', sqlerrm; end;
  return v_n;
end $function$;

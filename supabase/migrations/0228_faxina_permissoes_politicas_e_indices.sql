-- 0228: faxina técnica do banco apontada pelos avisos (advisors) do Supabase. Nenhuma regra de negócio muda.
-- 1) Funções que só fazem sentido para quem está logado deixam de ser executáveis por visitantes sem login (anon) e por "public".
--    As que as páginas públicas ou as políticas de acesso usam (vitrine, calendário público, contadores, can_view_profile, is_house_owner...) ficam como estão.
-- 2) Políticas de segurança por linha: auth.uid() passa a (select auth.uid()), avaliado uma vez por consulta e não uma vez por linha.
-- 3) Índice duplicado em reservations removido (os dois eram idênticos).
-- 4) Índices nas chaves estrangeiras de tabelas que crescem (consultas por usuário/ritual e apagamento de conta ficam rápidos).

-- 1) permissões
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = any (array[
         'accept_staff_invite','cancel_reservation','event_attendees','event_stream_url','my_campaign_days','my_campaigns_summary',
         'my_conversations','my_house_topics','my_staff_house','my_top_services','open_conversation','peer_info',
         'staff_calendar_add','staff_calendar_delete','staff_calendar_list','staff_conversations','staff_messages','staff_orders',
         'staff_perm','staff_post','staff_row','staff_send',
         -- funções de gatilho (só o banco as chama)
         'calendar_premium_limits','campaign_plan_limit','leave_waitlist_on_reserve','messages_media_needs_premium','notify_waitlist_on_free_seat',
         'posts_event_same_house','quick_reply_plan_limit','reject_blocked_message','staff_plan_limit'])
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
end $$;

-- 2) políticas: avaliar auth.uid() uma vez por consulta
do $$
declare p record; q text; w text; sql text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check from pg_policies
     where schemaname = 'public'
       and ((qual ~ '(?<![sS][eE][lL][eE][cC][tT] )auth\.(uid|role|jwt)\(\)') or (with_check ~ '(?<![sS][eE][lL][eE][cC][tT] )auth\.(uid|role|jwt)\(\)'))
  loop
    q := case when p.qual is null then null else regexp_replace(p.qual, '(?<![sS][eE][lL][eE][cC][tT] )auth\.(uid|role|jwt)\(\)', '(select auth.\1())', 'g') end;
    w := case when p.with_check is null then null else regexp_replace(p.with_check, '(?<![sS][eE][lL][eE][cC][tT] )auth\.(uid|role|jwt)\(\)', '(select auth.\1())', 'g') end;
    sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if w is not null then sql := sql || ' with check (' || w || ')'; end if;
    execute sql;
  end loop;
end $$;

-- 3) índice duplicado
drop index if exists public.reservations_one_active_per_user;

-- 4) índices das chaves estrangeiras que mais crescem
create index if not exists video_usage_user_idx          on public.video_usage (user_id);
create index if not exists video_waiting_user_idx        on public.video_waiting (user_id);
create index if not exists video_removed_user_idx        on public.video_removed (user_id);
create index if not exists video_acks_user_idx           on public.video_acks (user_id);
create index if not exists video_meetings_invitee_idx    on public.video_meetings (invitee_id) where invitee_id is not null;
create index if not exists video_meetings_order_idx      on public.video_meetings (order_id) where order_id is not null;
create index if not exists moment_likes_user_idx         on public.moment_likes (user_id);
create index if not exists moment_views_viewer_idx       on public.moment_views (viewer_id);
create index if not exists moment_reports_house_idx      on public.moment_reports (house_id);
create index if not exists moment_reports_reporter_idx   on public.moment_reports (reporter_id);
create index if not exists promo_events_viewer_idx       on public.promo_events (viewer_id) where viewer_id is not null;
create index if not exists event_waitlist_user_idx       on public.event_waitlist (user_id);
create index if not exists refund_requests_order_idx     on public.refund_requests (order_id) where order_id is not null;
create index if not exists refund_requests_reservation_idx on public.refund_requests (reservation_id) where reservation_id is not null;
create index if not exists refund_log_request_idx        on public.refund_log (request_id);
create index if not exists user_blocks_blocked_idx       on public.user_blocks (blocked_id);
create index if not exists posts_event_idx               on public.posts (event_id) where event_id is not null;
create index if not exists reviews_author_idx            on public.reviews (author_id);
create index if not exists house_debits_house_idx        on public.house_debits (house_id);
create index if not exists house_staff_house_idx         on public.house_staff (house_id);
create index if not exists support_cases_house_idx       on public.support_cases (house_id);
create index if not exists support_case_messages_author_idx on public.support_case_messages (author_id);
create index if not exists support_case_parties_user_idx on public.support_case_parties (user_id);
create index if not exists chat_reports_reporter_idx     on public.chat_reports (reporter_id);
create index if not exists chat_reports_reported_idx     on public.chat_reports (reported_id);
create index if not exists security_reports_user_idx     on public.security_reports (user_id) where user_id is not null;

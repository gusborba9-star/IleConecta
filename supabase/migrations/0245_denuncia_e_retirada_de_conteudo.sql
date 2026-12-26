-- 0245 — Denúncia e retirada de conteúdo (Blueprint §16), verificação de casa (§24) e recusa de convite de equipe (§15).
-- Antes: ninguém denunciava publicação, comentário, serviço ou página, e a administração não tirava do ar sem mexer no banco.
-- Regras: denúncia não derruba nada sozinha (evita ataque combinado contra uma casa), com UMA exceção já aprovada para os Momentos: criança ou adolescente
-- sem autorização numa publicação oculta na hora, como medida preventiva (ECA; LGPD art. 14). Retirar reaproveita a moderação da 0121: a casa é avisada e pode contestar em 7 dias.

create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  target_table text not null check (target_table in ('posts', 'post_comments', 'services', 'events', 'houses')),
  target_id uuid not null,
  house_id uuid references public.houses(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  reporter_id uuid references auth.users(id) on delete set null,
  reason text not null check (reason in ('conteudo_improprio', 'golpe', 'odio', 'assedio', 'menor', 'informacao_falsa', 'outro')),
  details text check (details is null or char_length(details) <= 500),
  excerpt text not null default '' check (char_length(excerpt) <= 300),
  status text not null default 'aberta' check (status in ('aberta', 'procedente', 'improcedente')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz, resolved_by uuid references auth.users(id) on delete set null,
  admin_note text check (admin_note is null or char_length(admin_note) <= 500),
  unique (target_table, target_id, reporter_id)
);
create index if not exists content_reports_abertas on public.content_reports (target_table, target_id) where status = 'aberta';
create index if not exists content_reports_reporter on public.content_reports (reporter_id, created_at desc);
create index if not exists content_reports_house on public.content_reports (house_id);
alter table public.content_reports enable row level security;
revoke all on public.content_reports from public, anon, authenticated;
do $$ begin -- voltou atrás e reaplicou: o histórico arquivado retorna
  if to_regclass('public.content_reports_arquivo_0245') is not null then
    execute 'insert into public.content_reports select * from public.content_reports_arquivo_0245 on conflict do nothing'; execute 'drop table public.content_reports_arquivo_0245';
  end if;
end $$;

alter table public.moderation_flags drop constraint if exists moderation_flags_reason_check;
alter table public.moderation_flags add constraint moderation_flags_reason_check check (reason in ('promessa', 'contato_antigo', 'denuncia'));

-- comentário retirado pela administração: some para todos, menos para quem escreveu
alter table public.post_comments add column if not exists moderation_hidden boolean not null default false;
drop trigger if exists trg_moderation_hidden on public.post_comments;
create trigger trg_moderation_hidden before insert or update on public.post_comments for each row execute function public.moderation_hidden_guard();
drop policy if exists moderation_hidden_sel on public.post_comments;
create policy moderation_hidden_sel on public.post_comments as restrictive for select using (not moderation_hidden or user_id = (select auth.uid()));

/* Dados do alvo, sem depender de quem pergunta. */
create or replace function public.content_target(p_table text, p_id uuid)
returns table (o_house uuid, o_author uuid, o_excerpt text, o_hidden boolean) language plpgsql stable security definer set search_path = public as $$
begin
  if p_table = 'posts' then return query select t.house_id, h.owner_id, left(btrim(t.content), 300), t.moderation_hidden from public.posts t join public.houses h on h.id = t.house_id where t.id = p_id;
  elsif p_table = 'post_comments' then return query select p.house_id, t.user_id, left(btrim(t.text), 300), t.moderation_hidden or t.hidden_by_house from public.post_comments t join public.posts p on p.id = t.post_id where t.id = p_id;
  elsif p_table = 'services' then return query select t.house_id, h.owner_id, left(t.title || ': ' || coalesce(t.description, ''), 300), t.moderation_hidden or not t.active or not t.listed from public.services t join public.houses h on h.id = t.house_id where t.id = p_id;
  elsif p_table = 'events' then return query select t.house_id, h.owner_id, left(t.title || ': ' || coalesce(t.description, ''), 300), t.moderation_hidden or t.status::text not in ('publicado', 'encerrado') from public.events t join public.houses h on h.id = t.house_id where t.id = p_id;
  elsif p_table = 'houses' then return query select t.id, t.owner_id, left(t.name, 300), false from public.houses t where t.id = p_id;
  end if;
end $$;

/* Abre ou reaproveita o registro de moderação já como oculto; a casa vê em Avisos de moderação e pode contestar. */
create or replace function public.content_hide(p_table text, p_id uuid, p_house uuid, p_excerpt text, p_note text, p_by uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.moderation', '1', true);
  execute format('update public.%I set moderation_hidden = true where id = $1', p_table) using p_id;
  update public.moderation_flags set reason = 'denuncia', status = 'ocultada', hidden_at = coalesce(hidden_at, now()), warned_at = now(), deadline_at = null, contested_at = null, contest_text = null,
         contest_decision = null, admin_note = coalesce(p_note, admin_note), handled_by = p_by where target_table = p_table and target_id = p_id and status <> 'encerrada';
  if not found then
    insert into public.moderation_flags (house_id, target_table, target_id, reason, excerpt, status, warned_at, hidden_at, admin_note, handled_by)
    values (p_house, p_table, p_id, 'denuncia', p_excerpt, 'ocultada', now(), now(), p_note, p_by);
  end if;
  perform set_config('app.moderation', '', true);
end $$;

create or replace function public.report_content(p_table text, p_id uuid, p_reason text, p_details text default null) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); t record; d text := nullif(btrim(coalesce(p_details, '')), '');
begin
  if v_uid is null then raise exception 'Entre na sua conta para denunciar.' using errcode = '42501'; end if;
  if exists (select 1 from public.account_suspensions where user_id = v_uid) then raise exception 'Sua conta está suspensa.' using errcode = '42501'; end if;
  if p_reason is null or p_reason not in ('conteudo_improprio', 'golpe', 'odio', 'assedio', 'menor', 'informacao_falsa', 'outro') then raise exception 'Escolha o motivo da denúncia.'; end if;
  if char_length(d) > 500 then raise exception 'Escreva até 500 caracteres.'; end if;
  if p_reason = 'outro' and coalesce(char_length(d), 0) < 10 then raise exception 'Conte o que aconteceu em pelo menos 10 letras.'; end if;
  select * into t from public.content_target(p_table, p_id);
  if not found or t.o_hidden or not public.house_visible_to_me(t.o_house) then raise exception 'Este conteúdo não está mais disponível.'; end if;
  if t.o_author = v_uid then raise exception 'Você não pode denunciar o próprio conteúdo.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('content_report:' || v_uid::text, 0));
  if (select count(*) from public.content_reports r where r.reporter_id = v_uid and r.created_at > now() - interval '24 hours') >= 20 then raise exception 'Muitas denúncias hoje. Tente novamente amanhã.'; end if;
  insert into public.content_reports (target_table, target_id, house_id, author_id, reporter_id, reason, details, excerpt)
  values (p_table, p_id, t.o_house, t.o_author, v_uid, p_reason, d, t.o_excerpt) on conflict (target_table, target_id, reporter_id) do nothing;
  if not found then return 'repetida'; end if;
  if p_reason = 'menor' and p_table = 'posts' then
    perform public.content_hide(p_table, p_id, t.o_house, t.o_excerpt, null, null);
    perform public.moderation_notify(t.o_house, 'Uma publicação foi ocultada por precaução: denúncia de criança ou adolescente sem autorização. A administração vai analisar.');
  end if;
  if p_reason in ('menor', 'odio') then
    insert into public.notifications (user_id, text, href) select a.user_id, 'Denúncia prioritária de conteúdo aguardando análise.', '/admin?s=moderacao&c=denuncias-conteudo'
      from public.admins a where a.is_owner or 'moderacao' = any (a.perms);
  end if;
  return 'ok';
end $$;

create or replace function public.admin_content_reports()
returns table (target_table text, target_id uuid, house_id uuid, house_name text, house_owner uuid, author_name text, excerpt text, n_reports integer, reasons text[], details text[], first_report timestamptz, hidden boolean, post_id uuid)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.admin_can('moderacao') then raise exception 'Acesso restrito à moderação.' using errcode = '42501'; end if;
  return query
    select r.target_table, r.target_id, (array_agg(r.house_id))[1], max(h.name), (array_agg(h.owner_id))[1], max(p.display_name), max(r.excerpt), count(*)::int, array_agg(distinct r.reason),
           coalesce(array_agg(r.details order by r.created_at) filter (where r.details is not null), '{}'), min(r.created_at),
           coalesce((select f.status = 'ocultada' from public.moderation_flags f where f.target_table = r.target_table and f.target_id = r.target_id and f.status <> 'encerrada'), false),
           (select c.post_id from public.post_comments c where r.target_table = 'post_comments' and c.id = r.target_id)
      from public.content_reports r left join public.houses h on h.id = r.house_id left join public.profiles p on p.id = r.author_id
     where r.status = 'aberta' group by r.target_table, r.target_id
     order by bool_or(r.reason = 'menor') desc, bool_or(r.reason = 'odio') desc, count(*) desc, min(r.created_at) limit 200;
end $$;

create or replace function public.admin_content_decide(p_table text, p_id uuid, p_action text, p_note text default null) returns text
language plpgsql security definer set search_path = public as $$
declare t record; v_note text := nullif(btrim(coalesce(p_note, '')), ''); v_house uuid; v_was boolean;
begin
  if not public.admin_can('moderacao') then raise exception 'Acesso restrito à moderação.' using errcode = '42501'; end if;
  if p_action not in ('manter', 'remover') then raise exception 'Ação inválida.'; end if;
  if char_length(v_note) > 500 then raise exception 'Escreva até 500 caracteres.'; end if;
  perform 1 from public.content_reports r where r.target_table = p_table and r.target_id = p_id and r.status = 'aberta' for update;
  if not found then raise exception 'Não há denúncia aberta para este conteúdo.'; end if;
  select * into t from public.content_target(p_table, p_id); v_house := t.o_house;
  if p_action = 'remover' then
    if p_table = 'houses' then raise exception 'A página de uma casa sai do ar com a suspensão da conta, em Suporte.'; end if;
    if coalesce(char_length(v_note), 0) < 10 then raise exception 'Escreva o motivo (mínimo de 10 letras). A casa vai ler.'; end if;
    if v_house is not null then
      if p_table = 'post_comments' then
        perform set_config('app.moderation', '1', true); update public.post_comments set moderation_hidden = true where id = p_id; perform set_config('app.moderation', '', true);
        insert into public.notifications (user_id, text, href) values (t.o_author, 'Um comentário seu foi retirado pela moderação: ' || v_note, '/suporte');
      else
        perform public.content_hide(p_table, p_id, v_house, t.o_excerpt, v_note, auth.uid());
        perform public.moderation_notify(v_house, 'Um conteúdo seu foi retirado pela moderação. Veja o motivo e como contestar.');
      end if;
    end if;
  else
    select exists (select 1 from public.moderation_flags f where f.target_table = p_table and f.target_id = p_id and f.reason = 'denuncia' and f.status = 'ocultada' and f.handled_by is null) into v_was;
    if v_was then -- estava oculto só por precaução: volta ao ar
      perform set_config('app.moderation', '1', true); execute format('update public.%I set moderation_hidden = false where id = $1', p_table) using p_id; perform set_config('app.moderation', '', true);
      update public.moderation_flags set status = 'encerrada', outcome = 'dispensado', closed_at = now(), handled_by = auth.uid(), admin_note = v_note where target_table = p_table and target_id = p_id and status <> 'encerrada';
      perform public.moderation_notify(v_house, 'Analisamos a denúncia e a sua publicação voltou ao ar.');
    end if;
  end if;
  update public.content_reports set status = case p_action when 'remover' then 'procedente' else 'improcedente' end, resolved_at = now(), resolved_by = auth.uid(), admin_note = v_note
   where target_table = p_table and target_id = p_id and status = 'aberta';
  insert into public.admin_audit (admin_id, key, old_value, new_value) values (auth.uid(), 'content_decision', null, jsonb_build_object('alvo', p_table, 'id', p_id, 'acao', p_action, 'motivo', v_note));
  return p_action;
end $$;

/* Selo "Verificada": só o dono da plataforma, com motivo e auditoria. */
create or replace function public.admin_set_house_verified(p_house uuid, p_on boolean, p_reason text) returns boolean
language plpgsql security definer set search_path = public as $$
declare h record; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.admin_can('dono') then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_on is null or char_length(v_reason) < 10 or char_length(v_reason) > 500 then raise exception 'Informe o motivo (10 a 500 caracteres).'; end if;
  select id, owner_id, verified into h from public.houses where id = p_house for update;
  if not found then raise exception 'Casa não encontrada.'; end if;
  if h.verified = p_on then return p_on; end if;
  perform set_config('app.admin_plan', 'on', true); update public.houses set verified = p_on where id = p_house; perform set_config('app.admin_plan', '', true);
  insert into public.admin_audit (admin_id, key, old_value, new_value) values (auth.uid(), 'house_verified', jsonb_build_object('house', p_house, 'verified', h.verified), jsonb_build_object('house', p_house, 'verified', p_on, 'motivo', v_reason));
  insert into public.notifications (user_id, text, href) values (h.owner_id, case when p_on then 'Sua casa recebeu o selo Verificada.' else 'O selo Verificada foi retirado da sua casa. Fale com o suporte para entender o motivo.' end, case when p_on then '/' else '/suporte' end);
  return p_on;
end $$;

/* Recusar o convite de equipe: o convite deixa de valer e a casa é avisada. */
alter table public.staff_audit drop constraint if exists staff_audit_action_check;
alter table public.staff_audit add constraint staff_audit_action_check check (action in ('convite_criado', 'convite_cancelado', 'convite_recusado', 'aceito', 'pausado', 'reativado', 'removido', 'permissoes_alteradas', 'nome_alterado', 'admin_consultou'));
create or replace function public.decline_staff_invite(p_token text) returns text
language plpgsql security definer set search_path = public as $$
declare i record;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  select v.house_id, v.name, h.name house_name, h.owner_id into i from public.house_staff_invites v join public.houses h on h.id = v.house_id where v.token = p_token and v.used_at is null and v.expires_at > now() for update of v;
  if not found then raise exception 'Este convite expirou ou já foi usado.'; end if;
  if i.owner_id = auth.uid() then raise exception 'Este é o convite da sua própria casa.'; end if;
  update public.house_staff_invites set used_at = now() where token = p_token;
  perform public.staff_audit_log(i.house_id, 'convite_recusado', null, i.name, '{}'::jsonb);
  insert into public.notifications (user_id, text, href) values (i.owner_id, 'O convite de equipe para ' || i.name || ' foi recusado.', '/equipe');
  return i.house_name;
end $$;

CREATE OR REPLACE FUNCTION public.admin_pending_center()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare res jsonb;
begin
  if not public.admin_can('indicadores') then raise exception 'not_admin' using errcode = '42501'; end if;
  with src as (
    -- suporte: chamados que esperam a administração (os "aguardando" esperam outra pessoa e ficam de fora)
    select 'suporte'::text kind, c.id ref_id, c.house_id, c.title, c.kind::text detail, c.priority::text priority,
           case when c.first_response_at is null then c.first_response_due end due_at, c.created_at since, 'suporte'::text tab
      from public.support_cases c where c.status in ('aberto', 'em_analise')
    union all
    -- moderação: fila de promessas
    select 'moderacao', f.id, f.house_id, left(coalesce(f.excerpt, f.reason, 'Conteúdo sinalizado'), 120), f.status::text,
           case when f.status = 'contestada' then 'alta' when f.status in ('orientada', 'advertida') and f.deadline_at < now() then 'alta' else 'normal' end,
           case f.status
             when 'pendente' then f.created_at + make_interval(hours => public.pending_deadline_hours('moderacao_pendente'))
             when 'contestada' then f.contested_at + make_interval(hours => public.pending_deadline_hours('moderacao_contestada'))
             else f.deadline_at end,
           f.created_at, 'moderacao'
      from public.moderation_flags f
     where f.status in ('pendente', 'contestada') or (f.status in ('orientada', 'advertida') and f.deadline_at < now())
    union all
    select 'denuncia_chat', r.id, null, left(coalesce(r.reason, 'Denúncia de conversa'), 120), r.status::text, 'alta',
           r.created_at + make_interval(hours => public.pending_deadline_hours('denuncia_chat')), r.created_at, 'denuncias'
      from public.chat_reports r where r.status = 'aberta'
    union all
    -- publicação, comentário, serviço, ritual ou página denunciados: uma linha por conteúdo
    select 'denuncia_conteudo', (array_agg(cr.id order by cr.created_at))[1], (array_agg(cr.house_id))[1], left('Denúncia: ' || coalesce(nullif(max(cr.excerpt), ''), 'conteúdo'), 120), count(*)::text || ' denúncia(s)',
           case when bool_or(cr.reason in ('menor', 'odio')) then 'alta' else 'normal' end,
           min(cr.created_at) + make_interval(hours => case when bool_or(cr.reason in ('menor', 'odio')) then 24 else public.pending_deadline_hours('denuncia_chat') end), min(cr.created_at), 'conteudo'
      from public.content_reports cr where cr.status = 'aberta' group by cr.target_table, cr.target_id
    union all
    select 'avaliacao_denunciada', v.id, v.house_id, left(coalesce(v.report_reason, 'Avaliação denunciada'), 120), case when v.hidden then 'oculta' else 'visivel' end, 'normal',
           v.reported_at + make_interval(hours => public.pending_deadline_hours('avaliacao_denunciada')), v.reported_at, 'avaliacoes'
      from public.reviews v where v.reported_at is not null and not coalesce(v.hidden, false)
       and (v.report_reviewed_at is null or v.report_reviewed_at < v.reported_at)
    union all
    select 'exclusao_conta', a.id, null, 'Pedido de exclusão de conta', a.status::text, 'normal', a.execute_after, a.requested_at, 'suporte'
      from public.account_deletion_requests a where a.status = 'pendente'
    union all
    -- reembolso do cliente: pendente (decidir) e aprovado e ainda não concluído (dinheiro parado)
    select 'reembolso_cliente', q.id, q.house_id, 'Reembolso de R$ ' || replace(to_char(q.amount_cents / 100.0, 'FM9999990.00'), '.', ','), q.status::text, 'alta',
           case when q.status = 'pendente' then q.created_at + make_interval(hours => public.pending_deadline_hours('reembolso_cliente'))
                else coalesce(q.decided_at, q.created_at) + make_interval(hours => public.pending_deadline_hours('reembolso_aprovado')) end,
           q.created_at, 'financeiro'
      from public.refund_requests q where q.status in ('pendente', 'aprovado') and q.completed_at is null
    union all
    -- reembolsos da plataforma (plano, vaga, créditos, destaque): "falhou" sempre; "pendente" só se parado há mais do prazo
    select 'reembolso_plataforma', x.id, x.house_id, 'Reembolso de ' || x.rk || ' de R$ ' || replace(to_char(x.amount_cents / 100.0, 'FM9999990.00'), '.', ','), x.status::text, 'alta',
           x.created_at + make_interval(hours => public.pending_deadline_hours('reembolso_plataforma')), x.created_at, 'cobranca'
      from (
        select id, house_id, amount_cents, status, created_at, 'plano' rk from public.platform_plan_refunds
        union all select id, house_id, amount_cents, status, created_at, 'vaga' from public.platform_seat_refunds
        union all select id, house_id, amount_cents, status, created_at, 'créditos' from public.platform_credit_refunds
        union all select id, house_id, amount_cents, status, created_at, 'destaque' from public.promo_refunds
      ) x
     where x.status = 'falhou'
        or (x.status = 'pendente' and x.created_at < now() - make_interval(hours => public.pending_deadline_hours('reembolso_plataforma')))
    union all
    -- cobrança em processamento há muito tempo (pagamento que não confirmou)
    select 'cobranca_travada', p.id, p.house_id, p.description, p.status::text, 'alta',
           p.updated_at + make_interval(hours => public.pending_deadline_hours('cobranca_travada')), p.updated_at, 'cobranca'
      from public.platform_charges p
     where p.status = 'em_processamento' and p.updated_at < now() - make_interval(hours => public.pending_deadline_hours('cobranca_travada'))
    union all
    -- pedido preso em reembolso pendente
    select 'pedido_reembolso', o.id, o.house_id, left(o.title, 120), o.status::text, 'alta',
           o.updated_at + make_interval(hours => public.pending_deadline_hours('reembolso_cliente')), o.updated_at, 'financeiro'
      from public.service_orders o
     where o.status = 'reembolso_pendente'
       and not exists (select 1 from public.refund_requests q where q.order_id = o.id and q.status in ('pendente', 'aprovado') and q.completed_at is null)
  ), ranked as (
    select s.*, h.name house_name, (s.due_at is not null and s.due_at < now()) overdue
      from src s left join public.houses h on h.id = s.house_id
  )
  select jsonb_build_object(
    'generated_at', now(),
    'total', (select count(*) from ranked),
    'overdue', (select count(*) from ranked where overdue),
    'counts', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (select kind, count(*) n from ranked group by kind) c),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'ref_id', r.ref_id, 'house_id', r.house_id, 'house_name', r.house_name,
        'title', r.title, 'detail', r.detail, 'priority', r.priority, 'due_at', r.due_at, 'overdue', r.overdue, 'since', r.since, 'tab', r.tab)
        order by r.overdue desc, case r.priority when 'urgente' then 0 when 'alta' then 1 else 2 end, r.due_at nulls last, r.since), '[]'::jsonb)
      from (select * from ranked order by overdue desc, case priority when 'urgente' then 0 when 'alta' then 1 else 2 end, due_at nulls last, since limit 300) r),
    'scope', 'Lê as tabelas originais na hora; não guarda cópia. Mostra até 300 itens, os mais urgentes primeiro.')
  into res;
  return res;
end $function$;
CREATE OR REPLACE FUNCTION public.purge_support_cases()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  insert into public.support_files_to_remove (bucket, path)
    select e.bucket, e.path from public.support_case_evidence e join public.support_cases c on c.id = e.case_id
     where c.purge_after is not null and c.purge_after < now()
    on conflict do nothing;
  with d as (delete from public.support_cases where purge_after is not null and purge_after < now() returning id) select count(*) into n from d;
  delete from public.content_reports where status <> 'aberta' and resolved_at < now() - interval '24 months';
  return n;
end $function$;

revoke all on function public.content_target(text, uuid), public.content_hide(text, uuid, uuid, text, text, uuid), public.purge_support_cases() from public, anon, authenticated;
revoke all on function public.report_content(text, uuid, text, text), public.admin_content_reports(), public.admin_content_decide(text, uuid, text, text), public.admin_set_house_verified(uuid, boolean, text), public.decline_staff_invite(text), public.admin_pending_center() from public, anon;
grant execute on function public.report_content(text, uuid, text, text), public.admin_content_reports(), public.admin_content_decide(text, uuid, text, text), public.admin_set_house_verified(uuid, boolean, text), public.decline_staff_invite(text), public.admin_pending_center() to authenticated;
grant execute on function public.purge_support_cases() to service_role;

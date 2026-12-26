-- Reversão da 0245. As denúncias e decisões ficam ARQUIVADAS; o que a moderação ocultou continua oculto nas tabelas da 0121.
do $$ begin
  if to_regclass('public.content_reports') is not null then
    execute 'create table if not exists public.content_reports_arquivo_0245 as select * from public.content_reports with no data';
    execute 'insert into public.content_reports_arquivo_0245 select * from public.content_reports';
    execute 'alter table public.content_reports_arquivo_0245 enable row level security'; execute 'revoke all on public.content_reports_arquivo_0245 from public, anon, authenticated';
  end if;
end $$;
drop function if exists public.report_content(text, uuid, text, text), public.admin_content_reports(), public.admin_content_decide(text, uuid, text, text), public.admin_set_house_verified(uuid, boolean, text), public.decline_staff_invite(text), public.content_hide(text, uuid, uuid, text, text, uuid), public.content_target(text, uuid);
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
  return n;
end $function$;
revoke all on function public.admin_pending_center() from public, anon; grant execute on function public.admin_pending_center() to authenticated;
revoke all on function public.purge_support_cases() from public, anon, authenticated; grant execute on function public.purge_support_cases() to service_role;
drop table if exists public.content_reports;
-- comentário retirado continua fora do ar depois da volta: passa a contar como ocultado pela casa
do $$ begin if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'post_comments' and column_name = 'moderation_hidden') then execute 'update public.post_comments set hidden_by_house = true, hidden_at = coalesce(hidden_at, now()) where moderation_hidden'; end if; end $$;
drop policy if exists moderation_hidden_sel on public.post_comments; drop trigger if exists trg_moderation_hidden on public.post_comments; alter table public.post_comments drop column if exists moderation_hidden;
update public.moderation_flags set reason = 'contato_antigo', admin_note = left('[denúncia] ' || coalesce(admin_note, ''), 1000) where reason = 'denuncia';
alter table public.moderation_flags drop constraint if exists moderation_flags_reason_check; alter table public.moderation_flags add constraint moderation_flags_reason_check check (reason in ('promessa', 'contato_antigo'));
update public.staff_audit set action = 'convite_cancelado', details = details || '{"recusado": true}'::jsonb where action = 'convite_recusado';
alter table public.staff_audit drop constraint if exists staff_audit_action_check; alter table public.staff_audit add constraint staff_audit_action_check check (action in ('convite_criado', 'convite_cancelado', 'aceito', 'pausado', 'reativado', 'removido', 'permissoes_alteradas', 'nome_alterado', 'admin_consultou'));

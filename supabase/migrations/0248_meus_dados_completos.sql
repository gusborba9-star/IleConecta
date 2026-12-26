-- 0248 — "Baixar meus dados" completo (LGPD, art. 18, II e V). A cópia tinha parado na 0134: faltavam mensalidades, vínculo de membro e de equipe, curtidas, salvos,
-- Momentos, denúncias feitas, aparelhos, acessos e o que a casa publicou. Continua só com dados da PRÓPRIA pessoa: nenhum nome de cliente, membro ou colega sai aqui.
-- Fica de fora, e é pedido pelo Suporte: anotação interna da casa sobre a pessoa e sinais de prevenção a fraude (LGPD, art. 18, com análise caso a caso).
-- Exige a 0245 e a 0247.
do $$ begin
  if to_regclass('public.content_reports') is null or to_regclass('public.house_tasks') is null then raise exception 'Aplique antes a 0245 e a 0247.'; end if;
end $$;
CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); casas uuid[] := coalesce((select array_agg(h.id) from public.houses h where h.owner_id = auth.uid()), '{}');
begin
  if me is null then raise exception 'Entre na sua conta.'; end if;
  return jsonb_build_object(
    'gerado_em', now(),
    'perfil', (select to_jsonb(p) - 'id' from public.profiles p where p.id = me),
    'casas', coalesce((select jsonb_agg(jsonb_build_object('nome', h.name, 'categoria', h.category, 'plano', h.plan, 'criada_em', h.created_at)) from public.houses h where h.owner_id = me), '[]'::jsonb),
    'aceites', coalesce((select jsonb_agg(jsonb_build_object('documento', c.doc_key, 'versao', c.doc_version, 'em', c.accepted_at) order by c.accepted_at) from public.legal_consents c where c.user_id = me), '[]'::jsonb),
    'reservas', coalesce((select jsonb_agg(jsonb_build_object('ritual', e.title, 'status', r.status, 'respostas', r.answers, 'em', r.created_at) order by r.created_at) from public.reservations r join public.events e on e.id = r.event_id where r.user_id = me), '[]'::jsonb),
    'pedidos', coalesce((select jsonb_agg(jsonb_build_object('servico', o.title, 'valor_centavos', o.price_cents, 'status', o.status, 'observacao', o.note, 'em', o.created_at) order by o.created_at) from public.service_orders o where o.client_id = me), '[]'::jsonb),
    'pagamentos', coalesce((select jsonb_agg(jsonb_build_object('valor_centavos', p.gross_cents, 'status', p.status, 'metodo', p.payment_method, 'em', p.created_at) order by p.created_at)
        from public.payments p left join public.reservations r on r.id = p.reservation_id left join public.service_orders o on o.id = p.order_id
        left join public.member_dues d on d.id = p.member_due_id left join public.house_members hm on hm.id = d.member_id where coalesce(r.user_id, o.client_id, hm.user_id) = me), '[]'::jsonb),
    'reembolsos', coalesce((select jsonb_agg(jsonb_build_object('tipo', f.kind, 'status', f.status, 'valor_centavos', f.amount_cents, 'motivo', f.reason, 'em', f.created_at) order by f.created_at) from public.refund_requests f where f.client_id = me), '[]'::jsonb),
    'mensagens_enviadas', coalesce((select jsonb_agg(jsonb_build_object('texto', m.text, 'em', m.created_at) order by m.created_at) from public.messages m where m.sender_id = me and m.deleted_at is null and not m.from_assistant), '[]'::jsonb),
    'comentarios', coalesce((select jsonb_agg(jsonb_build_object('texto', c.text, 'em', c.created_at) order by c.created_at) from public.post_comments c where c.user_id = me), '[]'::jsonb),
    'avaliacoes', coalesce((select jsonb_agg(jsonb_build_object('nota', r.rating, 'comentario', r.comment, 'em', r.created_at) order by r.created_at) from public.reviews r where r.author_id = me), '[]'::jsonb),
    'casas_que_segue', coalesce((select jsonb_agg(h.name) from public.follows f join public.houses h on h.id = f.house_id where f.follower_id = me), '[]'::jsonb),
    'chamados', coalesce((select jsonb_agg(jsonb_build_object('tipo', c.kind, 'titulo', c.title, 'descricao', c.description, 'status', c.status, 'em', c.created_at) order by c.created_at) from public.support_cases c where c.opened_by = me), '[]'::jsonb),
    'dias_de_acesso', coalesce((select jsonb_agg(d.day order by d.day) from public.user_activity_days d where d.user_id = me), '[]'::jsonb))
    || jsonb_build_object(
    'membro_de', coalesce((select jsonb_agg(jsonb_build_object('casa', h.name, 'nome', m.display_name, 'vinculo', m.bond, 'mensalidade_centavos', m.monthly_cents, 'desde', m.created_at, 'saiu_em', m.left_at) order by m.created_at) from public.house_members m join public.houses h on h.id = m.house_id where m.user_id = me), '[]'::jsonb),
    'mensalidades', coalesce((select jsonb_agg(jsonb_build_object('casa', h.name, 'mes', d.month, 'valor_centavos', d.amount_cents, 'vencimento', d.due_date, 'status', d.status, 'pago_por', d.paid_via, 'pago_em', d.paid_at) order by d.due_date) from public.member_dues d join public.house_members m on m.id = d.member_id join public.houses h on h.id = d.house_id where m.user_id = me), '[]'::jsonb),
    'atende_por', coalesce((select jsonb_agg(jsonb_build_object('casa', h.name, 'nome', s.name, 'permissoes', s.perms, 'desde', s.created_at) order by s.created_at) from public.house_staff s join public.houses h on h.id = s.house_id where s.user_id = me), '[]'::jsonb),
    'curtidas', coalesce((select jsonb_agg(jsonb_build_object('publicacao', left(p.content, 120), 'publicada_em', p.created_at) order by p.created_at) from public.post_likes l join public.posts p on p.id = l.post_id where l.user_id = me), '[]'::jsonb),
    'publicacoes_salvas', coalesce((select jsonb_agg(jsonb_build_object('publicacao', left(p.content, 120), 'em', l.created_at) order by l.created_at) from public.post_saves l join public.posts p on p.id = l.post_id where l.user_id = me), '[]'::jsonb),
    'comentarios_em_momentos', coalesce((select jsonb_agg(jsonb_build_object('texto', c.body, 'em', c.created_at) order by c.created_at) from public.moment_comments c where c.user_id = me), '[]'::jsonb),
    'momentos_curtidos', coalesce((select jsonb_agg(l.created_at order by l.created_at) from public.moment_likes l where l.user_id = me), '[]'::jsonb),
    'listas_de_espera', coalesce((select jsonb_agg(jsonb_build_object('ritual', e.title, 'em', w.created_at) order by w.created_at) from public.event_waitlist w join public.events e on e.id = w.event_id where w.user_id = me), '[]'::jsonb),
    'propostas_de_horario', coalesce((select jsonb_agg(jsonb_build_object('casa', h.name, 'horario', s.starts_at, 'valor_centavos', s.price_cents, 'status', s.status, 'em', s.created_at) order by s.created_at) from public.schedule_proposals s join public.houses h on h.id = s.house_id where s.client_id = me), '[]'::jsonb),
    'denuncias_feitas', coalesce((select jsonb_agg(jsonb_build_object('sobre', x.sobre, 'motivo', x.reason, 'relato', x.details, 'status', x.status, 'em', x.created_at) order by x.created_at) from (
        select 'conteudo' sobre, reason, details, status, created_at from public.content_reports where reporter_id = me
        union all select 'conversa', reason, details, status, created_at from public.chat_reports where reporter_id = me
        union all select 'momento', reason, null, status, created_at from public.moment_reports where reporter_id = me) x), '[]'::jsonb),
    'preferencias_de_aviso', (select to_jsonb(n) - 'user_id' from public.notification_prefs n where n.user_id = me),
    'aparelhos', coalesce((select jsonb_agg(jsonb_build_object('nome', s.label, 'primeiro_acesso', s.first_seen, 'ultimo_acesso', s.last_seen) order by s.last_seen) from public.security_devices s where s.user_id = me), '[]'::jsonb),
    'acessos', coalesce((select jsonb_agg(jsonb_build_object('ip', a.ip, 'em', a.at) order by a.at) from public.access_logs a where a.user_id = me), '[]'::jsonb),
    'conteudo_da_casa', case when cardinality(casas) > 0 then jsonb_build_object(
        'servicos', coalesce((select jsonb_agg(jsonb_build_object('titulo', s.title, 'descricao', s.description, 'valor_centavos', s.price_cents, 'ativo', s.active, 'em', s.created_at) order by s.created_at) from public.services s where s.house_id = any (casas)), '[]'::jsonb),
        'rituais', coalesce((select jsonb_agg(jsonb_build_object('titulo', e.title, 'descricao', e.description, 'valor_centavos', e.price_cents, 'vagas', e.seats_total, 'inicio', e.starts_at, 'status', e.status) order by e.starts_at) from public.events e where e.house_id = any (casas)), '[]'::jsonb),
        'publicacoes', coalesce((select jsonb_agg(jsonb_build_object('texto', p.content, 'imagem', p.image_url, 'em', p.created_at) order by p.created_at) from public.posts p where p.house_id = any (casas)), '[]'::jsonb),
        'datas_do_calendario', coalesce((select jsonb_agg(to_jsonb(c) - 'id' - 'house_id') from public.house_calendar_items c where c.house_id = any (casas)), '[]'::jsonb),
        'tarefas', coalesce((select jsonb_agg(jsonb_build_object('titulo', t.title, 'observacao', t.note, 'prazo', t.due_on, 'concluida_em', t.done_at) order by t.created_at) from public.house_tasks t where t.house_id = any (casas)), '[]'::jsonb),
        'faturas_da_plataforma', coalesce((select jsonb_agg(jsonb_build_object('descricao', c.description, 'valor_centavos', c.amount_cents, 'vencimento', c.due_date, 'status', c.status, 'pago_em', c.paid_at) order by c.due_date) from public.platform_charges c where c.house_id = any (casas)), '[]'::jsonb),
        'cpf_cnpj', (select t.masked from public.house_tax_ids t where t.house_id = any (casas) limit 1)) end);
end $function$;
revoke all on function public.export_my_data() from public, anon, authenticated;
grant execute on function public.export_my_data() to authenticated;

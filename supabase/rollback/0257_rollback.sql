-- Desfaz a 0257: tira o aviso, os itens das centrais e a situação do extrato. As contestações registradas e o livro ficam. Avisos já enviados continuam na lista de quem recebeu.
drop trigger if exists trg_payment_dispute_notify on public.payment_disputes;
drop function if exists public.payment_dispute_notify();
do $do$
declare r record; d text; v_sit text := $n$case when l.voltou >= l.bruto then 'devolvido' when l.voltou > 0 then 'devolvido_em_parte' else 'recebido' end$n$; v_novo text := $n$coalesce((select case when q.status = 'lost' then 'contestacao_perdida' when q.status = 'won' then 'contestacao_ganha' when q.status in ('needs_response', 'under_review') then 'em_contestacao' end from public.payment_disputes q where q.payment_id = p.id order by q.first_seen_at desc limit 1), $n$;
begin
  for r in select * from (values
    ('public.house_pending_center()', '  ), ranked as (', $n$    union all
    -- contestação da compra no banco do cliente: a casa responde no Stripe, com prazo (só titular)
    select 'contestacao', q.id, 'Contestação de R$ ' || replace(to_char(coalesce(q.amount_cents, 0) / 100.0, 'FM9999990.00'), '.', ',') || ': responda no Stripe', q.status, 'alta', q.evidence_due_by, coalesce(q.opened_at, q.first_seen_at), 'recebimentos'
      from public.payment_disputes q where v_titular and q.status in ('needs_response', 'warning_needs_response') and public.ledger_house_of_payment(q.payment_id) = v_house
$n$),
    ('public.admin_pending_center()', '  ), ranked as (', $n$    union all
    -- contestação aberta: quem responde é a casa, no Stripe; o dono acompanha o prazo
    select 'contestacao', q.id, public.ledger_house_of_payment(q.payment_id), 'Contestação de R$ ' || replace(to_char(coalesce(q.amount_cents, 0) / 100.0, 'FM9999990.00'), '.', ','), q.status, 'alta', q.evidence_due_by, coalesce(q.opened_at, q.first_seen_at), 'recebimentos'
      from public.payment_disputes q where q.status in ('needs_response', 'warning_needs_response')
$n$)) t(f, ancora, novo) loop
    d := pg_get_functiondef(r.f::regprocedure);
    if position(r.novo in d) > 0 then execute replace(d, r.novo, ''); end if;
  end loop;
  d := pg_get_functiondef('public.my_house_statement(date,date)'::regprocedure);
  if position(v_novo in d) > 0 then execute replace(d, v_novo || v_sit || ')', v_sit); end if;
end $do$;

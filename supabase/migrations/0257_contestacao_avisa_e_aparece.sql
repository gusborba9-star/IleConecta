-- 0257 — Contestação de compra (chargeback): a casa e o dono ficam sabendo, com prazo.
-- Achado da homologação no ambiente publicado (29/12/2026): a 0242 registrava a contestação e o livro, mas ninguém era avisado; a defesa tem prazo e, sem ela, o dinheiro se perde.
-- 1) aviso (no app e no celular) quando abre e quando o banco decide; 2) item com prazo nas centrais de pendências da casa (só titular) e da administração; 3) situação própria no extrato.
-- Nenhum valor é calculado nem lançado aqui. A função da 0242 não muda: um gatilho observa a tabela.

create or replace function public.payment_dispute_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_house uuid; v_owner uuid; v_name text; v_item text; v_valor text; v_prazo text; v_casa text; v_dono text; v_consulta boolean := new.status like 'warning%';
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  select h.id, h.owner_id, h.name into v_house, v_owner, v_name from public.houses h where h.id = public.ledger_house_of_payment(new.payment_id);
  select coalesce(ev.title, o.title, 'Mensalidade de membro') into v_item from public.payments p left join public.reservations r on r.id = p.reservation_id left join public.events ev on ev.id = r.event_id
    left join public.service_orders o on o.id = p.order_id where p.id = new.payment_id;
  v_item := '"' || left(coalesce(v_item, 'compra não identificada'), 80) || '"'; v_valor := 'R$ ' || replace(to_char(coalesce(new.amount_cents, 0) / 100.0, 'FM9999990.00'), '.', ',');
  v_prazo := to_char(new.evidence_due_by at time zone 'America/Sao_Paulo', 'DD/MM');
  if new.status in ('needs_response', 'warning_needs_response') then
    v_casa := 'O banco do cliente ' || case when v_consulta then 'pediu explicações sobre' else 'contestou' end || ' a compra ' || v_item || ' (' || v_valor || '). ' || case when v_consulta then '' else 'O valor fica retido até a decisão. ' end
      || 'Envie sua resposta no painel do Stripe' || coalesce(' até ' || v_prazo, '') || '.';
    v_dono := case when v_consulta then 'Consulta' else 'Contestação' end || ' aberta: ' || coalesce(v_name, 'casa não identificada') || ', ' || v_item || ', ' || v_valor || coalesce('. Prazo da casa: ' || v_prazo, '') || '.';
  elsif new.status = 'won' then v_casa := 'O banco decidiu a seu favor na contestação de ' || v_item || ' (' || v_valor || '). O valor volta para a sua conta Stripe.';
  elsif new.status = 'lost' then v_casa := 'O banco decidiu a favor do cliente na contestação de ' || v_item || ' (' || v_valor || '). O valor não volta.';
  elsif new.status = 'warning_closed' then v_casa := 'O banco encerrou a consulta sobre ' || v_item || ' sem retirar valor.';
  end if;
  if v_dono is null and new.status in ('won', 'lost') then v_dono := 'Contestação ' || case new.status when 'won' then 'ganha' else 'perdida' end || ': ' || coalesce(v_name, 'casa não identificada') || ', ' || v_item || ', ' || v_valor || '.'; end if;
  if v_casa is not null and v_owner is not null then insert into public.notifications (user_id, text, href, ref_id) values (v_owner, left(v_casa, 300), '/recebimentos', new.id); end if;
  if v_dono is not null then insert into public.notifications (user_id, text, href, ref_id) select a.user_id, left(v_dono, 300), '/admin?s=dinheiro&c=financeiro', new.id from public.admins a where a.is_owner and a.user_id is distinct from v_owner; end if;
  return null;
exception when others then  -- o aviso nunca impede o registro da contestação nem o lançamento no livro; a falha aparece na Saúde
  begin perform public.log_system_event('funcao_erro', 'payments', 'aviso de contestação falhou: ' || left(sqlerrm, 120)); exception when others then null; end;
  return null;
end $$;
revoke all on function public.payment_dispute_notify() from public, anon, authenticated;
drop trigger if exists trg_payment_dispute_notify on public.payment_disputes;
create trigger trg_payment_dispute_notify after insert or update of status on public.payment_disputes for each row execute function public.payment_dispute_notify();

-- As três leituras ganham um trecho cada. O texto de encaixe precisa existir uma única vez: se a função mudou, a migration recusa em vez de adivinhar.
do $do$
declare r record; d text; v_sit text := $n$case when l.voltou >= l.bruto then 'devolvido' when l.voltou > 0 then 'devolvido_em_parte' else 'recebido' end$n$;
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
    continue when position(r.novo in d) > 0;  -- reaplicação
    if (length(d) - length(replace(d, r.ancora, ''))) / length(r.ancora) <> 1 then raise exception '0257: % mudou; reveja o encaixe', r.f; end if;
    execute replace(d, r.ancora, r.novo || r.ancora);
  end loop;
  d := pg_get_functiondef('public.my_house_statement(date,date)'::regprocedure);
  if position('payment_disputes' in d) = 0 then
    if (length(d) - length(replace(d, v_sit, ''))) / length(v_sit) <> 1 then raise exception '0257: my_house_statement mudou; reveja o encaixe'; end if;
    execute replace(d, v_sit, $n$coalesce((select case when q.status = 'lost' then 'contestacao_perdida' when q.status = 'won' then 'contestacao_ganha' when q.status in ('needs_response', 'under_review') then 'em_contestacao' end from public.payment_disputes q where q.payment_id = p.id order by q.first_seen_at desc limit 1), $n$ || v_sit || ')');
  end if;
end $do$;

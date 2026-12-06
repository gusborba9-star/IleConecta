-- 0227: quando a casa cancela um ritual (inclusive atividade ao vivo), quem já reservou é cuidado automaticamente.
-- Antes: o ritual passava a "cancelado", mas as reservas ficavam "confirmada", sem reembolso e sem aviso (o dinheiro ficava parado).
-- Agora: reserva paga -> reembolso integral aprovado (usa o fluxo existente open_auto_refund); reserva ainda sem pagamento ou gratuita -> cancelada;
--        cada pessoa recebe um aviso claro; a fila de espera é avisada; a casa recebe um resumo.
-- Só vale para ritual que ainda não começou (started_at nulo). Ritual já iniciado segue o caminho do pedido de reembolso do cliente.

create or replace function public.events_cancel_cascade()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
  owner uuid;
  refunded int := 0;
  cancelled int := 0;
  paid boolean;
begin
  if new.status <> 'cancelado' or old.status = 'cancelado' or new.started_at is not null then return new; end if;
  select h.owner_id into owner from public.houses h where h.id = new.house_id;

  for r in
    select id, user_id, status from public.reservations
     where event_id = new.id and status in ('confirmada', 'aguardando_pagamento')
     order by created_at
     for update
  loop
    paid := r.status = 'confirmada' and exists (select 1 from public.payments p where p.reservation_id = r.id and p.status = 'confirmado');
    -- reserva paga vira reembolso pendente (o gatilho existente abre o reembolso já aprovado); as demais são só canceladas
    update public.reservations set status = case when paid then 'reembolso_pendente'::reservation_status else 'cancelada'::reservation_status end where id = r.id;
    insert into public.notifications (user_id, text, href)
    values (r.user_id,
      case when paid then 'A casa cancelou "' || new.title || '". O valor será devolvido por inteiro.'
           else 'A casa cancelou "' || new.title || '". Sua reserva foi cancelada.' end,
      '/atividade');
    if paid then refunded := refunded + 1; else cancelled := cancelled + 1; end if;
  end loop;

  -- quem esperava uma vaga também é avisado e sai da fila
  insert into public.notifications (user_id, text, href)
  select w.user_id, 'O ritual "' || new.title || '" foi cancelado pela casa.', '/casa/' || owner
    from public.event_waitlist w where w.event_id = new.id;
  delete from public.event_waitlist where event_id = new.id;

  if owner is not null and (refunded + cancelled) > 0 then
    insert into public.notifications (user_id, text, href)
    values (owner, 'Ritual cancelado: ' || refunded || ' reembolso(s) automático(s) e ' || cancelled || ' reserva(s) cancelada(s). Os participantes foram avisados.', '/casa/' || owner);
  end if;
  return new;
end $$;
revoke all on function public.events_cancel_cascade() from public, anon, authenticated;

drop trigger if exists events_cancel_cascade on public.events;
create trigger events_cancel_cascade after update of status on public.events
  for each row when (new.status = 'cancelado' and old.status is distinct from new.status)
  execute function public.events_cancel_cascade();

-- Ritual cancelado antes desta migração: reservas pagas que ficaram paradas passam pelo mesmo caminho (uma vez).
do $$
declare r record; paid boolean; n int := 0;
begin
  for r in
    select rs.id, rs.user_id, e.title from public.reservations rs join public.events e on e.id = rs.event_id
     where e.status = 'cancelado' and e.started_at is null and rs.status = 'confirmada'
  loop
    paid := exists (select 1 from public.payments p where p.reservation_id = r.id and p.status = 'confirmado');
    update public.reservations set status = case when paid then 'reembolso_pendente'::reservation_status else 'cancelada'::reservation_status end where id = r.id;
    insert into public.notifications (user_id, text, href)
    values (r.user_id, case when paid then 'A casa cancelou "' || r.title || '". O valor será devolvido por inteiro.' else 'A casa cancelou "' || r.title || '". Sua reserva foi cancelada.' end, '/atividade');
    n := n + 1;
  end loop;
  raise notice 'reservas de rituais cancelados tratadas: %', n;
end $$;

-- 0255 — A 0252 usa ledger_house_of_payment, que só nascia na 0242 (outra janela). Entre as duas janelas, confirmar um pagamento que chega depois do prazo dava erro:
-- a confirmação era desfeita e a devolução automática não acontecia. Nada foi cobrado nem perdido: o erro foi achado antes de haver pagamento real.
-- Mesma função da 0242, letra por letra: aplicar uma, a outra ou as duas, em qualquer ordem, dá no mesmo.
create or replace function public.ledger_house_of_payment(p_payment uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(e.house_id, o.house_id, md.house_id)
    from public.payments p
    left join public.reservations r on r.id = p.reservation_id
    left join public.events e on e.id = r.event_id
    left join public.service_orders o on o.id = p.order_id
    left join public.member_dues md on md.id = p.member_due_id
   where p.id = p_payment
$$;
revoke all on function public.ledger_house_of_payment(uuid) from public, anon, authenticated;
grant execute on function public.ledger_house_of_payment(uuid) to service_role;

-- 0246 — Extrato de vendas da casa (Blueprint §19.6): uma linha por venda, com o que o cliente pagou, a comissão, a tarifa do provedor, o que voltou e o líquido.
-- Só leitura. Os valores vêm do livro-razão (nunca recalculados aqui); a tarifa ainda não informada pelo provedor aparece como pendente (nula), nunca como zero.
create or replace function public.my_house_statement(p_from date, p_to date)
returns table (payment_id uuid, kind text, title text, person text, paid_at timestamptz, gross_cents bigint, platform_fee_cents bigint, provider_fee_cents bigint, refunded_cents bigint, net_cents bigint, method text, status text)
language plpgsql stable security definer set search_path = public as $$
declare v_house uuid;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.' using errcode = '42501'; end if;
  select h.id into v_house from public.houses h where h.owner_id = auth.uid();
  if not found then raise exception 'Só a casa vê o próprio extrato.' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then raise exception 'Escolha um período de até um ano.'; end if;
  return query
    with l as (
      select e.payment_id pid,
             sum(e.amount_cents) filter (where e.entry_type = 'bruto' and e.amount_cents > 0) bruto,
             -coalesce(sum(e.amount_cents) filter (where e.entry_type = 'bruto' and e.amount_cents < 0), 0) voltou,
             coalesce(sum(e.amount_cents) filter (where e.entry_type = 'plataforma'), 0) comissao,
             sum(e.amount_cents) filter (where e.entry_type = 'taxa_provedor') tarifa,
             coalesce(sum(e.amount_cents) filter (where e.entry_type in ('casa', 'ajuste')), 0) casa
        from public.ledger_entries e where e.house_id = v_house group by e.payment_id)
    select p.id, case when p.reservation_id is not null then 'ritual' when p.order_id is not null then 'servico' else 'mensalidade' end,
           coalesce(ev.title, o.title, 'Mensalidade de ' || to_char(d.month, 'MM/YYYY')), coalesce(pr.display_name, m.display_name),
           coalesce(p.confirmed_at, p.created_at), l.bruto::bigint, l.comissao::bigint, l.tarifa::bigint, l.voltou::bigint, (l.casa - coalesce(l.tarifa, 0))::bigint, p.payment_method,
           case when l.voltou >= l.bruto then 'devolvido' when l.voltou > 0 then 'devolvido_em_parte' else 'recebido' end
      from l join public.payments p on p.id = l.pid
      left join public.reservations r on r.id = p.reservation_id left join public.events ev on ev.id = r.event_id
      left join public.service_orders o on o.id = p.order_id
      left join public.member_dues d on d.id = p.member_due_id left join public.house_members m on m.id = d.member_id
      left join public.profiles pr on pr.id = coalesce(r.user_id, o.client_id, m.user_id)
     where l.bruto is not null and (coalesce(p.confirmed_at, p.created_at) at time zone 'America/Sao_Paulo')::date between p_from and p_to
     order by 5 desc limit 2000;
end $$;
revoke all on function public.my_house_statement(date, date) from public, anon;
grant execute on function public.my_house_statement(date, date) to authenticated;

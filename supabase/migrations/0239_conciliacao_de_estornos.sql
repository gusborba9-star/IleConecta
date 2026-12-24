-- 0239 — Conciliação de estornos e contestações da Cobrança da Plataforma.
-- Só registra MOVIMENTO REAL: estorno concluído no Stripe (inclusive feito direto no painel) vira lançamento 'estorno', uma única vez por objeto do Stripe.
-- Contestação e estorno pendente/falho NÃO viram lançamento: ficam em ledger_divergencias para decisão (tipos de lançamento de contestação dependem do dono).

create or replace function public.platform_ledger_record_external(p_charge uuid, p_mode text, p_object_id text, p_balance_tx text, p_amount_cents bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare c public.platform_charges; n int;
begin
  if p_mode not in ('test','live') then raise exception 'Modo inválido.'; end if;
  if p_object_id is null or p_object_id !~ '^(re|pyr)_[A-Za-z0-9_]{4,}$' then raise exception 'Estorno sem identificador do provedor.'; end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'Valor de estorno inválido.'; end if;
  select * into c from public.platform_charges where id = p_charge for update;
  if not found then raise exception 'Fatura inexistente.'; end if;
  -- o mesmo estorno já registrado por nós mesmos (reembolso próprio concluído) não é lançado de novo
  if exists (select 1 from public.platform_credit_refunds r where r.charge_id = c.id and r.provider_ref = p_object_id and r.status = 'concluido')
     or exists (select 1 from public.platform_plan_refunds r where r.charge_id = c.id and r.provider_ref = p_object_id and r.status = 'concluido')
     or exists (select 1 from public.promo_refunds r where r.charge_id = c.id and r.provider_ref = p_object_id and r.status = 'concluido')
     or exists (select 1 from public.platform_seat_refunds r where r.charge_id = c.id and r.provider_ref = p_object_id and r.status = 'concluido') then
    return false;
  end if;
  insert into public.platform_ledger_entries (charge_id, house_id, entry_type, amount_cents, mode, stripe_object_type, stripe_object_id, balance_transaction_id, movement_type)
  values (c.id, c.house_id, 'estorno', p_amount_cents, p_mode, 'refund', p_object_id, left(p_balance_tx, 100), 'refund_succeeded')
  on conflict (mode, stripe_object_id, movement_type, entry_type) where stripe_object_id is not null do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function public.ledger_divergence_record(p_source text, p_mode text, p_object_id text, p_kind text, p_expected bigint, p_ledger bigint, p_detail jsonb default '{}')
returns boolean language plpgsql security definer set search_path = public as $$
declare n int;
begin
  insert into public.ledger_divergencias (source, mode, stripe_object_id, kind, expected_cents, ledger_cents, detail)
  values (p_source, p_mode, left(p_object_id, 200), left(p_kind, 80), p_expected, p_ledger, coalesce(p_detail, '{}'))
  on conflict (source, mode, stripe_object_id, kind) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

revoke all on function public.platform_ledger_record_external(uuid, text, text, text, bigint), public.ledger_divergence_record(text, text, text, text, bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.platform_ledger_record_external(uuid, text, text, text, bigint), public.ledger_divergence_record(text, text, text, text, bigint, bigint, jsonb) to service_role;

-- 0243 — Tarifas do provedor completas no livro da Cobrança da Plataforma (achado do confronto Stripe TEST × livro hospedado, 25/12/2026).
-- (1) A tarifa de uma fatura paga e reembolsada por inteiro ANTES da rotina ler a tarifa nunca entrava no livro (só valia status 'paga').
-- (2) A tarifa que o Stripe cobra para devolver um Pix (lançamento de saldo do próprio estorno) não entrava no livro.
-- A plataforma arca com as duas (regra do proprietário, 17/11/2026): sem elas o custo aparece menor do que é. Nenhum lançamento antigo é alterado.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'platform_ledger_entries' and column_name = 'movement_type') then
    raise exception '0243 exige a 0238 (colunas de origem no livro da plataforma)';
  end if;
end $$;

create or replace function public.platform_charge_record_fee(p_provider text, p_ref text, p_fee_cents bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare c public.platform_charges; v_id uuid;
begin
v_id := public.platform_charge_of_ref(p_provider, p_ref);
if v_id is null then raise exception 'cobranca_desconhecida'; end if;
select * into c from public.platform_charges where id = v_id for update;
if c.status not in ('paga','estornada') or c.paid_ref is distinct from p_ref or c.processor_fee_cents is not null then return false; end if;
if p_fee_cents is null or p_fee_cents < 0 or p_fee_cents > c.amount_cents then raise exception 'tarifa_invalida'; end if;
update public.platform_charges set processor_fee_cents = p_fee_cents where id = c.id;
if p_fee_cents > 0 then
insert into public.platform_ledger_entries (charge_id, house_id, entry_type, amount_cents) values (c.id, c.house_id, 'taxa_provedor', p_fee_cents);
end if;
return true;
end $$;

-- Uma tarifa por estorno (índice único pledger_mov_unico): aviso, repetição e conciliação podem chamar em qualquer ordem.
create or replace function public.platform_ledger_record_refund_fee(p_charge uuid, p_mode text, p_object_id text, p_balance_tx text, p_fee_cents bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare c public.platform_charges; n int;
begin
  if p_mode is null or p_mode not in ('test','live') then raise exception 'Modo inválido.'; end if;
  if p_object_id is null or p_object_id !~ '^(re|pyr)_[A-Za-z0-9_]{4,}$' then raise exception 'Estorno sem identificador do provedor.'; end if;
  if p_balance_tx is null or p_balance_tx !~ '^txn_[A-Za-z0-9_]+$' then raise exception 'Tarifa sem lançamento de saldo.'; end if;
  if p_fee_cents is null or p_fee_cents < 0 then raise exception 'Tarifa inválida.'; end if;
  if p_fee_cents = 0 then return false; end if;
  select * into c from public.platform_charges where id = p_charge;
  if not found then raise exception 'Fatura inexistente.'; end if;
  insert into public.platform_ledger_entries (charge_id, house_id, entry_type, amount_cents, mode, stripe_object_type, stripe_object_id, balance_transaction_id, movement_type)
  values (c.id, c.house_id, 'taxa_provedor', p_fee_cents, p_mode, 'refund', p_object_id, p_balance_tx, 'refund_fee')
  on conflict (mode, stripe_object_id, movement_type, entry_type) where stripe_object_id is not null do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

revoke all on function public.platform_charge_record_fee(text, text, bigint), public.platform_ledger_record_refund_fee(uuid, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.platform_charge_record_fee(text, text, bigint), public.platform_ledger_record_refund_fee(uuid, text, text, text, bigint) to service_role;

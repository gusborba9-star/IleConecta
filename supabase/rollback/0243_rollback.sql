-- Reversão da 0243: volta a definição da 0089 e remove a função nova. Lançamentos já feitos permanecem (livro imutável).
drop function if exists public.platform_ledger_record_refund_fee(uuid, text, text, text, bigint);
create or replace function public.platform_charge_record_fee(p_provider text, p_ref text, p_fee_cents bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare c public.platform_charges; v_id uuid;
begin
v_id := public.platform_charge_of_ref(p_provider, p_ref);
if v_id is null then raise exception 'cobranca_desconhecida'; end if;
select * into c from public.platform_charges where id = v_id for update;
if c.status <> 'paga' or c.paid_ref is distinct from p_ref or c.processor_fee_cents is not null then return false; end if;
if p_fee_cents is null or p_fee_cents < 0 or p_fee_cents > c.amount_cents then raise exception 'tarifa_invalida'; end if;
update public.platform_charges set processor_fee_cents = p_fee_cents where id = c.id;
if p_fee_cents > 0 then
insert into public.platform_ledger_entries (charge_id, house_id, entry_type, amount_cents) values (c.id, c.house_id, 'taxa_provedor', p_fee_cents);
end if;
return true;
end $$;
revoke all on function public.platform_charge_record_fee(text, text, bigint) from public, anon, authenticated;
grant execute on function public.platform_charge_record_fee(text, text, bigint) to service_role;

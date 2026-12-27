-- Desfaz a 0252: devolve as duas confirmações como estavam (0230) e retira a função nova. Os lançamentos feitos por ela ficam (são movimento real).
CREATE OR REPLACE FUNCTION public.confirm_payment_for(p_payment uuid, p_provider text, p_provider_ref text, p_account text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pay public.payments%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.' using errcode = '42501'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then return 'divergente'; end if;
  if not public.payment_identity_matches(pay, p_provider, p_provider_ref, p_account) then return 'divergente'; end if;
  return public.confirm_payment_row(pay.id);
end $function$;

CREATE OR REPLACE FUNCTION public.confirm_payment(p_provider_ref text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer; pid uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.'; end if;
  select count(*), min(id::text)::uuid into n, pid from public.payments where provider_ref = p_provider_ref;
  if n = 0 then return 'desconhecido'; end if;
  if n > 1 then raise exception 'Referência de pagamento ambígua.'; end if;
  return public.confirm_payment_row(pid);
end $function$;

drop function if exists public.ledger_open_late_payment(uuid);

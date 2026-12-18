-- Reversão da 0231: volta house_is_hidden à definição lida do banco hospedado em 17/12/2026 (md5 b4753f5bc9b958205feb0056aad4cc26). Privilégios não mudam.
create or replace function public.house_is_hidden(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
select h is not null and public.house_billing_on() and exists (select 1 from public.house_billing_state s where s.house_id = h and (s.total or s.cancelled_at is not null));
$$;

-- Desfaz a 0258: tira a lista da fila e devolve a função da 0240 (sem registro no histórico). Os pedidos, a chave e o histórico já gravado ficam.
drop function if exists public.admin_mfa_recovery_list();
create or replace function public.admin_set_mfa_enforcement(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.admins where user_id = (select auth.uid()) and is_owner) then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.aal2_ok() then raise exception 'mfa_required' using errcode = '42501'; end if;
  update public.mfa_enforcement set enforced = p_on, changed_at = now(), changed_by = (select auth.uid()) where id;
  return p_on;
end $$;

-- Desfaz a 0259: devolve my_mfa_status da 0240 e tira mfa_required_for. ANTES, volte payments e platform-billing à versão anterior: a versão nova chama mfa_required_for e recusaria (503) quem não está em aal2.
create or replace function public.my_mfa_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enforced', public.mfa_enforced(), 'aal2', public.aal2_ok(),
    'privileged', exists (select 1 from public.admins where user_id = (select auth.uid()))
                  or exists (select 1 from public.houses h where h.owner_id = (select auth.uid()) and public.payments_enabled(h.owner_id)));
$$;
drop function if exists public.mfa_required_for(uuid);

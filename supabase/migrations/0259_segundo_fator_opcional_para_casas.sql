-- 0259 — Segundo fator obrigatório só para a administração; para casas e usuários é sempre opcional (decisão do dono, 30/12/2026).
-- Quem escolhe ativar fica protegido de verdade: as ações com dinheiro pedem o código dessa pessoa, com a exigência da plataforma ligada ou não.

-- Usada pelas funções de dinheiro (payments e platform-billing), que conhecem a pessoa pelo token já verificado. Só o servidor chama.
create or replace function public.mfa_required_for(p_user uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_user is null then return true; end if; -- sem pessoa identificada, na dúvida exige
  return (public.mfa_enforced() and exists (select 1 from public.admins where user_id = p_user))
      or exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status::text = 'verified');
end $$;
revoke execute on function public.mfa_required_for(uuid) from public, anon, authenticated;
grant execute on function public.mfa_required_for(uuid) to service_role;

-- `enforced` passa a dizer se ESTA pessoa é obrigada (administração), e não mais se a chave geral está ligada.
create or replace function public.my_mfa_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enforced', public.mfa_enforced() and exists (select 1 from public.admins where user_id = (select auth.uid())),
    'aal2', public.aal2_ok(),
    'privileged', exists (select 1 from public.admins where user_id = (select auth.uid())));
$$;

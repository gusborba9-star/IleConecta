-- Reverte a 0240: volta is_admin/admin_can às definições anteriores (0006/0138) e remove as funções de MFA.
-- O histórico de pedidos de recuperação do segundo fator e o estado da chave NÃO são apagados: as tabelas são arquivadas (renomeadas).
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;
create or replace function public.admin_can(p_module text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select a.is_owner or (p_module <> 'dono' and p_module = any (a.perms))
      from public.admins a where a.user_id = (select auth.uid())
  ), false);
$$;
drop function if exists public.admin_set_mfa_enforcement(boolean), public.my_mfa_status(), public.mfa_enforced(), public.aal2_ok();
drop function if exists public.mfa_recovery_request(text), public.mfa_recovery_cancel(), public.admin_mfa_recovery_decide(uuid, boolean), public.mfa_recovery_executed(uuid);
-- mfa_recovery_requests: ARQUIVADA (renomeada), nunca apagada. A reaplicação da migration devolve o nome original.
alter table if exists public.mfa_recovery_requests rename to mfa_recovery_requests_arquivo_0240;
drop policy if exists mfa_recovery_own on public.mfa_recovery_requests_arquivo_0240;
revoke all on public.mfa_recovery_requests_arquivo_0240 from public, anon, authenticated;
-- mfa_enforcement: ARQUIVADA (renomeada), nunca apagada. A reaplicação da migration devolve o nome original.
alter table if exists public.mfa_enforcement rename to mfa_enforcement_arquivo_0240;
revoke all on public.mfa_enforcement_arquivo_0240 from public, anon, authenticated;


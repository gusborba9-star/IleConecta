-- Reverte a 0240: volta is_admin/admin_can às definições anteriores (0006/0138) e remove as peças de MFA.
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;
create or replace function public.admin_can(p_module text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select a.is_owner or (p_module <> 'dono' and p_module = any (a.perms)) from public.admins a where a.user_id = (select auth.uid())), false);
$$;
drop function if exists public.admin_set_mfa_enforcement(boolean), public.my_mfa_status(), public.mfa_enforced(), public.aal2_ok();
drop function if exists public.mfa_recovery_request(text), public.mfa_recovery_cancel(), public.admin_mfa_recovery_decide(uuid, boolean), public.mfa_recovery_executed(uuid);
drop table if exists public.mfa_recovery_requests; drop table if exists public.mfa_enforcement;

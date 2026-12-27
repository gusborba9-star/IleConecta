-- Desfaz a 0254. O orçamento (0251) continua valendo; perde-se só a classificação de cada uso (para que serviu) e os tokens de cache. As funções novas voltam a fechar pela assinatura antiga.
drop function if exists public.admin_ai_usage(date, date);
drop function if exists public.ai_budget_close(uuid, text, int, int, int, bigint, boolean, text, int);
alter table public.ai_spend drop constraint if exists ai_spend_outcome_ck, drop constraint if exists ai_spend_cached_ck, drop column if exists outcome, drop column if exists cached_tokens;
create function public.ai_budget_close(p_id uuid, p_model text, p_calls int, p_prompt int, p_completion int, p_cost_micro bigint, p_estimated boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.' using errcode = '42501'; end if;
  update public.ai_spend set model = left(p_model, 80), calls = least(greatest(coalesce(p_calls, 1), 0), 50), prompt_tokens = greatest(coalesce(p_prompt, 0), 0), completion_tokens = greatest(coalesce(p_completion, 0), 0),
    cost_micro = case when p_cost_micro is null then null else greatest(p_cost_micro, 0) end, estimated = coalesce(p_estimated, false), closed_at = now() where id = p_id and closed_at is null;
  return found;
end $$;
revoke all on function public.ai_budget_close(uuid, text, int, int, int, bigint, boolean) from public, anon, authenticated;
grant execute on function public.ai_budget_close(uuid, text, int, int, int, bigint, boolean) to service_role;

-- Desfaz a 0251. As funções publicadas continuam respondendo: sem ai_budget_open, voltam a valer só a franquia e os limites por pessoa. Apaga o histórico de consumo da IA (não há dado financeiro de cliente).
drop trigger if exists trg_ai_spend_forget_person on public.profiles;
drop function if exists public.ai_spend_forget_person(), public.admin_set_ai_budget(jsonb, text), public.admin_ai_budget(), public.ai_budget_close(uuid, text, int, int, int, bigint, boolean), public.ai_budget_open(text, uuid, uuid, bigint), public.ai_budget_notice(text, text), public.ai_budget_config(), public.ai_budget_ok(jsonb), public.ai_budget_default();
drop table if exists public.ai_budget_settings, public.ai_budget_notices, public.ai_budget_denied, public.ai_spend;

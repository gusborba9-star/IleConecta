-- 0254: medição do piloto da IA. O orçamento (0251) sabe quanto cada chamada custou; faltava saber PARA QUE serviu e ver isso por casa, funcionalidade e modelo, em qualquer período.
--  1) ai_spend ganha o resultado de cada operação (conversa, venda, encaminhada, descartada, falha, ajuda, teste) e os tokens lidos do cache. Nenhum texto de conversa, nenhuma pessoa.
--  2) ai_budget_close passa a receber os dois, com valor padrão: a função antiga e a nova funcionam com este banco.
--  3) admin_ai_usage(início, fim): relatório do dono. As partes somam exatamente o total.
-- Reversão: supabase/rollback/0254_rollback.sql.
alter table public.ai_spend add column if not exists outcome text;
alter table public.ai_spend add column if not exists cached_tokens int not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ai_spend_outcome_ck') then
    alter table public.ai_spend add constraint ai_spend_outcome_ck check (outcome is null or outcome in ('conversa', 'venda', 'encaminhada', 'descartada', 'falha', 'ajuda', 'teste')), add constraint ai_spend_cached_ck check (cached_tokens >= 0);
  end if;
end $$;
comment on column public.ai_spend.outcome is 'Para que serviu: conversa (respondeu), venda (enviou o botão de pagamento), encaminhada (passou para a casa), descartada (a casa atendeu antes), falha, ajuda (Conecta), teste (painel). Nulo: medição anterior à 0254 ou função que caiu.';

drop function if exists public.ai_budget_close(uuid, text, int, int, int, bigint, boolean);
create or replace function public.ai_budget_close(p_id uuid, p_model text, p_calls int, p_prompt int, p_completion int, p_cost_micro bigint, p_estimated boolean default false, p_outcome text default null, p_cached int default 0) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.' using errcode = '42501'; end if;
  update public.ai_spend set model = left(p_model, 80), calls = least(greatest(coalesce(p_calls, 1), 0), 50), prompt_tokens = greatest(coalesce(p_prompt, 0), 0), completion_tokens = greatest(coalesce(p_completion, 0), 0),
    cost_micro = case when p_cost_micro is null then null else greatest(p_cost_micro, 0) end, estimated = coalesce(p_estimated, false), closed_at = now(),
    -- medição nunca impede o fechamento: resultado desconhecido vira nulo, cache fora do possível é cortado
    outcome = case when p_outcome in ('conversa', 'venda', 'encaminhada', 'descartada', 'falha', 'ajuda', 'teste') then p_outcome end, cached_tokens = least(greatest(coalesce(p_cached, 0), 0), greatest(coalesce(p_prompt, 0), 0))
   where id = p_id and closed_at is null;
  return found;
end $$;

-- Datas em dias UTC, como o orçamento e a chave do OpenRouter. "fim" entra no período. Até 366 dias (o histórico guarda 400).
create or replace function public.admin_ai_usage(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public set jit = off as $$
declare v_ini timestamptz; v_fim timestamptz; v_dias int;
begin
  if not public.admin_can('dono') then raise exception 'not_admin' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 365 then raise exception 'Período inválido: até 366 dias, com o início antes do fim.'; end if;
  v_ini := p_from::timestamp at time zone 'utc'; v_fim := (p_to + 1)::timestamp at time zone 'utc'; v_dias := p_to - p_from + 1;
  return (with s as (select x.id, x.op, x.house_id, x.calls, x.prompt_tokens pt, x.completion_tokens ct, x.cached_tokens k, x.estimated, x.closed_at, x.cost_micro, coalesce(x.model, 'sem modelo') model, (x.created_at at time zone 'utc')::date dia, coalesce(x.cost_micro, x.reserved_micro) v,
        case when x.calls = 0 then 'sem_ia' when x.outcome is not null then x.outcome else 'sem_registro' end r from public.ai_spend x where x.created_at >= v_ini and x.created_at < v_fim),
      u as (select house_id, count(*) n from public.assistant_usage where created_at >= v_ini and created_at < v_fim group by 1),
      cr as (select house_id, count(*) n from public.ai_credit_ledger where created_at >= v_ini and created_at < v_fim group by 1),
      hd as (select house_id, dia, sum(v) v from s where house_id is not null group by 1, 2),
      h as (select house_id, count(*) filter (where calls > 0) usos, sum(v) micro, sum(calls) chamadas, sum(pt) pt, sum(ct) ct, sum(k) k, count(*) filter (where r in ('conversa', 'venda', 'encaminhada')) respostas, count(*) filter (where r = 'venda') vendas,
              count(*) filter (where r = 'encaminhada') encaminhadas, count(*) filter (where r in ('descartada', 'falha')) perdidas, coalesce(sum(v) filter (where r in ('descartada', 'falha')), 0) perdido_micro, count(distinct dia) filter (where calls > 0) dias,
              coalesce((percentile_cont(0.95) within group (order by v) filter (where calls > 0 and cost_micro is not null))::bigint, 0) p95 from s where house_id is not null group by 1)
    select jsonb_build_object('from', p_from, 'to', p_to, 'days', v_dias, 'cap_usd', (public.ai_budget_config() ->> 'month_usd')::numeric,
      'total', (select jsonb_build_object('micro', coalesce(sum(v), 0), 'uses', count(*) filter (where calls > 0), 'calls', coalesce(sum(calls), 0), 'answers', count(*) filter (where r in ('conversa', 'venda', 'encaminhada')), 'prompt', coalesce(sum(pt), 0), 'completion', coalesce(sum(ct), 0), 'cached', coalesce(sum(k), 0),
          'estimated', count(*) filter (where estimated or cost_micro is null), 'active_days', count(distinct dia) filter (where calls > 0),
          'avg_answer', coalesce((avg(v) filter (where op = 'assistente' and calls > 0))::bigint, 0), 'p95_answer', coalesce((percentile_cont(0.95) within group (order by v) filter (where op = 'assistente' and calls > 0 and cost_micro is not null))::bigint, 0)) from s),
      'by_house', coalesce((select jsonb_agg(jsonb_build_object('id', h.house_id, 'house', coalesce(left(o.name, 80), 'Casa excluída'), 'plan', o.plan::text, 'uses', h.usos, 'answers', h.respostas, 'delivered', coalesce(u.n, 0), 'credits', coalesce(cr.n, 0), 'limit', public.assistant_monthly_limit(o.plan::text),
          'sales', h.vendas, 'handoffs', h.encaminhadas, 'lost', h.perdidas, 'lost_micro', h.perdido_micro, 'calls', h.chamadas, 'prompt', h.pt, 'completion', h.ct, 'cached', h.k, 'days', h.dias, 'p95', h.p95, 'peak_micro', (select max(hd.v) from hd where hd.house_id = h.house_id), 'micro', h.micro) order by h.micro desc, h.house_id)
          from h left join public.houses o on o.id = h.house_id left join u on u.house_id = h.house_id left join cr on cr.house_id = h.house_id), '[]'),
      'by_feature', coalesce((select jsonb_agg(jsonb_build_object('op', x.op, 'outcome', x.r, 'uses', x.n, 'calls', x.c, 'micro', x.m) order by x.m desc, x.op, x.r) from (select op, r, count(*) n, sum(calls) c, sum(v) m from s group by 1, 2) x), '[]'),
      'by_model', coalesce((select jsonb_agg(jsonb_build_object('model', x.model, 'uses', x.n, 'prompt', x.pt, 'completion', x.ct, 'cached', x.k, 'micro', x.m) order by x.m desc, x.model) from (select model, count(*) n, sum(pt) pt, sum(ct) ct, sum(k) k, sum(v) m from s where calls > 0 group by 1) x), '[]'),
      'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', x.dia, 'uses', x.n, 'micro', x.m) order by x.dia) from (select dia, count(*) filter (where calls > 0) n, sum(v) m from s group by 1) x), '[]'),
      'detail', coalesce((select jsonb_agg(jsonb_build_object('house', coalesce(left(o.name, 80), case when x.house_id is null then '' else 'Casa excluída' end), 'op', x.op, 'outcome', x.r, 'model', x.model, 'uses', x.n, 'calls', x.c, 'prompt', x.pt, 'completion', x.ct, 'cached', x.k, 'micro', x.m) order by x.m desc, x.op, x.r, x.model)
          from (select house_id, op, r, model, count(*) n, sum(calls) c, sum(pt) pt, sum(ct) ct, sum(k) k, sum(v) m from s group by 1, 2, 3, 4 order by sum(v) desc limit 3000) x left join public.houses o on o.id = x.house_id), '[]'),
      'denied', coalesce((select jsonb_agg(jsonb_build_object('reason', d.reason, 'n', d.n) order by d.n desc, d.reason) from (select reason, sum(n) n from public.ai_budget_denied where day between p_from and p_to group by reason) d), '[]')));
end $$;

revoke all on function public.ai_budget_close(uuid, text, int, int, int, bigint, boolean, text, int), public.admin_ai_usage(date, date) from public, anon, authenticated;
grant execute on function public.ai_budget_close(uuid, text, int, int, int, bigint, boolean, text, int) to service_role;
grant execute on function public.admin_ai_usage(date, date) to authenticated;

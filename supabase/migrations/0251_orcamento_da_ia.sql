-- 0251: orçamento da IA. Nenhuma chamada ao modelo sai sem reserva; quando um limite é atingido, o consumo para e a conversa segue com a casa.
-- Antes: a franquia contava só a resposta entregue. Resposta descartada (a casa respondeu antes), refeita, tempo esgotado, a Conecta e o teste do painel custavam e não apareciam.
--  1) ai_spend: uma linha por operação, com o custo reservado ANTES da chamada e o custo real depois. Linha que nunca fecha (função que caiu) conta pelo valor reservado: nunca some.
--  2) ai_budget_open: decisão atômica (uma trava global curta) contra teto do mês, do dia, da operação, da casa, da pessoa e ritmo por minuto.
--  3) avisos ao dono em 50%, 75%, 90% e 100% do mês e na primeira vez do dia em que o teto diário ou de uma casa é atingido.
-- Valores em milionésimos de dólar (inteiros). O mês e o dia são UTC, como a franquia e como o limite da chave no OpenRouter.
-- A pessoa é apagada da linha depois de 2 dias (só serve ao limite diário) e na hora em que a conta é excluída. Reversão: supabase/rollback/0251_rollback.sql.
create table if not exists public.ai_spend (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  op text not null check (op in ('assistente', 'conecta', 'teste')),
  house_id uuid references public.houses(id) on delete set null,
  user_id uuid,
  model text,
  calls int not null default 1 check (calls between 0 and 50),
  prompt_tokens int not null default 0 check (prompt_tokens >= 0),
  completion_tokens int not null default 0 check (completion_tokens >= 0),
  reserved_micro bigint not null check (reserved_micro > 0),
  cost_micro bigint check (cost_micro >= 0),   -- nulo = ainda aberta (ou a função caiu): vale o reservado
  estimated boolean not null default false,   -- o provedor não informou o custo: tokens x preço, ou o máximo daquele pedido
  closed_at timestamptz
);
create index if not exists ai_spend_created_idx on public.ai_spend (created_at) include (op, cost_micro, reserved_micro);
create index if not exists ai_spend_house_idx on public.ai_spend (house_id, created_at);
create index if not exists ai_spend_user_idx on public.ai_spend (user_id, created_at) where user_id is not null;
create table if not exists public.ai_budget_denied (day date not null, op text not null, reason text not null, n int not null default 0, primary key (day, op, reason));
-- tabela própria, e não platform_settings: aquela é lida pelo app, e o limite de gasto não é assunto de quem usa
create table if not exists public.ai_budget_settings (id boolean primary key default true check (id), value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
create table if not exists public.ai_budget_notices (code text primary key, at timestamptz not null default now());
alter table public.ai_spend enable row level security; alter table public.ai_budget_denied enable row level security; alter table public.ai_budget_notices enable row level security; alter table public.ai_budget_settings enable row level security;
revoke all on public.ai_spend, public.ai_budget_denied, public.ai_budget_notices, public.ai_budget_settings from public, anon, authenticated;
grant select, insert, update, delete on public.ai_spend, public.ai_budget_denied, public.ai_budget_notices, public.ai_budget_settings to service_role;

create or replace function public.ai_budget_default() returns jsonb language sql immutable set search_path = public as $$
  select '{"month_usd":15,"day_usd":1.5,"conecta_pct":20,"teste_pct":5,"house_month_usd":6,"house_day_usd":1,"person_day":60,"per_minute":60}'::jsonb
$$;
create or replace function public.ai_budget_ok(v jsonb) returns boolean language plpgsql immutable set search_path = public as $$
declare k text; lim record;
begin
  if v is null or jsonb_typeof(v) <> 'object' then return false; end if;
  for lim in select * from (values ('month_usd',1,1000),('day_usd',0.1,1000),('conecta_pct',0,100),('teste_pct',0,100),('house_month_usd',0.1,1000),('house_day_usd',0.05,1000),('person_day',5,1000),('per_minute',5,1000)) t(k, a, b) loop
    if jsonb_typeof(v -> lim.k) is distinct from 'number' or (v ->> lim.k)::numeric not between lim.a and lim.b then return false; end if;
  end loop;
  for k in select jsonb_object_keys(v) loop if not (public.ai_budget_default() ? k) then return false; end if; end loop;
  return (v ->> 'person_day')::numeric % 1 = 0 and (v ->> 'per_minute')::numeric % 1 = 0
    and (v ->> 'day_usd')::numeric <= (v ->> 'month_usd')::numeric and (v ->> 'house_day_usd')::numeric <= (v ->> 'house_month_usd')::numeric and (v ->> 'house_month_usd')::numeric <= (v ->> 'month_usd')::numeric;
end $$;
-- Sempre um orçamento válido: o que estiver gravado errado volta ao padrão, nunca a "sem limite".
create or replace function public.ai_budget_config() returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select case when public.ai_budget_ok(s.value) then s.value end from public.ai_budget_settings s), public.ai_budget_default())
$$;

create or replace function public.ai_budget_notice(p_code text, p_text text) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.ai_budget_notices (code) values (p_code) on conflict do nothing;
  if not found then return; end if;   -- uma vez por período
  insert into public.notifications (user_id, text, href) select a.user_id, left(p_text, 300), '/admin?s=assistente&c=orcamento-ia' from public.admins a where a.is_owner;
end $$;

create or replace function public.ai_budget_open(p_op text, p_house uuid, p_user uuid, p_reserve_micro bigint default 12000) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb := public.ai_budget_config(); v_now timestamptz := now(); v_mes timestamptz := date_trunc('month', v_now at time zone 'utc') at time zone 'utc'; v_dia timestamptz := date_trunc('day', v_now at time zone 'utc') at time zone 'utc';
  m_total bigint; m_dia bigint; m_op bigint; n_min int; h_mes bigint := 0; h_dia bigint := 0; n_pessoa int := 0; r bigint := least(greatest(coalesce(p_reserve_micro, 12000), 1000), 200000); teto bigint := ((c ->> 'month_usd')::numeric * 1000000)::bigint; motivo text; v_id uuid; v_depois bigint; mes text := to_char(v_now at time zone 'utc', 'YYYY-MM'); dia text := to_char(v_now at time zone 'utc', 'YYYY-MM-DD'); p int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.' using errcode = '42501'; end if;
  if p_op not in ('assistente', 'conecta', 'teste') then raise exception 'Operação inválida.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ai_budget', 0));   -- uma decisão por vez: pedidos simultâneos não furam o teto
  delete from public.ai_spend where created_at < v_now - interval '400 days';
  update public.ai_spend set user_id = null where user_id is not null and created_at < v_now - interval '2 days';
  select coalesce(sum(x.v), 0), coalesce(sum(x.v) filter (where x.created_at >= v_dia), 0), coalesce(sum(x.v) filter (where x.op = p_op), 0)
    into m_total, m_dia, m_op from (select s.created_at, s.op, coalesce(s.cost_micro, s.reserved_micro) v from public.ai_spend s where s.created_at >= v_mes) x;
  select count(*) into n_min from public.ai_spend s where s.created_at > v_now - interval '1 minute' and s.calls > 0;   -- calls = 0: a casa atendeu e a IA não foi chamada
  if p_house is not null then
    select coalesce(sum(coalesce(s.cost_micro, s.reserved_micro)), 0), coalesce(sum(coalesce(s.cost_micro, s.reserved_micro)) filter (where s.created_at >= v_dia), 0) into h_mes, h_dia from public.ai_spend s where s.house_id = p_house and s.created_at >= v_mes;
  end if;
  if p_user is not null and p_op <> 'teste' then select count(*) into n_pessoa from public.ai_spend s where s.user_id = p_user and s.op <> 'teste' and s.calls > 0 and s.created_at > v_now - interval '1 day'; end if;

  motivo := case
    when m_total + r > teto then 'mes'
    when m_dia + r > ((c ->> 'day_usd')::numeric * 1000000)::bigint then 'dia'
    -- quem não atende cliente pagante para antes: o teste aos 80% do mês, a Conecta aos 90%
    when p_op = 'teste' and (m_total + r > teto * 8 / 10 or m_op + r > teto * (c ->> 'teste_pct')::numeric / 100) then 'operacao'
    when p_op = 'conecta' and (m_total + r > teto * 9 / 10 or m_op + r > teto * (c ->> 'conecta_pct')::numeric / 100) then 'operacao'
    when p_house is not null and h_mes + r > ((c ->> 'house_month_usd')::numeric * 1000000)::bigint then 'casa_mes'
    when p_house is not null and h_dia + r > ((c ->> 'house_day_usd')::numeric * 1000000)::bigint then 'casa_dia'
    when n_pessoa >= (c ->> 'person_day')::int then 'pessoa'
    when n_min >= (c ->> 'per_minute')::int then 'ritmo' end;
  if motivo is not null then
    insert into public.ai_budget_denied as d (day, op, reason, n) values ((v_now at time zone 'utc')::date, p_op, motivo, 1) on conflict (day, op, reason) do update set n = d.n + 1;
    if motivo = 'mes' then perform public.ai_budget_notice('100:' || mes || ':' || teto, 'Orçamento da IA: o teto do mês foi atingido. A assistente parou de responder e as mensagens vão direto para as casas. Veja em Administração > Orçamento da IA.');
    elsif motivo = 'dia' then perform public.ai_budget_notice('dia:' || dia, 'Orçamento da IA: o teto de hoje foi atingido. A assistente volta à meia-noite (UTC). Se o movimento é real, ajuste em Administração > Orçamento da IA.');
    elsif motivo in ('casa_mes', 'casa_dia') then perform public.ai_budget_notice(motivo || ':' || p_house || ':' || case motivo when 'casa_dia' then dia else mes end, 'Orçamento da IA: a casa ' || coalesce((select '"' || left(h.name, 60) || '"' from public.houses h where h.id = p_house), 'desconhecida') || ' atingiu o limite de consumo ' || case motivo when 'casa_dia' then 'do dia' else 'do mês' end || '. As mensagens vão direto para ela.');
    elsif motivo = 'ritmo' then perform public.ai_budget_notice('ritmo:' || dia, 'Orçamento da IA: pedidos demais no mesmo minuto. O excesso foi recusado. Pode ser abuso: veja em Administração > Orçamento da IA.'); end if;
    return jsonb_build_object('ok', false, 'reason', motivo);
  end if;
  insert into public.ai_spend (op, house_id, user_id, reserved_micro) values (p_op, p_house, p_user, r) returning id into v_id;
  v_depois := m_total + r;
  foreach p in array array[90, 75, 50] loop
    if v_depois >= teto * p / 100 then perform public.ai_budget_notice(p || ':' || mes || ':' || teto, 'Orçamento da IA: ' || p || '% do teto do mês já foi usado (US$ ' || replace(round(v_depois / 1000000.0, 2)::text, '.', ',') || ' de US$ ' || replace(round(teto / 1000000.0, 2)::text, '.', ',') || ').'); exit; end if;
  end loop;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Fecha com o custo que o provedor cobrou (ou a melhor estimativa, marcada). Fechar de novo não muda nada.
create or replace function public.ai_budget_close(p_id uuid, p_model text, p_calls int, p_prompt int, p_completion int, p_cost_micro bigint, p_estimated boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.' using errcode = '42501'; end if;
  update public.ai_spend set model = left(p_model, 80), calls = least(greatest(coalesce(p_calls, 1), 0), 50), prompt_tokens = greatest(coalesce(p_prompt, 0), 0), completion_tokens = greatest(coalesce(p_completion, 0), 0),
    cost_micro = case when p_cost_micro is null then null else greatest(p_cost_micro, 0) end, estimated = coalesce(p_estimated, false), closed_at = now() where id = p_id and closed_at is null;
  return found;
end $$;

create or replace function public.admin_ai_budget() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_mes timestamptz := date_trunc('month', now() at time zone 'utc') at time zone 'utc'; v_dia timestamptz := date_trunc('day', now() at time zone 'utc') at time zone 'utc';
begin
  if not public.admin_can('dono') then raise exception 'not_admin' using errcode = '42501'; end if;
  return (with s as (select x.*, coalesce(x.cost_micro, x.reserved_micro) v from public.ai_spend x where x.created_at >= v_mes)
    select jsonb_build_object('config', public.ai_budget_config(), 'month_micro', coalesce(sum(v), 0), 'day_micro', coalesce(sum(v) filter (where created_at >= v_dia), 0), 'unknown', count(*) filter (where estimated or (cost_micro is null and created_at < now() - interval '2 minutes')), 'answers', count(*) filter (where calls > 0),
      'by_op', coalesce((select jsonb_agg(jsonb_build_object('op', o.op, 'n', o.n, 'micro', o.m) order by o.m desc) from (select op, count(*) filter (where calls > 0) n, sum(v) m from s group by op) o), '[]'),
      'by_house', coalesce((select jsonb_agg(jsonb_build_object('house', o.name, 'n', o.n, 'micro', o.m) order by o.m desc) from (select h.name, count(*) filter (where s.calls > 0) n, sum(v) m from s join public.houses h on h.id = s.house_id group by h.id, h.name order by 3 desc limit 8) o), '[]'),
      'denied', coalesce((select jsonb_agg(jsonb_build_object('reason', d.reason, 'n', d.n) order by d.n desc) from (select reason, sum(n) n from public.ai_budget_denied where day >= (v_mes at time zone 'utc')::date group by reason) d), '[]')) from s);
end $$;
create or replace function public.admin_set_ai_budget(p_value jsonb, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare v_old jsonb := public.ai_budget_config();
begin
  if not public.admin_can('dono') then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.ai_budget_ok(p_value) then raise exception 'Orçamento inválido: o teto do mês vai de US$ 1 a US$ 1.000, e os limites do dia e da casa não podem passar dele.'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 300 then raise exception 'Informe o motivo (3 a 300 caracteres).'; end if;
  insert into public.ai_budget_settings (value, updated_by) values (p_value, auth.uid()) on conflict (id) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  insert into public.admin_audit (admin_id, key, old_value, new_value) values (auth.uid(), 'ai_budget', v_old, p_value || jsonb_build_object('reason', btrim(p_reason)));
end $$;

create or replace function public.ai_spend_forget_person() returns trigger language plpgsql security definer set search_path = public as $$
begin update public.ai_spend set user_id = null where user_id = new.id; return null; end $$;
drop trigger if exists trg_ai_spend_forget_person on public.profiles;
create trigger trg_ai_spend_forget_person after update of deleted_at on public.profiles for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.ai_spend_forget_person();

revoke all on function public.ai_budget_default(), public.ai_budget_ok(jsonb), public.ai_budget_config(), public.ai_budget_notice(text, text), public.ai_budget_open(text, uuid, uuid, bigint), public.ai_budget_close(uuid, text, int, int, int, bigint, boolean), public.admin_ai_budget(), public.admin_set_ai_budget(jsonb, text), public.ai_spend_forget_person() from public, anon, authenticated;
grant execute on function public.ai_budget_config(), public.ai_budget_open(text, uuid, uuid, bigint), public.ai_budget_close(uuid, text, int, int, int, bigint, boolean) to service_role;
grant execute on function public.admin_ai_budget(), public.admin_set_ai_budget(jsonb, text) to authenticated;

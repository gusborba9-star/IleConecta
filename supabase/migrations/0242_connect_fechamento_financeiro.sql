-- 0242 — Stripe Connect (cobranças diretas): fechamento financeiro.
-- 1) Estorno PARCIAL concluído e devolução de comissão (application fee) viram lançamento, um por objeto real do Stripe (re_ de cartão, pyr_ de Pix e outros meios; fr_ da comissão), juntos e conferidos.
-- 2) O fechamento por estorno total (complete_refund / complete_cancel_refund) JÁ lança só o que falta: payment_recorded_amounts() soma o livro. O estorno que
--    zeraria o saldo restante NÃO é lançado aqui ('total'): quem fecha o pagamento é o fechamento, que lança o restante uma única vez.
-- 3) Contestação: ciclo operacional persistido (payment_disputes); movimento de dinheiro só entra no livro quando provado por transação real (balance transaction).
-- 4) (endereço RELATIVO: o projeto vem do segredo `edge_base_url` do cofre — ver 0241) Rotina diária independente de aviso (payments-reconcile): ciclo diário que percorre TODAS as contas elegíveis, com cursor persistido e retomada (disparada de 2 em 2 h só para continuar um ciclo aberto).
-- Nenhuma linha existente dos livros é alterada. Aditiva e idempotente.

-- Dependência de ordem: o endereço RELATIVO da rotina diária só é resolvido pela cron_call_edge da 0241 (segredo edge_base_url). Sem ela a rotina nasceria quebrada:
-- recusa já aqui, antes de tocar em qualquer coisa (a migration é uma transação; nada fica pela metade).
do $$ begin
  if to_regprocedure('public.cron_call_edge(text)') is null
     or position('edge_base_url' in pg_get_functiondef('public.cron_call_edge(text)'::regprocedure)) = 0 then
    raise exception '0242 exige a 0241 (endereço das rotinas pelo segredo edge_base_url): aplique a 0241 antes';
  end if;
end $$;

-- Reaplicação depois de uma reversão: devolve o histórico arquivado pela reversão (ciclo das contestações); a reversão renomeia, nunca apaga.
do $$ begin
  if to_regclass('public.payment_disputes_arquivo_0242') is not null and to_regclass('public.payment_disputes') is null then
    alter table public.payment_disputes_arquivo_0242 rename to payment_disputes;
  end if;
  if to_regclass('public.payment_reconcile_state_arquivo_0242') is not null and to_regclass('public.payment_reconcile_state') is null then
    alter table public.payment_reconcile_state_arquivo_0242 rename to payment_reconcile_state;
  end if;
end $$;


-- ---------- helpers ----------
create or replace function public.ledger_house_of_payment(p_payment uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(e.house_id, o.house_id, md.house_id)
    from public.payments p
    left join public.reservations r on r.id = p.reservation_id
    left join public.events e on e.id = r.event_id
    left join public.service_orders o on o.id = p.order_id
    left join public.member_dues md on md.id = p.member_due_id
   where p.id = p_payment
$$;

-- ---------- estornos parciais concluídos e comissão devolvida (um conjunto por vez, numa única transação) ----------
-- p_refunds: [{id:"re_…" ou "pyr_…", balance_tx:"txn_…", amount: cents}] — SÓ estornos com status succeeded no Stripe.
-- p_fee_refunds: [{id:"fr_…", balance_tx:"txn_…", amount: cents}] — devoluções de comissão (application fee) reais.
-- Estorno e devolução de comissão entram JUNTOS (o saldo da casa só fica coerente com os dois), conferindo o estado final:
--   'total'            o estorno zera o saldo restante: NÃO lança aqui; quem fecha é complete_refund/complete_cancel_refund (lança o restante uma vez);
--   'excede_pago'      mais do que resta pago; 'excede_comissao' mais do que resta de comissão;
--   'aguarda_comissao' a casa ficaria com saldo negativo (a comissão não foi devolvida): não lança, vira divergência;
--   'pagamento_encerrado' já fechado por estorno total;
--   'sem_balance_transaction' algum estorno/devolução sem balance_transaction real (txn_…): não lança nada.
create or replace function public.ledger_record_refunds(p_payment uuid, p_mode text, p_refunds jsonb, p_fee_refunds jsonb default '[]')
returns text language plpgsql security definer set search_path = public as $$
declare pay public.payments%rowtype; hid uuid; g bigint; f bigint; c bigint; new_a bigint := 0; new_f bigint := 0; x record; n_new int := 0;
begin
  if p_mode not in ('test','live') then raise exception 'Modo inválido.'; end if;
  if jsonb_typeof(coalesce(p_refunds, '[]')) <> 'array' or jsonb_typeof(coalesce(p_fee_refunds, '[]')) <> 'array' then raise exception 'Formato inválido.'; end if;
  for x in select * from jsonb_to_recordset(coalesce(p_refunds, '[]')) as t(id text, balance_tx text, amount bigint) loop
    if x.id is null or x.id !~ '^(re|pyr)_[A-Za-z0-9_]{4,}$' then raise exception 'Estorno sem identificador do provedor.'; end if;
    if x.amount is null or x.amount <= 0 then raise exception 'Valor de estorno inválido.'; end if;
  end loop;
  for x in select * from jsonb_to_recordset(coalesce(p_fee_refunds, '[]')) as t(id text, balance_tx text, amount bigint) loop
    if x.id is null or x.id !~ '^fr_[A-Za-z0-9_]{4,}$' then raise exception 'Devolução de comissão sem identificador do provedor.'; end if;
    if x.amount is null or x.amount <= 0 then raise exception 'Valor de devolução de comissão inválido.'; end if;
  end loop;
  -- PROVA DE MOVIMENTAÇÃO: o id do estorno sozinho não prova nada. Cada estorno e cada devolução de comissão precisam de uma balance_transaction real (txn_…).
  if exists (select 1 from jsonb_to_recordset(coalesce(p_refunds, '[]')) as t(id text, balance_tx text, amount bigint) where t.balance_tx is null or t.balance_tx !~ '^txn_[A-Za-z0-9_]{4,}$')
     or exists (select 1 from jsonb_to_recordset(coalesce(p_fee_refunds, '[]')) as t(id text, balance_tx text, amount bigint) where t.balance_tx is null or t.balance_tx !~ '^txn_[A-Za-z0-9_]{4,}$') then
    return 'sem_balance_transaction';
  end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then raise exception 'Pagamento inexistente.'; end if;
  if pay.status <> 'confirmado' then return 'pagamento_encerrado'; end if;
  hid := public.ledger_house_of_payment(pay.id);
  if hid is null then raise exception 'Casa do pagamento não encontrada.'; end if;
  -- só o que ainda não foi lançado (idempotência por objeto real do Stripe)
  select coalesce(sum(t.amount), 0), count(*) into new_a, n_new from jsonb_to_recordset(coalesce(p_refunds, '[]')) as t(id text, balance_tx text, amount bigint)
   where not exists (select 1 from public.ledger_entries l where l.mode = p_mode and l.stripe_object_id = t.id and l.movement_type = 'refund');
  select coalesce(sum(t.amount), 0), n_new + count(*) into new_f, n_new from jsonb_to_recordset(coalesce(p_fee_refunds, '[]')) as t(id text, balance_tx text, amount bigint)
   where not exists (select 1 from public.ledger_entries l where l.mode = p_mode and l.stripe_object_id = t.id and l.movement_type = 'fee_refund');
  if n_new = 0 then return 'ja_registrado'; end if;
  select r.gross, r.fee, r.net into g, f, c from public.payment_recorded_amounts(pay.id) r;  -- o que ainda resta no livro
  if new_a > g then return 'excede_pago'; end if;
  if new_a = g then return 'total'; end if;
  if new_f > f then return 'excede_comissao'; end if;
  if c - new_a + new_f < 0 then return 'aguarda_comissao'; end if;
  insert into public.ledger_entries (payment_id, house_id, entry_type, amount_cents, fee_rule_version, note, mode, stripe_object_type, stripe_object_id, balance_transaction_id, movement_type)
  select pay.id, hid, e.entry_type, e.amount, pay.fee_rule_version, e.note, p_mode, e.otype, t.id, left(t.balance_tx, 100), e.mov
    from jsonb_to_recordset(coalesce(p_refunds, '[]')) as t(id text, balance_tx text, amount bigint)
    cross join lateral (values ('bruto', -t.amount, 'Estorno concluído no Stripe (bruto)', 'refund', 'refund'),
                               ('casa',  -t.amount, 'Estorno concluído no Stripe (debitado da conta da casa)', 'refund', 'refund')) as e(entry_type, amount, note, otype, mov)
  on conflict (mode, stripe_object_id, movement_type, entry_type) where stripe_object_id is not null do nothing;
  insert into public.ledger_entries (payment_id, house_id, entry_type, amount_cents, fee_rule_version, note, mode, stripe_object_type, stripe_object_id, balance_transaction_id, movement_type)
  select pay.id, hid, e.entry_type, e.amount, pay.fee_rule_version, e.note, p_mode, 'fee_refund', t.id, left(t.balance_tx, 100), 'fee_refund'
    from jsonb_to_recordset(coalesce(p_fee_refunds, '[]')) as t(id text, balance_tx text, amount bigint)
    cross join lateral (values ('plataforma', -t.amount, 'Comissão devolvida pelo Stripe (plataforma)'),
                               ('casa',        t.amount, 'Comissão devolvida pelo Stripe (volta à casa)')) as e(entry_type, amount, note)
  on conflict (mode, stripe_object_id, movement_type, entry_type) where stripe_object_id is not null do nothing;
  return 'registrado';
end $$;

-- Totais lançados por movimentos reais do Stripe (para a conferência Stripe x livro).
create or replace function public.ledger_refund_totals(p_payment uuid, p_mode text)
returns table (refunded_cents bigint, fee_refunded_cents bigint)
language sql stable security definer set search_path = public as $$
  select coalesce(-sum(amount_cents) filter (where entry_type = 'bruto' and movement_type = 'refund'), 0)::bigint,
         coalesce(-sum(amount_cents) filter (where entry_type = 'plataforma' and movement_type = 'fee_refund'), 0)::bigint
    from public.ledger_entries where payment_id = p_payment and mode = p_mode
$$;

-- ---------- contestação ----------
create table if not exists public.payment_disputes (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('test','live')),
  stripe_dispute_id text not null check (stripe_dispute_id ~ '^(dp|du|pdp)_'),
  stripe_charge_id text,
  payment_id uuid references public.payments(id) on delete restrict,
  stripe_account_id text,
  status text not null,
  status_rank int not null default 1,
  reason text,
  amount_cents bigint,
  currency text,
  evidence_due_by timestamptz,
  opened_at timestamptz,
  closed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  detail jsonb not null default '{}',
  unique (mode, stripe_dispute_id)
);
alter table public.payment_disputes enable row level security;
revoke all on public.payment_disputes from public, anon, authenticated;
grant select, insert, update on public.payment_disputes to service_role;

-- Grava o estado ATUAL (relido no Stripe). Fora de ordem: nunca regride de um estado mais avançado para um anterior.
create or replace function public.payment_dispute_upsert(p_mode text, p_dispute_id text, p_charge text, p_payment uuid, p_account text, p_status text, p_reason text,
  p_amount bigint, p_currency text, p_evidence_due_by timestamptz, p_opened_at timestamptz, p_detail jsonb default '{}')
returns text language plpgsql security definer set search_path = public as $$
declare v_rank int; cur public.payment_disputes%rowtype;
begin
  if p_mode not in ('test','live') then raise exception 'Modo inválido.'; end if;
  if p_dispute_id is null or p_dispute_id !~ '^(dp|du|pdp)_' then raise exception 'Contestação sem identificador do provedor.'; end if;
  v_rank := case when p_status in ('won','lost','warning_closed','charge_refunded') then 3 when p_status in ('under_review','warning_under_review') then 2 else 1 end;
  select * into cur from public.payment_disputes where mode = p_mode and stripe_dispute_id = p_dispute_id for update;
  if not found then
    insert into public.payment_disputes (mode, stripe_dispute_id, stripe_charge_id, payment_id, stripe_account_id, status, status_rank, reason, amount_cents, currency, evidence_due_by, opened_at, closed_at, detail)
    values (p_mode, p_dispute_id, p_charge, p_payment, p_account, left(p_status, 40), v_rank, left(p_reason, 60), p_amount, left(p_currency, 8), p_evidence_due_by, p_opened_at, case when v_rank = 3 then now() end, coalesce(p_detail, '{}'))
    on conflict (mode, stripe_dispute_id) do nothing;
    if found then return 'novo'; end if;
    select * into cur from public.payment_disputes where mode = p_mode and stripe_dispute_id = p_dispute_id for update;
  end if;
  if v_rank < cur.status_rank then
    update public.payment_disputes set last_seen_at = now() where id = cur.id;
    return 'ignorado_antigo';
  end if;
  update public.payment_disputes set status = left(p_status, 40), status_rank = v_rank, reason = left(p_reason, 60), amount_cents = p_amount, evidence_due_by = p_evidence_due_by,
         payment_id = coalesce(payment_id, p_payment), stripe_charge_id = coalesce(stripe_charge_id, p_charge), last_seen_at = now(),
         closed_at = case when v_rank = 3 then coalesce(closed_at, now()) else closed_at end, detail = coalesce(p_detail, '{}')
   where id = cur.id;
  return 'atualizado';
end $$;

-- Movimento de dinheiro de contestação, SÓ com transação real do Stripe (balance transaction): retirada (negativa) ou devolução (positiva).
-- Usa o tipo de lançamento 'ajuste' já existente. A comissão da plataforma NUNCA volta sozinha numa contestação: não há lançamento para ela.
create or replace function public.ledger_record_dispute_movement(p_payment uuid, p_mode text, p_dispute_id text, p_balance_tx text, p_category text, p_net_cents bigint)
returns text language plpgsql security definer set search_path = public as $$
declare pay public.payments%rowtype; hid uuid; n int; v_mov text;
begin
  if p_mode not in ('test','live') then raise exception 'Modo inválido.'; end if;
  if p_balance_tx is null or p_balance_tx !~ '^txn_[A-Za-z0-9_]{4,}$' then raise exception 'Movimento sem transação real do provedor.'; end if;
  if p_net_cents is null or p_net_cents = 0 then raise exception 'Valor inválido.'; end if;
  v_mov := case p_category when 'dispute' then 'dispute_withdrawal' when 'dispute_reversal' then 'dispute_reversal' else null end;
  if v_mov is null then raise exception 'Categoria de movimento desconhecida.'; end if;
  if (v_mov = 'dispute_withdrawal' and p_net_cents > 0) or (v_mov = 'dispute_reversal' and p_net_cents < 0) then raise exception 'Sinal do movimento incompatível com a categoria.'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then raise exception 'Pagamento inexistente.'; end if;
  hid := public.ledger_house_of_payment(pay.id);
  if hid is null then raise exception 'Casa do pagamento não encontrada.'; end if;
  insert into public.ledger_entries (payment_id, house_id, entry_type, amount_cents, fee_rule_version, note, mode, stripe_object_type, stripe_object_id, balance_transaction_id, movement_type)
  values (pay.id, hid, 'ajuste', p_net_cents, pay.fee_rule_version, case v_mov when 'dispute_withdrawal' then 'Contestação: valor retirado da conta da casa (inclui tarifa de contestação)' else 'Contestação: valor devolvido à conta da casa' end,
          p_mode, 'balance_transaction', p_balance_tx, p_balance_tx, v_mov)
  on conflict (mode, stripe_object_id, movement_type, entry_type) where stripe_object_id is not null do nothing;
  get diagnostics n = row_count;
  return case when n = 1 then 'registrado' else 'ja_registrado' end;
end $$;

revoke all on function public.ledger_house_of_payment(uuid),
  public.ledger_record_refunds(uuid, text, jsonb, jsonb), public.ledger_refund_totals(uuid, text),
  public.payment_dispute_upsert(text, text, text, uuid, text, text, text, bigint, text, timestamptz, timestamptz, jsonb),
  public.ledger_record_dispute_movement(uuid, text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.ledger_house_of_payment(uuid),
  public.ledger_record_refunds(uuid, text, jsonb, jsonb), public.ledger_refund_totals(uuid, text),
  public.payment_dispute_upsert(text, text, text, uuid, text, text, text, bigint, text, timestamptz, timestamptz, jsonb),
  public.ledger_record_dispute_movement(uuid, text, text, text, text, bigint) to service_role;

-- ---------- cursor da conciliação diária (percorre TODAS as contas elegíveis, com retomada segura) ----------
create table if not exists public.payment_reconcile_state (
  job              text primary key,
  cycle_started_at timestamptz,
  cycle_since      timestamptz,
  cursor_account   text,
  retry_accounts   jsonb not null default '[]',
  last_complete_at timestamptz,
  accounts_done    int not null default 0,
  lease_until      timestamptz,
  updated_at       timestamptz not null default now()
);
alter table public.payment_reconcile_state enable row level security;
revoke all on public.payment_reconcile_state from public, anon, authenticated;

-- Contas conectadas elegíveis, em ordem estável e paginadas por chave (depois do cursor). SEM filtro de data: uma conta sem pagamento recente continua elegível
-- (cobrança antiga pode receber contestação ou reembolso agora). A janela de tempo vale para a BUSCA dos eventos no Stripe, nunca para escolher contas.
-- Elegível = conta que já cobrou (pagamento confirmado/estornado) OU conta de recebimento cadastrada de uma casa.
drop function if exists public.payments_reconcile_accounts(text, timestamptz, int);
create or replace function public.payments_reconcile_accounts(p_after text, p_limit int)
returns setof text language sql stable security definer set search_path = public as $$
  select a from (select stripe_account_id a from public.payments where stripe_account_id is not null and status in ('confirmado','estornado')
                 union
                 select stripe_account_id from public.house_payment_accounts where stripe_account_id is not null) x
   where a > coalesce(p_after, '') and a <> ''
   order by a limit least(greatest(coalesce(p_limit, 50), 1), 500)
$$;

-- Reserva a rodada: um ciclo novo só começa depois de p_min_hours; ciclo em andamento (ou contas a repetir) continua do cursor.
-- A reserva tem validade (p_lease_seconds): rodada que morreu no meio é retomada do último cursor gravado, nunca do zero.
create or replace function public.payments_reconcile_claim(p_job text, p_lease_seconds int, p_min_hours numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare st public.payment_reconcile_state%rowtype; v_open boolean; v_new boolean := false;
begin
  insert into public.payment_reconcile_state (job) values (p_job) on conflict (job) do nothing;
  select * into st from public.payment_reconcile_state where job = p_job for update;
  if st.lease_until is not null and st.lease_until > now() then return jsonb_build_object('status', 'ocupado'); end if;
  v_open := st.cycle_started_at is not null and (st.last_complete_at is null or st.last_complete_at < st.cycle_started_at);
  if not v_open then
    if jsonb_array_length(st.retry_accounts) = 0 and st.cycle_started_at is not null and now() - st.cycle_started_at < make_interval(secs => p_min_hours * 3600) then
      return jsonb_build_object('status', 'em_dia');
    end if;
    if jsonb_array_length(st.retry_accounts) = 0 or st.cycle_started_at is null then
      v_new := true;
      update public.payment_reconcile_state set
        cycle_since = case when cycle_started_at is null then now() - interval '3 days' else greatest(cycle_started_at - interval '1 hour', now() - interval '30 days') end,
        cycle_started_at = now(), cursor_account = null, accounts_done = 0
       where job = p_job;
    end if;
  end if;
  update public.payment_reconcile_state set lease_until = now() + make_interval(secs => greatest(p_lease_seconds, 30)), updated_at = now() where job = p_job returning * into st;
  return jsonb_build_object('status', 'ok', 'novo_ciclo', v_new, 'ciclo_aberto', (v_new or v_open), 'since', st.cycle_since, 'cursor', st.cursor_account, 'retry', st.retry_accounts, 'started', st.cycle_started_at);
end $$;

-- Avança o cursor (só para frente). p_finished = chegou ao fim das contas; p_release = devolve a reserva.
create or replace function public.payments_reconcile_advance(p_job text, p_cursor text, p_done int, p_retry jsonb, p_finished boolean, p_release boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.payment_reconcile_state set
    cursor_account = case when p_finished then null else coalesce(p_cursor, cursor_account) end,
    retry_accounts = coalesce(p_retry, '[]'),
    accounts_done = accounts_done + greatest(coalesce(p_done, 0), 0),
    last_complete_at = case when p_finished then now() else last_complete_at end,
    lease_until = case when p_release then null else lease_until end,
    updated_at = now()
   where job = p_job;
end $$;
revoke all on function public.payments_reconcile_accounts(text, int), public.payments_reconcile_claim(text, int, numeric),
  public.payments_reconcile_advance(text, text, int, jsonb, boolean, boolean) from public, anon, authenticated;
grant execute on function public.payments_reconcile_accounts(text, int), public.payments_reconcile_claim(text, int, numeric),
  public.payments_reconcile_advance(text, text, int, jsonb, boolean, boolean) to service_role;

-- ---------- rotina diária independente de aviso ----------
insert into public.cron_edge_calls (job, url, header_name, secret_name, body) values
  ('payments-reconcile', '/functions/v1/payments', 'x-cron-secret', 'cron_secret', '{"action":"reconcile"}'::jsonb)
on conflict (job) do update set enabled = true;  -- reaplicação depois de reversão reativa a rotina
insert into public.cron_edge_state (job) select job from public.cron_edge_calls on conflict (job) do nothing;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('payments-reconcile', '50 */2 * * *', $c$select public.cron_call_edge('payments-reconcile')$c$);
  end if;
end $$;

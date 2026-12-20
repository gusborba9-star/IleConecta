-- 0238 — Livros-razão imutáveis (ledger_entries e platform_ledger_entries).
-- Regra: lançamento financeiro só nasce (INSERT); correção é novo lançamento compensatório. Nenhuma linha existente é reescrita.
-- Não faz UPDATE/DELETE em dados: as colunas novas são nulas e as 57 linhas históricas leem mode='test' pelo DEFAULT de metadado (sem reescrever a tabela).

-- 1) bloqueio em gatilho (linha e TRUNCATE) nos dois livros
create or replace function public.ledger_imutavel() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'Livro-razão é imutável: % em % não é permitido. Corrija com lançamento compensatório.', tg_op, tg_table_name
    using errcode = '42501';
end $$;
revoke all on function public.ledger_imutavel() from public, anon, authenticated, service_role;

drop trigger if exists trg_ledger_imutavel_linha on public.ledger_entries;
create trigger trg_ledger_imutavel_linha before update or delete on public.ledger_entries
  for each row execute function public.ledger_imutavel();
drop trigger if exists trg_ledger_imutavel_truncate on public.ledger_entries;
create trigger trg_ledger_imutavel_truncate before truncate on public.ledger_entries
  for each statement execute function public.ledger_imutavel();
drop trigger if exists trg_platform_ledger_imutavel_truncate on public.platform_ledger_entries;
create trigger trg_platform_ledger_imutavel_truncate before truncate on public.platform_ledger_entries
  for each statement execute function public.ledger_imutavel();

-- 2) grants: ninguém altera o livro por SQL direto; leitura só pelo RLS (dono da casa / admin)
revoke all on public.ledger_entries from anon, authenticated, service_role;
grant select on public.ledger_entries to authenticated;
grant select, insert on public.ledger_entries to service_role;
revoke all on public.platform_ledger_entries from anon, authenticated, service_role;
grant select on public.platform_ledger_entries to authenticated;
grant select, insert on public.platform_ledger_entries to service_role;

-- 3) referência ao movimento real do provedor (todas nulas nas linhas existentes)
alter table public.ledger_entries
  add column if not exists mode text default 'test',   -- linhas históricas leem 'test' (metadado, sem reescrita)
  add column if not exists stripe_object_type text,
  add column if not exists stripe_object_id text,
  add column if not exists balance_transaction_id text,
  add column if not exists movement_type text,
  add column if not exists corrects_entry_id uuid references public.ledger_entries(id) on delete restrict;
alter table public.ledger_entries alter column mode drop default; -- novas linhas devem declarar o modo; as antigas mantêm o valor lido
alter table public.platform_ledger_entries
  add column if not exists mode text default 'test',
  add column if not exists stripe_object_type text,
  add column if not exists stripe_object_id text,
  add column if not exists balance_transaction_id text,
  add column if not exists movement_type text,
  add column if not exists corrects_entry_id uuid references public.platform_ledger_entries(id) on delete restrict;
alter table public.platform_ledger_entries alter column mode drop default;

alter table public.ledger_entries drop constraint if exists ledger_mode_ck;
alter table public.ledger_entries add constraint ledger_mode_ck check (mode is null or mode in ('test','live')) not valid;
alter table public.platform_ledger_entries drop constraint if exists pledger_mode_ck;
alter table public.platform_ledger_entries add constraint pledger_mode_ck check (mode is null or mode in ('test','live')) not valid;

-- 4) idempotência de lançamentos novos: um movimento real do provedor gera no máximo um lançamento de cada tipo
create unique index if not exists ledger_mov_unico on public.ledger_entries (mode, stripe_object_id, movement_type, entry_type)
  where stripe_object_id is not null;
create unique index if not exists pledger_mov_unico on public.platform_ledger_entries (mode, stripe_object_id, movement_type, entry_type)
  where stripe_object_id is not null;

-- 5) eventos do provedor já vistos (idempotência e ordem independentes do corpo do webhook)
create table if not exists public.stripe_events_seen (
  mode text not null check (mode in ('test','live')),
  event_id text not null,
  source text not null check (source in ('payments','platform-billing')),
  event_type text not null,
  object_id text,
  object_status text,
  seen_at timestamptz not null default now(),
  primary key (mode, event_id)
);
alter table public.stripe_events_seen enable row level security;
revoke all on public.stripe_events_seen from anon, authenticated;
grant select, insert on public.stripe_events_seen to service_role;

-- 6) divergências detectadas pela conciliação (nunca viram lançamento automático)
create table if not exists public.ledger_divergencias (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('payments','platform-billing')),
  mode text not null check (mode in ('test','live')),
  stripe_object_id text not null,
  kind text not null,
  expected_cents bigint,
  ledger_cents bigint,
  detail jsonb not null default '{}',
  detected_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (source, mode, stripe_object_id, kind)
);
alter table public.ledger_divergencias enable row level security;
revoke all on public.ledger_divergencias from anon, authenticated;
grant select, insert, update on public.ledger_divergencias to service_role;

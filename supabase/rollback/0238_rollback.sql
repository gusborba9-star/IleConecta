-- Reverte a 0238 (não toca em nenhum lançamento).
drop table if exists public.ledger_divergencias;
drop table if exists public.stripe_events_seen;
drop index if exists public.ledger_mov_unico; drop index if exists public.pledger_mov_unico;
alter table public.ledger_entries drop constraint if exists ledger_mode_ck;
alter table public.platform_ledger_entries drop constraint if exists pledger_mode_ck;
drop trigger if exists trg_ledger_imutavel_linha on public.ledger_entries;
drop trigger if exists trg_ledger_imutavel_truncate on public.ledger_entries;
drop trigger if exists trg_platform_ledger_imutavel_truncate on public.platform_ledger_entries;
drop function if exists public.ledger_imutavel();
-- colunas de referência ficam (aditivas e nulas); grants anteriores: anon select, authenticated all (ledger_entries) — restaurar só se necessário.

-- Reverte a 0238 (não toca em nenhum lançamento e NÃO apaga as divergências registradas: arquiva).
-- ledger_divergencias: ARQUIVADA (renomeada), nunca apagada. A reaplicação da migration devolve o nome original.
alter table if exists public.ledger_divergencias rename to ledger_divergencias_arquivo_0238;
revoke all on public.ledger_divergencias_arquivo_0238 from public, anon, authenticated;
drop index if exists public.ledger_mov_unico; drop index if exists public.pledger_mov_unico;
alter table public.ledger_entries drop constraint if exists ledger_mode_ck; alter table public.ledger_entries drop constraint if exists ledger_stripe_ck;
alter table public.platform_ledger_entries drop constraint if exists pledger_mode_ck; alter table public.platform_ledger_entries drop constraint if exists pledger_stripe_ck;
drop trigger if exists trg_ledger_imutavel_linha on public.ledger_entries;
drop trigger if exists trg_ledger_imutavel_truncate on public.ledger_entries;
drop trigger if exists trg_platform_ledger_imutavel_truncate on public.platform_ledger_entries;
drop function if exists public.ledger_imutavel();
-- colunas de referência ficam (aditivas, com o modo 'desconhecido' no histórico; nenhuma linha é tocada).
-- Permissões: devolve as de ANTES da 0238 (o schema volta idêntico ao anterior; a imutabilidade só existe com a 0238 aplicada).
grant select on public.ledger_entries to anon;
grant insert, update, delete on public.ledger_entries to authenticated;

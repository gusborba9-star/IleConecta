-- Reverte a 0242. NÃO apaga dados: os lançamentos do livro (imutáveis) ficam; o ciclo das contestações é ARQUIVADO (renomeado);
-- a rotina diária é desativada (a linha em cron_edge_calls fica, para não apagar em cascata o histórico de execuções dela).
do $$ begin
  -- a 0257 lê payment_disputes nas centrais e no extrato: sem desfazê-la antes, essas telas parariam de abrir
  if to_regprocedure('public.payment_dispute_notify()') is not null then raise exception '0242: reverta a 0257 primeiro'; end if;
end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from cron.job where jobname = 'payments-reconcile') then
    perform cron.unschedule('payments-reconcile');
  end if;
end $$;
update public.cron_edge_calls set enabled = false where job = 'payments-reconcile';
drop function if exists public.ledger_record_refunds(uuid, text, jsonb, jsonb);
drop function if exists public.ledger_refund_totals(uuid, text);
drop function if exists public.payment_dispute_upsert(text, text, text, uuid, text, text, text, bigint, text, timestamptz, timestamptz, jsonb);
drop function if exists public.ledger_record_dispute_movement(uuid, text, text, text, text, bigint);
drop function if exists public.payments_reconcile_accounts(text, timestamptz, int);
drop function if exists public.payments_reconcile_accounts(text, int);
drop function if exists public.payments_reconcile_claim(text, int, numeric);
drop function if exists public.payments_reconcile_advance(text, text, int, jsonb, boolean, boolean);
-- a 0252 (pagamento atrasado) também usa esta função: se ela está ativa, a função fica (ver 0255)
do $$ begin if to_regprocedure('public.ledger_open_late_payment(uuid)') is null then drop function if exists public.ledger_house_of_payment(uuid); end if; end $$;
alter table if exists public.payment_disputes rename to payment_disputes_arquivo_0242;
revoke all on public.payment_disputes_arquivo_0242 from public, anon, authenticated;
alter table if exists public.payment_reconcile_state rename to payment_reconcile_state_arquivo_0242;
revoke all on public.payment_reconcile_state_arquivo_0242 from public, anon, authenticated;

-- Reversão da 0234: devolve as 8 rotinas à definição EXATA do hospedado em 19/12/2026 (exportada de cron.job, somente leitura) e remove os objetos novos.
-- Os segredos continuam no cofre; os comandos só os referenciam por nome. Seguro repetir.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('refund-sweep', '*/10 * * * *', $rb$select net.http_post(url := 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/payments', headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')), body := '{}'::jsonb)$rb$);
    perform cron.schedule('recovery-queue', '*/5 * * * *', $rb$select net.http_post(url := 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/account-recovery', headers := jsonb_build_object('Content-Type', 'application/json', 'x-recovery-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'recovery_cron_secret'), '')), body := '{"action":"process_queue"}'::jsonb)$rb$);
    perform cron.schedule('video-sweep', '*/5 * * * *', $rb$select net.http_post(url := 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/video', headers := jsonb_build_object('Content-Type', 'application/json', 'x-video-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'video_cron_secret'), '')), body := '{"action":"sweep"}'::jsonb)$rb$);
    perform cron.schedule('run-account-deletions', '20 * * * *', $rb$select net.http_post(
                  url := 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/support-admin',
                        headers := jsonb_build_object('Content-Type', 'application/json',
                                'x-push-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'push_webhook_secret'), '')),
                                      body := '{"action":"run_deletions"}'::jsonb)$rb$);
    perform cron.schedule('purge-expired-files', '45 3 * * *', $rb$select net.http_post(
    url := 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/purge-files',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-push-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'push_webhook_secret'), '')),
    body := '{}'::jsonb)$rb$);
    perform cron.schedule('platform-billing-sweep', '35 9 * * *', $rb$select net.http_post(url := 'https://filsjhnfrpnqukedlkhf.supabase.co/functions/v1/platform-billing', headers := jsonb_build_object('Content-Type', 'application/json', 'x-platform-billing-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'platform_billing_cron_secret'), '')), body := '{}'::jsonb)$rb$);
    perform cron.schedule('promotions-tick', '*/15 * * * *', $rb$select public.promotions_tick()$rb$);
    perform cron.schedule('health-check', '*/10 * * * *', $rb$select public.health_check()$rb$);
  end if;
end $$;
drop function if exists public.admin_cron_edge_status();
drop function if exists public.cron_call_edge(text);
drop function if exists public.cron_edge_reconcile();
drop table if exists public.cron_edge_anomalies;
drop table if exists public.cron_edge_state;
drop table if exists public.cron_edge_calls;

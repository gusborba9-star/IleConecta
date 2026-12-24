-- P2 — LINHA DE BASE e CONFERÊNCIA (SOMENTE LEITURA). Rodar no SQL Editor / execute_sql ANTES do P2 e de novo DEPOIS de criar o segredo edge_base_url.
-- Cada linha: verificação, ok, detalhe. Antes do P2 todas as linhas devem vir ok = true; o detalhe do segredo mostra 'ausente' (esperado antes) ou 'válido' (esperado depois).
-- Nunca imprime valores de segredo: só nomes, contagens e se o formato confere.
select 'banco no estado 0230: 77 migrations registradas, a última é a 0230 (nada de 0231–0242 aplicado)' as verificacao,
       coalesce((select count(*) = 77 and bool_or(name like '0230\_%') filter (where version = (select max(version) from supabase_migrations.schema_migrations)) from supabase_migrations.schema_migrations), false) as ok,
       (select count(*)::text || ' / última: ' || (select name from supabase_migrations.schema_migrations order by version desc limit 1) from supabase_migrations.schema_migrations) as detalhe
union all select 'objetos das migrations pendentes ainda ausentes (0234 cron_edge_calls, 0238 ledger_divergencias, 0240 mfa_enforcement, 0241 cron_edge_runs, 0242 payment_disputes)',
       to_regclass('public.cron_edge_calls') is null and to_regclass('public.ledger_divergencias') is null and to_regclass('public.mfa_enforcement') is null
       and to_regclass('public.cron_edge_runs') is null and to_regclass('public.payment_disputes') is null, null
union all select 'health_cron() ainda é a definição antiga (nem 0233 nem 0241 aplicadas)', position('cron_edge_runs' in pg_get_functiondef('public.health_cron()'::regprocedure)) = 0
       and position('interval ''24 hours'' group by d.jobid' in pg_get_functiondef('public.health_cron()'::regprocedure)) = 0, null
union all select 'segredo edge_base_url: ausente (antes do P2) ou único e com o formato do projeto (depois do P2)',
       (select count(*) = 0 or (count(*) = 1 and bool_and(decrypted_secret ~ '^https://[a-z0-9]{10,40}\.supabase\.co$')) from vault.decrypted_secrets where name = 'edge_base_url'),
       (select case when count(*) = 0 then 'ausente' when count(*) = 1 and bool_and(decrypted_secret ~ '^https://[a-z0-9]{10,40}\.supabase\.co$') then 'válido' else 'INVÁLIDO ou duplicado' end from vault.decrypted_secrets where name = 'edge_base_url')
union all select 'segredos do cofre usados pelas rotinas, presentes (cron_secret, platform_billing_cron_secret, recovery_cron_secret, video_cron_secret, push_webhook_secret)',
       (select count(distinct name) = 5 from vault.decrypted_secrets where name in ('cron_secret','platform_billing_cron_secret','recovery_cron_secret','video_cron_secret','push_webhook_secret')),
       (select string_agg(n, ', ') from (select unnest(array['cron_secret','platform_billing_cron_secret','recovery_cron_secret','video_cron_secret','push_webhook_secret']) n except select name from vault.decrypted_secrets) f)
union all select 'rotinas ativas do pg_cron = 38 (linha de base)', (select count(*) = 38 from cron.job where active), (select count(*)::text from cron.job where active)
union all select 'livros-razão: 57 e 49 linhas (linha de base)', (select count(*) = 57 from public.ledger_entries) and (select count(*) = 49 from public.platform_ledger_entries),
       (select count(*)::text from public.ledger_entries) || ' / ' || (select count(*)::text from public.platform_ledger_entries)
union all select 'eventos Stripe sem processar = 0', (select count(*) = 0 from public.stripe_events where processed_at is null), (select count(*)::text from public.stripe_events where processed_at is null)
union all select 'extensões necessárias presentes (pg_cron, pg_net, supabase_vault)', (select count(*) = 3 from pg_extension where extname in ('pg_cron','pg_net','supabase_vault')), (select string_agg(extname, ', ' order by extname) from pg_extension where extname in ('pg_cron','pg_net','supabase_vault'))
order by 1;

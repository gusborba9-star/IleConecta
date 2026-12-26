-- P8 — PRÉ-CHECK (SOMENTE LEITURA). Rodar no SQL Editor / execute_sql ANTES da janela única (0241 → 0242 → payments).
-- Cada linha: verificação, ok (true/false), detalhe. A janela só começa se TODAS as linhas tiverem ok = true.
select 'migrations 0234 (rotinas robustas)' as verificacao, to_regclass('public.cron_edge_calls') is not null as ok, null::text as detalhe
union all select 'migrations 0238 (livros imutáveis, divergências)', to_regclass('public.ledger_divergencias') is not null, null
union all select 'migrations 0239 (lançamento externo)', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'platform_ledger_record_external'), null
union all select 'migrations 0240 (MFA/AAL2)', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'mfa_enforced'), null
union all select 'MFA exigido continua DESLIGADO (ligar é a etapa P10, separada)', coalesce((select not enforced from public.mfa_enforcement), false), (select enforced::text from public.mfa_enforcement)
union all select 'segredo edge_base_url presente e com o formato do projeto', coalesce((select count(*) = 1 and bool_and(decrypted_secret ~ '^https://[a-z0-9]{10,40}\.supabase\.co$') from vault.decrypted_secrets where name = 'edge_base_url'), false), null
union all select 'segredo cron_secret presente', exists (select 1 from vault.decrypted_secrets where name = 'cron_secret'), null
union all select '0241 ainda NÃO aplicada (cron_call_edge sem edge_base_url) — se já aplicada, a janela começa no passo seguinte', position('edge_base_url' in pg_get_functiondef('public.cron_call_edge(text)'::regprocedure)) = 0, null
union all select '0242 ainda NÃO aplicada', to_regclass('public.payment_disputes') is null, null
union all select 'eventos Stripe sem processar = 0 (linha de base)', (select count(*) from public.stripe_events where processed_at is null) = 0, (select count(*)::text from public.stripe_events where processed_at is null)
union all select 'rotinas ativas do pg_cron (esperado antes do P8: 40, isto é, 38 mais 2 da 0247)', true, (select count(*)::text from cron.job where active)
union all select 'livros-razão: contagem (linha de base: 57 e 49)', true, (select count(*)::text from public.ledger_entries) || ' / ' || (select count(*)::text from public.platform_ledger_entries)
order by 1;

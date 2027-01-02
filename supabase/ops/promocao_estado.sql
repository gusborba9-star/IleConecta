-- ESTADO DA PROMOÇÃO (SOMENTE LEITURA). Uma consulta para todos os pontos de parada, de antes do P4 até depois do P8: diz em que etapa o banco está e reprova o que não pode acontecer.
-- Rodar antes e depois de CADA migration. No meio de uma etapa, a linha "etapa" vem false de propósito: só siga para a próxima etapa com tudo true.
-- Nunca imprime segredo nem dado de pessoa. Ordem canônica: PLANO_PROMOCAO_UNICO_0231_0237.md §6. A 0233 nunca é aplicada.
with n as (select proname, md5(regexp_replace(prosrc, '\s+', '', 'g')) h from pg_proc where pronamespace = 'public'::regnamespace),
f(nome) as (select proname from pg_proc where pronamespace = 'public'::regnamespace),
m(ordem, num, etapa, aplicada) as (values
  (1, '0231', 'P4', coalesce((select h = '426caf5dd9ee942b0d391f2ccf426bb1' from n where proname = 'house_is_hidden'), false)),
  (2, '0232', 'P4', coalesce((select h = 'd90b7957d09df83df0f7607774e6abc3' from n where proname = 'referral_on_first_login'), false)),
  (3, '0238', 'P5', to_regclass('public.ledger_divergencias') is not null),
  (4, '0239', 'P5', exists (select 1 from f where nome = 'platform_ledger_record_external')),
  (5, '0240', 'P5', to_regclass('public.mfa_enforcement') is not null),
  (6, '0234', 'P6', to_regclass('public.cron_edge_calls') is not null),
  (7, '0235', 'P6', exists (select 1 from f where nome = 'platform_auto_attempt_resumed')),
  (8, '0243', 'P6', exists (select 1 from f where nome = 'platform_ledger_record_refund_fee')),
  (9, '0244', 'P6', has_table_privilege('anon', 'public.live_pings', 'SELECT')),
  (10, '0245', 'P6', to_regclass('public.content_reports') is not null),
  (11, '0246', 'P6', exists (select 1 from f where nome = 'my_house_statement')),
  (12, '0247', 'P6', to_regclass('public.house_tasks') is not null),
  (13, '0248', 'P6', coalesce((select position('conteudo_da_casa' in pg_get_functiondef(p.oid)) > 0 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'export_my_data'), false)),
  (14, '0249', 'P6', exists (select 1 from f where nome = 'tax_id_keep_until')),
  (15, '0250', 'P6', coalesce((select l.lanname = 'plpgsql' from pg_proc p join pg_namespace s on s.oid = p.pronamespace join pg_language l on l.oid = p.prolang where s.nspname = 'public' and p.proname = 'house_visible_to_me'), false)),
  (16, '0251', 'P6', exists(select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'ai_budget_open')),
  (17, '0252', 'P6', exists (select 1 from f where nome = 'ledger_open_late_payment')),
  (18, '0253', 'P6', exists (select 1 from f where nome = 'schedule_reminders')),
  (19, '0254', 'P6', exists (select 1 from f where nome = 'admin_ai_usage')),
  (20, '0255', 'P6', exists (select 1 from f where nome = 'ledger_house_of_payment')),
  (21, '0241', 'P8', to_regclass('public.cron_edge_runs') is not null),
  (22, '0242', 'P8', to_regclass('public.payment_disputes') is not null),
  (23, '0256', 'P8', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'notify_push' and prosrc ~ 'timeout_milliseconds')),
  (24, '0257', 'P8', exists (select 1 from f where nome = 'payment_dispute_notify')),
  (25, '0258', 'P8', exists (select 1 from f where nome = 'admin_mfa_recovery_list')),
  (26, '0259', 'P8', exists (select 1 from f where nome = 'mfa_required_for')),
  (27, '0260', 'P8', position('somando o tempo de cada pessoa' in public.plan_matrix_default()::text) > 0),
  (28, '0261', 'P8', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'open_conversation' and prosrc ~ 'pg_advisory_xact_lock')),
  (29, '0262', 'P8', exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'video_ack' and prosrc ~ 'espera'))),
k as (select count(*) filter (where aplicada) q, coalesce(max(ordem) filter (where aplicada), 0) u from m),
e as (select coalesce(string_agg(etapa, ', ' order by o) filter (where todas), 'nenhuma (0230)') feitas, coalesce(string_agg(etapa, ', ' order by o) filter (where alguma and not todas), '') meio
      from (select etapa, min(ordem) o, bool_and(aplicada) todas, bool_or(aplicada) alguma from m group by etapa) x),
-- contagem em tabela que pode ainda não existir: só executa quando existe
t(nome, q) as (select v.nome, case when to_regclass('public.' || v.tab) is null then null else (xpath('/row/c/text()', query_to_xml(v.sql, false, true, '')))[1]::text::int end from (values
  ('mfa_ligada', 'mfa_enforcement', 'select count(*) c from public.mfa_enforcement where enforced'),
  ('divergencias', 'ledger_divergencias', 'select count(*) c from public.ledger_divergencias'),
  ('anomalias', 'cron_edge_anomalies', 'select count(*) c from public.cron_edge_anomalies where at > now() - interval ''24 hours'''),
  ('rotinas_rastreadas', 'cron_edge_calls', 'select count(*) c from public.cron_edge_calls where enabled')) v(nome, tab, sql))
select 'ordem: só o começo da sequência canônica está aplicado, sem buraco' verificacao, k.q = k.u ok, (select coalesce(string_agg(num, ', ' order by ordem), 'nenhuma') from m where aplicada) detalhe from k
union all select 'etapa: nenhuma pela metade', e.meio = '', 'concluídas: ' || e.feitas || case when e.meio <> '' then '; PELA METADE: ' || e.meio else '' end from e
union all select '0233 (proibida) não foi aplicada: health_cron é a original ou, a partir da 0241, a dela', coalesce((select h = case when (select aplicada from m where num = '0241') then '373a010896c2ae696d7a659e4222272d' else 'aac113ed6f2d7545f34b044098be2cb8' end from n where proname = 'health_cron'), false), null
union all select 'histórico: cada migration aplicada está registrada uma vez, e nenhuma a mais', (select count(*) from supabase_migrations.schema_migrations where name ~ '^02(3[1-9]|[4-9][0-9])_') = k.q and not exists (select 1 from supabase_migrations.schema_migrations where name like '0233%'), (select coalesce(string_agg(left(name, 4), ', ' order by version), 'nenhuma') from supabase_migrations.schema_migrations where name ~ '^02(3[1-9]|[4-9][0-9])_') from k
union all select 'livro das casas: as 57 linhas históricas continuam idênticas', count(*) = 57 and md5(string_agg(id::text || '|' || coalesce(payment_id::text, '') || '|' || coalesce(house_id::text, '') || '|' || entry_type || '|' || amount_cents || '|' || coalesce(note, '') || '|' || extract(epoch from created_at), ';' order by id)) = '4a33eb70d7ea696e788373959dd6ba28', count(*)::text from public.ledger_entries where created_at < '2026-12-26'
union all select 'livro da plataforma: as 49 linhas históricas continuam idênticas', count(*) = 49 and md5(string_agg(id::text || '|' || coalesce(charge_id::text, '') || '|' || coalesce(house_id::text, '') || '|' || entry_type || '|' || amount_cents || '|' || extract(epoch from created_at), ';' order by id)) = '670550a7b10d11c35d15b66c01325c8e', count(*)::text from public.platform_ledger_entries where created_at < '2026-12-26'
union all select 'livros travados contra alteração (a partir da 0238)', not (select aplicada from m where num = '0238') or ((select count(*) = 4 from pg_trigger where tgrelid in ('public.ledger_entries'::regclass, 'public.platform_ledger_entries'::regclass) and not tgisinternal and tgenabled <> 'D' and tgname ~ 'imutavel|immutable|guard|append') and not has_table_privilege('service_role', 'public.ledger_entries', 'UPDATE, DELETE, TRUNCATE') and not has_table_privilege('service_role', 'public.platform_ledger_entries', 'UPDATE, DELETE, TRUNCATE')), (select string_agg(tgname, ', ' order by tgname) from pg_trigger where tgrelid in ('public.ledger_entries'::regclass, 'public.platform_ledger_entries'::regclass) and not tgisinternal)
union all select 'nenhuma divergência financeira registrada', coalesce((select q from t where nome = 'divergencias'), 0) = 0, (select coalesce(q::text, 'ainda não existe') from t where nome = 'divergencias')
union all select 'exigência de segundo fator continua desligada (liga só no P10)', coalesce((select q from t where nome = 'mfa_ligada'), 0) = 0, (select case when q is null then 'ainda não existe' when q = 0 then 'desligada' else 'LIGADA' end from t where nome = 'mfa_ligada')
union all select 'rotinas do pg_cron: 38 ativas, mais 2 depois da 0247 e mais 1 depois da 0242; nenhuma desligada', (select count(*) from cron.job where active) = 38 + 2 * (select aplicada::int from m where num = '0247') + (select aplicada::int from m where num = '0242') and not exists (select 1 from cron.job where not active), (select count(*)::text from cron.job where active)
union all select 'rotinas de função rastreadas: 6 a partir da 0234, 7 a partir da 0242; nenhuma anomalia em 24 h', coalesce((select q from t where nome = 'rotinas_rastreadas'), 6) = 6 + (select aplicada::int from m where num = '0242') and coalesce((select q from t where nome = 'anomalias'), 0) = 0, (select coalesce(q::text, 'ainda não existe') from t where nome = 'rotinas_rastreadas') || ' rastreadas; anomalias: ' || (select coalesce(q::text, '-') from t where nome = 'anomalias')
union all select 'segredo edge_base_url: único e com o formato do projeto (obrigatório a partir da 0241)', (select case when count(*) = 0 then not (select aplicada from m where num = '0241') else count(*) = 1 and bool_and(decrypted_secret ~ '^https://[a-z0-9]{10,40}\.supabase\.co$') end from vault.decrypted_secrets where name = 'edge_base_url'), (select case count(*) when 0 then 'ausente' when 1 then 'presente' else 'DUPLICADO' end from vault.decrypted_secrets where name = 'edge_base_url')
union all select 'eventos Stripe sem processar = 0', count(*) = 0, count(*)::text from public.stripe_events where processed_at is null
union all select 'toda tabela pública tem RLS e o visitante não escreve em nenhuma', not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (not relrowsecurity or has_table_privilege('anon', oid, 'INSERT, UPDATE, DELETE, TRUNCATE'))), (select coalesce(string_agg(relname, ', '), null) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and (not relrowsecurity or has_table_privilege('anon', oid, 'INSERT, UPDATE, DELETE, TRUNCATE')))
union all select 'informação: chamadas de rotina com tempo esgotado nas últimas 6 h (some depois do P6)', true, count(*) filter (where timed_out)::text || ' de ' || count(*)::text from net._http_response
order by 1;

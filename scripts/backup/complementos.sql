-- O que o pg_dump dos schemas public/auth/storage NÃO devolve num projeto Supabase novo. Somente leitura: cada linha do resultado é um comando SQL (ou comentário).
-- Usado por backup_horario.mjs (vai cifrado junto do dump) e aplicado por restaurar_projeto.mjs DEPOIS de restaurar o schema public.
-- Nunca lê valores de segredos: só os nomes, em comentário.
select linha from (
  select 10 o, extname::text k, format('create extension if not exists %I with schema %I;', e.extname, n.nspname) linha
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname not in ('plpgsql','pg_cron','supabase_vault','pg_stat_statements','pg_graphql','pgjwt','pgsodium')
  union all select 11, extname::text, format('create extension if not exists %I;', extname) from pg_extension where extname = 'pg_cron'
  -- gatilhos do projeto em auth/storage (os da própria plataforma chamam funções de auth/storage e já existem no destino)
  union all select 20, c.relname || t.tgname, format('drop trigger if exists %I on %I.%I; %s;', t.tgname, n.nspname, c.relname, pg_get_triggerdef(t.oid))
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
   where not t.tgisinternal and n.nspname in ('auth','storage') and pn.nspname = 'public'
  union all select 30, tablename || policyname, format('drop policy if exists %I on storage.%I; create policy %I on storage.%I as %s for %s to %s%s%s;', policyname, tablename, policyname, tablename, permissive, cmd,
      (select string_agg(quote_ident(r), ', ') from unnest(roles) r), case when qual is not null then ' using (' || qual || ')' else '' end, case when with_check is not null then ' with check (' || with_check || ')' else '' end)
    from pg_policies where schemaname = 'storage'
  union all select 40, schemaname || tablename, format('do $x$ begin alter publication supabase_realtime add table %I.%I; exception when duplicate_object then null; end $x$;', schemaname, tablename)
    from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public'
  -- privilégios PADRÃO do schema public (0070 e 0221 os endureceram): sem isto, tabela criada depois da restauração nasceria aberta a visitantes
  union all select 45, tipo || papel, format('alter default privileges for role postgres in schema public revoke all on %s from %I;', tipo, papel)
      || coalesce((select format(' alter default privileges for role postgres in schema public grant %s on %s to %I;', string_agg(a.privilege_type, ', ' order by a.privilege_type), tipo, papel)
                     from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
                    where n.nspname = 'public' and pg_get_userbyid(d.defaclrole) = 'postgres' and d.defaclobjtype::text = letra and pg_get_userbyid(a.grantee) = papel having count(*) > 0), '')
    from (values ('tables','r'), ('sequences','S'), ('functions','f')) t(tipo, letra), (values ('anon'), ('authenticated'), ('service_role')) p(papel)
  -- rotinas voltam DESLIGADAS: num ensaio elas chamariam o endereço de produção; ligar é decisão de quem restaura
  union all select 50, jobname, format('select cron.alter_job(cron.schedule(%L, %L, %L), active := false);', jobname, schedule, command) from cron.job where active and jobname is not null and jobname not like 'backup-janela-%'
  union all select 60, version, format('insert into supabase_migrations.schema_migrations(version, name) values (%L, %L) on conflict do nothing;', version, name) from supabase_migrations.schema_migrations
  union all select 90, name, '-- recriar no cofre (Vault), valor NÃO incluído: ' || regexp_replace(name, '[^A-Za-z0-9_ -]', '', 'g') from vault.secrets where name is not null
) x order by o, k;

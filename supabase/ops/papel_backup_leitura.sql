-- Papel dedicado do backup: lê o que a cópia precisa; não escreve em dado nenhum do projeto e não administra. NÃO é migration: rodar à mão, inteiro, só com autorização.
-- Nasce DESLIGADO (nologin) e sem senha: criar o papel não abre acesso nenhum. Quem liga é o comando impresso por scripts/backup/senha_papel_backup.mjs, na hora do uso.
-- É uma transação: se qualquer conferência falhar, nada é criado.
-- Por que pg_read_all_data e não uma lista de GRANTs: o schema auth é da plataforma e o postgres não pode conceder USAGE nele; só o papel predefinido alcança.
-- Por que BYPASSRLS: sem ele pg_dump falha nas tabelas com RLS e cron.job só mostra as rotinas do próprio papel.
-- A SENHA NÃO ENTRA AQUI: o projeto registra DDL no log (log_statement = ddl).
begin;
create role backup_leitura with nologin bypassrls nosuperuser nocreatedb nocreaterole noreplication inherit connection limit 4;
grant pg_read_all_data to backup_leitura;
alter role backup_leitura set default_transaction_read_only = on;   -- segunda barreira (o próprio papel pode desligá-la); a primeira é não ter privilégio de escrita
alter role backup_leitura set search_path = '';
do $conf$
declare r pg_roles; x text;
begin
  select * into r from pg_roles where rolname = 'backup_leitura';
  if r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication or r.rolcanlogin or not r.rolbypassrls then raise exception 'REPROVADO: atributos do papel'; end if;
  select string_agg(roleid::regrole::text, ', ') into x from pg_auth_members where member = r.oid and roleid <> 'pg_read_all_data'::regrole;
  if x is not null then raise exception 'REPROVADO: membro de %', x; end if;
  -- exceções: o que a PLATAFORMA concede a todos os papéis (PUBLIC) em filas e registros internos de pg_net/pg_cron; o postgres não pode revogar
  select string_agg(n.nspname || '.' || c.relname, ', ') into x from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname not like 'pg\_%' and n.nspname <> 'information_schema' and n.nspname || '.' || c.relname not in ('net.http_request_queue', 'net._http_response', 'net.http_request_queue_id_seq', 'cron.job_run_details')
     and case when c.relkind in ('r','p','v','m','f') then has_table_privilege(r.oid, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') or has_any_column_privilege(r.oid, c.oid, 'INSERT, UPDATE, REFERENCES')
              when c.relkind = 'S' then has_sequence_privilege(r.oid, c.oid, 'USAGE, UPDATE') else false end;
  if x is not null then raise exception 'REPROVADO: escrita em %', x; end if;
  select string_agg(nspname, ', ') into x from pg_namespace where nspname not like 'pg\_%' and has_schema_privilege(r.oid, oid, 'CREATE');
  if x is not null or has_database_privilege(r.oid, current_database(), 'CREATE') then raise exception 'REPROVADO: pode criar objetos (%)', x; end if;
  select string_agg(oid::regprocedure::text, ', ') into x from pg_proc where prosecdef and provolatile = 'v' and pronamespace <> 'pg_catalog'::regnamespace and has_function_privilege(r.oid, oid, 'EXECUTE');
  if x is not null then raise exception 'REPROVADO: executa função com privilégio de dono: %', x; end if;
  if exists (select 1 from pg_proc where pronamespace = 'vault'::regnamespace and has_function_privilege(r.oid, oid, 'EXECUTE')) then raise exception 'REPROVADO: abre segredos do cofre'; end if;
  select string_agg(t, ', ') into x from unnest(array['auth.users','auth.identities','auth.mfa_factors','storage.buckets','storage.objects','cron.job','supabase_migrations.schema_migrations','vault.secrets','public.ledger_entries']) t
   where not has_table_privilege(r.oid, t, 'SELECT') or not has_schema_privilege(r.oid, split_part(t, '.', 1), 'USAGE');
  if x is not null then raise exception 'REPROVADO: não lê %', x; end if;
end $conf$;
commit;
select 'APROVADO: papel criado, desligado e sem senha' as resultado from pg_roles where rolname = 'backup_leitura' and not rolcanlogin;

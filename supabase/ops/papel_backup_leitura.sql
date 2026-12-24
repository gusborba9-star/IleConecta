-- Papel dedicado do backup: lê tudo o que a cópia precisa, não escreve, não apaga, não administra. NÃO é migration: rodar à mão, inteiro, só com autorização (cria um papel no banco).
-- Por que pg_read_all_data e não uma lista de GRANTs: o schema auth é da plataforma e o postgres não pode conceder USAGE nele nem SELECT em 12 das relações; só o papel predefinido alcança.
-- Por que BYPASSRLS: pg_dump recusa (row_security = off) tabela com RLS que o papel não possa ler por inteiro, e cron.job só mostra as rotinas do próprio papel.
-- A SENHA NÃO ENTRA AQUI: o projeto registra DDL no log (log_statement = ddl). Gere o verificador com `node scripts/backup/senha_papel_backup.mjs` e rode só o ALTER ROLE que ele imprime.
create role backup_leitura with login bypassrls nosuperuser nocreatedb nocreaterole noreplication inherit connection limit 4;
grant pg_read_all_data to backup_leitura;
alter role backup_leitura set default_transaction_read_only = on;   -- segunda barreira; a primeira é não ter privilégio de escrita
alter role backup_leitura set search_path = '';
-- Conferência (uma linha, tudo verdadeiro):
select r.rolbypassrls and not r.rolsuper and not r.rolcreaterole and not r.rolcreatedb and not r.rolreplication as atributos_ok,
  (select array_agg(p.rolname::text) from pg_auth_members m join pg_roles p on p.oid = m.roleid where m.member = r.oid) = array['pg_read_all_data'] as so_leitura,
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','auth','storage','vault','supabase_migrations') and c.relkind in ('r','p','v')
    and has_table_privilege(r.oid, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) as sem_escrita
from pg_roles r where r.rolname = 'backup_leitura';
-- Suspender na hora (credencial suspeita):  alter role backup_leitura nologin;  select pg_terminate_backend(pid) from pg_stat_activity where usename = 'backup_leitura';
-- Remover:  revoke pg_read_all_data from backup_leitura;  drop role backup_leitura;

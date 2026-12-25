-- Suspende o papel do backup NA HORA. Rodar inteiro depois de cada uso manual e em qualquer suspeita. Não apaga dado nenhum e pode ser repetido.
-- antes de tudo, derrubar: uma sessão do papel poderia segurar a própria linha e travar os comandos seguintes
select pg_terminate_backend(pid, 2000) from pg_stat_activity where usename = 'backup_leitura';
alter role backup_leitura with nologin nobypassrls connection limit 0;      -- 1) ninguém mais entra
revoke pg_read_all_data from backup_leitura;                               -- 2) quem já está dentro (ou uma rotina criada pelo papel) deixa de ler no comando seguinte
select pg_terminate_backend(pid) from pg_stat_activity where usename = 'backup_leitura';   -- 3) derruba as sessões abertas, inclusive as do pooler
select not r.rolcanlogin and not r.rolbypassrls and not pg_has_role(r.oid, 'pg_read_all_data', 'MEMBER') and not has_table_privilege(r.oid, 'public.profiles', 'SELECT') as suspenso,
  (select count(*) from cron.job where username = 'backup_leitura') as rotinas_do_papel   -- precisa ser 0; diferente disso = incidente
from pg_roles r where r.rolname = 'backup_leitura';
-- Religar: rodar o comando novo de scripts/backup/senha_papel_backup.mjs (a senha é sempre outra).
-- Remover de vez (depois de suspenso; se a janela estiver instalada, removê-la antes: fim de backup_janela.sql): drop role backup_leitura;

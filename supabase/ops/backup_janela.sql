-- JANELA do papel backup_leitura: o login só existe enquanto uma janela está aberta, e VENCE SOZINHO. NÃO é migration: rodar à mão, inteiro, só com autorização.
-- Este arquivo não liga nada, não cria senha e não agenda nada. Pré-requisito: papel_backup_leitura.sql.
-- Como falha para o lado seguro: abrir() grava VALID UNTIL; passado o prazo o PostgreSQL recusa a senha mesmo que ninguém feche a janela.
begin;
create schema backup_ops;
revoke all on schema backup_ops from public;
create table backup_ops.janelas (
  id bigint generated always as identity primary key,
  origem text not null check (origem in ('manual', 'agendada')),
  aberta_em timestamptz not null default clock_timestamp(),
  vence_em timestamptz not null,
  fechada_em timestamptz,
  sessoes_derrubadas int
);
alter table backup_ops.janelas enable row level security;
create function backup_ops.fechar() returns text language plpgsql set search_path = '' as $f$
declare n int := 0;
begin
  alter role backup_leitura with nologin;
  select count(*) into n from (select pg_catalog.pg_terminate_backend(pid) from pg_catalog.pg_stat_activity where usename = 'backup_leitura') x;
  update backup_ops.janelas set fechada_em = clock_timestamp(), sessoes_derrubadas = n where fechada_em is null;
  delete from backup_ops.janelas where aberta_em < now() - interval '90 days';
  return format('FECHADA: papel sem login, %s sessao(oes) derrubada(s)', n);
end $f$;
create function backup_ops.abrir(p_minutos int default 20, p_origem text default 'manual') returns text language plpgsql set search_path = '' as $f$
declare r pg_catalog.pg_roles; v timestamptz;
begin
  if p_minutos is null or p_minutos not between 5 and 60 then raise exception 'janela de 5 a 60 minutos'; end if;
  select * into r from pg_catalog.pg_roles where rolname = 'backup_leitura';
  if r.oid is null then raise exception 'papel backup_leitura não existe'; end if;
  if not r.rolbypassrls or not pg_catalog.pg_has_role(r.oid, 'pg_read_all_data', 'MEMBER') then raise exception 'papel suspenso: rearmar com senha nova antes de abrir'; end if;
  if r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication
     or exists (select 1 from pg_catalog.pg_auth_members m where m.member = r.oid and m.roleid <> 'pg_read_all_data'::regrole) then raise exception 'papel com privilégio além da leitura: não abre'; end if;
  if exists (select 1 from cron.job where username = 'backup_leitura') then raise exception 'INCIDENTE: há rotina criada pelo papel do backup'; end if;
  perform backup_ops.fechar();
  v := clock_timestamp() + make_interval(mins => p_minutos);
  execute format('alter role backup_leitura with login valid until %L', v);
  insert into backup_ops.janelas (origem, vence_em) values (p_origem, v);
  return format('ABERTA até %s (UTC)', to_char(v at time zone 'utc', 'HH24:MI:SS'));
end $f$;
-- fecha o que venceu; chamada a cada 5 minutos quando o agendamento existir
create function backup_ops.fechar_vencidas() returns text language plpgsql set search_path = '' as $f$
begin
  if exists (select 1 from backup_ops.janelas where fechada_em is null and vence_em <= clock_timestamp())
     or exists (select 1 from pg_catalog.pg_roles where rolname = 'backup_leitura' and rolcanlogin and not exists (select 1 from backup_ops.janelas where fechada_em is null))
  then return backup_ops.fechar(); end if;
  return 'nada a fechar';
end $f$;
revoke all on all functions in schema backup_ops from public;
do $conf$ begin
  if has_function_privilege('backup_leitura', 'backup_ops.abrir(int,text)', 'EXECUTE') or has_function_privilege('anon', 'backup_ops.abrir(int,text)', 'EXECUTE') or has_schema_privilege('anon', 'backup_ops', 'USAGE')
     or has_function_privilege('authenticated', 'backup_ops.fechar()', 'EXECUTE') or has_table_privilege('backup_leitura', 'backup_ops.janelas', 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'REPROVADO: permissão indevida em backup_ops'; end if;
  if (select rolcanlogin from pg_roles where rolname = 'backup_leitura') then raise exception 'REPROVADO: o papel já está com login'; end if;
end $conf$;
commit;
select 'APROVADO: janela instalada, papel continua sem login' as resultado;
-- Remover:  drop schema backup_ops cascade;   (antes, se houver agendamento: backup_janela_agendar.sql, parte final)

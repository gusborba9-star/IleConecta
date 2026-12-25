-- JANELA do papel backup_leitura: o login só existe enquanto uma janela está aberta. NÃO é migration: rodar à mão, inteiro, só com autorização.
-- Este arquivo não liga nada, não cria senha e não agenda nada. Pré-requisito: papel_backup_leitura.sql.
-- Uma janela termina de quatro jeitos, e nenhum depende dos outros:
--   1) a própria cópia a encerra, assim que leu o banco ou se falhou (encerrar: a única função que o papel executa, e ela só REDUZ acesso);
--   2) o proprietário fecha (fechar);
--   3) o prazo vence: o PostgreSQL passa a recusar a senha (VALID UNTIL), mesmo que nada mais funcione;
--   4) a guarda (rotina criada pela PRÓPRIA abertura, na mesma transação: sem guarda não há janela) fecha o que venceu e derruba sessões que sobrarem,
--      inclusive as que o pooler mantém abertas depois que o cliente saiu ou caiu, e a que entrar no instante em que o fechamento ainda não foi confirmado. Ela só se remove quando não há janela, login nem sessão.
begin;
create schema backup_ops;
revoke all on schema backup_ops from public;
create table backup_ops.janelas (
  id bigint generated always as identity primary key,
  origem text not null check (origem in ('manual', 'agendada')),
  aberta_em timestamptz not null default clock_timestamp(),
  vence_em timestamptz not null,
  fechada_em timestamptz,
  motivo text check (motivo in ('copia_ok', 'copia_falhou', 'proprietario', 'venceu')),
  sessoes_derrubadas int not null default 0
);
create unique index janela_unica on backup_ops.janelas ((true)) where fechada_em is null;   -- nunca duas abertas
alter table backup_ops.janelas enable row level security;

-- Desliga por dois meios independentes (nologin e validade no passado) e derruba as sessões; a de quem chama fica para a guarda.
-- Derruba ANTES de alterar: uma sessão do papel pode segurar a própria linha (trocar a senha sem confirmar) e faria o ALTER ROLE esperar para sempre.
create function backup_ops.desligar(p_motivo text) returns int language plpgsql set search_path = '' as $f$
declare n int := 0; k int; feito boolean := false;
begin
  for tentativa in 1..10 loop
    perform pg_catalog.pg_stat_clear_snapshot();
    select count(*) into k from (select pg_catalog.pg_terminate_backend(pid, 1000) from pg_catalog.pg_stat_activity where usename = 'backup_leitura' and pid <> pg_catalog.pg_backend_pid()) x;
    n := n + k;
    exit when feito;                                     -- já desligado: esta passagem pegou quem entrou no intervalo
    begin
      set local lock_timeout = '2s';
      alter role backup_leitura with nologin valid until '2000-01-01';
      feito := true;
    exception when lock_not_available or internal_error then null; end;
  end loop;
  set local lock_timeout = 0;
  if not feito then raise exception 'não foi possível desligar o papel: rodar papel_backup_suspender.sql'; end if;
  update backup_ops.janelas set fechada_em = clock_timestamp(), motivo = p_motivo, sessoes_derrubadas = sessoes_derrubadas + n where fechada_em is null;
  delete from backup_ops.janelas where aberta_em < now() - interval '90 days';
  return n;
end $f$;
-- Trava entre abrir, fechar, encerrar e guarda. É na tabela, e não pg_advisory_lock, porque advisory lock qualquer papel pega: uma sessão invasora travaria a guarda.
create function backup_ops.travar() returns void language plpgsql set search_path = '' as $f$ begin lock table backup_ops.janelas in share row exclusive mode; end $f$;
create function backup_ops.fechar() returns text language plpgsql set search_path = '' as $f$
begin
  perform backup_ops.travar();
  return format('FECHADA: papel sem login, %s sessao(oes) derrubada(s); a guarda confere em ate 20 s', backup_ops.desligar('proprietario'));
end $f$;
create function backup_ops.guarda() returns text language plpgsql set search_path = '' as $f$
declare aberta boolean; vencida boolean; n int;
begin
  perform backup_ops.travar();
  select count(*) > 0, coalesce(bool_or(vence_em <= clock_timestamp()), false) into aberta, vencida from backup_ops.janelas where fechada_em is null;
  if aberta and not vencida then return 'janela em uso'; end if;
  if vencida or exists (select 1 from pg_catalog.pg_roles where rolname = 'backup_leitura' and rolcanlogin) or exists (select 1 from pg_catalog.pg_stat_activity where usename = 'backup_leitura') then
    n := backup_ops.desligar('venceu'); return format('FECHADA: %s sessao(oes) derrubada(s)', n);          -- volta a conferir na próxima passagem
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'backup-janela-guarda';
  return 'nada a fechar';
end $f$;
create function backup_ops.abrir(p_minutos int default 20, p_origem text default 'manual') returns text language plpgsql set search_path = '' as $f$
declare r pg_catalog.pg_roles; v timestamptz;
begin
  if p_minutos is null or p_minutos not between 5 and 60 then raise exception 'janela de 5 a 60 minutos'; end if;
  perform backup_ops.travar();
  -- a segunda abertura não estende o prazo nem derruba a cópia em andamento
  select vence_em into v from backup_ops.janelas where fechada_em is null and vence_em > clock_timestamp();
  if found then raise exception 'já existe janela aberta até % (UTC): use backup_ops.fechar() antes', to_char(v at time zone 'utc', 'HH24:MI:SS'); end if;
  select * into r from pg_catalog.pg_roles where rolname = 'backup_leitura';
  if r.oid is null then raise exception 'papel backup_leitura não existe'; end if;
  if not r.rolbypassrls or not pg_catalog.pg_has_role(r.oid, 'pg_read_all_data', 'MEMBER') then raise exception 'papel suspenso: rearmar com senha nova antes de abrir'; end if;
  if r.rolsuper or r.rolcreaterole or r.rolcreatedb or r.rolreplication
     or exists (select 1 from pg_catalog.pg_auth_members m where m.member = r.oid and m.roleid <> 'pg_read_all_data'::regrole) then raise exception 'papel com privilégio além da leitura: não abre'; end if;
  if exists (select 1 from cron.job where username = 'backup_leitura') then raise exception 'INCIDENTE: há rotina criada pelo papel do backup'; end if;
  perform backup_ops.desligar('venceu');
  perform cron.schedule('backup-janela-guarda', '20 seconds', 'select backup_ops.guarda()');
  v := clock_timestamp() + make_interval(mins => p_minutos);
  execute format('alter role backup_leitura with login valid until %L', v);
  insert into backup_ops.janelas (origem, vence_em) values (p_origem, v);
  return format('ABERTA até %s (UTC)', to_char(v at time zone 'utc', 'HH24:MI:SS'));
end $f$;
-- repescagem da hora: abre de novo só se a janela desta hora terminou sem cópia do banco
create function backup_ops.repescar() returns text language plpgsql set search_path = '' as $f$
begin
  if exists (select 1 from backup_ops.janelas where aberta_em >= date_trunc('hour', clock_timestamp()) and (motivo = 'copia_ok' or (fechada_em is null and vence_em > clock_timestamp()))) then return 'sem repescagem'; end if;
  return backup_ops.abrir(10, 'agendada');
end $f$;
-- chamada pela cópia, com a credencial do próprio papel. SECURITY DEFINER porque o papel não pode alterar a si mesmo; não recebe nada além de sim/não e só fecha.
create function backup_ops.encerrar(p_ok boolean) returns text language plpgsql security definer set search_path = '' as $f$
begin
  perform backup_ops.travar();
  perform backup_ops.desligar(case when p_ok then 'copia_ok' else 'copia_falhou' end);
  return 'ENCERRADA';
end $f$;
revoke all on all functions in schema backup_ops from public;
grant execute on function backup_ops.encerrar(boolean) to backup_leitura;
alter role backup_leitura set idle_session_timeout = '2min';
alter role backup_leitura set tcp_keepalives_idle = '30';
alter role backup_leitura set tcp_keepalives_interval = '10';
alter role backup_leitura set tcp_keepalives_count = '3';
do $conf$ declare x text; begin
  select string_agg(p.oid::regprocedure::text || ' por ' || g.rolname, ', ') into x from pg_proc p, pg_roles g where p.pronamespace = 'backup_ops'::regnamespace and g.rolname in ('backup_leitura', 'anon', 'authenticated', 'service_role')
     and has_function_privilege(g.oid, p.oid, 'EXECUTE') and not (g.rolname = 'backup_leitura' and p.proname = 'encerrar');
  if x is not null or has_schema_privilege('anon', 'backup_ops', 'USAGE') or has_table_privilege('backup_leitura', 'backup_ops.janelas', 'INSERT, UPDATE, DELETE, TRUNCATE') then raise exception 'REPROVADO: permissão indevida em backup_ops (%)', x; end if;
  if (select rolcanlogin from pg_roles where rolname = 'backup_leitura') then raise exception 'REPROVADO: o papel já está com login'; end if;
end $conf$;
commit;
select 'APROVADO: janela instalada, papel continua sem login' as resultado;
-- Remover (antes de remover o papel):  select backup_ops.fechar(); select cron.unschedule(jobid) from cron.job where jobname like 'backup-janela-%'; drop schema backup_ops cascade;

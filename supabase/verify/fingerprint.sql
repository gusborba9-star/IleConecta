-- Impressão digital do schema public (somente leitura). Mesmo SQL no Postgres local (migrations do repositório) e no Supabase hospedado.
-- Comentários `--` e espaços/indentação são normalizados (o hospedado preserva a indentação original colada no editor). Cada linha = um objeto + md5 do estado efetivo. Comparar por objeto, nunca por contagem de migrations.
select kind, name, md5(regexp_replace(regexp_replace(def,'--[^\n]*','','g'),'\s+',' ','g')) as h from (
  select 'tabela' kind, c.relname::text name,
    (select string_agg(a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''),',' order by a.attnum)
       from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped)
    ||'|rls='||c.relrowsecurity||'|force='||c.relforcerowsecurity def
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')
  union all
  select 'funcao', p.oid::regprocedure::text, pg_get_functiondef(p.oid)
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
  union all
  select 'permissao_funcao', p.oid::regprocedure::text, coalesce((select string_agg(x,',' order by x) from unnest(p.proacl::text[]) x where x !~ '^(postgres|supabase_admin)='),'')
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
  union all
  select 'politica', schemaname||'.'||tablename||'.'||policyname, cmd||'|'||permissive||'|'||roles::text||'|'||coalesce(qual,'')||'|'||coalesce(with_check,'') from pg_policies where schemaname='public'
  union all
  select 'gatilho', c.relname||'.'||t.tgname, pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal
  union all
  select 'indice', schemaname||'.'||indexname, indexdef from pg_indexes where schemaname='public'
  union all
  select 'restricao', c.relname||'.'||k.conname, pg_get_constraintdef(k.oid) from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public'
  union all
  select 'visao', c.relname::text, pg_get_viewdef(c.oid) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m')
  union all
  select 'permissao_tabela', table_name||'.'||grantee||'.'||privilege_type, '' from information_schema.role_table_grants where table_schema='public' and grantee in ('anon','authenticated')
) x order by 1,2;

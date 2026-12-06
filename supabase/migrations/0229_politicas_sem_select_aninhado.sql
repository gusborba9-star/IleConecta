-- 0229: corrige a 0228. A conferência de "já está dentro de um select" não distinguia maiúsculas, e 28 políticas ficaram com
-- ( SELECT ( SELECT auth.uid() ) ). Funciona igual, mas fica a forma simples (SELECT auth.uid()).
-- A 0228 passou a usar conferência sem distinção de maiúsculas, então um banco novo não repete o problema.
do $$
declare p record; q text; w text; sql text;
  pat constant text := '\(\s*SELECT\s*\(\s*SELECT\s+auth\.(uid|role|jwt)\(\)\s+AS\s+\w+\s*\)\s+AS\s+\w+\s*\)';
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check from pg_policies
     where schemaname = 'public' and (qual ~* pat or with_check ~* pat)
  loop
    q := case when p.qual is null then null else regexp_replace(p.qual, pat, '(select auth.\1())', 'gi') end;
    w := case when p.with_check is null then null else regexp_replace(p.with_check, pat, '(select auth.\1())', 'gi') end;
    sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if q is not null then sql := sql || ' using (' || q || ')'; end if;
    if w is not null then sql := sql || ' with check (' || w || ')'; end if;
    execute sql;
  end loop;
end $$;

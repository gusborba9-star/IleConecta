-- 0244 — O visitante sem conta deixa de receber sinais vazios do tempo real (achado do teste contra o servidor Realtime real, 26/12/2026).
-- Sem permissão de leitura na tabela, o Realtime não descarta o evento: entrega um aviso sem dados ("Error 401"), que revela o ritmo de uso e gasta a cota.
-- Com a permissão, quem decide é a regra de linha (user_id = auth.uid()): para o visitante, nenhuma linha e nenhum aviso. Em notifications já é assim.
do $$ begin
  if not exists (select 1 from pg_class where oid = 'public.live_pings'::regclass and relrowsecurity)
     or exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'live_pings' and (cmd not in ('SELECT', 'ALL') or qual not like '%auth.uid()%')) then
    raise exception '0244 exige a RLS de live_pings como na 0148 (só a própria linha)';
  end if;
end $$;
grant select on public.live_pings to anon;

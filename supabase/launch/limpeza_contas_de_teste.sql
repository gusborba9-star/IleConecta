-- ============================================================================
-- EXCLUSÃO DAS CONTAS DE TESTE — rodar SÓ no dia da abertura, DEPOIS de limpeza_dados_de_teste.sql e com backup novo conferido.
--
-- O que apaga: as contas listadas em v_excluir, uma por uma, com tudo o que é delas (casa, publicações, conversas, pedidos sem pagamento, avisos, assinatura, documentos).
--   Os rituais de uma casa de teste saem com todas as vagas, também as de quem fica. O aceite dos termos de quem fica é preservado.
-- O que NÃO mexe: qualquer conta fora da lista; administradores; registros de acesso (Marco Civil, 6 meses) e auditoria da administração.
-- Fotos e anexos: a rotina diária purge-files apaga os arquivos sem dono depois de 2 dias.
--
-- Como usar:
--   1) Liste as contas:  select p.id, p.account_type, p.display_name, u.email, p.created_at, exists (select 1 from public.admins a where a.user_id = p.id) administrador
--                          from public.profiles p join auth.users u on u.id = p.id order by p.created_at;
--   2) Copie para v_excluir só os ids de teste. Ajuste v_corte para antes da entrada da primeira casa de verdade.
--   3) v_execute := false -> SIMULAÇÃO: faz tudo, confere, e desfaz. Termina com um "erro" de propósito que mostra nomes e contagens.
--   4) Conferiu os nomes? v_execute := true e rode de novo.
--
-- Segurança embutida: uma transação só (qualquer falha desfaz tudo); chaves estrangeiras LIGADAS; aborta se a lista tiver id inexistente ou repetido, administrador,
-- conta criada depois do corte, ou conta com qualquer registro financeiro (pagamento, livro, fatura). No fim, procura os ids excluídos em TODAS as colunas do banco: se sobrar um, desfaz.
-- ============================================================================
do $contas$
declare
  v_excluir uuid[]      := array[]::uuid[];              -- AJUSTAR: ids das contas de teste
  v_corte   timestamptz := '2000-01-01 00:00:00+00';     -- AJUSTAR: contas criadas depois disto nunca são apagadas
  v_execute boolean     := false;                        -- true = apaga de verdade
  v_preservar text[]    := array['access_logs', 'admin_audit'];
  v_casas uuid[]; v_ids uuid[]; v_conversas uuid[]; v_rituais uuid[]; v_nomes text; v_trava record; v_ligadas text[] := '{}'; r record; n bigint; v_total bigint; v_volta int; v_conta jsonb := '{}'; v_erro text; v_sobra text := '';
begin
  if cardinality(v_excluir) = 0 then raise exception 'Lista vazia: preencha v_excluir.'; end if;
  if (select count(distinct x) from unnest(v_excluir) x) <> cardinality(v_excluir) or exists (select 1 from unnest(v_excluir) x where x is null) then raise exception 'ABORTADO: há id repetido ou vazio na lista.'; end if;
  select string_agg(x::text, ', ') into v_erro from unnest(v_excluir) x where not exists (select 1 from auth.users u where u.id = x);
  if v_erro is not null then raise exception 'ABORTADO: conta que não existe: %', v_erro; end if;
  if exists (select 1 from public.admins a where a.user_id = any(v_excluir)) then raise exception 'ABORTADO: a lista tem um administrador.'; end if;
  select string_agg(distinct a.admin_id::text, ', ') into v_erro from public.admin_audit a where a.admin_id = any(v_excluir);
  if v_erro is not null then raise exception 'ABORTADO: conta que já agiu como administradora; a auditoria dela é preservada, então tire da lista: %', v_erro; end if;
  select string_agg(u.id::text, ', ') into v_erro from auth.users u where u.id = any(v_excluir) and u.created_at >= v_corte;
  if v_erro is not null then raise exception 'ABORTADO: conta criada depois do corte (pode ser de verdade): %', v_erro; end if;
  select coalesce(array_agg(h.id), '{}') into v_casas from public.houses h where h.owner_id = any(v_excluir);
  -- dinheiro: a outra limpeza vem antes. Aqui, qualquer registro financeiro ligado às contas para tudo.
  select (select count(*) from public.payments p left join public.service_orders o on o.id = p.order_id left join public.reservations s on s.id = p.reservation_id left join public.events e on e.id = s.event_id where o.client_id = any(v_excluir) or o.house_id = any(v_casas) or s.user_id = any(v_excluir) or e.house_id = any(v_casas))
       + (select count(*) from public.ledger_entries where house_id = any(v_casas)) + (select count(*) from public.platform_charges where house_id = any(v_casas)) + (select count(*) from public.platform_ledger_entries where house_id = any(v_casas)) into n;
  if n > 0 then raise exception 'ABORTADO: % registro(s) financeiro(s) ligados a estas contas. Rode antes limpeza_dados_de_teste.sql.', n; end if;
  select string_agg(coalesce(p.display_name, '(sem nome)') || ' [' || coalesce(p.account_type::text, '?') || ']', ', ' order by u.created_at) into v_nomes from auth.users u left join public.profiles p on p.id = u.id where u.id = any(v_excluir);
  -- conversa com conta de teste sai inteira, mesmo que a outra pessoa fique
  select coalesce(array_agg(distinct m.conversation_id), '{}') into v_conversas from public.conversation_members m where m.user_id = any(v_excluir);
  -- ritual de casa de teste sai com as vagas dele, inclusive as de quem fica: a vaga cita só o ritual, nunca a casa
  select coalesce(array_agg(e.id), '{}') into v_rituais from public.events e where e.house_id = any(v_casas);
  v_ids := v_excluir || v_casas || v_conversas || v_rituais;

  -- Regras de negócio (avisos, imutabilidade) desligadas só nesta transação e só as que estavam ligadas; as chaves estrangeiras continuam valendo.
  for v_trava in select c.oid::regclass t, g.tgname from pg_trigger g join pg_class c on c.oid = g.tgrelid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not g.tgisinternal and g.tgenabled = 'O' loop
    execute format('alter table %s disable trigger %I', v_trava.t, v_trava.tgname); v_ligadas := v_ligadas || format('alter table %s enable trigger %I', v_trava.t, v_trava.tgname);
  end loop;

  -- Filhos antes dos pais: repete até não sobrar nada, porque a ordem depende das ligações entre as tabelas.
  for v_volta in 1..12 loop
    v_total := 0; v_erro := null;
    for r in select c.oid::regclass t, c.relname, a.attname, a.attnotnull from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype and not c.relname = any(v_preservar)
               and not (c.relname = 'legal_consents' and a.attname = 'context_id') -- o aceite sai só com a pessoa: o de quem fica é prova legal, mesmo que o ritual aceito saia
             order by c.relname in ('houses', 'profiles', 'conversations'), c.relname loop
      begin
        if r.attname ~ '_by$' and not r.attnotnull then execute format('update %s set %I = null where %I = any($1)', r.t, r.attname, r.attname) using v_ids; -- quem mexeu em algo que fica
        else execute format('delete from %s where %I = any($1)', r.t, r.attname) using v_ids; end if;
        get diagnostics n = row_count; v_total := v_total + n; if n > 0 then v_conta := v_conta || jsonb_build_object(r.relname, coalesce((v_conta ->> r.relname)::bigint, 0) + n); end if;
      exception when foreign_key_violation or not_null_violation or check_violation then v_erro := r.relname || ': ' || sqlerrm; end;
    end loop;
    exit when v_erro is null and v_total = 0;
  end loop;
  if v_erro is not null then raise exception 'ABORTADO: não foi possível apagar por causa de %', v_erro; end if;
  -- Citações em texto que nenhuma chave alcança: link de aviso, controle de tentativas e histórico de chamado.
  for r in select * from (values ('notifications', 'href'), ('recovery_throttle', 'bucket'), ('support_case_log', 'data')) z(relname, attname) loop
    execute format('delete from public.%I x where x.%I::text ~ $1', r.relname, r.attname) using array_to_string(v_excluir || v_casas, '|');
    get diagnostics n = row_count; if n > 0 then v_conta := v_conta || jsonb_build_object(r.relname, coalesce((v_conta ->> r.relname)::bigint, 0) + n); end if;
  end loop;
  delete from auth.users where id = any(v_excluir); get diagnostics n = row_count; v_conta := v_conta || jsonb_build_object('contas', n);

  -- Prova: nenhum id excluído em nenhuma coluna de texto, uuid, lista ou json do banco (fora o que se preserva de propósito).
  for r in select c.oid::regclass t, c.relname, a.attname from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and not c.relname = any(v_preservar) and a.atttypid::regtype::text in ('uuid', 'uuid[]', 'text', 'text[]', 'jsonb', 'json') loop
    execute format('select count(*) from %s x where x.%I::text ~ $1', r.t, r.attname) into n using array_to_string(v_excluir || v_casas, '|');
    if n > 0 then v_sobra := v_sobra || r.relname || '.' || r.attname || '=' || n || ' '; end if;
  end loop;
  foreach v_erro in array v_ligadas loop execute v_erro; end loop;
  if v_execute and v_sobra <> '' then raise exception 'ABORTADO: sobrou referência às contas em %', v_sobra; end if;
  if not v_execute then raise exception 'SIMULAÇÃO OK — NADA FOI APAGADO. Contas: %. Seria apagado: %. Referências que sobrariam: %', v_nomes, v_conta::text, coalesce(nullif(v_sobra, ''), 'nenhuma'); end if;
  raise notice 'Contas excluídas: %. Apagado: %', v_nomes, v_conta::text;
end
$contas$;

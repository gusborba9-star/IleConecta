-- 0261 — Uma conversa só por par de pessoas. open_conversation procurava e depois criava, sem trava: duas aberturas ao mesmo tempo (toque duplo,
-- duas abas, cliente e casa juntos) criavam duas conversas, e a escolha entre elas não tinha ordem. Cada lado podia escrever numa sala diferente.
-- 1) Só quem vai criar espera a vez do par e procura de novo; quem já tem conversa não pega trava nenhuma.
-- 2) Se já houver repetida, os dois lados caem sempre na mesma: a da mensagem mais recente. Nada é apagado nem juntado.
create or replace function public.open_conversation(p_other uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare
  cid uuid;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.'; end if;
  if p_other is null or p_other = auth.uid() then raise exception 'Conversa inválida.'; end if;
  if not exists (select 1 from public.profiles where id = p_other) then raise exception 'Pessoa não encontrada.'; end if;
  for passo in 1..2 loop
    select a.conversation_id into cid
    from public.conversation_members a
    join public.conversation_members b on b.conversation_id = a.conversation_id
    join public.conversations c on c.id = a.conversation_id
    where a.user_id = auth.uid() and b.user_id = p_other
      and (select count(*) from public.conversation_members m where m.conversation_id = a.conversation_id) = 2
    order by (select max(x.created_at) from public.messages x where x.conversation_id = a.conversation_id) desc nulls last, c.created_at, c.id
    limit 1;
    if cid is not null then return cid; end if;
    -- a segunda procura é outro comando: enxerga a conversa que o outro pedido acabou de criar
    if passo = 1 then perform pg_advisory_xact_lock(hashtextextended('conversa:' || least(auth.uid(), p_other) || ':' || greatest(auth.uid(), p_other), 0)); end if;
  end loop;
  -- conversa nunca escrita não avisa ninguém, mas não pode virar lixo sem fim
  if (select count(*) from public.conversation_members m where m.user_id = auth.uid() and not exists (select 1 from public.messages x where x.conversation_id = m.conversation_id)) >= 100 then
    raise exception 'Você abriu muitas conversas sem escrever. Continue uma delas antes de abrir outra.';
  end if;
  insert into public.conversations default values returning id into cid;
  insert into public.conversation_members (conversation_id, user_id) values (cid, auth.uid()), (cid, p_other);
  return cid;
end $function$;

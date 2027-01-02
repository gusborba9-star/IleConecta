-- Desfaz a 0261: devolve open_conversation como ficou na 0253 (sem a trava e sem a ordem).
CREATE OR REPLACE FUNCTION public.open_conversation(p_other uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  cid uuid;
begin
  if auth.uid() is null then raise exception 'Entre na sua conta.'; end if;
  if p_other is null or p_other = auth.uid() then raise exception 'Conversa inválida.'; end if;
  if not exists (select 1 from public.profiles where id = p_other) then raise exception 'Pessoa não encontrada.'; end if;
  select a.conversation_id into cid
  from public.conversation_members a
  join public.conversation_members b on b.conversation_id = a.conversation_id
  where a.user_id = auth.uid() and b.user_id = p_other
    and (select count(*) from public.conversation_members m where m.conversation_id = a.conversation_id) = 2
  limit 1;
  if cid is null then
    -- conversa nunca escrita não avisa ninguém, mas não pode virar lixo sem fim
    if (select count(*) from public.conversation_members m where m.user_id = auth.uid() and not exists (select 1 from public.messages x where x.conversation_id = m.conversation_id)) >= 100 then
      raise exception 'Você abriu muitas conversas sem escrever. Continue uma delas antes de abrir outra.';
    end if;
    insert into public.conversations default values returning id into cid;
    insert into public.conversation_members (conversation_id, user_id) values (cid, auth.uid()), (cid, p_other);
  end if;
  return cid;
end $function$
;

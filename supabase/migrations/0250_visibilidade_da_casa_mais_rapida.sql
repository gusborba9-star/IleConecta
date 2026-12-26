-- 0250: a regra "esta casa aparece para mim?" roda em TODA linha lida de casas, publicações, Momentos, serviços, rituais e impulsionamentos.
-- Era uma função SQL que chamava outras cinco; sem plano guardado, cada linha custava cerca de 0,1 ms. O resultado é o mesmo, nas mesmas condições:
-- quase toda casa está visível, então a pergunta barata vem primeiro, em plpgsql (o banco guarda o plano). Só casa encerrada, com bloqueio total ou cancelada segue pelo caminho completo de antes.
-- Não muda política, permissão nem dado; house_is_hidden (0231) continua como está. Reversão: supabase/rollback/0250_rollback.sql.
create or replace function public.house_visible_to_me(h uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.houses x join public.profiles p on p.id = x.owner_id where x.id = h and p.deleted_at is not null)
     and not exists (select 1 from public.house_billing_state s where s.house_id = h and (s.total or s.cancelled_at is not null)) then return true; end if;
  return not public.house_is_hidden(h) or public.is_admin() or public.is_house_owner(h)
    or exists (select 1 from public.staff_row() s where s.house_id = h) or public.house_has_open_ties(h);
end $$;

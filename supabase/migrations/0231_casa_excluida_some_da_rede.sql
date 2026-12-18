-- 0231 — A casa de uma conta excluída some da rede (reaproveita o conteúdo validado do PR #220 / antiga 0109, que nunca chegou à main).
-- Achado no nivelamento de 17/12/2026: no banco hospedado, house_is_hidden só olhava o estado de cobrança da plataforma. Se a cobrança
-- estiver desligada, ou a casa não tiver estado de cobrança, a casa de uma conta excluída ficaria pública como "Casa encerrada".
-- Passa a valer também a regra da conta excluída: sai da descoberta, da busca, do feed e do link direto. A administração continua vendo.
-- Só substitui a função (mesma assinatura e mesmas permissões); sem mudança de dados.
create or replace function public.house_is_hidden(h uuid) returns boolean
language sql stable security definer set search_path = public as $$
select h is not null and (
  exists (select 1 from public.houses x join public.profiles p on p.id = x.owner_id where x.id = h and p.deleted_at is not null)
  or (public.house_billing_on() and exists (select 1 from public.house_billing_state s where s.house_id = h and (s.total or s.cancelled_at is not null)))
);
$$;

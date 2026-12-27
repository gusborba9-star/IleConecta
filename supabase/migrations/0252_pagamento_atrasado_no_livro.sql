-- 0252 — O pagamento que chega tarde também entra no livro. Exige a 0231 (livro com identificação do Stripe).
-- Defeito: quem paga a página ainda aberta depois que a vaga venceu (ou que o pedido foi cancelado) recebe tudo de volta, mas a confirmação devolvia
-- 'reembolso_pendente' sem lançar a entrada. A devolução lançava só a saída: o extrato da casa e a comissão da plataforma ficavam NEGATIVOS.
-- Regra (a mesma que as mensalidades já seguem): o dinheiro entrou, então lança bruto, comissão e parte da casa; o estorno zera.
-- Nenhuma linha existente muda. Em 27/12/2026 nenhum pagamento do banco publicado tinha o defeito.
do $$ begin if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ledger_entries' and column_name = 'stripe_object_id') then raise exception 'Aplique antes a 0231.'; end if; end $$;

create or replace function public.ledger_open_late_payment(p_payment uuid)
returns boolean language plpgsql security definer set search_path to 'public' as $function$
declare pay public.payments%rowtype; hid uuid; fee bigint;
begin
  select * into pay from public.payments where id = p_payment for update;
  if not found or pay.status <> 'confirmado' then return false; end if;
  if exists (select 1 from public.ledger_entries l where l.payment_id = pay.id and l.entry_type = 'bruto') then return false; end if;
  hid := public.ledger_house_of_payment(pay.id);
  if hid is null then raise exception 'Casa do pagamento não encontrada.'; end if;
  fee := coalesce(pay.fee_cents, public.fee_cents(pay.gross_cents, case when pay.reservation_id is not null then 'ritual' else 'servico' end));
  insert into public.ledger_entries (payment_id, house_id, entry_type, amount_cents, fee_rule_version, note)
  values (pay.id, hid, 'bruto', pay.gross_cents, pay.fee_rule_version, 'Pagamento recebido fora do prazo (será devolvido)'),
         (pay.id, hid, 'plataforma', fee, pay.fee_rule_version, 'Comissão da plataforma (será devolvida)'),
         (pay.id, hid, 'casa', pay.gross_cents - fee, pay.fee_rule_version, 'Recebido direto pela casa (será devolvido)');
  return true;
end $function$;
revoke all on function public.ledger_open_late_payment(uuid) from public, anon, authenticated;
grant execute on function public.ledger_open_late_payment(uuid) to service_role;

create or replace function public.confirm_payment_for(p_payment uuid, p_provider text, p_provider_ref text, p_account text)
returns text language plpgsql security definer set search_path to 'public' as $function$
declare pay public.payments%rowtype; res text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.' using errcode = '42501'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then return 'divergente'; end if;
  if not public.payment_identity_matches(pay, p_provider, p_provider_ref, p_account) then return 'divergente'; end if;
  res := public.confirm_payment_row(pay.id);
  if res = 'reembolso_pendente' then perform public.ledger_open_late_payment(pay.id); end if;
  return res;
end $function$;

create or replace function public.confirm_payment(p_provider_ref text)
returns text language plpgsql security definer set search_path to 'public' as $function$
declare n integer; pid uuid; res text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Não autorizado.'; end if;
  select count(*), min(id::text)::uuid into n, pid from public.payments where provider_ref = p_provider_ref;
  if n = 0 then return 'desconhecido'; end if;
  if n > 1 then raise exception 'Referência de pagamento ambígua.'; end if;
  res := public.confirm_payment_row(pid);
  if res = 'reembolso_pendente' then perform public.ledger_open_late_payment(pid); end if;
  return res;
end $function$;

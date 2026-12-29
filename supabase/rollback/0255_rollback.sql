-- Desfaz a 0255: volta ao estado de antes, COM o defeito (confirmar pagamento atrasado dá erro). Só reverter junto da 0252, na ordem inversa.
-- Com a 0242 ativa não remove nada: a função também é dela, e quem a retira é a reversão da 0242.
do $$ begin
  if to_regclass('public.payment_disputes') is null then drop function if exists public.ledger_house_of_payment(uuid); end if;
end $$;

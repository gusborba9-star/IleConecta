-- 0232 — Programa de indicação: o limite mensal não pode ser furado por logins simultâneos, e uma falha de processamento não perde a indicação.
-- Achados do nivelamento de 17/12/2026 (regras comerciais APROVADAS preservadas: prêmio no primeiro login da casa indicada, limite mensal, dias de prêmio):
--  1) referral_on_first_login contava os prêmios do mês sem trava. Cinco casas indicadas pela mesma casa entrando ao mesmo tempo liam todas "abaixo do limite" e todas ganhavam.
--     Agora há uma trava por casa indicadora (advisory lock de transação) antes de contar; quem chega depois enxerga o que o anterior já gravou.
--  2) Qualquer erro dentro da função era engolido e a indicação ficava "pendente" para sempre, porque o gatilho só olhava o primeiro login.
--     Agora o erro marca o motivo "erro_processamento" (a indicação segue pendente) e o prêmio é tentado de novo no próximo login, sem nunca conceder duas vezes
--     (a linha pendente é travada com FOR UPDATE e a concessão só ocorre uma vez, pelo status).
-- Reversível: basta recriar a função da migration 0050. Não altera dados nem tabelas.
create or replace function public.referral_on_first_login()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ref public.house_referrals%rowtype; cfg jsonb; n_house uuid; r_owner uuid; n_name text;
  granted_month int; base timestamptz; d int;
begin
  if new.last_sign_in_at is null then return new; end if;
  select h.id into n_house from public.houses h where h.owner_id = new.id;
  if n_house is null then return new; end if;
  select * into ref from public.house_referrals where referred_house_id = n_house and status = 'pendente' for update;
  if not found then return new; end if;
  begin
    cfg := public.referral_settings();
    if not (cfg ->> 'enabled')::boolean then
      update public.house_referrals set status = 'recusado', reason = 'programa_desligado' where id = ref.id;
      return new;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('referral-cap:' || ref.referrer_house_id::text, 0));
    select count(*) into granted_month from public.house_referrals
      where referrer_house_id = ref.referrer_house_id and status = 'concedido'
        and rewarded_at >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
    if granted_month >= (cfg ->> 'monthly_cap')::int then
      update public.house_referrals set status = 'recusado', reason = 'limite_mensal' where id = ref.id;
      return new;
    end if;
    select owner_id into r_owner from public.houses where id = ref.referrer_house_id;
    select name into n_name from public.houses where id = n_house;
    d := (cfg ->> 'reward_days')::int;
    select greatest(now(), coalesce(max(expires_at), now())) into base from public.house_rewards where house_id = ref.referrer_house_id and expires_at > now();
    insert into public.house_rewards (house_id, source, referral_id, starts_at, expires_at)
      values (ref.referrer_house_id, 'indicou', ref.id, base, base + make_interval(days => d));
    d := (cfg ->> 'referred_days')::int;
    if d > 0 then
      insert into public.house_rewards (house_id, source, referral_id, starts_at, expires_at)
        values (n_house, 'foi_indicada', ref.id, now(), now() + make_interval(days => d));
    end if;
    update public.house_referrals set status = 'concedido', rewarded_at = now() where id = ref.id;
    insert into public.notifications (user_id, text, href)
      values (r_owner, 'A casa ' || n_name || ' entrou pela sua indicação. Sua casa ganhou ' || (cfg ->> 'reward_days') || ' dias em destaque.', '/');
  exception when others then
    -- o bloco interno desfaz o que foi gravado nele; o login nunca é impedido
    update public.house_referrals set reason = 'erro_processamento' where id = ref.id and status = 'pendente';
  end;
  return new;
exception when others then
  return new;
end $$;
revoke all on function public.referral_on_first_login() from public, anon, authenticated;

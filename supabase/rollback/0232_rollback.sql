-- Reversão da 0232: volta referral_on_first_login à definição lida do banco hospedado em 17/12/2026 (md5 85bfddb93ece514d958495fc20025cb9, igual à da 0050).
create or replace function public.referral_on_first_login()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  ref public.house_referrals%rowtype; cfg jsonb; n_house uuid; r_owner uuid; n_name text;
  granted_month int; base timestamptz; d int;
begin
  if old.last_sign_in_at is not null or new.last_sign_in_at is null then return new; end if;
  select h.id into n_house from public.houses h where h.owner_id = new.id;
  if n_house is null then return new; end if;
  select * into ref from public.house_referrals where referred_house_id = n_house and status = 'pendente';
  if not found then return new; end if;
  cfg := public.referral_settings();
  if not (cfg ->> 'enabled')::boolean then
    update public.house_referrals set status = 'recusado', reason = 'programa_desligado' where id = ref.id;
    return new;
  end if;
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
  return new;
exception when others then
  return new;
end $$;
revoke all on function public.referral_on_first_login() from public, anon, authenticated;

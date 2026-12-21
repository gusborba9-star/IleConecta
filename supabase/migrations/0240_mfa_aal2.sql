-- 0240 — Segundo fator (MFA/TOTP) exigido de quem mexe em dinheiro e na administração, validado NO SERVIDOR (claim `aal` do token).
-- Chave de ativação em `mfa_enforcement` (desligada por padrão): só liga depois de o dono provar um segundo fator (aal2). Enquanto desligada, nada muda.
-- Permissão operacional x financeira preservada: o equipe com permissão "pedidos" não ganha nem perde nada aqui.

-- Reaplicação depois de uma reversão: devolve o histórico arquivado pela reversão (pedidos de recuperação do segundo fator); a reversão renomeia, nunca apaga.
do $$ begin
  if to_regclass('public.mfa_recovery_requests_arquivo_0240') is not null and to_regclass('public.mfa_recovery_requests') is null then
    alter table public.mfa_recovery_requests_arquivo_0240 rename to mfa_recovery_requests;
  end if;
end $$;
-- Reaplicação depois de uma reversão: devolve o histórico arquivado pela reversão (estado da chave de ativação); a reversão renomeia, nunca apaga.
do $$ begin
  if to_regclass('public.mfa_enforcement_arquivo_0240') is not null and to_regclass('public.mfa_enforcement') is null then
    alter table public.mfa_enforcement_arquivo_0240 rename to mfa_enforcement;
  end if;
end $$;


create table if not exists public.mfa_enforcement (
  id boolean primary key default true check (id),            -- uma única linha
  enforced boolean not null default false,
  changed_at timestamptz not null default now(),
  changed_by uuid
);
insert into public.mfa_enforcement (id) values (true) on conflict do nothing;
alter table public.mfa_enforcement enable row level security;
revoke all on public.mfa_enforcement from anon, authenticated;
grant select on public.mfa_enforcement to service_role;

-- AAL2 = o token foi emitido depois de um segundo fator. Lido do token já verificado pelo Supabase (nunca de dado enviado pelo cliente).
create or replace function public.aal2_ok() returns boolean
language sql stable set search_path = public as $$
  select coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2';
$$;

create or replace function public.mfa_enforced() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select enforced from public.mfa_enforcement where id), false);
$$;

-- Quem pertence à administração só vale com o segundo fator quando a chave está ligada (todas as ~40 funções de dono e as políticas que usam is_admin herdam isto).
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()))
     and (not public.mfa_enforced() or public.aal2_ok());
$$;

create or replace function public.admin_can(p_module text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select a.is_owner or (p_module <> 'dono' and p_module = any (a.perms))
      from public.admins a where a.user_id = (select auth.uid())
  ), false) and (not public.mfa_enforced() or public.aal2_ok());
$$;

-- Estado para a tela (o que falta ao usuário). Não expõe nada além do próprio token.
create or replace function public.my_mfa_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('enforced', public.mfa_enforced(), 'aal2', public.aal2_ok(),
    'privileged', exists (select 1 from public.admins where user_id = (select auth.uid()))
                  or exists (select 1 from public.houses h where h.owner_id = (select auth.uid()) and public.payments_enabled(h.owner_id)));
$$;

-- Liga/desliga a exigência. Só o dono, e só estando em aal2 (prova de que o segundo fator funciona antes de trancar a porta).
create or replace function public.admin_set_mfa_enforcement(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.admins where user_id = (select auth.uid()) and is_owner) then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.aal2_ok() then raise exception 'mfa_required' using errcode = '42501'; end if;
  update public.mfa_enforcement set enforced = p_on, changed_at = now(), changed_by = (select auth.uid()) where id;
  return p_on;
end $$;

revoke execute on function public.aal2_ok(), public.mfa_enforced(), public.my_mfa_status(), public.admin_set_mfa_enforcement(boolean) from public, anon, authenticated;
grant execute on function public.aal2_ok(), public.my_mfa_status() to authenticated, service_role;
grant execute on function public.mfa_enforced() to authenticated, service_role;
grant execute on function public.admin_set_mfa_enforcement(boolean) to authenticated;

-- ============ Perda do segundo fator: recuperação com espera, aprovação do dono em aal2 e trilha ============
-- O Supabase não emite códigos de recuperação. A pessoa pede; o dono (em aal2) aprova após 24 h; a remoção dos fatores é feita pelo servidor (API de administração de Auth).
create table if not exists public.mfa_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  requested_at timestamptz not null default now(),
  eligible_at timestamptz not null default now() + interval '24 hours',
  status text not null default 'aberto' check (status in ('aberto','aprovado','executado','recusado','cancelado')),
  decided_by uuid, decided_at timestamptz, executed_at timestamptz,
  note text check (note is null or char_length(note) <= 300)
);
create unique index if not exists mfa_recovery_one_open on public.mfa_recovery_requests (user_id) where status in ('aberto','aprovado');
alter table public.mfa_recovery_requests enable row level security;
revoke all on public.mfa_recovery_requests from anon, authenticated;
grant select, insert, update on public.mfa_recovery_requests to service_role;
drop policy if exists mfa_recovery_own on public.mfa_recovery_requests;
create policy mfa_recovery_own on public.mfa_recovery_requests for select to authenticated using (user_id = (select auth.uid()));
grant select on public.mfa_recovery_requests to authenticated;

create or replace function public.mfa_recovery_request(p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid := (select auth.uid()); r uuid; o uuid;
begin
  if v is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  insert into public.mfa_recovery_requests (user_id, note) values (v, left(p_note, 300))
    on conflict (user_id) where status in ('aberto','aprovado') do nothing returning id into r;
  if r is null then select id into r from public.mfa_recovery_requests where user_id = v and status in ('aberto','aprovado'); return r; end if;
  select user_id into o from public.admins where is_owner;
  if o is not null and o <> v then insert into public.notifications (user_id, text, href) values (o, 'Pedido de recuperação do segundo fator aguardando decisão (libera em 24 h).', '/admin'); end if;
  insert into public.notifications (user_id, text, href) values (v, 'Recebemos seu pedido de recuperação do segundo fator. Ele só é liberado depois de 24 horas e da aprovação da administração. Se não foi você, entre na conta e cancele.', '/conta');
  return r;
end $$;

create or replace function public.mfa_recovery_cancel() returns void
language sql security definer set search_path = public as $$
  update public.mfa_recovery_requests set status = 'cancelado', decided_at = now() where user_id = (select auth.uid()) and status in ('aberto','aprovado');
$$;

-- Decisão do dono: exige aal2 e o prazo de 24 h; ninguém aprova o próprio pedido.
create or replace function public.admin_mfa_recovery_decide(p_id uuid, p_approve boolean) returns text
language plpgsql security definer set search_path = public as $$
declare r public.mfa_recovery_requests;
begin
  if not public.admin_can('dono') then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.aal2_ok() then raise exception 'mfa_required' using errcode = '42501'; end if;
  select * into r from public.mfa_recovery_requests where id = p_id for update;
  if not found or r.status <> 'aberto' then raise exception 'Pedido não está aberto.'; end if;
  if r.user_id = (select auth.uid()) then raise exception 'Ninguém aprova a própria recuperação.'; end if;
  if p_approve and r.eligible_at > now() then raise exception 'Aguarde o prazo de 24 horas (libera em %).', to_char(r.eligible_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'); end if;
  update public.mfa_recovery_requests set status = case when p_approve then 'aprovado' else 'recusado' end, decided_by = (select auth.uid()), decided_at = now() where id = r.id;
  insert into public.notifications (user_id, text, href) values (r.user_id, case when p_approve then 'Seu pedido de recuperação do segundo fator foi aprovado. Cadastre um novo segundo fator no próximo acesso.' else 'Seu pedido de recuperação do segundo fator foi recusado.' end, '/conta');
  return case when p_approve then 'aprovado' else 'recusado' end;
end $$;

-- Usada só pelo servidor depois de remover os fatores no Auth: fecha o pedido (idempotente).
create or replace function public.mfa_recovery_executed(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.mfa_recovery_requests set status = 'executado', executed_at = now() where id = p_id and status in ('aprovado','executado') and eligible_at <= now();
  get diagnostics n = row_count; return n = 1;
end $$;

revoke execute on function public.mfa_recovery_request(text), public.mfa_recovery_cancel(), public.admin_mfa_recovery_decide(uuid, boolean), public.mfa_recovery_executed(uuid) from public, anon, authenticated;
grant execute on function public.mfa_recovery_request(text), public.mfa_recovery_cancel(), public.admin_mfa_recovery_decide(uuid, boolean) to authenticated;
grant execute on function public.mfa_recovery_executed(uuid) to service_role;

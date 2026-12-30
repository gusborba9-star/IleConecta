-- 0258 — Segundo fator: a fila de recuperação aparece para o dono e ligar/desligar a exigência fica no histórico.
-- A 0240 já tinha a decisão (admin_mfa_recovery_decide), mas ninguém conseguia LISTAR os pedidos: o dono recebia o aviso e não tinha o que abrir.

-- Pedidos que ainda pedem ação: abertos (esperando a decisão) e aprovados (faltou concluir a retirada no Auth). Só o dono; com a exigência ligada, só em aal2 (admin_can).
create or replace function public.admin_mfa_recovery_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.admin_can('dono') then raise exception 'not_admin' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'name', coalesce(h.name, p.display_name), 'kind', case when h.id is null then 'pessoa' else 'casa' end,
             'status', r.status, 'requested_at', r.requested_at, 'eligible_at', r.eligible_at, 'mine', r.user_id = (select auth.uid())) order by r.requested_at)
      from public.mfa_recovery_requests r
      left join public.profiles p on p.id = r.user_id
      left join public.houses h on h.owner_id = r.user_id
     where r.status in ('aberto', 'aprovado')), '[]'::jsonb);
end $$;
revoke execute on function public.admin_mfa_recovery_list() from public, anon, authenticated;
grant execute on function public.admin_mfa_recovery_list() to authenticated;

-- Mesma regra da 0240 (só o dono, só em aal2), agora com registro no histórico quando o estado muda de verdade.
create or replace function public.admin_set_mfa_enforcement(p_on boolean) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_old boolean;
begin
  if not exists (select 1 from public.admins where user_id = (select auth.uid()) and is_owner) then raise exception 'not_admin' using errcode = '42501'; end if;
  if not public.aal2_ok() then raise exception 'mfa_required' using errcode = '42501'; end if;
  if p_on is null then raise exception 'Informe se a exigência fica ligada ou desligada.' using errcode = '22004'; end if;
  select enforced into v_old from public.mfa_enforcement where id for update;
  if v_old is distinct from p_on then
    update public.mfa_enforcement set enforced = p_on, changed_at = now(), changed_by = (select auth.uid()) where id;
    insert into public.admin_audit (admin_id, key, old_value, new_value) values ((select auth.uid()), 'mfa_enforcement', to_jsonb(v_old), to_jsonb(p_on));
  end if;
  return p_on;
end $$;

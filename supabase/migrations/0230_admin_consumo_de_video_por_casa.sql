-- 0230: a administração vê o consumo de minutos de vídeo do mês por casa (custo do provedor sob controle, alerta antes de a casa estourar o limite).
-- Só leitura. Mesmo módulo de permissão do cartão de vídeo ("dono"). O mês é o mesmo da franquia (video_month_start).
create or replace function public.admin_video_usage()
returns table (house_id uuid, house_name text, plan text, cap int, used int, pct int, meetings int, activities int)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.admin_can('dono') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  return query
  with u as (
    select vu.house_id, coalesce(sum(vu.minutes), 0)::int as used
      from public.video_usage vu where vu.joined_at >= public.video_month_start() group by vu.house_id
  ), m as (
    select vm.house_id, count(*)::int as meetings, count(*) filter (where vm.kind = 'atividade')::int as activities
      from public.video_meetings vm where vm.starts_at >= public.video_month_start() and vm.status <> 'cancelada' group by vm.house_id
  )
  select h.id, h.name::text, h.plan::text,
         public.plan_cap_int(h.plan::text, 'video_minutes_month') as cap,
         coalesce(u.used, 0) as used,
         case when public.plan_cap_int(h.plan::text, 'video_minutes_month') > 0
              then least(round(100.0 * coalesce(u.used, 0) / public.plan_cap_int(h.plan::text, 'video_minutes_month'))::int, 999) else 0 end as pct,
         coalesce(m.meetings, 0), coalesce(m.activities, 0)
    from public.houses h left join u on u.house_id = h.id left join m on m.house_id = h.id
   where coalesce(u.used, 0) > 0 or coalesce(m.meetings, 0) > 0
   order by coalesce(u.used, 0) desc, h.name
   limit 100;
end $$;
revoke all on function public.admin_video_usage() from public, anon;
grant execute on function public.admin_video_usage() to authenticated, service_role;

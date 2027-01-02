-- Desfaz a 0262: devolve video_ack como estava (a sala de espera volta a travar no aviso).
CREATE OR REPLACE FUNCTION public.video_ack(p_meeting uuid, p_version text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare chk jsonb;
begin
  if auth.uid() is null then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  chk := public.video_join_check(p_meeting);
  if coalesce(chk ->> 'ok', 'false') <> 'true' then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  insert into public.video_acks (meeting_id, user_id, version) values (p_meeting, auth.uid(), left(coalesce(nullif(btrim(p_version), ''), 'sem-versao'), 60))
  on conflict (meeting_id, user_id) do update set version = excluded.version, acked_at = now();
end $function$;

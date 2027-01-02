-- 0262 — Com a sala de espera ligada, o convidado não passava do aviso "Antes de entrar": video_ack só aceitava quem já podia entrar, mas a pessoa só
-- pede a vez na fila depois de aceitar. Agora também registra o aceite de quem só falta a casa liberar. As demais recusas (sem convite, retirado, fora do
-- horário, sem minutos, lotada, negado) continuam iguais, e o aceite não dá entrada a ninguém: quem decide a entrada segue sendo video_join_check.
create or replace function public.video_ack(p_meeting uuid, p_version text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare chk jsonb;
begin
  if auth.uid() is null then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  chk := public.video_join_check(p_meeting);
  if coalesce(chk ->> 'ok', 'false') <> 'true' and coalesce(chk ->> 'reason', '') <> 'espera' then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  insert into public.video_acks (meeting_id, user_id, version) values (p_meeting, auth.uid(), left(coalesce(nullif(btrim(p_version), ''), 'sem-versao'), 60))
  on conflict (meeting_id, user_id) do update set version = excluded.version, acked_at = now();
end $function$;

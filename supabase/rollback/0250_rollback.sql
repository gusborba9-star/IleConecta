-- Desfaz a 0250: devolve a função exatamente como estava (0230).
CREATE OR REPLACE FUNCTION public.house_visible_to_me(h uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
select not public.house_is_hidden(h) or public.is_admin() or public.is_house_owner(h)
or exists (select 1 from public.staff_row() s where s.house_id = h) or public.house_has_open_ties(h);
$function$
;

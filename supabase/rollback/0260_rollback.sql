-- Desfaz a 0260: devolve a frase anterior dos minutos de vídeo (no padrão e no que está gravado).
do $$
declare
  v_old constant text := 'Reuniões por vídeo com os membros e consultas individuais: {video_minutes_month} minutos por mês, somando o tempo de cada pessoa na sala (1 hora com 10 pessoas usa 600)';
  v_new constant text := 'Reuniões por vídeo com os membros e consultas individuais por vídeo, com até {video_minutes_month} minutos por mês';
begin
  execute replace(pg_get_functiondef('public.plan_matrix_default()'::regprocedure), v_old, v_new);
  update public.platform_settings set value = replace(value::text, v_old, v_new)::jsonb where key = 'plan_matrix' and position(v_old in value::text) > 0;
end $$;

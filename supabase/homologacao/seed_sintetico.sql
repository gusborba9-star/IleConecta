-- Dados SINTÉTICOS para a homologação (e para o Postgres local). Nunca copie dado real de produção para cá.
-- Reexecutável (on conflict do nothing). E-mails em .invalid (não existem); sem senha: as contas de teste são
-- criadas pelo Auth da própria homologação com senha descartável quando for preciso logar.
-- NÃO rodar em produção: scripts/homologacao/guarda.mjs recusa o projeto de produção.
begin;
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'dono.sintetico@homolog.invalid'),
  ('00000000-0000-4000-8000-0000000000a2', 'dono2.sintetico@homolog.invalid'),
  ('00000000-0000-4000-8000-0000000000b1', 'cliente.sintetico@homolog.invalid')
on conflict do nothing;
insert into public.profiles(id, account_type, display_name, city, state) values
  ('00000000-0000-4000-8000-0000000000a1', 'casa', 'Dono Sintético', 'São Paulo', 'SP'),
  ('00000000-0000-4000-8000-0000000000a2', 'casa', 'Dona Sintética', 'Salvador', 'BA'),
  ('00000000-0000-4000-8000-0000000000b1', 'cliente', 'Cliente Sintético', 'Rio de Janeiro', 'RJ')
on conflict do nothing;
insert into public.houses(id, owner_id, name, slug, category) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000a1', 'Casa Sintética Um', 'casa-sintetica-um', 'teste'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000a2', 'Casa Sintética Dois', 'casa-sintetica-dois', 'teste')
on conflict do nothing;
insert into public.events(id, house_id, title, description, price_cents, seats_total, starts_at) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Ritual sintético', 'Evento de teste criado só para a homologação; não representa nenhuma casa nem pessoa real.', 5000, 20, now() + interval '14 days'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'Roda sintética de baixo valor', 'Evento de teste de baixo valor criado só para a homologação; não representa nenhuma casa nem pessoa real.', 1000, 30, now() + interval '21 days')
on conflict do nothing;
commit;

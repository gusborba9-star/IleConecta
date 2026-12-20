-- 0237 (SÓ VERSIONADA; não aplicada no Supabase hospedado). Uma única política de leitura por papel e ação nas 6 tabelas que o assessor de desempenho
-- aponta (multiple_permissive_policies). Comportamento IDÊNTICO ao atual (provado em supabase/verify/verify_0236_0237.mjs com os mesmos cenários
-- antes e depois); só deixa de avaliar duas ou três políticas por linha.
-- Regra aplicada: (a) política "ALL" que repete a leitura já coberta por outra vira INSERT/UPDATE/DELETE separados; (b) leituras paralelas viram uma só com OR.
-- As políticas RESTRICTIVE (billing_hidden_sel) não mudam. Nenhum privilégio (GRANT) muda. Reversível: 0237_rollback.sql.

-- events: a leitura do dono já está em events_read ("... OR is_house_owner(house_id)")
drop policy if exists events_write on public.events;
create policy events_insert on public.events for insert to authenticated with check (is_house_owner(house_id));
create policy events_update on public.events for update to authenticated using (is_house_owner(house_id)) with check (is_house_owner(house_id));
create policy events_delete on public.events for delete to authenticated using (is_house_owner(house_id));

-- services: idem (services_read já inclui "OR is_house_owner(house_id)")
drop policy if exists services_write on public.services;
create policy services_insert on public.services for insert to authenticated with check (is_house_owner(house_id));
create policy services_update on public.services for update to authenticated using (is_house_owner(house_id)) with check (is_house_owner(house_id));
create policy services_delete on public.services for delete to authenticated using (is_house_owner(house_id));

-- house_staff: a casa gerencia (escrita) + leitura única (a casa vê a equipe toda OU a pessoa vê o próprio vínculo)
drop policy if exists "equipe: a casa gerencia" on public.house_staff;
drop policy if exists "equipe: vê o próprio vínculo" on public.house_staff;
create policy "equipe: leitura" on public.house_staff for select to authenticated
  using ((exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid()))) or user_id = (select auth.uid()));
create policy "equipe: a casa insere" on public.house_staff for insert to authenticated
  with check (exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid())));
create policy "equipe: a casa atualiza" on public.house_staff for update to authenticated
  using (exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid())));
create policy "equipe: a casa remove" on public.house_staff for delete to authenticated
  using (exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid())));

-- event_waitlist: leitura única
drop policy if exists waitlist_house on public.event_waitlist;
drop policy if exists waitlist_self on public.event_waitlist;
create policy waitlist_read on public.event_waitlist for select to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.events e where e.id = event_waitlist.event_id and is_house_owner(e.house_id)));

-- payments: leitura única (reserva própria, mensalidade própria ou pedido próprio)
drop policy if exists payments_read on public.payments;
drop policy if exists payments_read_member on public.payments;
drop policy if exists payments_read_orders on public.payments;
create policy payments_read on public.payments for select to authenticated using (
  exists (select 1 from public.reservations r where r.id = payments.reservation_id and r.user_id = (select auth.uid()))
  or (member_due_id is not null and exists (select 1 from public.member_dues d join public.house_members m on m.id = d.member_id where d.id = payments.member_due_id and m.user_id = (select auth.uid())))
  or exists (select 1 from public.service_orders o where o.id = payments.order_id and o.client_id = (select auth.uid())));

-- platform_settings: visitante lê tudo menos "video"; quem está logado lê o mesmo, e o admin também lê "video"
drop policy if exists settings_read on public.platform_settings;
drop policy if exists settings_read_video on public.platform_settings;
create policy settings_read_anon on public.platform_settings for select to anon using (key <> 'video');
create policy settings_read on public.platform_settings for select to authenticated using (key <> 'video' or is_admin());

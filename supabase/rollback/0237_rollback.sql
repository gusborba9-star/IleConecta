drop policy if exists events_insert on public.events; drop policy if exists events_update on public.events; drop policy if exists events_delete on public.events;
create policy events_write on public.events for all to authenticated using (is_house_owner(house_id)) with check (is_house_owner(house_id));
drop policy if exists services_insert on public.services; drop policy if exists services_update on public.services; drop policy if exists services_delete on public.services;
create policy services_write on public.services for all to authenticated using (is_house_owner(house_id)) with check (is_house_owner(house_id));
drop policy if exists "equipe: leitura" on public.house_staff; drop policy if exists "equipe: a casa insere" on public.house_staff;
drop policy if exists "equipe: a casa atualiza" on public.house_staff; drop policy if exists "equipe: a casa remove" on public.house_staff;
create policy "equipe: a casa gerencia" on public.house_staff for all to authenticated
  using (exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.houses h where h.id = house_staff.house_id and h.owner_id = (select auth.uid())));
create policy "equipe: vê o próprio vínculo" on public.house_staff for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists waitlist_read on public.event_waitlist;
create policy waitlist_house on public.event_waitlist for select to authenticated using (exists (select 1 from public.events e where e.id = event_waitlist.event_id and is_house_owner(e.house_id)));
create policy waitlist_self on public.event_waitlist for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists payments_read on public.payments;
drop function if exists public.member_owns_due(uuid);
create policy payments_read on public.payments for select to authenticated using (exists (select 1 from public.reservations r where r.id = payments.reservation_id and r.user_id = (select auth.uid())));
create policy payments_read_member on public.payments for select to authenticated using ((member_due_id is not null) and exists (select 1 from public.member_dues d join public.house_members m on m.id = d.member_id where d.id = payments.member_due_id and m.user_id = (select auth.uid())));
create policy payments_read_orders on public.payments for select to authenticated using (exists (select 1 from public.service_orders o where o.id = payments.order_id and o.client_id = (select auth.uid())));
drop policy if exists settings_read_anon on public.platform_settings; drop policy if exists settings_read on public.platform_settings;
create policy settings_read on public.platform_settings for select to public using (key <> 'video');
create policy settings_read_video on public.platform_settings for select to authenticated using (key = 'video' and is_admin());

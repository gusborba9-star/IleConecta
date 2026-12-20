-- 0236 (SÓ VERSIONADA; não aplicada no Supabase hospedado). Índices para as chaves estrangeiras de tabelas que crescem com o uso.
-- Origem: assessor de desempenho do Supabase (unindexed_foreign_keys, 40 achados em 19/12/2026). Triagem em docs/governanca/AUDITORIA_DESEMPENHO_E_POLITICAS.md:
-- 18 colunas entram aqui (pais com exclusão em cascata/restrição, logs e filas que crescem); as 22 colunas "decidido por/atualizado por" de tabelas
-- administrativas de baixíssimo volume ficam de fora de propósito (índice custa escrita e não ajuda leitura nenhuma).
-- Aditiva e reversível (0236_rollback.sql). Sem dados alterados. `if not exists`: repetir é seguro.
create index if not exists house_card_setups_house_fk on public.house_card_setups (house_id);
create index if not exists house_quick_replies_house_fk on public.house_quick_replies (house_id);
create index if not exists house_staff_invites_house_fk on public.house_staff_invites (house_id);
create index if not exists member_invites_member_fk on public.member_invites (member_id);
create index if not exists house_payment_accounts_owner_fk on public.house_payment_accounts (owner_id);
create index if not exists announcement_mails_user_fk on public.announcement_mails (user_id);
create index if not exists schedule_proposals_conversation_fk on public.schedule_proposals (conversation_id);
create index if not exists schedule_proposals_order_fk on public.schedule_proposals (order_id) where order_id is not null;
create index if not exists support_case_snapshots_case_fk on public.support_case_snapshots (case_id);
create index if not exists support_case_evidence_submitted_fk on public.support_case_evidence (submitted_by);
create index if not exists social_notice_log_actor_fk on public.social_notice_log (actor_id);
create index if not exists account_recovery_requests_parent_fk on public.account_recovery_requests (parent_id) where parent_id is not null;
create index if not exists stories_music_fk on public.stories (music_id) where music_id is not null;
create index if not exists house_rewards_referral_fk on public.house_rewards (referral_id) where referral_id is not null;
create index if not exists ai_credit_ledger_pack_fk on public.ai_credit_ledger (pack_id);
create index if not exists platform_credit_refunds_pack_fk on public.platform_credit_refunds (pack_id);
create index if not exists promo_refunds_promotion_fk on public.promo_refunds (promotion_id);
create index if not exists house_auto_authorizations_consent_fk on public.house_auto_authorizations (consent_id);

# Auditoria de desempenho e políticas — achados do assessor do Supabase (19/12/2026)

Fonte: `get_advisors` (desempenho) e consultas somente-leitura ao banco hospedado em 19–20/12/2026. **Nada foi alterado no hospedado.** Correções preparadas só localmente: migrations **0236** e **0237** (versionadas, não aplicadas), provadas por `supabase/verify/verify_0236_0237.mjs` (30/30) e `tests/migration-0236-0237.test.mjs` (6/6).

**Contexto que decide tudo:** o banco é jovem. A maior tabela do `public` tem 34 linhas (`admin_audit`); 40 das 61 tabelas inspecionadas têm 0–2 linhas. Nenhum dos achados tem **impacto real hoje** (consulta de milissegundos em qualquer caso). A decisão é por custo × risco quando o volume crescer.

## 1. 40 chaves estrangeiras sem índice (`unindexed_foreign_keys`)
Efeito real de uma FK sem índice: a tabela filha é varrida por inteiro quando o pai é **apagado ou tem a chave alterada** (ON DELETE CASCADE/RESTRICT/SET NULL/NO ACTION) e em junções pela coluna. Leituras normais do aplicativo não são afetadas.

**Grupo 1 — 18 colunas: índice recomendado e já preparado (0236).** Pais com exclusão em cascata ou restrição, logs/filas que crescem com o uso.
| Tabela.coluna | Pai (ao apagar) | Linhas hoje | Risco sem índice |
|---|---|---|---|
| house_card_setups.house_id | houses (cascade) | 5 | exclusão de casa varre a tabela |
| house_quick_replies.house_id | houses (cascade) | 0 | idem; também lista por casa |
| house_staff_invites.house_id | houses (cascade) | 0 | idem; lista por casa |
| member_invites.member_id | house_members (cascade) | 1 | idem |
| house_payment_accounts.owner_id | auth.users (cascade) | 2 | exclusão de conta |
| announcement_mails.user_id | auth.users (cascade) | 0 | **cresce** (1 linha por aviso × pessoa); exclusão de conta |
| schedule_proposals.conversation_id | conversations (cascade) | 1 | **cresce** com as conversas |
| schedule_proposals.order_id | service_orders (set null) | 1 | idem (índice parcial) |
| support_case_snapshots.case_id | support_cases (cascade) | 1 | também lista por caso |
| support_case_evidence.submitted_by | profiles (cascade) | 0 | exclusão de conta |
| social_notice_log.actor_id | profiles (cascade) | 6 | **log que cresce**; exclusão de conta |
| account_recovery_requests.parent_id | própria tabela (set null) | 4 | idem (parcial) |
| stories.music_id | music_tracks (set null) | 0 | **Momentos cresce**; apagar música varre tudo (parcial) |
| house_rewards.referral_id | house_referrals (set null) | 0 | tabelas do export de segurança (parcial) |
| ai_credit_ledger.pack_id | ai_credit_packs (restrict) | 0 | **livro-razão cresce** |
| platform_credit_refunds.pack_id | ai_credit_packs (restrict) | 2 | idem |
| promo_refunds.promotion_id | promotions (restrict) | 2 | idem |
| house_auto_authorizations.consent_id | legal_consents (restrict) | 2 | idem |
Custo: ~8–16 KB por índice hoje e uma escrita extra por linha inserida. Aplicação: `create index` comum (SHARE lock por milissegundos em tabelas minúsculas); **não** usar CONCURRENTLY dentro de migration. Reversão: `0236_rollback.sql`.

**Revisão individual dos 18 índices (19/12/2026, contra os índices existentes no hospedado e nas migrations 0001–0235).** Nenhum duplica ou equivale a índice existente: onde a tabela já tem índice, a coluna da FK **não** é a primeira dele, e por isso ele não serve à checagem da FK.
| Índice | Coluna | Índice existente na tabela (primeira coluna) | Observação |
|---|---|---|---|
| house_card_setups_house_fk | house_id | só a chave primária (ref) | ok |
| house_quick_replies_house_fk | house_id | só a chave primária (id) | ok |
| house_staff_invites_house_fk | house_id | só a chave primária (token) | ok |
| member_invites_member_fk | member_id | `member_invites_house` (house_id), token (único) | colunas diferentes |
| house_payment_accounts_owner_fk | owner_id | chave primária (house_id), `hpa_stripe_account_uq` | ok |
| announcement_mails_user_fk | user_id | único (announcement_id, user_id): user_id não é a 1ª | ok |
| schedule_proposals_conversation_fk | conversation_id | client_idx, house_idx, one_open (service_id, client_id) | ok |
| schedule_proposals_order_fk | order_id (parcial `not null`) | idem | parcial atende a checagem da FK (provado por EXPLAIN) |
| support_case_snapshots_case_fk | case_id | só a chave primária (id) | ok |
| support_case_evidence_submitted_fk | submitted_by | único (case_id, path) | ok |
| social_notice_log_actor_fk | actor_id | chave primária (kind, actor_id, ref_id): actor_id é a 2ª | ok (provado: o planejador usa o índice novo) |
| account_recovery_requests_parent_fk | parent_id (parcial) | cand_idx, mail_idx, status_idx, token_idx | parcial atende (EXPLAIN) |
| stories_music_fk | music_id (parcial) | stories_created / stories_house (house_id, …) | parcial atende (EXPLAIN) |
| house_rewards_referral_fk | referral_id (parcial) | house_rewards_active (house_id, expires_at) | parcial atende (EXPLAIN) |
| ai_credit_ledger_pack_fk | pack_id | chave primária, único (usage_id) | ok |
| platform_credit_refunds_pack_fk | pack_id | único parcial (charge_id) | ok |
| promo_refunds_promotion_fk | promotion_id | único parcial (charge_id) | ok |
| house_auto_authorizations_consent_fk | consent_id | `house_auto_authorizations_house` (house_id, created_at) | ok |
Ordem de colunas: todos de uma só coluna (a da FK), que é exatamente o que a checagem de integridade referencial procura; nenhum composto é necessário. O assessor do Supabase reconhece índices parciais como cobertura (as FKs `refund_requests.order_id/reservation_id`, que têm índice parcial, não estão entre as 40). `create index` comum (sem CONCURRENTLY, que não roda dentro de migration); em tabelas de ≤ 6 linhas o bloqueio dura milissegundos.

**Grupo 2 — 22 colunas: sem índice, de propósito (classe B/C).** Colunas "decidido/atualizado/criado por" de tabelas administrativas de volume baixíssimo (≤ 34 linhas e crescimento lento), cujo pai é `auth.users`/`profiles` e nunca é apagado em operação normal (a exclusão de conta **anonimiza**, não apaga o usuário): account_deletion_requests.decided_by, account_suspensions.suspended_by, admin_announcements.admin_id, admin_audit.admin_id, admin_docs.updated_by, fee_rule_versions.created_by, moderation_flags.handled_by, music_license_log.removed_by, music_settings.updated_by, music_tracks.created_by, operator_identity.updated_by, operator_identity_log.by_user, platform_settings.updated_by, recovery_settings.updated_by, refund_requests.decided_by, security_reports.resolved_by, support_case_snapshots.taken_by, support_cases.decided_by, support_contact.updated_by, video_helpers.added_by, video_removed.removed_by, video_waiting.decided_by. Índice aqui só custaria escrita. **Reavaliar** se `admin_audit` passar de ~100 mil linhas ou se a exclusão real de usuários for adotada.

## 2. 34 índices "sem uso" (`unused_index`)
**Conclusão: nenhum deve ser removido.** O contador `idx_scan = 0` não prova inutilidade num banco com 0–34 linhas por tabela (o planejador prefere varrer a tabela inteira) e quase sem tráfego. Conferi: todos os 34 são não-únicos, não são chave primária e não sustentam restrição.
| Família | Índices | Para que servem | Decisão |
|---|---|---|---|
| Colunas de usuário/ator (`*_user_idx`, `*_author_idx`, `*_reporter_idx`, `*_reported_idx`, `*_viewer_idx`, `user_blocks_blocked_idx`, `moment_*`) | 17 | exclusão/anonimização de conta e listas "do usuário"; são exatamente as FKs do achado 1 que **já** têm índice | manter |
| Feed e vitrine (`posts_created_idx`, `posts_category_created`, `posts_event_idx`, `houses_tags_gin`, `boosts_active`) | 5 | ordenação do feed, filtro por categoria e por etiqueta, impulsionamento ativo; **só passam a ser usados com volume** | manter (remover agora e recriar depois seria pior) |
| Financeiro e suporte (`payments_due`, `payouts_event`, `refund_*`, `house_debits_house_idx`, `support_cases_house_idx`, `support_case_*`) | 8 | conciliação e atendimento | manter |
| Outros (`music_tracks_title` — busca por título, `payer_card_keys_hash_idx` — verificação de cartão repetido, `assistant_inflight_user_idx`, `security_reports_user_idx`) | 4 | busca e antifraude | manter |
Reavaliar com **30 dias de tráfego real** (`pg_stat_user_indexes`); só então considerar remover algo — por migration autorizada.

## 3. 6 tabelas com políticas permissivas múltiplas (`multiple_permissive_policies`)
Efeito real: para a mesma ação e papel, o Postgres avalia **todas** as políticas permissivas por linha. As políticas chamam `is_house_owner()`/`house_visible_to_me()` (consultas ao banco). Hoje não pesa; pesaria em listagens grandes de eventos/serviços/pagamentos.
| Tabela | Causa | Solução (0237) | Risco |
|---|---|---|---|
| events | `events_write` (ALL) repete a leitura do dono, que já está em `events_read` | ALL → INSERT/UPDATE/DELETE | baixo (provado idêntico) |
| services | `services_write` (ALL), idem | idem | baixo |
| house_staff | "a casa gerencia" (ALL) + "vê o próprio vínculo" | leitura única (dono OU próprio) + INSERT/UPDATE/DELETE do dono | baixo |
| event_waitlist | `waitlist_house` + `waitlist_self` | `waitlist_read` com OR | baixo |
| payments | 3 políticas de leitura, **uma delas nunca casava** (B1) | `payments_read` com OR **e correção funcional** da leitura do membro (função `member_owns_due`) | médio-baixo (tabela financeira; provado: só o membro ganha leitura do PRÓPRIO pagamento) |
| platform_settings | `settings_read` (público) + `settings_read_video` | `settings_read_anon` (visitante, sem "video") + `settings_read` (logado: sem "video" ou admin) | baixo |
As políticas RESTRICTIVE `billing_hidden_sel` (events, services) **não mudam**. Nenhum GRANT muda. **Prova:** 144 cenários (8 papéis: visitante, dono, outra pessoa, equipe, cliente, membro, outro membro, admin × 7 leituras e 11 escritas), executados em 0001–0235, depois de 0236+0237, depois da reversão e depois de reaplicar. Resultado: **140 idênticos e exatamente 4 diferentes** (a leitura de pagamento pelos dois membros, a correção B1); reversão volta a 144 idênticos; reaplicação reproduz a primeira aplicação.
**Limites do que os cenários provam:** (a) é **diferencial** — provam que 0237 não muda o que o conjunto de fixtures exercita, não que a política original esteja certa; (b) cada papel tem **um** representante e um conjunto pequeno de linhas (não há casos de milhares de linhas, nem de planos de execução em volume); (c) as escritas usam um alvo por tabela (não cobrem todas as colunas/valores que `with check` poderia barrar); (d) rodam sobre o PG 16 local com papéis `anon`/`authenticated` simulados por `set role` e `auth.uid()` por variável — **não** passam por PostgREST/GoTrue reais nem por JWT (pendência de homologação, ver `PARIDADE_LOCAL_SUPABASE.md`); (e) não cobrem Realtime (que respeita RLS) — o app só usa Realtime em `notifications` e `live_pings`, tabelas fora da 0237; (f) não provam desempenho (a tabela tem poucas linhas); o ganho é por construção (menos políticas avaliadas por linha).

## 4. Achados novos da investigação (classe B, sem alteração)
- **B1 — investigação concluída (19/12/2026): falha latente de política, SEM falha funcional no aplicativo; corrigida na 0237.** A política `payments_read_member` consultava `member_dues`/`house_members` sob a RLS de quem lê, e o membro não enxerga essas tabelas, então **nunca casava** (a intenção da política — membro lê o próprio pagamento — não era atingida). Rastreamento do aplicativo: o membro **nunca** lê `payments` diretamente. A tela do membro usa a RPC `my_memberships()` (definer, só o próprio vínculo; devolve mensalidades com `status`/`paid_via`), o pagamento é criado/sincronizado pela Edge Function `payments` (cliente de serviço, que confere `Este pagamento não é seu`), e a única leitura direta de `payments` no app (`fetchMyPaidSources`, reembolso) só concerne a reservas e pedidos. Não há Realtime em `payments`. Logo: não quebrava nenhuma tela; era política morta (defesa em profundidade e futuro histórico/recibo do membro). **Correção mínima aplicada na 0237:** função `member_owns_due(uuid)` (definer, `search_path` fixo, guarda `auth.uid()`, só `authenticated`) restrita ao PRÓPRIO vínculo (`house_members.user_id = auth.uid()`). Prova (verify 30/30): membro lê só o próprio pagamento; outro membro só o dele; cliente, pedido, visitante, dono e equipe sem mudança; função recusa mensalidade alheia/nula/sem login e é negada ao visitante; ex-membro mantém o próprio histórico; conta apagada (vínculo sem usuário) não passa a ninguém; 8 sessões simultâneas × 20 leituras com o vínculo mudando — nenhuma leitura cruzada; reversão devolve o comportamento anterior. O dono da casa **continua sem** ler `payments` por RLS (a casa vê pagamentos pelas telas financeiras por RPC/função); mudar isso seria decisão de produto.
- **B2 — `auth_leaked_password_protection` desligada:** exige plano Pro (decisão do proprietário).
- Segurança: as 18 funções executáveis por visitante e as 320 por usuário logado já constam das listas aceitas da auditoria permanente; nada novo.

## 5. Promoção
0236 e 0237 entram no pacote conjunto como **lote 3 (baixa prioridade, após 0231–0235)**; são independentes das demais (verificadas sobre 0001–0235; basta existirem as tabelas). A 0237 cria **uma função nova** (`member_owns_due`): entra no export de segurança e na lista de funções executáveis por `authenticated` (a auditoria permanente do banco passa com ela, guarda `auth.uid()` reconhecida). Pré-checks: export de segurança do proprietário (inclui `house_rewards`), contagem de políticas por tabela, `get_advisors`. Pós-checks (somente leitura, sem usuários de teste no hospedado): `pg_policies` das 6 tabelas, `pg_indexes` dos 18 índices, `has_function_privilege` de `member_owns_due` (authenticated sim, anon não) e o assessor (esperado: 0 permissivas múltiplas e 22 FKs restantes). Reversão: `0236_rollback.sql`, `0237_rollback.sql`.

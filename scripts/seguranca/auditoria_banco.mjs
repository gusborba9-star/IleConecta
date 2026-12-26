#!/usr/bin/env node
// Auditoria de segurança do banco LOCAL reconstruído a partir das migrations (somente leitura; nada hospedado).
// Transforma as conclusões individuais de CLASSIFICACAO_AVISOS_SUPABASE_2026-12-17.md em verificações reproduzíveis:
// qualquer migration futura que abra uma exposição nova faz esta rotina falhar. Uso: node scripts/seguranca/auditoria_banco.mjs [--json]
import { freshDb, admin } from '../../supabase/verify/pgbase.mjs';
// Funções SECURITY DEFINER chamáveis SEM login, aceitas por desenho (17/12/2026): vitrine pública e auxiliares de RLS.
export const ANON_PERMITIDAS = new Set(['calendar_enabled', 'conversation_has_premium_house', 'event_taken', 'house_featured', 'operator_identity_public', 'payment_max_cents', 'payments_enabled', 'post_like_counts', 'referral_lookup', 'support_contact_email', 'track_campaign', 'staff_can_see_conversation', 'can_view_profile', 'house_visible_to_me', 'is_house_owner', 'promotions_visible', 'hook_before_user_created',
  // Revisadas individualmente em 19/12/2026: puras/invoker (RLS vale) ou DEFINER com filtro de visibilidade e tetos.
  'house_calendar', 'moment_like_text', 'post_comment_counts', 'split_gross_cents', 'stage_amount_cents', 'track_house_signal']);
// Funções SECURITY DEFINER chamáveis por usuários logados SEM guarda reconhecível no corpo; cada uma foi lida individualmente (19/12/2026):
// públicas por desenho (vitrine/configuração), puras de leitura de dado já público (a tabela `houses` é de leitura pública, inclusive o plano) ou com guarda indireta (is_admin, is_event_owner, service_purchasable, event_records_access).
// Qualquer função NOVA nesta categoria faz a rotina falhar até ser revisada e incluída aqui.
// `house_tasks_ctx` (0247) é guarda: recusa quem não é titular nem equipe ativa e devolve só a própria casa; provada em verify_0247. Revisada em 26/12/2026.
export const AUTENTICADO_REVISADAS = new Set(['admin_announcements_list', 'admin_promo_equity', 'assistant_avatar_path', 'assistant_display_name', 'available_slots', 'calendar_enabled', 'conversation_has_premium_house', 'delete_event_record', 'event_taken', 'house_accepted_terms', 'house_featured', 'house_seat_allowance', 'house_write_locked', 'mfa_enforced' /* 0240: só devolve se a exigência de segundo fator está ligada (booleano, sem dado pessoal); revisada em 24/12/2026 */, 'operator_identity_public', 'payment_max_cents', 'payments_enabled', 'post_like_counts', 'record_file_visible', 'referral_lookup', 'referral_settings', 'review_summary', 'reviews_enabled', 'ritual_video_enabled', 'service_for_chat', 'support_contact_email', 'track_campaign']);
const { c, failed } = await freshDb('seg_audit', { with64: true, max: 9999, supabaseDefaults: true, cronExtension: true });
const q = async (sql) => (await c.query(sql)).rows;
const R = { migrationsComErro: failed.filter((f) => !f.startsWith('0068')) };
R.tabelasSemRLS = (await q(`select c.relname n from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity order by 1`)).map((r) => r.n);
R.anonEscreve = (await q(`select table_name n, string_agg(privilege_type, ',') p from information_schema.role_table_grants where table_schema='public' and grantee='anon' and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE') group by 1 order by 1`));
R.anonLe = (await q(`select table_name n from information_schema.role_table_grants where table_schema='public' and grantee='anon' and privilege_type='SELECT' order by 1`)).map((r) => r.n);
R.definerSemSearchPath = (await q(`select p.proname n, pg_get_function_identity_arguments(p.oid) a from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prosecdef and not exists (select 1 from unnest(coalesce(p.proconfig,'{}')) x where x like 'search_path=%') order by 1`));
R.anonExecuta = (await q(`select distinct p.proname n, p.prosecdef d from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prokind='f' and p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'EXECUTE') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') order by 1`));
R.anonExecutaForaDaLista = R.anonExecuta.filter((f) => !ANON_PERMITIDAS.has(f.n)).map((f) => f.n);
R.publicExecutaDefiner = (await q(`select distinct p.proname n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prosecdef and p.prokind='f' and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') order by 1`)).map((r) => r.n);
R.politicasAnonEscrita = (await q(`select tablename t, policyname p, cmd, qual, with_check from pg_policies where schemaname='public' and cmd in ('INSERT','UPDATE','DELETE','ALL') and (roles::text like '%anon%' or roles::text like '%public%') and not (coalesce(qual,'') || coalesce(with_check,'') ~* '(auth\\.uid\\(\\)|is_house_owner|admin_can|staff_perm|staff_row|house_visible_to_me)') order by 1,2`));
R.politicasEscritaSempreVerdadeira = (await q(`select tablename t, policyname p, cmd, roles::text r from pg_policies where schemaname='public' and cmd in ('INSERT','UPDATE','DELETE','ALL') and (coalesce(qual,'true') in ('true','(true)') and coalesce(with_check,'true') in ('true','(true)')) order by 1,2`));
R.viewsSemInvoker = (await q(`select c.relname n from pg_class c join pg_namespace s on s.oid=c.relnamespace where s.nspname='public' and c.relkind='v' and not exists (select 1 from unnest(coalesce(c.reloptions,'{}')) o where o like 'security_invoker=%true%' or o like 'security_invoker=on') and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('authenticated', c.oid, 'SELECT')) order by 1`)).map((r) => r.n);
R.politicasLeituraAnon = (await q(`select tablename t, policyname p, qual from pg_policies where schemaname='public' and cmd in ('SELECT','ALL') and (roles::text like '%anon%' or roles::text like '%public%') order by 1,2`));
R.autenticadoDefinerSemGuarda = (await q(`select p.proname n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prosecdef and p.prokind='f' and p.prorettype <> 'trigger'::regtype and has_function_privilege('authenticated', p.oid, 'EXECUTE') and p.prosrc !~* '(auth\\.uid\\(\\)|admin_can|is_house_owner|staff_perm|staff_row|member_my_house|handoff_actor|house_people_ctx|house_tasks_ctx|is_admin|is_event_owner|auth\\.role\\(\\)|service_role|current_user)' order by 1`)).map((r) => r.n);
R.triggersExecutaveis = (await q(`select distinct p.proname n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.prorettype='trigger'::regtype and (has_function_privilege('anon', p.oid,'EXECUTE') or has_function_privilege('authenticated', p.oid,'EXECUTE')) order by 1`)).map((r) => r.n);
await c.end(); const a = await admin(); await a.query('drop database if exists seg_audit with (force)'); await a.end();
R.autenticadoDefinerNaoRevisadas = R.autenticadoDefinerSemGuarda.filter((n) => !AUTENTICADO_REVISADAS.has(n));
const reprovas = [
  ['migrations com erro', R.migrationsComErro.length], ['tabelas sem RLS', R.tabelasSemRLS.length], ['anon com escrita em tabela', R.anonEscreve.length],
  ['funções SECURITY DEFINER sem search_path', R.definerSemSearchPath.length], ['funções chamáveis por anon fora da lista aceita', R.anonExecutaForaDaLista.length],
  ['políticas de escrita para anon/public', R.politicasAnonEscrita.length], ['funções DEFINER sem guarda reconhecível e não revisadas', R.autenticadoDefinerNaoRevisadas.length], ['políticas de escrita sempre verdadeiras', R.politicasEscritaSempreVerdadeira.length], ['views sem security_invoker acessíveis', R.viewsSemInvoker.length],
];
if (process.argv.includes('--json')) console.log(JSON.stringify(R, null, 1));
else {
  console.log(`tabelas sem RLS: ${R.tabelasSemRLS.length} ${R.tabelasSemRLS.join(',')}`);
  console.log(`anon com escrita: ${R.anonEscreve.length} ${JSON.stringify(R.anonEscreve)}`);
  console.log(`anon lê (grants SELECT): ${R.anonLe.length}: ${R.anonLe.join(',')}`);
  console.log(`SECURITY DEFINER sem search_path: ${R.definerSemSearchPath.length} ${JSON.stringify(R.definerSemSearchPath)}`);
  console.log(`anon executa: ${R.anonExecuta.length}; fora da lista aceita: ${R.anonExecutaForaDaLista.length} ${R.anonExecutaForaDaLista.join(',')}`);
  console.log(`PUBLIC executa SECURITY DEFINER: ${R.publicExecutaDefiner.length} ${R.publicExecutaDefiner.join(',')}`);
  console.log(`políticas de escrita p/ anon|public: ${JSON.stringify(R.politicasAnonEscrita)}`);
  console.log(`políticas de LEITURA alcançáveis sem login (${R.politicasLeituraAnon.length}):\n` + R.politicasLeituraAnon.map((x) => `  ${x.t}.${x.p}: ${String(x.qual).replace(/\s+/g, ' ').slice(0, 160)}`).join('\n'));
  console.log(`políticas de escrita sempre verdadeiras: ${JSON.stringify(R.politicasEscritaSempreVerdadeira)}`);
  console.log(`views sem security_invoker acessíveis: ${R.viewsSemInvoker.length} ${R.viewsSemInvoker.join(',')}`);
  console.log(`authenticated executa DEFINER sem guarda reconhecível (revisão individual): ${R.autenticadoDefinerSemGuarda.length} ${R.autenticadoDefinerSemGuarda.join(',')}`);
  console.log(`funções de gatilho executáveis por anon/authenticated: ${R.triggersExecutaveis.length}`);
}
const falhas = reprovas.filter(([, n]) => n > 0);
for (const [n, v] of reprovas) console.log(`${v === 0 ? 'PASS' : 'FAIL'} ${n}: ${v}`);
process.exit(falhas.length ? 1 : 0);

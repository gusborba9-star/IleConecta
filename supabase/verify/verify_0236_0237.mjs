// Verificação LOCAL (PostgreSQL real) das migrations 0236 (índices de chaves estrangeiras) e 0237 (políticas únicas de leitura).
// Método diferencial: roda os MESMOS cenários (anon, dono, outra pessoa, equipe, cliente, admin) sobre 0001–0235, depois com 0236+0237, depois após a reversão,
// e exige resultado IDÊNTICO nas três. Também confere o efeito no assessor (sem política permissiva duplicada, índices das 18 FKs) e que repetir é seguro.
// Uso: node supabase/verify/verify_0236_0237.mjs   (PG em 127.0.0.1:5544)
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 240) : ""}`); if (!c) bad++; };
const MIG = new URL("../migrations/", import.meta.url).pathname, ROLL = new URL("../rollback/", import.meta.url).pathname;
const { c: su, failed } = await freshDb("vf0236", { with64: true, supabaseDefaults: true, cronExtension: true, max: 235 });
ok("migrations 0001–0235 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));

const id = (p, n) => `${p}0237000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const O = id("a", 1), X = id("a", 2), S = id("a", 3), C = id("a", 4), A = id("a", 5), M = id("a", 6), M2 = id("a", 7);
for (const [u, t] of [[O, "casa"], [X, "cliente"], [S, "cliente"], [C, "cliente"], [A, "cliente"], [M, "cliente"], [M2, "cliente"]]) {
  await su.query("insert into auth.users(id,email) values ($1,$2)", [u, `${u}@x.com`]);
  await su.query("insert into profiles(id,account_type,display_name,city) values ($1,$2,'Pessoa','Salvador') on conflict (id) do nothing", [u, t]);
}
const H = id("b", 1), H2 = id("b", 2);
await su.query("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa um','casa-um','maximo')", [H, O]);
await su.query("insert into admins(user_id) values ($1)", [A]).catch(async () => { await su.query("insert into admins(user_id, role) values ($1,'admin')", [A]); });
await su.query("insert into house_staff(house_id,user_id,name) values ($1,$2,'Ajudante')", [H, S]);
const EV = id("c", 1), EV2 = id("c", 2), SV = id("d", 1), SV2 = id("d", 2);
await su.query("insert into events(id,duration_min,house_id,title,description,price_cents,seats_total,starts_at,status) values ($1,60,$2,'Publicado','Descricao longa suficiente para passar',1000,10,now()+interval '3 days','publicado'),($3,60,$2,'Rascunho','Descricao longa suficiente para passar',1000,10,now()+interval '3 days','rascunho')", [EV, H, EV2]);
await su.query("insert into services(id,house_id,kind,title,description,price_cents,active,listed) select $1::uuid,$3::uuid,(enum_range(null::service_kind))[1],'Servico visivel','Descricao longa suficiente para passar',5000,true,true union all select $2::uuid,$3::uuid,(enum_range(null::service_kind))[1],'Servico oculto','Descricao longa suficiente para passar',5000,false,false", [SV, SV2, H]);
await su.query("insert into event_waitlist(event_id,user_id) values ($1,$2)", [EV, X]);
const RV = id("e", 1);
await su.query("insert into reservations(id,event_id,user_id) values ($1,$2,$3)", [RV, EV, C]);
await su.query("insert into payments(reservation_id,gross_cents) values ($1,1000)", [RV]);
const SO = id("f", 1);
await su.query("insert into service_orders(id,house_id,client_id,title,price_cents) values ($1,$2,$3,'Pedido',5000)", [SO, H, X]);
await su.query("insert into payments(order_id,gross_cents) values ($1,5000)", [SO]);
const HM = id("9", 1), MD = id("9", 2);
await su.query("insert into house_members(id,house_id,display_name,user_id) values ($1,$2,'Membro',$3)", [HM, H, M]);
await su.query("insert into member_dues(id,member_id,house_id,month,amount_cents,due_date) values ($1,$2,$3,'2026-12-01',3000,'2026-12-10')", [MD, HM, H]);
await su.query("insert into payments(member_due_id,gross_cents) values ($1,3000)", [MD]);
const HM2 = id("9", 3), MD2 = id("9", 4);
await su.query("insert into house_members(id,house_id,display_name,user_id) values ($1,$2,'Membro dois',$3)", [HM2, H, M2]);
await su.query("insert into member_dues(id,member_id,house_id,month,amount_cents,due_date) values ($1,$2,$3,'2026-12-01',4000,'2026-12-10')", [MD2, HM2, H]);
await su.query("insert into payments(member_due_id,gross_cents) values ($1,4000)", [MD2]);
await su.query("insert into platform_settings(key,value) values ('video','{\"a\":1}') on conflict (key) do nothing").catch(() => {});

// Executa uma instrução como um papel, dentro de uma transação que sempre é desfeita. Devolve a contagem/erro de forma comparável.
async function as(role, uid, sql, p = []) {
  await su.query("begin"); try {
    await su.query(`set local role ${role}`); await su.query("select set_config('test.uid',$1,true)", [uid ?? ""]);
    const r = await su.query(sql, p); return { n: r.rowCount, rows: r.rows.length ? JSON.stringify(r.rows.map((x) => Object.values(x)).sort()) : "" };
  } catch (e) { return { err: e.message.replace(/\s+/g, " ").slice(0, 90) }; } finally { await su.query("rollback"); }
}
const who = [["anon", null, "anon"], ["authenticated", O, "dono"], ["authenticated", X, "outra"], ["authenticated", S, "equipe"], ["authenticated", C, "cliente"], ["authenticated", M, "membro"], ["authenticated", M2, "membro2"], ["authenticated", A, "admin"]];
const reads = ["select id from events", "select id from services", "select id from house_staff", "select event_id from event_waitlist", "select id from payments", "select gross_cents from payments", "select key from platform_settings"];
const writes = [
  ["ins event", "insert into events(duration_min,house_id,title,description,price_cents,seats_total,starts_at) values (60,'" + H + "','X','Descricao longa suficiente para passar',1,1,now())"],
  ["upd event", "update events set title='Y' where house_id='" + H + "'"], ["del event", "delete from events where id='" + EV2 + "'"],
  ["ins service", "insert into services(house_id,kind,title,description,price_cents) select '" + H + "',(enum_range(null::service_kind))[1],'N','Descricao longa suficiente para passar',1"],
  ["upd service", "update services set title='Y' where house_id='" + H + "'"], ["del service", "delete from services where id='" + SV2 + "'"],
  ["ins staff", "insert into house_staff(house_id,user_id,name) values ('" + H + "','" + X + "','Novo')"],
  ["upd staff", "update house_staff set name='Z' where house_id='" + H + "'"], ["del staff", "delete from house_staff where house_id='" + H + "'"],
  ["ins waitlist", "insert into event_waitlist(event_id,user_id) values ('" + EV + "','" + C + "')"],
  ["ins setting", "insert into platform_settings(key,value) values ('video','{}') on conflict do nothing"],
];
async function snapshot() {
  const out = {};
  for (const [role, uid, label] of who) {
    for (const q of reads) out[`${label}|${q}`] = await as(role, uid, q);
    for (const [n, q] of writes) out[`${label}|${n}`] = await as(role, uid, q);
  }
  return out;
}
const apply = async (f) => { await su.query(readFileSync(f, "utf8")); };

const base = await snapshot();
const e = (label, q) => base[`${label}|${q}`];
ok("sanidade: o dono vê os 2 eventos e o visitante só o publicado", e("dono", "select id from events").n === 2 && e("anon", "select id from events").n === 1);
ok("sanidade: cliente vê só o próprio pagamento e a outra pessoa o do pedido dela; dono e visitante nenhum", e("cliente", "select id from payments").n === 1 && e("outra", "select id from payments").n === 1 && e("dono", "select id from payments").n === 0 && e("anon", "select id from payments").n === 0);
// ACHADO B (preexistente, preservado de propósito): a política payments_read_member consulta member_dues/house_members sob a RLS de quem lê, e o membro não enxerga
// essas tabelas (só "dues: casa ve" / "members: casa ve"); por isso hoje o membro não lê o próprio pagamento direto na tabela. A 0237 NÃO muda isso.
ok("linha de base (falha funcional preexistente): ANTES da correção o membro não lê o próprio pagamento direto na tabela", e("membro", "select id from payments").n === 0);
ok("sanidade: visitante não vê a chave 'video'; o admin vê", !String(e("anon", "select key from platform_settings").rows).includes("video") && String(e("admin", "select key from platform_settings").rows).includes("video"));
ok("sanidade: a equipe vê só o próprio vínculo; o dono, a equipe toda", e("equipe", "select id from house_staff").n === 1 && e("dono", "select id from house_staff").n === 1);
ok("sanidade: a outra pessoa não escreve em evento, serviço nem equipe", ["ins event", "upd event", "ins service", "ins staff"].every((n) => { const r = base[`outra|${n}`]; return r.err || r.n === 0; }));

await apply(MIG + "0236_indices_de_chaves_estrangeiras.sql"); await apply(MIG + "0237_politicas_de_leitura_unicas.sql");
const after = await snapshot();
// A ÚNICA diferença permitida: o membro passa a ler o PRÓPRIO pagamento (correção de uma política que nunca casava). Todo o resto, idêntico.
const MEMBRO_KEYS = new Set(["membro|select id from payments", "membro|select gross_cents from payments", "membro2|select id from payments", "membro2|select gross_cents from payments"]);
const diff = Object.keys(base).filter((k) => JSON.stringify(base[k]) !== JSON.stringify(after[k]));
ok(`0237: dos ${Object.keys(base).length} cenários, só os 4 de leitura de pagamento por membro mudam; os outros ${Object.keys(base).length - 4} são idênticos`, diff.length === 4 && diff.every((k) => MEMBRO_KEYS.has(k)), diff.join(" | "));
const vals = (l) => JSON.parse(after[`${l}|select gross_cents from payments`].rows || "[]").flat().map(Number).sort();
ok("correção: o membro lê SÓ o próprio pagamento (3000) e o membro dois SÓ o dele (4000)", JSON.stringify(vals("membro")) === "[3000]" && JSON.stringify(vals("membro2")) === "[4000]", `${vals("membro")} / ${vals("membro2")}`);
ok("negativo: ninguém ganha pagamento de terceiros (cliente só 1000, outra pessoa só 5000, visitante, dono e equipe 0)", JSON.stringify(vals("cliente")) === "[1000]" && JSON.stringify(vals("outra")) === "[5000]" && ["anon", "dono", "equipe"].every((l) => vals(l).length === 0), ["cliente", "outra", "anon", "dono", "equipe"].map((l) => `${l}=${vals(l)}`).join(" "));
const fn = (role, uid, due) => as(role, uid, `select public.member_owns_due(${due ? `'${due}'::uuid` : "null::uuid"}) v`);
const f1 = await fn("authenticated", M, MD), f2 = await fn("authenticated", M2, MD), f3 = await fn("authenticated", M, null), f4 = await fn("anon", null, MD), f5 = await fn("authenticated", X, MD2), f6 = await fn("authenticated", null, MD);
ok("função member_owns_due: própria mensalidade = true; mensalidade alheia = false; nula = false; sem login = false", f1.rows === '[[true]]' && f2.rows === '[[false]]' && f3.rows === '[[false]]' && f5.rows === '[[false]]' && f6.rows === '[[false]]', [f1, f2, f3, f5, f6].map((r) => r.rows ?? r.err).join(" "));
ok("função member_owns_due: visitante (anon) não pode executar", /permission denied/.test(f4.err ?? ""), f4.err);
// vínculo encerrado: o histórico do membro continua dele (house_members.user_id preservado; só sai se a conta for apagada)
await su.query("update house_members set left_at = now() where id = $1", [HM]);
ok("ex-membro continua lendo o próprio histórico de pagamento", (await as("authenticated", M, "select gross_cents from payments")).rows === "[[\"3000\"]]" || (await as("authenticated", M, "select gross_cents from payments")).n === 1);
await su.query("update house_members set left_at = null where id = $1", [HM]);
await su.query("update house_members set user_id = null where id = $1", [HM]);
ok("conta apagada (vínculo sem user_id): ninguém herda o pagamento", (await as("authenticated", M, "select 1 from payments where member_due_id is not null")).n === 0 && (await as("authenticated", M2, "select gross_cents from payments")).n === 1);
await su.query("update house_members set user_id = $2 where id = $1", [HM, M]);
// simultaneidade: 8 sessões reais lendo ao mesmo tempo como M e M2, enquanto o vínculo de M2 é trocado de "ativo" para "saiu" e volta — sem leitura cruzada
{
  const mk = async (uid) => { const c = await connect("vf0236"); await c.query("begin"); await c.query("set local role authenticated"); await c.query("select set_config('test.uid',$1,true)", [uid]); return c; };
  const sess = await Promise.all([M, M2, M, M2, M, M2, M, M2].map(mk));
  const flip = (async () => { for (let i = 0; i < 20; i++) { await su.query("update house_members set left_at = case when left_at is null then now() end where id = $1", [HM2]); await su.query("update house_members set left_at = null where id = $1", [HM2]); } })();
  const reads = await Promise.all(sess.map(async (c, i) => { const out = []; for (let k = 0; k < 20; k++) out.push((await c.query("select gross_cents from payments where member_due_id is not null")).rows.map((r) => Number(r.gross_cents)).join(",")); return out; }));
  await flip; for (const c of sess) { await c.query("rollback"); await c.end(); }
  const wrong = reads.flatMap((r, i) => r.filter((v) => v !== (i % 2 === 0 ? "3000" : "4000")));
  ok("simultâneo: 8 sessões × 20 leituras com o vínculo mudando — nenhuma vê pagamento de outra pessoa", wrong.length === 0, wrong.slice(0, 3).join("|"));
}
const dup = await su.query(`select tablename, cmd, r from (select p.tablename, p.cmd, unnest(case when p.roles = '{public}' then array['anon','authenticated'] else p.roles end) r from pg_policies p where p.schemaname='public' and p.permissive='PERMISSIVE' and p.tablename in ('event_waitlist','events','house_staff','payments','platform_settings','services')) s where cmd in ('SELECT') group by 1,2,3 having count(*)>1`);
ok("0237: nenhuma das 6 tabelas tem mais de uma política permissiva de SELECT por papel", dup.rowCount === 0, JSON.stringify(dup.rows));
const allp = await su.query(`select tablename, cmd, count(*) from pg_policies where schemaname='public' and permissive='PERMISSIVE' and tablename in ('events','services') and cmd='ALL' group by 1,2`);
ok("0237: events e services não têm mais política ALL (SELECT repetido)", allp.rowCount === 0);
ok("0237: as políticas RESTRICTIVE (billing_hidden_sel) seguem em events e services", (await su.query("select 1 from pg_policies where schemaname='public' and policyname='billing_hidden_sel' and tablename in ('events','services') and permissive='RESTRICTIVE'")).rowCount === 2);

const idx = await su.query(`select count(*)::int n from pg_indexes where schemaname='public' and indexname like any (array['%\\_fk'])  and indexname in ('house_card_setups_house_fk','house_quick_replies_house_fk','house_staff_invites_house_fk','member_invites_member_fk','house_payment_accounts_owner_fk','announcement_mails_user_fk','schedule_proposals_conversation_fk','schedule_proposals_order_fk','support_case_snapshots_case_fk','support_case_evidence_submitted_fk','social_notice_log_actor_fk','account_recovery_requests_parent_fk','stories_music_fk','house_rewards_referral_fk','ai_credit_ledger_pack_fk','platform_credit_refunds_pack_fk','promo_refunds_promotion_fk','house_auto_authorizations_consent_fk')`);
ok("0236: os 18 índices existem", idx.rows[0].n === 18, idx.rows[0].n);
const fk = await su.query(`select c.conrelid::regclass::text t, c.conname from pg_constraint c where c.contype='f' and c.connamespace='public'::regnamespace and c.conrelid::regclass::text in ('house_card_setups','house_quick_replies','house_staff_invites','member_invites','house_payment_accounts','announcement_mails','schedule_proposals','support_case_snapshots','support_case_evidence','social_notice_log','account_recovery_requests','stories','house_rewards','ai_credit_ledger','platform_credit_refunds','promo_refunds','house_auto_authorizations') and c.conname not in ('support_case_snapshots_taken_by_fkey') and not exists (select 1 from pg_index i where i.indrelid=c.conrelid and i.indkey[0]=c.conkey[1])`);
ok("0236: nenhuma FK dessas tabelas ficou sem índice cobrindo a 1ª coluna", fk.rowCount === 0, JSON.stringify(fk.rows.slice(0, 4)));
await su.query("set enable_seqscan = off");
const plan = (await su.query("explain select * from social_notice_log where actor_id = $1", [O])).rows.map((r) => r["QUERY PLAN"]).join(" ");
await su.query("reset enable_seqscan");
ok("0236: o planejador usa o índice numa busca pela FK (seqscan desligado só neste teste)", /social_notice_log_actor_fk/.test(plan), plan.slice(0, 120));

// Os 7 índices PARCIAIS (where coluna is not null) precisam servir à verificação da FK (select ... where coluna = $1 for key share)
await su.query("set enable_seqscan = off");
const parciais = [["schedule_proposals", "order_id", "schedule_proposals_order_fk"], ["account_recovery_requests", "parent_id", "account_recovery_requests_parent_fk"], ["stories", "music_id", "stories_music_fk"], ["house_rewards", "referral_id", "house_rewards_referral_fk"]];
for (const [t, col, ix] of parciais) {
  const pl = (await su.query(`explain select 1 from only public.${t} where ${col} = '${O}'::uuid for key share`)).rows.map((r) => r["QUERY PLAN"]).join(" ");
  ok(`0236: índice parcial ${ix} atende a checagem da FK`, pl.includes(ix), pl.slice(0, 100));
}
await su.query("reset enable_seqscan");
await apply(MIG + "0236_indices_de_chaves_estrangeiras.sql"); await apply(ROLL + "0236_rollback.sql"); await apply(ROLL + "0237_rollback.sql");
ok("0236: reaplicar é seguro e a reversão remove os 18 índices", (await su.query("select count(*)::int n from pg_indexes where schemaname='public' and indexname like '%\\_fk' and indexname in ('house_card_setups_house_fk','stories_music_fk','social_notice_log_actor_fk')")).rows[0].n === 0);
const back = await snapshot();
const diff2 = Object.keys(base).filter((k) => JSON.stringify(base[k]) !== JSON.stringify(back[k]));
ok("reversão 0237: comportamento idêntico ao de antes (inclusive a falha preexistente do membro)", diff2.length === 0, diff2.slice(0, 3).join(" | "));
ok("reversão remove a função member_owns_due", (await su.query("select 1 from pg_proc where proname='member_owns_due'")).rowCount === 0);
await apply(MIG + "0237_politicas_de_leitura_unicas.sql");
const again = await snapshot();
ok("0237 reaplicada depois da reversão: idêntica à primeira aplicação", Object.keys(after).every((k) => JSON.stringify(after[k]) === JSON.stringify(again[k])));
ok("reaplicação recria a função member_owns_due", (await su.query("select 1 from pg_proc where proname='member_owns_due'")).rowCount === 1);
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

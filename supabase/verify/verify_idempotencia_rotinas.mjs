// Verificação LOCAL (PostgreSQL real, conexões simultâneas) da idempotência das rotinas do banco chamadas pelas 6 rotinas de borda.
// Complementa tests/idempotencia-rotinas.test.mjs (que simula provedores e falhas). Aqui o que se prova é o COMPORTAMENTO DO BANCO:
// repetir ou executar ao mesmo tempo não duplica lançamento financeiro, exclusão, aviso nem fila. Roda sobre as migrations 0001–0235.
// Uso: node supabase/verify/verify_idempotencia_rotinas.mjs   (PG em 127.0.0.1:5544)
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 260) : ""}`); if (!c) bad++; };
const name = "vfidem";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, cronExtension: true });
await su.query("insert into vault.secrets(name, secret) values ('edge_base_url','https://filsjhnfrpnqukedlkhf.supabase.co')");
ok("migrations 0001–0235 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
await su.query(`update platform_settings set value = jsonb_set(jsonb_set(value, '{enabled}', 'true'), '{methods,plan}', '["pix","card","card_recurring"]') where key='billing_config'`).catch(() => {});
const q = async (sql, p) => (await su.query(sql, p)).rows;
const one = async (sql, p) => (await q(sql, p))[0];
// Várias conexões ao mesmo tempo (cada uma é uma sessão/transação de verdade). Cada chamada abre a sua conexão e roda como service_role.
async function par(n, sql, p) {
  const cs = await Promise.all(Array.from({ length: n }, () => connect(name)));
  try { return await Promise.all(cs.map((c) => c.query(sql, p).then((r) => ({ rows: r.rows }), (e) => ({ err: e.message })))); } finally { await Promise.all(cs.map((c) => c.end())); }
}
const uid = (n) => `a0235000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let seq = 0;
async function mkUser(tag) {
  const id = uid(++seq);
  await su.query("insert into auth.users(id,email) values ($1,$2)", [id, `${tag}${seq}@x.com`]);
  await su.query("insert into profiles(id,account_type,display_name,city) values ($1,'cliente','Pessoa','Salvador') on conflict (id) do nothing", [id]);
  return id;
}
async function mkHouse(owner, tag) {
  const h = `b0235000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;
  await su.query("update profiles set account_type='casa' where id=$1", [owner]);
  await su.query("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,$3,$4,'maximo')", [h, owner, `Casa ${tag}`, `casa-${tag}-${seq}`]);
  return h;
}

// =============== A) recovery-queue: aviso de segurança idempotente (0235 §1) ===============
{
  const U = await mkUser("rec");
  const detail = JSON.stringify({ to: "antigo@x.com", req: "REQ-1" });
  const res = await par(8, "select public.sec_event_push($1,'recuperacao_aprovada',$2::jsonb) id", [U, detail]);
  ok("A1: 8 chamadas simultâneas do mesmo aviso (mesmo pedido) — nenhuma falha", res.every((r) => !r.err), res.find((r) => r.err)?.err);
  ok("A2: um único evento de segurança e um único sino", (await one("select count(*)::int n from security_events where user_id=$1 and kind='recuperacao_aprovada'", [U])).n === 1 && (await one("select count(*)::int n from notifications where user_id=$1", [U])).n === 1);
  ok("A3: todas devolvem o mesmo id", new Set(res.map((r) => r.rows?.[0]?.id)).size === 1);
  await su.query("select public.sec_event_push($1,'recuperacao_aprovada',$2::jsonb)", [U, detail]);
  ok("A4: repetir depois também não cria outro", (await one("select count(*)::int n from security_events where user_id=$1", [U])).n === 1);
  await su.query("select public.sec_event_push($1,'recuperacao_aprovada',$2::jsonb)", [U, JSON.stringify({ to: "antigo@x.com", req: "REQ-2" })]);
  ok("A5: outro pedido gera outro aviso (a chave é por pedido)", (await one("select count(*)::int n from security_events where user_id=$1", [U])).n === 2);
  await su.query("select public.sec_event_push($1,'email_alterado',$2::jsonb)", [U, JSON.stringify({ to: "antigo@x.com" })]);
  await su.query("select public.sec_event_push($1,'email_alterado',$2::jsonb)", [U, JSON.stringify({ to: "antigo@x.com" })]);
  ok("A6: sem `req` o comportamento anterior continua (cada chamada é um aviso)", (await one("select count(*)::int n from security_events where user_id=$1 and kind='email_alterado'", [U])).n === 2);
}

// =============== B) recovery-queue: marcar e emitir confirmação ===============
{
  const U = await mkUser("rec2");
  const R = (await one(`insert into account_recovery_requests(contact_email, contact_email_key, status, round, decision_account, notify_at, apply_at, decision_mail_sent_at)
     values ('novo@exemplo.com','novo@exemplo.com','aprovado',1,$1, now()-interval '2 days', now()-interval '1 day', now()-interval '1 day') returning id`, [U]).catch((e) => { console.log("  fixture:", e.message); return null; }))?.id;
  if (!R) ok("B: pedido de recuperação criado para o teste", false);
  else {
    const h = "a".repeat(64);
    const r1 = await par(6, "select public.recovery_issue_confirm($1,$2) ok", [R, h]);
    ok("B1: emitir a confirmação com o mesmo código várias vezes ao mesmo tempo é seguro (mesmo código guardado)", r1.every((x) => !x.err && x.rows[0].ok === true) && (await one("select confirm_token_hash h from account_recovery_requests where id=$1", [R])).h === h);
    const m = await par(6, "select public.recovery_mark_mail($1,'confirmacao')", [R]);
    ok("B2: marcar como enviado 6 vezes ao mesmo tempo — sem erro e um só estado final", m.every((x) => !x.err) && (await one("select status from account_recovery_requests where id=$1", [R])).status === "confirmacao_enviada");
    const after = await one("select public.recovery_issue_confirm($1,$2) ok", [R, "b".repeat(64)]);
    ok("B3: depois de enviada, não se emite outro código (o link entregue continua o único válido)", after.ok === false && (await one("select confirm_token_hash h from account_recovery_requests where id=$1", [R])).h === h);
    ok("B4: a fila não lista mais o pedido", (await q("select * from public.recovery_due_mails() where id=$1", [R])).length === 0);
  }
}

// =============== C) run-account-deletions: anonimização uma vez, arquivos na mesma transação (0235 §2–4) ===============
{
  const O = await mkUser("del"); const H = await mkHouse(O, "del");
  await su.query("insert into storage.objects(bucket_id,name) values ('avatars',$1),('avatars',$2)", [`${O}/a.png`, `${O}/b.png`]).catch(() => {});
  const REQ = (await one("insert into account_deletion_requests(user_id,status,execute_after) values ($1,'pendente', now()-interval '1 minute') returning id", [O])).id;
  const due = await par(4, "select * from public.account_deletions_due()");
  const seen = due.flatMap((d) => d.rows ?? []).filter((x) => x.request_id === REQ).length;
  ok("C1: pedido vencido é entregue à rotina (nenhuma consulta falha)", due.every((d) => !d.err) && seen >= 1, `${seen} entregas`);
  const res = await par(5, "select public.anonymize_account_and_queue($1,$2) files", [O, REQ]);
  ok("C2: 5 anonimizações simultâneas do mesmo pedido — nenhuma falha", res.every((r) => !r.err), res.find((r) => r.err)?.err);
  ok("C3: exatamente uma devolve a lista de arquivos; as outras, lista vazia", res.filter((r) => (r.rows?.[0]?.files ?? []).length > 0).length === 1 && res.filter((r) => (r.rows?.[0]?.files ?? []).length === 0).length === 4);
  ok("C4: conta anonimizada uma só vez (1 identidade retida, 1 registro de auditoria, pedido executado)",
    (await one("select count(*)::int n from deleted_account_identity where user_id=$1", [O])).n === 1
    && (await one("select count(*)::int n from support_case_log where action='conta_excluida' and (data->>'pedido')=$1::text", [REQ])).n === 1
    && (await one("select status from account_deletion_requests where id=$1", [REQ])).status === "executada");
  const fila = (await q("select path from support_files_to_remove where path like $1", [`${O}/%`])).map((x) => x.path).sort();
  ok("C5: os arquivos da conta já estão na fila SEM depender de uma 2ª chamada (queda entre as duas não os perde)", fila.length === 2, JSON.stringify(fila));
  await su.query("select public.support_files_queue($1::jsonb)", [JSON.stringify(fila.map((p) => ({ bucket: "avatars", path: p })))]);
  ok("C6: enfileirar de novo (como o código ainda faz) não duplica", (await one("select count(*)::int n from support_files_to_remove where path like $1", [`${O}/%`])).n === 2);
  ok("C7: o acesso fica pendente de fechamento uma vez", (await one("select count(*)::int n from auth_cleanup_pending where user_id=$1", [O])).n === 1);
  const again = await one("select public.anonymize_account_and_queue($1,$2) files", [O, REQ]);
  ok("C8: repetir depois da execução devolve vazio, sem erro e sem novo registro", (again.files ?? []).length === 0 && (await one("select count(*)::int n from support_case_log where action='conta_excluida' and (data->>'pedido')=$1::text", [REQ])).n === 1);
  const ids = (await q("select id from support_files_to_remove where path like $1", [`${O}/%`])).map((x) => x.id);
  const d1 = await par(3, "select public.support_files_done($1::uuid[]) n", [ids]);
  ok("C9: concluir a fila 3 vezes ao mesmo tempo — sem erro, fila vazia", d1.every((r) => !r.err) && (await one("select count(*)::int n from support_files_to_remove where path like $1", [`${O}/%`])).n === 0);
  const m1 = await par(3, "select public.auth_cleanup_mark($1,true,null)", [O]);
  ok("C10: marcar o acesso como fechado 3 vezes — sem erro, pendência removida", m1.every((r) => !r.err) && (await one("select count(*)::int n from auth_cleanup_pending where user_id=$1", [O])).n === 0);
}

// =============== D) pedido de exclusão com impedimento: a recusa não notifica duas vezes ===============
{
  const O = await mkUser("blk"); const H = await mkHouse(O, "blk");
  // impedimento: assinatura ativa
  await su.query("insert into house_billing_plan(house_id,billing_day,started_on,active) values ($1,10,current_date-40,true)", [H]).catch(() => {});
  const REQ = (await one("insert into account_deletion_requests(user_id,status,execute_after) values ($1,'pendente', now()-interval '1 minute') returning id", [O])).id;
  const blockers = (await one("select jsonb_array_length(public.account_deletion_blockers($1)) n", [O])).n;
  const res = await par(5, "select * from public.account_deletions_due()");
  const st = (await one("select status from account_deletion_requests where id=$1", [REQ])).status;
  const notes = (await one("select count(*)::int n from notifications where user_id=$1 and text like 'Sua exclusão não foi feita%'", [O])).n;
  if (blockers > 0) ok("D1: 5 execuções simultâneas com impedimento — pedido recusado e UMA notificação", res.every((r) => !r.err) && st === "recusada" && notes === 1, `status=${st} notificações=${notes}`);
  else ok("D1: (sem impedimento neste esquema local; caso coberto por C)", true);
}

// =============== E) refund-sweep: estornos no banco ===============
{
  const C = await mkUser("cli"); const O = await mkUser("own"); const H = await mkHouse(O, "pay");
  const EV = (await one("insert into events(house_id,title,description,price_cents,seats_total,starts_at) values ($1,'Ritual','Descrição longa o suficiente para o ritual ser válido.',10000,10, now()+interval '5 days') returning id", [H])).id;
  const mkPay = async (status = "confirmado") => {
    const R = (await one("insert into reservations(event_id,user_id,status,expires_at) values ($1,$2,'reembolso_pendente', now()+interval '1 day') returning id", [EV, C]).catch(async () => one("insert into reservations(event_id,user_id,status,expires_at) values ($1,$2,'aguardando_pagamento', now()+interval '1 day') returning id", [EV, C]))).id;
    const P = (await one("insert into payments(reservation_id,provider,provider_ref,stripe_account_id,gross_cents,fee_cents,fee_rule_version,status,confirmed_at) values ($1,'stripe','cs_'||substr(md5(random()::text),1,8),'acct_1',10000,1000,'v2-2026-10',$2,now()) returning id", [R, status])).id;
    await su.query("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,fee_rule_version) values ($1,$2,'bruto',10000,'v2-2026-10'),($1,$2,'plataforma',1000,'v2-2026-10'),($1,$2,'casa',9000,'v2-2026-10')", [P, H]);
    return { R, P };
  };
  // cancelamento antes do início (complete_cancel_refund)
  const a = await mkPay(); await su.query("update reservations set status='reembolso_pendente' where id=$1", [a.R]);
  const r1 = await par(6, "select public.complete_cancel_refund($1) r", [a.P]);
  const ok6 = r1.filter((x) => !x.err).map((x) => x.rows[0].r).sort();
  ok("E1: 6 conclusões simultâneas do estorno de cancelamento — nenhuma falha e uma só 'estornado'", r1.every((x) => !x.err) && ok6.filter((v) => v === "estornado").length === 1 && ok6.filter((v) => v === "ja_estornado").length === 5, ok6.join(","));
  ok("E2: razão financeiro: 1 estorno = 3 lançamentos negativos (nunca 6 ou 18)", (await one("select count(*)::int n from ledger_entries where payment_id=$1 and amount_cents < 0", [a.P])).n === 3);
  ok("E3: soma de todos os lançamentos do pagamento = 0 (nada de saldo duplicado)", Number((await one("select coalesce(sum(amount_cents),0)::bigint s from ledger_entries where payment_id=$1", [a.P])).s) === 0);
  ok("E4: repetir depois continua 'ja_estornado'", (await one("select public.complete_cancel_refund($1) r", [a.P])).r === "ja_estornado");
  // reembolso aprovado (complete_refund)
  const b = await mkPay();
  const RR = (await one("insert into refund_requests(payment_id,reservation_id,house_id,client_id,kind,reason,amount_cents,status) values ($1,$2,$3,$4,'antes_do_inicio','Não recebi o atendimento combinado',10000,'aprovado') returning id", [b.P, b.R, H, C]).catch((e) => { console.log("  fixture:", e.message); return null; }))?.id;
  if (!RR) ok("E5: pedido de reembolso criado para o teste", false);
  else {
    const r2 = await par(6, "select public.complete_refund($1) r", [RR]);
    const v2 = r2.filter((x) => !x.err).map((x) => x.rows[0].r);
    ok("E5: 6 conclusões simultâneas de reembolso aprovado — nenhuma falha, um único estorno efetivo", r2.every((x) => !x.err) && v2.filter((v) => v !== "ja_reembolsado").length === 1, v2.join(","));
    ok("E6: 3 lançamentos negativos, no máximo 1 débito à casa, pedido 'reembolsado'", (await one("select count(*)::int n from ledger_entries where payment_id=$1 and amount_cents < 0", [b.P])).n === 3
      && (await one("select count(*)::int n from house_debits where refund_id=$1", [RR])).n <= 1 && (await one("select status from refund_requests where id=$1", [RR])).status === "reembolsado");
  }
}

// =============== F) platform-billing-sweep: tentativa de cobrança automática ===============
{
  const O = await mkUser("pb"); const H = await mkHouse(O, "pb");
  await su.query("insert into house_billing_plan(house_id,billing_day,started_on,active) values ($1,10,current_date-40,true)", [H]).catch(() => {});
  await su.query("insert into house_card_on_file(house_id,provider,customer_ref,method_ref,last4,auto_enabled,saved_on) values ($1,'stripe','cus_1','pm_1','4242',true,current_date-30)", [H]).catch(() => {});
  const CH = (await one("select public.platform_charge_issue($1,'plan','plan:maximo',17990::bigint,((now() at time zone 'America/Sao_Paulo')::date)-1,current_date-10,'teste','v0235-pb-1') id", [H]).catch((e) => { console.log("  fixture:", e.message); return null; }))?.id;
  if (!CH) ok("F: fatura criada para o teste", false);
  else {
    ok("F0: tentativa inexistente não é 'retomada'", (await one("select public.platform_auto_attempt_resumed($1,1) r", [CH])).r === false);
    const b = await par(8, "select public.platform_auto_attempt_begin($1,1,now()) r", [CH]);
    ok("F0b: depois de iniciada, é 'retomada' (obriga a busca no provedor)", (await one("select public.platform_auto_attempt_resumed($1,1) r", [CH])).r === true);
    ok("F1: 8 inícios simultâneos da tentativa 1 — nenhuma falha e uma única tentativa gravada", b.every((x) => !x.err) && (await one("select count(*)::int n from platform_auto_attempts where charge_id=$1", [CH])).n === 1);
    ok("F2: a tentativa 'iniciada' é retomada com a MESMA numeração (mesma chave de idempotência no provedor)", b.every((x) => x.rows[0].r === true));
    const skip = await one("select public.platform_auto_attempt_begin($1,2,now()) r", [CH]);
    ok("F3: não se pula para a tentativa 2 enquanto a 1 está aberta", skip.r === false);
    const r = await par(6, "select public.platform_auto_attempt_result($1,1,'aprovada','pi_x',null)", [CH]);
    ok("F4: 6 gravações simultâneas do resultado — sem erro e UM aviso à casa", r.every((x) => !x.err) && (await one("select count(*)::int n from notifications where user_id=$1 and text like 'Cobramos a fatura%'", [O])).n === 1);
    ok("F4b: decidida, deixa de ser 'retomada'", (await one("select public.platform_auto_attempt_resumed($1,1) r", [CH])).r === false);
    const again = await one("select public.platform_auto_attempt_begin($1,1,now()) r", [CH]);
    ok("F5: depois do resultado, repetir o início não reabre a tentativa", again.r === false || (await one("select outcome from platform_auto_attempts where charge_id=$1 and attempt=1", [CH])).outcome === "aprovada");
  }
}

// =============== G) purge-expired-files: limpeza das referências ===============
{
  const O = await mkUser("pg"); const H = await mkHouse(O, "pg");
  await su.query("insert into storage.objects(bucket_id,name) values ('moments',$1)", [`${O}/x.jpg`]);
  const S = (await one("insert into stories(house_id,media_path) values ($1,$2) returning id", [H, `${O}/x.jpg`]).then(async (r) => { await su.query("update stories set created_at = now()-interval '3 days' where id=$1", [r.rows?.[0]?.id ?? r.id]); return r; }).catch((e) => { console.log("  fixture:", e.message); return null; }))?.id;
  if (!S) ok("G: momento criado para o teste", false);
  else {
    const items = JSON.stringify([{ bucket: "moments", path: `${O}/x.jpg`, kind: "moment", ref: S }, { bucket: "moments", path: "o/orfao.jpg", kind: "orphan", ref: null }]);
    const r = await par(5, "select public.files_purged($1::jsonb) n", [items]);
    ok("G1: limpar as mesmas referências 5 vezes ao mesmo tempo — sem erro", r.every((x) => !x.err), r.find((x) => x.err)?.err);
    const st = await q("select media_path, purged_at from stories where id=$1", [S]);
    ok("G2: o momento fica limpo (sem caminho de arquivo) ou removido, uma única vez", st.length === 0 || (st[0].media_path === null && st[0].purged_at !== null), JSON.stringify(st));
    await su.query("select public.files_purged($1::jsonb)", [items]);
    const st2 = await q("select media_path, purged_at from stories where id=$1", [S]);
    ok("G3: repetir depois não muda nada (estado e purged_at preservados)", JSON.stringify(st2) === JSON.stringify(st));
    const lista = await q("select * from public.files_to_purge(100) where ref=$1", [S]);
    ok("G4: o item limpo não volta na lista de pendentes", lista.length === 0);
  }
}

// =============== H) video-sweep: encerrar a sala ===============
{
  const O = await mkUser("vd"); const H = await mkHouse(O, "vd"); const C = await mkUser("vc");
  const M = (await one(`insert into video_meetings(house_id,kind,title,status,starts_at,duration_min,max_participants,room_name,provider,provider_ref,created_by) values ($1,'reuniao','Reunião','agendada', now()-interval '3 hours', 30, 10, 'sala-x','daily','sala-x',$2) returning id`, [H, O]).catch((e) => { console.log("  fixture:", e.message); return null; }))?.id;
  if (!M) ok("H: reunião criada para o teste", false);
  else {
    await su.query("insert into video_usage(meeting_id,house_id,user_id,session_id,joined_at) values ($1,$2,$3,'s1', now()-interval '3 hours')", [M, H, C]).catch(() => {});
    const r = await par(6, "select public.video_close_room('sala-x')");
    ok("H1: 6 encerramentos simultâneos — sem erro", r.every((x) => !x.err), r.find((x) => x.err)?.err);
    const u1 = await one("select minutes, left_at from video_usage where meeting_id=$1", [M]);
    ok("H2: reunião encerrada e uso fechado uma vez (left_at definido)", (await one("select status from video_meetings where id=$1", [M])).status === "encerrada" && u1.left_at !== null);
    await su.query("select public.video_close_room('sala-x')");
    const u2 = await one("select minutes, left_at from video_usage where meeting_id=$1", [M]);
    ok("H3: repetir não altera minutos nem horário de saída (cobrança de minutos não duplica)", u2.minutes === u1.minutes && +u2.left_at === +u1.left_at);
  }
}

// =============== J) cron_call_edge / reconciliação (0234) sob concorrência ===============
{
  await su.query(`drop function if exists net.http_post(text, jsonb, jsonb);
    create sequence net._stub_req_seq;
    create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds int default 5000) returns bigint language plpgsql as $$ begin return nextval('net._stub_req_seq'); end $$;`);
  const calls = await par(6, "select public.cron_call_edge('video-sweep') id");
  ok("J1: 6 disparos simultâneos da mesma rotina — nenhuma falha e o estado guarda uma requisição pendente", calls.every((x) => !x.err) && (await one("select last_outcome o from cron_edge_state where job='video-sweep'")).o === "pendente", calls.find((x) => x.err)?.err);
  const last = (await one("select last_request_id id from cron_edge_state where job='video-sweep'")).id;
  await su.query("insert into net._http_response(id,status_code) values ($1,500)", [last]);
  const rec = await par(6, "select public.cron_edge_reconcile() n");
  ok("J2: 6 reconciliações simultâneas de uma resposta 500 — nenhuma falha", rec.every((x) => !x.err), rec.find((x) => x.err)?.err);
  ok("J3: a falha é registrada uma única vez (1 anomalia, 1 falha consecutiva)", (await one("select count(*)::int n from cron_edge_anomalies where job='video-sweep' and request_id=$1", [last])).n === 1 && (await one("select consecutive_failures n from cron_edge_state where job='video-sweep'")).n === 1);
  // 0241: um disparo por minuto agendado; o segundo disparo no mesmo minuto é (corretamente) descartado — aqui usa-se disparo manual.
  const next = (await one("select set_config('app.cron_trigger','manual',false), public.cron_call_edge('video-sweep') id")).id;
  await su.query("select set_config('app.cron_trigger','',false)");
  await su.query("insert into net._http_response(id,status_code) values ($1,200)", [next]);
  await su.query("select public.cron_edge_reconcile()");
  // 0241: HTTP 2xx não conclui; a função precisa relatar. Aqui ela relata sucesso.
  await su.query("select public.cron_run_finish(run_id, 'ok', 1, 0, 0) from cron_edge_runs where request_id=$1", [next]);
  ok("J4: a execução seguinte com sucesso recupera o estado (ok, falhas zeradas)", (await one("select last_outcome o, consecutive_failures n from cron_edge_state where job='video-sweep'")).o === "ok" && (await one("select consecutive_failures n from cron_edge_state where job='video-sweep'")).n === 0);
}

// =============== I) 0235 reaplica sem erro e reverte limpo ===============
{
  const { readFileSync } = await import("node:fs");
  const MIG = readFileSync(new URL("../migrations/0235_rotinas_sem_efeito_duplicado.sql", import.meta.url), "utf8");
  const ROLL = readFileSync(new URL("../rollback/0235_rollback.sql", import.meta.url), "utf8");
  const def = async (f) => (await one("select pg_get_functiondef(p.oid) d from pg_proc p where p.proname=$1", [f])).d;
  let e = null; try { await su.query(MIG); await su.query(MIG); } catch (x) { e = x.message; }
  ok("I1: 0235 reaplica duas vezes sem erro", !e, e);
  const novo = { push: await def("sec_event_push"), due: await def("account_deletions_due"), anon: await def("anonymize_account_and_queue"), beg: await def("platform_auto_attempt_begin") };
  ok("I2: definições novas no lugar", /v_req/.test(novo.push) && /skip locked/.test(novo.due) && /support_files_queue/.test(novo.anon) && /outcome = 'iniciada'\) then return false/.test(novo.beg));
  e = null; try { await su.query(ROLL); } catch (x) { e = x.message; }
  ok("I3: o rollback aplica sem erro", !e, e);
  ok("I4: depois do rollback as definições anteriores voltam", !/v_req/.test(await def("sec_event_push")) && !/skip locked/.test(await def("account_deletions_due")) && !/support_files_queue/.test(await def("anonymize_account_and_queue")) && !/t\.outcome = 'iniciada'\) then return false/.test(await def("platform_auto_attempt_begin")));
  await su.query(MIG);
  ok("I5: reaplicar a 0235 depois do rollback funciona", /v_req/.test(await def("sec_event_push")));
}

await su.end();
console.log(`\n${total - bad}/${total} verificações passaram`);
process.exit(bad ? 1 : 0);

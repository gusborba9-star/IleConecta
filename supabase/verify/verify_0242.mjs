// Verificação LOCAL da 0242 (Connect: estorno parcial/total, comissão devolvida, contestação, fechamento sem duplicar).
import { readFileSync } from "node:fs";
import { freshDb, connect } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 220) : ""}`); if (!c) bad++; };
const name = "vf0242";
const { c: su, failed } = await freshDb(name, { with64: true, supabaseDefaults: true, max: 241 });
ok("migrations 0001–0241 aplicadas sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join(" | "));
const q = (c, sql, p) => c.query(sql, p).then((r) => ({ rows: r.rows, n: r.rowCount }), (e) => ({ err: e.message, code: e.code }));
const sv = (sql, p) => q(su, sql, p);
const as = async (role, uid, fn) => { const c = await connect(name); try { await c.query(`select set_config('test.uid',$1,false), set_config('test.role',$2,false)`, [uid ?? "", role]); await c.query(`set role ${role}`); return await fn(c); } finally { await c.end(); } };
const svc = (fn) => as("service_role", "", fn);

const mig = readFileSync(new URL("../migrations/0242_connect_fechamento_financeiro.sql", import.meta.url), "utf8");
const defBefore = (await sv("select md5(pg_get_functiondef('public.complete_refund(uuid)'::regprocedure)||pg_get_functiondef('public.complete_cancel_refund(uuid)'::regprocedure)) h")).rows[0].h;
const r1 = await sv(mig); ok("0242 aplica sem erro", !r1.err, r1.err);
const defAfter = (await sv("select md5(pg_get_functiondef('public.complete_refund(uuid)'::regprocedure)||pg_get_functiondef('public.complete_cancel_refund(uuid)'::regprocedure)) h")).rows[0].h;
ok("fechamentos (complete_refund/complete_cancel_refund) NÃO foram alterados (já lançam só o que falta)", defBefore === defAfter);
const r2 = await sv(mig); ok("0242 reaplica sem erro (idempotente)", !r2.err, r2.err);
ok("reaplicar não reescreve de novo (definição estável)", (await sv("select md5(pg_get_functiondef('public.complete_refund(uuid)'::regprocedure)||pg_get_functiondef('public.complete_cancel_refund(uuid)'::regprocedure)) h")).rows[0].h === defAfter);
ok("rotina diária cadastrada", (await sv("select count(*)::int n from cron_edge_calls where job='payments-reconcile' and body->>'action'='reconcile'")).rows[0].n === 1);
ok("endereço da rotina é RELATIVO (o projeto vem do segredo edge_base_url do cofre; nada de produção gravado na migration)", (await sv("select count(*)::int n from cron_edge_calls where job='payments-reconcile' and url like '/%'")).rows[0].n === 1 && !/filsjhnfrpnqukedlkhf/.test(mig));

// semente: casa, cliente, pedido de serviço e pagamentos confirmados (FKs relaxadas só na semente)
const H = "e0242000-0000-0000-0000-00000000000a", OWN = "e0242000-0000-0000-0000-00000000000b", CL = "e0242000-0000-0000-0000-00000000000c";
await sv("insert into auth.users(id,email) values ($1,'o@x.com'),($2,'c@x.com')", [OWN, CL]);
await sv("set session_replication_role = replica");
await sv("insert into houses(id,owner_id,name,slug,plan) values ($1,$2,'Casa','casa-0242','maximo')", [H, OWN]);
let seq = 0;
async function seedPay(gross = 10000, fee = 1500) {
  const id = `e0242000-0000-0000-0000-${String(++seq).padStart(12, "1")}`, o = `e0242000-0000-0000-0000-${String(seq).padStart(12, "2")}`;
  await sv("insert into service_orders(id,house_id,client_id,title,price_cents,status) values ($1,$2,$3,'Serviço',$4,'em_andamento')", [o, H, CL, gross]);
  await sv("insert into payments(id,gross_cents,fee_cents,order_id,status,provider,provider_ref,stripe_account_id) values ($1,$2,$3,$4,'confirmado','stripe',$5,'acct_1')", [id, gross, fee, o, `cs_${seq}`]);
  await sv("insert into ledger_entries(payment_id,house_id,entry_type,amount_cents,fee_rule_version,note) values ($1,$2,'bruto',$3,'fin-v1','conf'),($1,$2,'plataforma',$4,'fin-v1','conf'),($1,$2,'casa',$5,'fin-v1','conf')", [id, H, gross, fee, gross - fee]);
  return { id, o };
}
await sv("set session_replication_role = origin");
const sum = async (p, t) => Number((await sv("select coalesce(sum(amount_cents),0)::bigint s from ledger_entries where payment_id=$1 and entry_type=$2 and note <> 'conf'", [p, t])).rows[0].s);
const arr = (id, amt, tx) => JSON.stringify(id ? [{ id, balance_tx: tx, amount: amt }] : []);
const rec = (c, p, id, amt = 4000, mode = "test", fee = null) => q(c, "select ledger_record_refunds($1,$2,$3::jsonb,$4::jsonb) r", [p, mode, arr(id, amt, "txn_1000"), fee ? arr(fee[0], fee[1], "txn_f1000") : "[]"]);
const frec = (c, p, id, amt = 600, mode = "test") => q(c, "select ledger_record_refunds($1,$2,'[]'::jsonb,$3::jsonb) r", [p, mode, arr(id, amt, "txn_f1000")]);

// ---- estorno parcial concluído ----
const A = await seedPay();
let x = await svc((c) => rec(c, A.id, "re_a10000")); ok("estorno parcial concluído é lançado", x.rows?.[0].r === "registrado", x.err);
ok("parcial: bruto e casa debitados do valor real, sem tocar na comissão", (await sum(A.id, "bruto")) === -4000 && (await sum(A.id, "casa")) === -4000 && (await sum(A.id, "plataforma")) === 0);
x = await svc((c) => rec(c, A.id, "re_a10000")); ok("repetição do mesmo estorno não duplica", x.rows?.[0].r === "ja_registrado" && (await sum(A.id, "bruto")) === -4000);
x = await svc((c) => frec(c, A.id, "fre_a10000", 600)); ok("comissão devolvida de fato é lançada (plataforma devolve, casa recebe)", x.rows?.[0].r === "registrado" && (await sum(A.id, "plataforma")) === -600 && (await sum(A.id, "casa")) === -3400, x.err);
x = await svc((c) => frec(c, A.id, "fre_a10000", 600)); ok("repetição da devolução de comissão não duplica", x.rows?.[0].r === "ja_registrado");
x = await svc((c) => rec(c, A.id, "re_a_big0000", 7000)); ok("estorno que passaria do valor pago NÃO é lançado", x.rows?.[0].r === "excede_pago" && (await sum(A.id, "bruto")) === -4000);
x = await svc((c) => frec(c, A.id, "fre_a_big0000", 1000)); ok("devolução de comissão acima da comissão NÃO é lançada", x.rows?.[0].r === "excede_comissao");
const Z = await seedPay(); x = await svc((c) => rec(c, Z.id, "re_a10000", 4000, "live")); ok("mesmo id em outro modo é outro movimento", x.rows?.[0].r === "registrado" && (await sv("select count(*)::int n from ledger_entries where stripe_object_id='re_a10000'")).rows[0].n === 4);
// ---- fechamento por estorno total depois de parcial: lança só o que falta ----
await sv("update payments set status='confirmado' where id=$1", [A.id]);
const done = await svc((c) => q(c, "select complete_cancel_refund($1) r", [A.id]));
ok("fechamento total após parcial roda", !done.err, done.err);
ok("bruto total fecha exatamente no valor pago (sem duplicar o parcial)", (await sum(A.id, "bruto")) === -10000 && (await sum(A.id, "plataforma")) === -1500 && (await sum(A.id, "casa")) === -8500);
// ---- fechamento total sem nenhum movimento prévio = comportamento de antes ----
const B = await seedPay(); const done2 = await svc((c) => q(c, "select complete_cancel_refund($1) r", [B.id]));
ok("fechamento total sem parcial lança integral (bruto -10000, plataforma -1500, casa -8500)", !done2.err && (await sum(B.id, "bruto")) === -10000 && (await sum(B.id, "plataforma")) === -1500 && (await sum(B.id, "casa")) === -8500, done2.err);
// ---- parcial + comissão devolvida + restante via fechamento: total fecha ----
const C = await seedPay();
await svc((c) => rec(c, C.id, "re_c10000", 3000)); await svc((c) => frec(c, C.id, "fre_c10000", 450));
const done3 = await svc((c) => q(c, "select complete_cancel_refund($1) r", [C.id]));
ok("parcial + comissão + fechamento: bruto -10000, plataforma -1500, casa -8500", !done3.err && (await sum(C.id, "bruto")) === -10000 && (await sum(C.id, "plataforma")) === -1500 && (await sum(C.id, "casa")) === -8500, done3.err);
ok("fechamento não deixa linhas de valor zero", (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and amount_cents=0", [C.id])).rows[0].n === 0);
// estorno que chega depois do fechamento
x = await svc((c) => rec(c, C.id, "re_c_late0000", 1000)); ok("estorno depois do pagamento encerrado não lança de novo", x.rows?.[0].r === "pagamento_encerrado");
x = await svc((c) => frec(c, C.id, "fre_c_late0000", 100)); ok("devolução de comissão depois de encerrado não lança de novo", x.rows?.[0].r === "pagamento_encerrado");
// ---- estorno junto com a comissão devolvida; casa nunca fica negativa; total vai para o fechamento ----
const G = await seedPay();
x = await svc((c) => rec(c, G.id, "re_g10000", 9000)); ok("estorno maior que a parte da casa SEM comissão devolvida não é lançado ('aguarda_comissao')", x.rows?.[0].r === "aguarda_comissao" && (await sum(G.id, "bruto")) === 0);
x = await svc((c) => rec(c, G.id, "re_g10000", 9000, "test", ["fre_g10000", 1350])); ok("o mesmo estorno COM a devolução da comissão entra junto", x.rows?.[0].r === "registrado" && (await sum(G.id, "bruto")) === -9000 && (await sum(G.id, "plataforma")) === -1350 && (await sum(G.id, "casa")) === -7650);
x = await svc((c) => rec(c, G.id, "re_g_total0", 1000)); ok("estorno que zera o saldo restante vira 'total' (fechamento lança o restante)", x.rows?.[0].r === "total" && (await sum(G.id, "bruto")) === -9000);
const done4 = await svc((c) => q(c, "select complete_cancel_refund($1) r", [G.id]));
ok("fechamento do total: bruto -10000, plataforma -1500, casa -8500, sem linha zerada", !done4.err && (await sum(G.id, "bruto")) === -10000 && (await sum(G.id, "plataforma")) === -1500 && (await sum(G.id, "casa")) === -8500 && (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and amount_cents=0", [G.id])).rows[0].n === 0, done4.err);
x = await svc((c) => q(c, "select ledger_record_refunds($1,'test','[{\"id\":\"re_xx10000\",\"balance_tx\":\"txn_xx10000\",\"amount\":5}]','[]') r", [G.id])); ok("depois do total, qualquer estorno é 'pagamento_encerrado'", x.rows?.[0].r === "pagamento_encerrado");
// ---- concorrência ----
const D = await seedPay();
const res = await Promise.all(Array.from({ length: 20 }, () => svc((c) => rec(c, D.id, "re_conc0000", 1000))));
ok("20 chamadas concorrentes do mesmo estorno geram 2 linhas (bruto+casa) uma única vez", res.every((r) => !r.err) && res.filter((r) => r.rows[0].r === "registrado").length === 1 && (await sum(D.id, "bruto")) === -1000);
const res2 = await Promise.all(Array.from({ length: 12 }, (_, i) => svc((c) => rec(c, D.id, `re_par0000${i}`, 1000))));
ok("12 estornos distintos concorrentes (sem comissão devolvida): 7 lançados; os que deixariam a casa negativa ficam 'aguarda_comissao'", res2.every((r) => !r.err) && res2.filter((r) => r.rows[0].r === "registrado").length === 7 && res2.filter((r) => r.rows[0].r === "aguarda_comissao").length === 5 && (await sum(D.id, "bruto")) === -8000 && (await sum(D.id, "casa")) === -8000);
const E = await seedPay();
const mix = await Promise.all([...Array.from({ length: 4 }, (_, i) => svc((c) => rec(c, E.id, `re_mix0000${i}`, 1000))), svc((c) => q(c, "select complete_cancel_refund($1) r", [E.id]))]);
ok("parciais e fechamento total em paralelo: ledger fecha em exatamente -10000 de bruto", mix.every((r) => !r.err), mix.find((r) => r.err)?.err);
ok("   … e o total do bruto é exatamente o valor pago", (await sum(E.id, "bruto")) === -10000, String(await sum(E.id, "bruto")));
// ---- validações ----
for (const [n, f] of [["valor zero", (c) => rec(c, D.id, "re_z10000", 0)], ["valor negativo", (c) => rec(c, D.id, "re_z20000", -5)], ["id que não é de estorno", (c) => rec(c, D.id, "pi_12345")], ["modo inválido", (c) => rec(c, D.id, "re_z30000", 5, "prod")], ["modo desconhecido", (c) => rec(c, D.id, "re_z40000", 5, "desconhecido")], ["pagamento inexistente", (c) => rec(c, "e0242000-0000-0000-0000-0000000000ee", "re_z50000", 5)]])
  ok(`${n} recusado`, !!(await svc(f)).err);
ok("id de comissão inválido recusado", !!(await svc((c) => frec(c, D.id, "re_naoefee0000"))).err);
for (const role of ["anon", "authenticated"]) {
  ok(`${role} não lança estorno`, !!(await as(role, "", (c) => rec(c, D.id, "re_hack0000"))).err);
  ok(`${role} não lança comissão`, !!(await as(role, "", (c) => frec(c, D.id, "fre_hack0000"))).err);
  ok(`${role} não grava contestação`, !!(await as(role, "", (c) => q(c, "select payment_dispute_upsert('test','dp_hack','ch_1',null,'acct_1','needs_response','fraudulent',1,'brl',null,null,'{}')"))).err);
  ok(`${role} não lê contestações`, !!(await as(role, "", (c) => q(c, "select 1 from payment_disputes"))).err);
}
// ---- totais conferíveis (Stripe x livro) ----
const T = await seedPay(); await svc((c) => rec(c, T.id, "re_t10000", 2500, "test", ["fre_t10000", 375]));
const tt = (await svc((c) => q(c, "select * from ledger_refund_totals($1,'test')", [T.id]))).rows?.[0];
ok("totais de estorno e de comissão devolvida batem com o que foi lançado", Number(tt?.refunded_cents) === 2500 && Number(tt?.fee_refunded_cents) === 375, JSON.stringify(tt));
ok("totais ignoram outro modo", Number((await svc((c) => q(c, "select * from ledger_refund_totals($1,'live')", [T.id]))).rows?.[0].refunded_cents) === 0);
// ---- contestação ----
const F = await seedPay();
const up = (c, st, id = "dp_1") => q(c, "select payment_dispute_upsert('test',$1,'ch_1',$2,'acct_1',$3,'fraudulent',10000,'brl',now()+interval '7 days',now(),'{}') r", [id, F.id, st]);
ok("contestação nova persiste o ciclo", (await svc((c) => up(c, "needs_response"))).rows?.[0].r === "novo");
ok("estado mais avançado atualiza", (await svc((c) => up(c, "under_review"))).rows?.[0].r === "atualizado");
ok("evento fora de ordem (estado antigo) NÃO regride", (await svc((c) => up(c, "needs_response"))).rows?.[0].r === "ignorado_antigo" && (await sv("select status from payment_disputes where stripe_dispute_id='dp_1'")).rows[0].status === "under_review");
ok("encerrada (lost) registra data de fechamento", (await svc((c) => up(c, "lost"))).rows?.[0].r === "atualizado" && (await sv("select closed_at is not null c from payment_disputes where stripe_dispute_id='dp_1'")).rows[0].c === true);
ok("depois de encerrada, estado anterior não reabre", (await svc((c) => up(c, "under_review"))).rows?.[0].r === "ignorado_antigo");
const cres = await Promise.all(Array.from({ length: 15 }, () => svc((c) => up(c, "needs_response", "dp_conc"))));
ok("15 gravações concorrentes da mesma contestação: 1 linha, 1 'novo'", cres.every((r) => !r.err) && cres.filter((r) => r.rows[0].r === "novo").length === 1 && (await sv("select count(*)::int n from payment_disputes where stripe_dispute_id='dp_conc'")).rows[0].n === 1);
ok("contestação não gera NENHUM lançamento sozinha", (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note <> 'conf'", [F.id])).rows[0].n === 0);
const mv = (c, tx, cat, net, mode = "test") => q(c, "select ledger_record_dispute_movement($1,$2,'dp_1',$3,$4,$5) r", [F.id, mode, tx, cat, net]);
ok("retirada comprovada por transação real é lançada", (await svc((c) => mv(c, "txn_w10000", "dispute", -11500))).rows?.[0].r === "registrado" && (await sum(F.id, "ajuste")) === -11500);
ok("repetição da mesma transação não duplica", (await svc((c) => mv(c, "txn_w10000", "dispute", -11500))).rows?.[0].r === "ja_registrado" && (await sum(F.id, "ajuste")) === -11500);
ok("devolução (disputa ganha) comprovada é lançada", (await svc((c) => mv(c, "txn_r10000", "dispute_reversal", 10000))).rows?.[0].r === "registrado" && (await sum(F.id, "ajuste")) === -1500);
ok("sem transação real (id inválido) recusado", !!(await svc((c) => mv(c, "dp_1", "dispute", -5))).err && !!(await svc((c) => mv(c, null, "dispute", -5))).err);
ok("categoria desconhecida recusada", !!(await svc((c) => mv(c, "txn_x10000", "payout", -5))).err);
ok("sinal incompatível com a categoria recusado", !!(await svc((c) => mv(c, "txn_x20000", "dispute", 5))).err && !!(await svc((c) => mv(c, "txn_x30000", "dispute_reversal", -5))).err);
ok("valor zero recusado", !!(await svc((c) => mv(c, "txn_x40000", "dispute", 0))).err);
ok("a comissão da plataforma nunca é lançada por contestação", (await sum(F.id, "plataforma")) === 0);
const cm = await Promise.all(Array.from({ length: 15 }, () => svc((c) => mv(c, "txn_conc0000", "dispute", -300))));
ok("15 lançamentos concorrentes da mesma transação: 1 linha", cm.every((r) => !r.err) && (await sv("select count(*)::int n from ledger_entries where stripe_object_id='txn_conc0000'")).rows[0].n === 1);
// ---- prova de movimentação: id de estorno sozinho NÃO é prova (balance_transaction real obrigatória) ----
const PV = await seedPay();
const noTx = async (rs, fs) => (await svc((c) => q(c, "select ledger_record_refunds($1,'test',$2::jsonb,$3::jsonb) r", [PV.id, JSON.stringify(rs), JSON.stringify(fs)]))).rows?.[0]?.r;
ok("estorno SEM balance_transaction: nada lançado", (await noTx([{ id: "re_e10000", amount: 4000 }], [])) === "sem_balance_transaction" && (await sum(PV.id, "bruto")) === 0);
ok("estorno com balance_transaction inválida (não txn_): nada lançado", (await noTx([{ id: "re_e10000", balance_tx: "re_e10000", amount: 4000 }], [])) === "sem_balance_transaction" && (await noTx([{ id: "re_e10000", balance_tx: "", amount: 4000 }], [])) === "sem_balance_transaction");
ok("devolução de comissão SEM balance_transaction: nada lançado (nem o estorno que veio junto)", (await noTx([{ id: "re_e10000", balance_tx: "txn_e10000", amount: 4000 }], [{ id: "fre_e10000", amount: 600 }])) === "sem_balance_transaction" && (await sum(PV.id, "bruto")) === 0 && (await sum(PV.id, "plataforma")) === 0);
ok("com as duas evidências: lança", (await noTx([{ id: "re_e10000", balance_tx: "txn_e10000", amount: 4000 }], [{ id: "fre_e10000", balance_tx: "txn_fe10000", amount: 600 }])) === "registrado" && (await sum(PV.id, "bruto")) === -4000);
ok("a balance_transaction fica gravada em cada lançamento", (await sv("select count(*)::int n from ledger_entries where payment_id=$1 and note <> 'conf' and balance_transaction_id like 'txn_%'", [PV.id])).rows[0].n === 4);
// ---- cursor da conciliação diária ----
const claim = async (h = 20, lease = 120) => (await svc((c) => q(c, "select payments_reconcile_claim('payments-reconcile',$1,$2) r", [lease, h]))).rows[0].r;
const adv = (cur, done, retry, fin, rel) => svc((c) => q(c, "select payments_reconcile_advance('payments-reconcile',$1,$2,$3::jsonb,$4,$5)", [cur, done, JSON.stringify(retry), fin, rel]));
await sv("set session_replication_role = replica");
for (let i = 1; i <= 7; i++) { const o = `e0242000-0000-0000-0000-${String(900 + i).padStart(12, "3")}`; await sv("insert into service_orders(id,house_id,client_id,title,price_cents,status) values ($1,$2,$3,'Serviço',1000,'em_andamento')", [o, H, CL]); const r = await sv("insert into payments(id,gross_cents,fee_cents,status,provider,provider_ref,stripe_account_id,order_id) values (gen_random_uuid(),1000,150,'confirmado','stripe',$1,$2,$3)", [`cs_acc${i}`, `acct_c${i}`, o]); if (r.err) console.log("seed", r.err); }
await sv("set session_replication_role = origin");
const accs = async (after, lim = 3) => (await svc((c) => q(c, "select * from payments_reconcile_accounts($1, $2)", [after, lim]))).rows.map((r) => r.payments_reconcile_accounts);
// conta com cobrança ANTIGA (400 dias), sem pagamento recente; e conta só cadastrada na casa (sem pagamento): ambas continuam elegíveis
await sv("set session_replication_role = replica");
const oOld = "e0242000-0000-0000-0000-000000000990"; await sv("insert into service_orders(id,house_id,client_id,title,price_cents,status) values ($1,$2,$3,'Serviço antigo',1000,'concluido')", [oOld, H, CL]);
const rOld = await sv("insert into payments(id,gross_cents,fee_cents,status,provider,provider_ref,stripe_account_id,order_id,created_at) values (gen_random_uuid(),1000,150,'confirmado','stripe','cs_old','acct_antiga',$1, now() - interval '400 days')", [oOld]); if (rOld.err) console.log("seed", rOld.err);
const rHa = await sv("insert into house_payment_accounts(house_id,owner_id,provider,stripe_account_id) values ($1,$2,'stripe','acct_so_cadastro')", [H, OWN]); if (rHa.err) console.log("seed", rHa.err);
await sv("set session_replication_role = origin");
const all = []; { let cur = null; for (let i = 0; i < 30; i++) { const pg = await accs(cur, 3); if (!pg.length) break; all.push(...pg); cur = pg.at(-1); } }
ok("contas elegíveis paginadas por chave (páginas de 3), sem repetir e sem pular", all.join() === [...new Set(all)].sort().join() && all.filter((a) => a.startsWith("acct_c")).length === 7);
ok("conta com cobrança antiga (400 dias) e sem pagamento recente CONTINUA elegível", all.includes("acct_antiga"));
ok("conta só cadastrada na casa (sem pagamento) é elegível", all.includes("acct_so_cadastro"));
ok("a seleção não depende de data: nenhuma assinatura de função recebe janela", (await sv("select count(*)::int n from pg_proc where proname='payments_reconcile_accounts' and pronargs=2")).rows[0].n === 1 && (await sv("select count(*)::int n from pg_proc where proname='payments_reconcile_accounts'")).rows[0].n === 1);
const c1 = await claim(); ok("1ª reserva abre ciclo novo", c1.status === "ok" && c1.novo_ciclo === true && c1.ciclo_aberto === true && c1.cursor === null);
ok("reserva enquanto a anterior vale: ocupado", (await claim()).status === "ocupado");
await adv("acct_c3", 3, [], false, true);
const c2 = await claim(); ok("retomada continua do cursor gravado (não do zero) e no mesmo ciclo", c2.status === "ok" && c2.novo_ciclo === false && c2.cursor === "acct_c3" && c2.started === c1.started);
await sv("update payment_reconcile_state set lease_until = now() - interval '1 second'");
const c3 = await claim(); ok("rodada que morreu no meio: reserva expira e o cursor é mantido", c3.status === "ok" && c3.cursor === "acct_c3");
await adv(null, 4, [{ a: "acct_c2", n: 1 }], true, true);
ok("ciclo completo e há conta para repetir: nova rodada só repete essa conta (sem listar tudo de novo)", (await claim()).ciclo_aberto === false);
await adv(null, 0, [], false, true);
ok("ciclo completo e em dia: não repete antes do intervalo", (await claim(20)).status === "em_dia");
const c5 = await claim(0); ok("passado o intervalo: novo ciclo, janela contígua (começa 1 h antes do ciclo anterior)", c5.status === "ok" && c5.novo_ciclo === true && new Date(c5.since) <= new Date(c1.started));
ok("estado do cursor inacessível a anon/authenticated", !!(await as("authenticated", "", (c) => q(c, "select * from payment_reconcile_state"))).err);
// ---- imutabilidade e histórico ----
ok("livro continua imutável (update recusado até para o dono do banco)", !!(await sv("update ledger_entries set amount_cents=amount_cents")).err);
ok("novas linhas Stripe têm modo, tipo de objeto e tipo de movimento", (await sv("select count(*)::int n from ledger_entries where stripe_object_id is not null and (mode not in ('test','live') or movement_type is null or stripe_object_type is null)")).rows[0].n === 0);
// ---- dependência de ordem: 0242 só aplica depois da 0241 ----
{
  const g = await freshDb("vf0242g", { with64: true, supabaseDefaults: true, max: 240 });
  const m0242 = readFileSync(new URL("../migrations/0242_connect_fechamento_financeiro.sql", import.meta.url), "utf8");
  const r1 = await g.c.query(m0242).then(() => null, (e) => e.message);
  ok("0242 aplicada SEM a 0241 é recusada com mensagem clara e nada fica pela metade", /exige a 0241/.test(r1 ?? "") && (await g.c.query("select to_regclass('public.payment_disputes') as t")).rows[0].t === null, r1);
  const m0241 = readFileSync(new URL("../migrations/0241_rotinas_resultado_por_execucao.sql", import.meta.url), "utf8");
  await g.c.query(m0241);
  const r2 = await g.c.query(m0242).then(() => null, (e) => e.message);
  ok("depois da 0241, a 0242 aplica", r2 === null, r2);
  await g.c.end();
}
console.log(`\n${total - bad}/${total} verificações passaram`);
await su.end(); process.exit(bad ? 1 : 0);

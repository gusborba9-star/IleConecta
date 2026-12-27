// Dinheiro em sequências aleatórias: compras, pagamentos, vencimentos, cancelamentos, estornos, disputas, avisos perdidos, repetidos e fora de ordem, quedas de rede.
// Depois a poeira baixa (só as rotinas agendadas rodam, nenhum aviso a mais) e o livro, os pedidos e o saldo da conta no Stripe SIMULADO têm de bater.
// Uso (com a bancada de pé): node tests/ensaio/dinheiro_aleatorio.mjs [semente] [passos]. A semente aparece no fim: a mesma semente repete a mesma sequência.
import { ctl, http, pessoa, rpc, sql, um } from "./cliente.mjs";
const SEMENTE = Number(process.argv[2] ?? 1), PASSOS = Number(process.argv[3] ?? 260); let x = SEMENTE * 2654435761 % 2 ** 32;
const sorte = () => { x |= 0; x = x + 0x6D2B79F5 | 0; let t = Math.imul(x ^ x >>> 15, 1 | x); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 2 ** 32; }, um_de = (l) => l[Math.floor(sorte() * l.length)];
let ruim = 0, n = 0; const ok = (t, c, d = "") => { n++; if (!c) ruim++; console.log(`${c ? "PASS" : "FAIL"} ${t}${c || !d ? "" : ` — ${JSON.stringify(d).slice(0, 1500)}`}`); };
if ((await ctl("objetos")).real) { console.log("Recusado: este teste só roda no simulador."); process.exit(2); }
const casa = await pessoa("Casa Sorte", "casa"), gente = []; for (const k of ["Ana", "Bia", "Caio", "Duda", "Eva"]) gente.push(await pessoa(`${k} Sorte`, "cliente"));
const hid = (await um("select id from houses where owner_id=$1", [casa.id])).id; await sql("update houses set plan='maximo' where id=$1", [hid]); const fn = (p, c) => http("/functions/v1/payments", p.tk, c); await fn(casa, { action: "onboard" });
const acct = (await um("select stripe_account_id a from house_payment_accounts where house_id=$1", [hid])).a; await sql("update house_payment_accounts set charges_enabled=true where house_id=$1", [hid]);
const st = async (metodo, caminho, form) => { const r = await ctl("stripe", { metodo, caminho, form, conta: acct }); return { s: r.status, j: r.corpo }; }, tudo = async (c) => (await st("GET", c)).j.data;
const rituais = []; const compras = [], feito = {}, conta = (k) => { feito[k] = (feito[k] ?? 0) + 1; };
const ops = {
  async comprar() {
    const p = um_de(gente), preco = 100 * (30 + Math.floor(sorte() * 400)) + Math.floor(sorte() * 100); let c;
    if (sorte() < 0.5) { const s = (await um("insert into services(house_id,kind,title,description,price_cents,delivery,active) values ($1,(enum_range(null::service_kind))[1],'Serviço sorteado','Serviço do teste aleatório.',$2,(select v from unnest(enum_range(null::service_delivery)) v where v::text<>'presencial' limit 1),true) returning id", [hid, preco])).id; c = { col: "order_id", tab: "service_orders", id: await rpc(p, "create_service_order", { p_service: s }), kind: "pedido" }; }
    else { if (!rituais.length || sorte() < 0.3) rituais.push((await um("insert into events(house_id,title,description,price_cents,seats_total,mode,starts_at,status,duration_min) values ($1,'Gira sorteada','Ritual do teste aleatório.',$2,2,'presencial',now()+interval '5 days'+($3||' hours')::interval,'publicado',60) returning id", [hid, preco, String(rituais.length * 2)])).id); c = { col: "reservation_id", tab: "reservations", id: await rpc(p, "reserve_event", { p_event: rituais.at(-1), p_answers: {} }), kind: "reserva" }; }
    const r = await fn(p, { action: "checkout", [c.col]: c.id }); if (r.s !== 200) throw new Error(`checkout ${r.s}`); const y = await um(`select id, provider_ref ref, gross_cents::int v from payments where ${c.col}=$1`, [c.id]); compras.push({ ...c, p, pid: y.id, cs: y.ref, v: y.v, pago: false });
  },
  async pagar() { const c = um_de(compras.filter((y) => !y.pago)); if (!c) return false; const tok = um_de(["tok_bypassPending", "tok_bypassPending", "tok_bypassPending", "tok_chargeDeclined", "tok_createDispute"]), pm = (await st("POST", "/v1/payment_methods", { type: "card", "card[token]": tok })).j.id, r = await st("POST", `/v1/payment_pages/${c.cs}/confirm`, { payment_method: pm, expected_amount: String(c.v) }); if (r.s === 200) c.pago = true; },
  async vencer() { const c = um_de(compras); if (!c) return false; await sql(`update ${c.tab} set expires_at=now()-interval '1 minute' where id=$1 and status='aguardando_pagamento'`, [c.id]); await sql("select expire_stale_holds()"); },
  async cancelar() { const c = um_de(compras); if (!c) return false; await rpc(c.p, c.kind === "reserva" ? "cancel_reservation" : "cancel_service_order", { [c.kind === "reserva" ? "p_id" : "p_order"]: c.id }); if (sorte() < 0.4) await ctl("perder", { rota: "/v1/refunds$" }); if (sorte() < 0.7) await fn(c.p, { action: "refund_cancelled", kind: c.kind, source_id: c.id }); },
  async casaCancela() { if (rituais.length < 2 || sorte() < 0.6) return false; const e = rituais.shift(); await sql("update events set status='cancelado' where id=$1", [e]); },
  async parcial() { const ch = um_de((await tudo("/v1/balance_transactions")).filter((t) => t.type === "charge")); if (!ch) return false; const v = 100 + Math.floor(sorte() * 2500); await st("POST", "/v1/refunds", { charge: ch.source, amount: String(v), refund_application_fee: "true" }); },
  async defender() { const d = um_de((await tudo("/v1/disputes")).filter((y) => y.status === "needs_response")); if (!d) return false; await st("POST", `/v1/disputes/${d.id}`, { "evidence[uncategorized_text]": um_de(["winning_evidence", "losing_evidence"]), submit: "true" }); },
  async aviso() { const l = await tudo("/v1/events"); if (!l.length) return false; const e = um_de(l.slice(0, 12)), vezes = 1 + Math.floor(sorte() * 3); await Promise.all(Array.from({ length: vezes }, () => ctl("avisar", { evento: { ...e, account: acct } }))); },
  async voltarAoApp() { const c = um_de(compras); if (!c) return false; await fn(c.p, { action: "sync", payment_id: c.pid }); },
  async rotina() { await ctl("rotina", { job: "refund-sweep" }); },
};
const pesos = { comprar: 6, pagar: 6, vencer: 2, cancelar: 2, casaCancela: 1, parcial: 2, defender: 1, aviso: 5, voltarAoApp: 1, rotina: 1 }, urna = Object.entries(pesos).flatMap(([k, v]) => Array(v).fill(k)), recusas = {};
for (let i = 0; i < PASSOS; i++) { const k = um_de(urna); try { if ((await ops[k]()) !== false) conta(k); } catch (e) { const m = `${k}: ${e.message}`.slice(0, 90); recusas[m] = (recusas[m] ?? 0) + 1; } }
console.log("feito:", JSON.stringify(feito)); console.log("recusas do sistema:", JSON.stringify(recusas));
// ---------- a poeira baixa: só as rotinas, como se nenhum aviso chegasse mais
await sql("update reservations set expires_at=now()-interval '1 minute' where status='aguardando_pagamento'"); await sql("select expire_stale_holds()");
for (let i = 0; i < 4; i++) { await sql("update payment_reconcile_state set cycle_started_at=now()-interval '21 hours', last_complete_at=now()-interval '21 hours', lease_until=null where cycle_started_at is not null"); const r = await ctl("rotina", { job: "payments-reconcile" }); if (r.status !== 200) ok("conciliação respondeu", false, r); await ctl("rotina", { job: "refund-sweep" }); }
// ---------- conferência
const pagas = compras.filter((c) => c.pago), dif = [], soltos = []; let retida = 0; // centavos de comissão que o arredondamento de várias devoluções parciais deixou com a plataforma
for (const c of compras) {
  const p = await um("select status::text s, provider_charge_ref ch from payments where id=$1", [c.pid]), l = Object.fromEntries((await sql("select entry_type k, sum(amount_cents)::int v from ledger_entries where payment_id=$1 group by 1", [c.pid])).map((y) => [y.k, y.v])), s = (await um(`select status::text s from ${c.tab} where id=$1`, [c.id])).s;
  if (!c.pago) { if (["confirmado", "estornado"].includes(p.s) || Object.keys(l).length) dif.push([c.kind, "não pago com livro", p.s, l]); continue; }
  if (!p.ch) { dif.push([c.kind, "pago sem cobrança vinculada", p.s, s]); continue; }
  const g = (await st("GET", `/v1/charges/${p.ch}?expand[]=application_fee`)).j, bruto = g.amount - g.amount_refunded, com = g.application_fee.amount - g.application_fee.amount_refunded;
  // Estorno total com sobra de arredondamento na comissão: só passa se o sistema registrou a divergência com o valor exato (nada de tolerância solta).
  if (g.refunded && com > 0) { const d = await um("select expected_cents::int v from ledger_divergencias where stripe_object_id=$1 and kind='comissao_nao_devolvida' order by detected_at desc limit 1", [p.ch]); if (com > 3 || d?.v !== com || (l.plataforma ?? 0) !== 0) dif.push([c.kind, "comissão retida sem registro", com, d]); retida += com; } else if ((l.bruto ?? 0) !== bruto || (l.plataforma ?? 0) !== com || (l.casa ?? 0) !== bruto - com) dif.push([c.kind, s, p.s, { stripe: [bruto, com], livro: l }]);
  if (g.refunded !== (p.s === "estornado")) dif.push([c.kind, "devolvido ≠ estornado", g.refunded, p.s]);
  if (/pendente|expirad|cancelad|aguardando/.test(s)) soltos.push([c.kind, s, p.s, g.amount, g.amount_refunded]);
}
ok(`${compras.length} compras, ${pagas.length} pagas: livro igual ao Stripe, cobrança por cobrança`, !dif.length, dif); ok("nenhuma compra paga ficou vencida, cancelada ou à espera", !soltos.length, soltos);
const saldo = (await tudo("/v1/balance_transactions")).reduce((a, y) => a + y.net, 0), nosso = (await um("select (coalesce(sum(amount_cents) filter (where entry_type in ('casa','ajuste')),0)-coalesce(sum(amount_cents) filter (where entry_type='taxa_provedor'),0))::int v from ledger_entries where house_id=$1", [hid])).v; ok("saldo da conta igual ao livro, centavo a centavo", saldo === nosso - retida, { saldo, nosso, retida });
const vagas = await sql("select e.id, e.seats_total::int t, count(*) filter (where r.status='confirmada')::int c from events e left join reservations r on r.event_id=e.id where e.house_id=$1 group by 1,2 having count(*) filter (where r.status='confirmada') > e.seats_total", [hid]); ok("nenhum ritual vendeu vaga a mais", !vagas.length, vagas);
const canc = await sql("select r.status::text s from reservations r join events e on e.id=r.event_id where e.house_id=$1 and e.status='cancelado' and r.status='confirmada'", [hid]); ok("ritual cancelado não tem vaga confirmada", !canc.length, canc);
const dv = await sql("select kind k, count(*)::int n from ledger_divergencias where kind !~ '^disputa_' and kind <> 'comissao_nao_devolvida' group by 1", []); ok("nenhuma divergência financeira além do centavo de comissão já conferido", !dv.length, dv);
const disp = await um("select (select count(*)::int from payment_disputes) n", []); ok("toda disputa do Stripe está registrada", disp.n === (await tudo("/v1/disputes")).length, disp);
console.log(`semente ${SEMENTE}, ${PASSOS} passos: ${ruim ? `${ruim} FALHA(S)` : `${n}/${n} ok`}`); process.exit(ruim ? 1 : 0);

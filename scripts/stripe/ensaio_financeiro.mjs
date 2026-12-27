// Ensaio financeiro: venda, reembolso, estorno parcial, disputa e conciliação, com as funções e o banco REAIS da bancada (tests/jornadas/pilha.mjs, de pé antes).
//   REAL (com ENSAIO_STRIPE=real): conta da casa criada pelo nosso cadastro, sessão de pagamento, cartões de teste, cobrança, comissão, estorno, disputa, saldo e o conteúdo dos avisos.
//   SIMULADO sempre: a entrega do aviso (o roteiro lê o aviso no histórico do Stripe, assina com segredo local e entrega) e a conclusão do cadastro da casa (ligada no banco local).
// Uso: node scripts/stripe/ensaio_financeiro.mjs            (roda igual no simulador e no Stripe de teste; quem decide é a bancada)
//      --conferir = só leitura: modo, isolamento e Connect. Não cria nada.
// Para no primeiro FAIL. Nunca imprime chave: este programa não a conhece.
import { LEGAL_VERSION } from "../../src/lib/legalCore.js";
const API = "http://127.0.0.1:54331", T = Date.now().toString(36), INICIO = Math.floor(Date.now() / 1000) - 5;
export const ESPERADAS = 62;
let total = 0, acct, real = false; const entregues = new Set(), pids = [];
class Parada extends Error {}
const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${c || d === "" ? "" : ` — ${typeof d === "string" ? d : JSON.stringify(d)}`.slice(0, 600)}`); if (!c) throw new Parada(n); };
const igual = (n, a, b) => ok(n, JSON.stringify(a) === JSON.stringify(b), `veio ${JSON.stringify(a)}, esperado ${JSON.stringify(b)}`);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const ctl = async (a, corpo = {}) => { const r = await fetch(`${API}/ctl/${a}`, { method: "POST", body: JSON.stringify(corpo) }), j = await r.json(); if (!r.ok) throw new Error(`ctl ${a}: ${JSON.stringify(j)}`.slice(0, 500)); return j; };
const sql = (q, p = []) => ctl("sql", { sql: q, p }), um = async (q, p) => (await sql(q, p))[0];
const http = async (c, tk, corpo) => { const r = await fetch(`${API}${c}`, { method: "POST", headers: { "content-type": "application/json", ...(tk ? { authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(corpo) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const rpc = async (p, nome, args) => { const r = await http(`/rest/v1/rpc/${nome}`, p.tk, args); if (r.s >= 300) throw new Error(`${nome}: ${JSON.stringify(r.j)}`); return r.j; };
const fn = (p, corpo) => http("/functions/v1/payments", p.tk, corpo);
const stripe = async (metodo, caminho, form) => { const r = await ctl("stripe", { metodo, caminho, form, conta: acct }); return { s: r.status, j: r.corpo }; };
const ler = async (caminho) => { const r = await stripe("GET", caminho); if (r.s !== 200) throw new Error(`leitura ${caminho.split("?")[0]}: ${r.s} ${r.j?.error?.message ?? ""}`); return r.j; };
async function lerTudo(caminho) { const out = []; let depois = ""; for (let i = 0; i < 20; i++) { const p = await ler(`${caminho}${caminho.includes("?") ? "&" : "?"}limit=100${depois}`); out.push(...p.data); if (!p.has_more) return out; depois = `&starting_after=${p.data.at(-1).id}`; } throw new Error("lista longa demais"); }
async function pessoa(nome, tipo) {
  const email = `${nome.split(" ")[0].toLowerCase()}.${T}@example.com`, r = await http("/auth/v1/signup", null, { email, password: "Senha-Forte-2026!", data: { account_type: tipo, display_name: `${nome} ${T}`, city: "Natal", state: "RN", category: tipo === "casa" ? "Candomblé" : "" } });
  if (!r.j?.access_token) throw new Error(`cadastro de ${nome}: ${r.s}`); const id = r.j.user.id;
  for (const k of tipo === "casa" ? ["termos_casa"] : ["termos_cliente", "dados_sensiveis"]) await sql("insert into legal_consents(user_id, doc_key, doc_version) values ($1,$2,$3)", [id, k, LEGAL_VERSION]);
  return { id, email, tk: r.j.access_token, nome };
}
const pag = (col, id) => um(`select id, status::text, provider_ref ref, provider_charge_ref ch, gross_cents::int bruto, fee_cents::int comissao, processor_fee_cents::int tarifa from payments where ${col}=$1 order by created_at desc limit 1`, [id]);
const livro = async (pid) => Object.fromEntries((await sql("select entry_type k, sum(amount_cents)::int v from ledger_entries where payment_id=$1 and entry_type<>'taxa_provedor' group by 1 order by 1", [pid])).map((x) => [x.k, x.v]));
const situacao = async (tab, id) => (await um(`select status::text s from ${tab} where id=$1`, [id])).s;
/** O cliente paga na sessão (mesmo caminho da ferramenta oficial do Stripe, sem navegador). */
async function pagar(cs, valor, cartao, quem) {
  const pm = await stripe("POST", "/v1/payment_methods", { type: "card", "card[token]": cartao, "billing_details[name]": quem.nome, "billing_details[email]": quem.email, "billing_details[address][country]": "BR", "billing_details[address][postal_code]": "59000000" });
  if (pm.s !== 200) throw new Error(`cartão de teste: ${pm.s} ${pm.j?.error?.message}`);
  await stripe("GET", `/v1/payment_pages/${cs}`); return stripe("POST", `/v1/payment_pages/${cs}/confirm`, { payment_method: pm.j.id, expected_amount: String(valor) });
}
/** Espera um aviso aparecer no histórico da conta. Não entrega. */
async function achar(tipo, alvo) {
  for (let i = 0; i < 45; i++) { const l = await ler(`/v1/events?limit=100&types[]=${tipo}&created[gte]=${INICIO}`); const e = l.data.find((x) => !entregues.has(x.id) && JSON.stringify(x.data.object).includes(`"${alvo}"`)); if (e) return { ...e, account: acct }; await dormir(real ? 2000 : 50); }
  throw new Error(`aviso ${tipo} não apareceu no histórico`);
}
const avisar = async (evento) => { entregues.add(evento.id); return ctl("avisar", { evento }); };
const entregar = async (tipo, alvo) => { const e = await achar(tipo, alvo), r = await avisar(e); if (r.status !== 200) throw new Error(`aviso ${tipo}: ${r.status} ${r.corpo}`); return e; };
const CARTAO = "tok_bypassPending"; // cartão de teste cujo valor entra no saldo disponível na hora (o estorno sai dele)

async function roteiro() {
  const iso = await ctl("isolamento"); ok("0.1 modo TESTE e nenhum destino de avisos ligado", iso.ok, iso.motivo); ({ real } = await ctl("objetos")); console.log(real ? "Stripe: TESTE verdadeiro." : "Stripe: SIMULADOR (isto não homologa nada).");
  if (process.argv.includes("--conferir")) { const c = await ctl("stripe", { caminho: "/v1/accounts?limit=1" }); ok("0.2 o Connect responde nesta conta", c.status === 200, c.corpo?.error?.message ?? c.status); return; }
  // ---------- 1. recebimento
  const casa = await pessoa("Casa Ensaio", "casa"), ana = await pessoa("Ana Cliente", "cliente"), bia = await pessoa("Bia Cliente", "cliente"), dona = await pessoa("Dona Plataforma", "cliente");
  await sql("update admins set is_owner=false"); await sql("insert into admins(user_id,is_owner) values ($1,true)", [dona.id]);
  const hid = (await um("select id from houses where owner_id=$1", [casa.id])).id; await sql("update houses set plan='maximo' where id=$1", [hid]);
  const on = await fn(casa, { action: "onboard" }); ok("1.1 a casa abre o cadastro no Stripe pelo nosso código", on.s === 200 && /^https:\/\/connect\.stripe\.com\//.test(on.j?.url), on.j);
  acct = (await um("select stripe_account_id a from house_payment_accounts where house_id=$1", [hid])).a; ok("1.2 conta conectada gravada", /^acct_/.test(acct), acct);
  const on2 = await fn(casa, { action: "onboard" }); ok("1.3 abrir de novo não cria outra conta", on2.s === 200 && (await um("select stripe_account_id a from house_payment_accounts where house_id=$1", [hid])).a === acct, on2.j);
  const st = await fn(casa, { action: "status" }); ok("1.4 cadastro incompleto não libera venda", st.s === 200 && st.j.charges_enabled === false, st.j);
  await sql("update house_payment_accounts set charges_enabled=true where house_id=$1", [hid]);
  const servico = async (titulo, preco) => (await um("insert into services(house_id,kind,title,description,price_cents,delivery,active) values ($1,(enum_range(null::service_kind))[1],$2,'Serviço do ensaio financeiro.',$3,(select v from unnest(enum_range(null::service_delivery)) v where v::text<>'presencial' limit 1),true) returning id", [hid, titulo, preco])).id;
  const contratar = async (p, titulo, preco) => { const o = await rpc(p, "create_service_order", { p_service: await servico(titulo, preco) }), c = await fn(p, { action: "checkout", order_id: o }); if (c.s !== 200) throw new Error(`checkout: ${JSON.stringify(c.j)}`); const x = await pag("order_id", o); pids.push(x.id); return { o, pid: x.id, cs: x.ref, url: c.j.url }; };
  const vender = async (p, titulo, preco, cartao = CARTAO) => { const v = await contratar(p, titulo, preco), r = await pagar(v.cs, preco, cartao, p); if (r.s !== 200) throw new Error(`pagamento: ${r.s} ${r.j?.error?.message}`); return v; };
  // ---------- 2. venda de serviço
  let v = await contratar(ana, "Venda simples", 10000); ok("2.1 a página de pagamento é a do Stripe", /^https:\/\/checkout\.stripe\.com\//.test(v.url));
  const [d1, d2] = await Promise.all([fn(ana, { action: "checkout", order_id: v.o }), fn(ana, { action: "checkout", order_id: v.o })]); ok("2.2 clique duplo leva à mesma página", d1.j?.url === v.url && d2.j?.url === v.url, [d1.j, d2.j].map((x) => x?.error ?? "ok"));
  let r = await pagar(v.cs, 10000, "tok_chargeDeclined", ana); ok("2.3 cartão recusado", r.s === 402, r.j?.error?.message); igual("2.4 recusa não confirma nada", [(await pag("order_id", v.o)).status, await livro(v.pid)], ["pendente", {}]);
  r = await pagar(v.cs, 10000, CARTAO, ana); ok("2.5 paga na mesma página com outro cartão", r.s === 200, r.j?.error?.message);
  const pago = await entregar("checkout.session.completed", v.cs); let p = await pag("order_id", v.o); igual("2.6 o aviso confirma pedido e pagamento", [await situacao("service_orders", v.o), p.status], ["confirmado", "confirmado"]);
  igual("2.7 livro: bruto, comissão de 4% e parte da casa", await livro(v.pid), { bruto: 10000, casa: 9600, plataforma: 400 });
  let ch = await ler(`/v1/charges/${p.ch}?expand[]=balance_transaction&expand[]=application_fee`); igual("2.8 o Stripe cobrou o mesmo valor e a mesma comissão", [ch.amount, ch.application_fee?.amount], [10000, 400]);
  igual("2.9 a tarifa gravada é a do Stripe, paga pela casa", p.tarifa, ch.balance_transaction.fee_details.filter((x) => x.type === "stripe_fee").reduce((a, x) => a + x.amount, 0)); ok("2.10 tarifa maior que zero", p.tarifa > 0, p.tarifa);
  const rep = await Promise.all([1, 2, 3, 4, 5].map(() => ctl("avisar", { evento: pago }))); ok("2.11 aviso repetido cinco vezes ao mesmo tempo é aceito", rep.every((x) => [200, 409].includes(x.status)), rep.map((x) => x.status)); igual("2.12 e não lança nada de novo", await livro(v.pid), { bruto: 10000, casa: 9600, plataforma: 400 });
  const simples = v;
  // ---------- 3. ritual, aviso perdido e última vaga
  const ritual = async (vagas) => (await um("insert into events(house_id,title,description,price_cents,seats_total,mode,starts_at,status,duration_min) values ($1,'Gira do ensaio','Ritual do ensaio financeiro.',15000,$2,'presencial',now()+interval '5 days','publicado',60) returning id", [hid, vagas])).id;
  const reservar = async (q, ev) => { const id = await rpc(q, "reserve_event", { p_event: ev, p_answers: {} }), c = await fn(q, { action: "checkout", reservation_id: id }); if (c.s !== 200) throw new Error(`checkout: ${JSON.stringify(c.j)}`); const x = await pag("reservation_id", id); pids.push(x.id); return { id, pid: x.id, cs: x.ref }; };
  let ev = await ritual(5), a = await reservar(ana, ev); r = await pagar(a.cs, 15000, CARTAO, ana); ok("3.1 vaga paga", r.s === 200, r.j?.error?.message); igual("3.2 sem o aviso, continua pendente", (await pag("reservation_id", a.id)).status, "pendente");
  const outro = await fn(bia, { action: "sync", payment_id: a.pid }); ok("3.3 outra pessoa não consulta este pagamento", outro.s === 403, outro.j);
  r = await fn(ana, { action: "sync", payment_id: a.pid }); igual("3.4 aviso perdido: a volta ao app confirma", [r.s, r.j.status, await situacao("reservations", a.id)], [200, "confirmado", "confirmada"]);
  igual("3.5 comissão de 15% no ritual", await livro(a.pid), { bruto: 15000, casa: 12750, plataforma: 2250 }); await entregar("checkout.session.completed", a.cs); igual("3.6 o aviso atrasado não duplica", await livro(a.pid), { bruto: 15000, casa: 12750, plataforma: 2250 });
  ev = await ritual(1); a = await reservar(ana, ev); const cheio = await http("/rest/v1/rpc/reserve_event", bia.tk, { p_event: ev, p_answers: {} }); ok("3.7 última vaga: a segunda pessoa não reserva", cheio.s >= 400 && /esgotadas/.test(cheio.j?.message), cheio.j);
  await sql("update reservations set expires_at=now()-interval '1 minute' where id=$1", [a.id]); const b = await reservar(bia, ev); r = await pagar(b.cs, 15000, CARTAO, bia); await entregar("checkout.session.completed", b.cs); igual("3.8 a reserva venceu e a vaga passou para a segunda", [r.s, await situacao("reservations", b.id)], [200, "confirmada"]);
  r = await pagar(a.cs, 15000, CARTAO, ana); ok("3.9 a primeira paga a página que ainda estava aberta", r.s === 200, r.j?.error?.message); await entregar("checkout.session.completed", a.cs); igual("3.10 ela não ganha a vaga: devolução marcada", await situacao("reservations", a.id), "reembolso_pendente");
  r = await ctl("rotina", { job: "refund-sweep" }); igual("3.11 a rotina devolve o dinheiro", [r.status, await situacao("reservations", a.id), (await pag("reservation_id", a.id)).status], [200, "reembolsada", "estornado"]);
  const zero = (l) => ["bruto", "casa", "plataforma"].every((k) => (l[k] ?? 0) === 0); let l = await livro(a.pid); ok("3.12 o livro da compra devolvida fecha em zero", zero(l), l);
  // ---------- 4. cancelamento com queda de rede
  v = await vender(ana, "Cancelada com queda", 8000); await entregar("checkout.session.completed", v.cs); await rpc(ana, "cancel_service_order", { p_order: v.o }); p = await pag("order_id", v.o);
  await ctl("perder", { rota: "/v1/refunds$" }); await fn(ana, { action: "refund_cancelled", kind: "pedido", source_id: v.o }); igual("4.1 o Stripe devolveu, a resposta se perdeu: nada fechado por suposição", [await situacao("service_orders", v.o), (await pag("order_id", v.o)).status], ["reembolso_pendente", "confirmado"]);
  let re = await lerTudo(`/v1/refunds?charge=${p.ch}`); igual("4.2 no Stripe já há uma devolução", re.map((x) => x.amount), [8000]);
  r = await fn(ana, { action: "refund_cancelled", kind: "pedido", source_id: v.o }); igual("4.3 a nova tentativa conclui", [r.s, await situacao("service_orders", v.o), (await pag("order_id", v.o)).status], [200, "reembolsado", "estornado"]);
  re = await lerTudo(`/v1/refunds?charge=${p.ch}`); igual("4.4 continua uma devolução só", re.length, 1); ch = await ler(`/v1/charges/${p.ch}?expand[]=application_fee`); igual("4.5 a comissão voltou inteira", [ch.refunded, ch.application_fee.amount_refunded], [true, 320]);
  await entregar("charge.refunded", p.ch); l = await livro(v.pid); ok("4.6 com o aviso depois, o livro segue em zero", zero(l), l);
  // ---------- 5. reembolso decidido pela administração
  v = await vender(bia, "Reembolso aprovado", 9000); await entregar("checkout.session.completed", v.cs); await rpc(casa, "start_service_order", { p_order: v.o }); const rid = await rpc(bia, "request_refund", { p_kind: "pedido", p_source: v.o, p_reason: "O trabalho combinado não foi feito." });
  r = await fn(dona, { action: "refund", refund_id: rid }); ok("5.1 sem aprovação não devolve", r.s === 400, r.j); await rpc(dona, "decide_refund", { p_id: rid, p_approve: true, p_note: "Aprovado no ensaio." }); r = await fn(casa, { action: "refund", refund_id: rid }); ok("5.2 a casa não executa o reembolso", r.s === 403, r.j);
  const dois = await Promise.all([fn(dona, { action: "refund", refund_id: rid }), fn(dona, { action: "refund", refund_id: rid })]); p = await pag("order_id", v.o); re = await lerTudo(`/v1/refunds?charge=${p.ch}`); igual("5.3 dois toques: uma devolução", [re.length, re[0]?.amount, p.status], [1, 9000, "estornado"]); ok("5.4 nenhum toque fica sem resposta", dois.every((x) => x.s < 500), dois.map((x) => x.j)); l = await livro(v.pid); ok("5.5 livro em zero", zero(l), l);
  // ---------- 6. estorno parcial
  v = await vender(ana, "Dois parciais", 10000); await entregar("checkout.session.completed", v.cs); p = await pag("order_id", v.o); const devolver = async (valor, comissao) => { const x = await stripe("POST", "/v1/refunds", { charge: p.ch, amount: String(valor), ...(comissao ? { refund_application_fee: "true" } : {}) }); if (x.s !== 200) throw new Error(`parcial: ${x.s} ${x.j?.error?.message}`); return x.j; };
  await devolver(3000, true); const e1 = await achar("charge.refunded", p.ch); await avisar(e1); igual("6.1 parcial de 30%: livro e comissão proporcionais", await livro(v.pid), { bruto: 7000, casa: 6720, plataforma: 280 });
  await devolver(2000, true); const e2 = await achar("charge.refunded", p.ch); await avisar(e2); await ctl("avisar", { evento: e1 }); igual("6.2 segundo parcial, com o primeiro aviso repetido fora de ordem", await livro(v.pid), { bruto: 5000, casa: 4800, plataforma: 200 }); igual("6.3 o pedido continua valendo", [await situacao("service_orders", v.o), (await pag("order_id", v.o)).status], ["confirmado", "confirmado"]);
  await rpc(ana, "cancel_service_order", { p_order: v.o }); r = await fn(ana, { action: "refund_cancelled", kind: "pedido", source_id: v.o }); re = await lerTudo(`/v1/refunds?charge=${p.ch}`); igual("6.4 cancelar depois devolve só o que falta", re.map((x) => x.amount).sort((x, y) => x - y), [2000, 3000, 5000]); l = await livro(v.pid); ok("6.5 e fecha o livro em zero", zero(l) && (await situacao("service_orders", v.o)) === "reembolsado", l);
  v = await vender(bia, "Parcial sem comissão", 10000); await entregar("checkout.session.completed", v.cs); p = await pag("order_id", v.o); await devolver(2000, false); await entregar("charge.refunded", p.ch); igual("6.6 a casa devolve pelo painel, sem a comissão: o livro mostra que ela ficou", await livro(v.pid), { bruto: 8000, casa: 7600, plataforma: 400 });
  const dv = await um("select kind k, expected_cents::int e from ledger_divergencias where stripe_object_id=$1 and kind='comissao_nao_devolvida'", [p.ch]); igual("6.7 e a administração é avisada da comissão a devolver", dv, { k: "comissao_nao_devolvida", e: 80 });
  // ---------- 7. disputas
  const daCobranca = async (cs) => { const s = await ler(`/v1/checkout/sessions/${cs}`); for (let i = 0; i < 45; i++) { const q = (await ler("/v1/disputes?limit=100")).data.find((z) => z.payment_intent === s.payment_intent); if (q?.balance_transactions?.length) return q; await dormir(real ? 2000 : 50); } throw new Error("a disputa não apareceu"); };
  v = await vender(ana, "Disputa ganha", 12000, "tok_createDispute"); let dp = await daCobranca(v.cs); await entregar("charge.dispute.created", dp.id); let reg = await um("select status s, payment_id p, amount_cents::int v from payment_disputes where stripe_dispute_id=$1", [dp.id]); igual("7.1 a disputa chega antes da confirmação e já acha o pagamento", [reg?.p, reg?.v], [v.pid, 12000]);
  await entregar("checkout.session.completed", v.cs); const liq = (d) => d.balance_transactions.reduce((x, y) => x + y.net, 0); igual("7.2 o livro lança o que o Stripe retirou da casa, com a tarifa", (await livro(v.pid)).ajuste, liq(dp)); ok("7.3 retirada de pelo menos o valor da venda", liq(dp) <= -12000, liq(dp)); igual("7.4 a comissão não muda sozinha", (await livro(v.pid)).plataforma, 480);
  const abre = await achar("charge.dispute.funds_withdrawn", dp.id); r = await stripe("POST", `/v1/disputes/${dp.id}`, { "evidence[uncategorized_text]": "winning_evidence", submit: "true" }); ok("7.5 defesa enviada", r.s === 200, r.j?.error?.message);
  await entregar("charge.dispute.closed", dp.id); for (let i = 0; i < 30 && dp.balance_transactions.length < 2; i++) { dp = await ler(`/v1/disputes/${dp.id}`); if (dp.balance_transactions.length < 2) await dormir(real ? 2000 : 50); } await entregar("charge.dispute.funds_reinstated", dp.id); await avisar(abre); reg = await um("select status s from payment_disputes where stripe_dispute_id=$1", [dp.id]); igual("7.6 ganha: o valor volta ao livro, e aviso velho não reabre", [reg.s, (await livro(v.pid)).ajuste], ["won", liq(dp)]);
  v = await vender(bia, "Disputa perdida", 11000, "tok_createDispute"); await entregar("checkout.session.completed", v.cs); dp = await daCobranca(v.cs); await entregar("charge.dispute.created", dp.id); await stripe("POST", `/v1/disputes/${dp.id}`, { "evidence[uncategorized_text]": "losing_evidence", submit: "true" }); await entregar("charge.dispute.closed", dp.id); dp = await ler(`/v1/disputes/${dp.id}`); reg = await um("select status s from payment_disputes where stripe_dispute_id=$1", [dp.id]);
  igual("7.7 perdida: só a retirada fica lançada", [reg.s, (await livro(v.pid)).ajuste], ["lost", liq(dp)]);
  // ---------- 8. conciliação diária sem aviso
  v = simples; p = await pag("order_id", v.o); await devolver(1000, true); r = await ctl("rotina", { job: "payments-reconcile" }); igual("8.1 estorno sem aviso nenhum: a conciliação diária acha e lança", [r.status, await livro(v.pid)], [200, { bruto: 9000, casa: 8640, plataforma: 360 }]);
  const visto = JSON.parse(r.corpo); ok("8.2 a rodada percorreu tudo, sem erro nem sobra", !(visto.reconcile ?? visto).incomplete && !((visto.reconcile ?? visto).errors ?? []).length, visto); await entregar("charge.refunded", p.ch); igual("8.3 o aviso que chega depois não repete", await livro(v.pid), { bruto: 9000, casa: 8640, plataforma: 360 });
  // ---------- 9. conferência final: cada cobrança e o saldo da conta
  await ctl("rotina", { job: "refund-sweep" }); const dif = []; for (const id of pids) { const x = await pag("id", id); if (!x.ch) { dif.push([id, "sem cobrança vinculada", x.status]); continue; } const c = await ler(`/v1/charges/${x.ch}?expand[]=application_fee&expand[]=balance_transaction`), z = await livro(id), esp = { bruto: c.amount - c.amount_refunded, plataforma: c.application_fee.amount - c.application_fee.amount_refunded, tarifa: c.balance_transaction.fee_details.filter((y) => y.type === "stripe_fee").reduce((s, y) => s + y.amount, 0) }, tem = { bruto: z.bruto ?? 0, plataforma: z.plataforma ?? 0, tarifa: (await um("select coalesce(sum(amount_cents),0)::int n from ledger_entries where payment_id=$1 and entry_type='taxa_provedor'", [id])).n }; if (JSON.stringify(esp) !== JSON.stringify(tem)) dif.push([x.ch, { stripe: esp, livro: tem }]); }
  igual("9.1 cobrança por cobrança: bruto, comissão e tarifa iguais aos do Stripe", dif, []);
  const saldo = (await lerTudo("/v1/balance_transactions")).reduce((s, x) => s + x.net, 0), nosso = (await um("select (coalesce(sum(l.amount_cents) filter (where l.entry_type in ('casa','ajuste')),0) - coalesce(sum(l.amount_cents) filter (where l.entry_type='taxa_provedor'),0))::int n from ledger_entries l")).n; igual("9.2 o saldo da conta da casa no Stripe é o que o livro diz, centavo a centavo", nosso, saldo);
  const div = (await sql("select kind k, count(*)::int n from ledger_divergencias where kind !~ '^disputa_' group by 1 order by 1")); igual("9.3 nenhuma divergência além da comissão do 6.6", div, [{ k: "comissao_nao_devolvida", n: 1 }]);
  const falhas = await sql("select kind, source, detail from system_events where kind='funcao_erro'"); ok("9.4 nenhuma falha registrada além da queda provocada", falhas.length <= 1 && falhas.every((f) => f.source === "payments"), falhas); const isoFim = await ctl("isolamento"); ok("9.5 a conta continua isolada no fim", isoFim.ok, isoFim.motivo);
}
let codigo = 0;
const CONFERIR = process.argv.includes("--conferir"), META = CONFERIR ? 2 : ESPERADAS;
try { await roteiro(); if (total !== META) { console.log(`FAIL conferências feitas: ${total}, esperadas: ${META}`); codigo = 1; } } catch (e) { codigo = 1; if (!(e instanceof Parada)) console.log(`FAIL erro: ${e.message}`); }
const o = await ctl("objetos").catch(() => null); if (o?.real) console.log(`\nObjetos que ficam na conta de TESTE (${o.objetos.length}): conta ${acct ?? "nenhuma"}; ${o.objetos.filter((x) => x !== acct).join(", ")}`);
console.log(`\n${codigo ? "REPROVADO" : CONFERIR ? "Conferência feita, só leitura; nada foi criado" : real ? "ENSAIO APROVADO no Stripe de TESTE verdadeiro" : "Roteiro aprovado no SIMULADOR (não homologa)"}: ${total} conferências.`); process.exit(codigo);

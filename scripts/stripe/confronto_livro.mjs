#!/usr/bin/env node
// Confronto SOMENTE LEITURA entre o Stripe (modo TESTE) e os livros do banco, centavo a centavo. Não acessa a rede: recebe exportações JSON.
// Uso: node scripts/stripe/confronto_livro.mjs <pagamentos.json> <saldo.json> <estornos.json> <comissoes.json> <livros.json>
//   pagamentos/saldo/estornos = listas /v1/payment_intents, /v1/balance_transactions, /v1/refunds da conta da PLATAFORMA; comissoes = /v1/application_fees da conta CONNECT.
//   livros = { charges:[{id,st,paid,fee,led}], reemb:[{charge_id,amount_cents,status,provider_ref}], pays:[{id,st,fee,ch,led}] }
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
export function confrontar({ pagamentos, saldo, estornos, comissoes, livros }) {
  for (const l of [pagamentos, comissoes]) if (l.some((x) => x.livemode !== false)) throw new Error("exportação fora do modo TESTE recusada");
  const dif = [], porOrigem = new Map(saldo.map((b) => [b.source, b])), F = new Map(livros.charges.map((c) => [c.id, c]));
  const d = (tipo, ref, stripe, livro) => { if (stripe !== livro) dif.push({ tipo, ref, stripe, livro }); };
  const t = { pagos: 0, bruto: 0, tarifas_pagamento: 0, estornos: 0, estornado: 0, tarifas_estorno: 0, comissoes: 0, comissao_liquida: 0 };
  const vistos = new Set(), porPi = new Map(pagamentos.map((p) => [p.id, p]));
  for (const p of pagamentos.filter((x) => x.status === "succeeded")) {
    const id = p.metadata?.charge_id, c = F.get(id), b = porOrigem.get(p.latest_charge); t.pagos++; t.bruto += p.amount_received; t.tarifas_pagamento += b?.fee ?? 0;
    if (!c) { d("pago_sem_fatura", p.id, p.amount_received, null); continue; }
    if (vistos.has(id)) d("fatura_paga_duas_vezes", id, p.id, null); vistos.add(id);
    d("receita", id, p.amount_received, c.led?.receita ?? 0); d("tarifa_do_pagamento", id, b?.fee ?? null, c.led?.taxa_provedor ?? 0);
  }
  for (const c of livros.charges) if (["paga", "estornada"].includes(c.st) && !vistos.has(c.id)) d("fatura_paga_sem_pagamento", c.id, null, c.paid);
  const porFatura = new Map();
  for (const r of estornos.filter((x) => x.status === "succeeded")) {
    const b = porOrigem.get(r.id), id = porPi.get(r.payment_intent)?.metadata?.charge_id; t.estornos++; t.estornado += r.amount; t.tarifas_estorno += b?.fee ?? 0; porFatura.set(id, (porFatura.get(id) ?? 0) + r.amount);
    const m = livros.reemb.find((x) => x.provider_ref === r.id); d("reembolso_registrado", r.id, r.amount, m?.status === "concluido" ? m.amount_cents : null);
    d("tarifa_do_estorno", r.id, b?.fee ?? null, livros.tarifas_estorno?.[r.id] ?? 0);
  }
  for (const c of livros.charges) d("total_estornado", c.id, porFatura.get(c.id) ?? 0, c.led?.estorno ?? 0);
  const P = new Map(livros.pays.map((p) => [p.ch, p])), usadas = new Set();
  for (const f of comissoes) { const liq = f.amount - f.amount_refunded, p = P.get(f.charge); t.comissoes++; t.comissao_liquida += liq; if (!p) { d("comissao_sem_pagamento", f.charge, liq, null); continue; } usadas.add(f.charge); d("comissao_liquida", f.charge, liq, p.led?.plataforma ?? 0); d("comissao_cobrada", f.charge, f.amount, p.fee); }
  for (const p of livros.pays) { if (!usadas.has(p.ch)) d("pagamento_sem_comissao", p.id, null, p.fee); d("bruto_menos_comissao_e_casa", p.id, 0, (p.led?.bruto ?? 0) - (p.led?.plataforma ?? 0) - (p.led?.casa ?? 0)); }
  return { totais: t, divergencias: dif };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [a, b, c, e, f] = process.argv.slice(2).map((p) => JSON.parse(readFileSync(p, "utf8")));
  for (const [n, x] of Object.entries({ a, b, c, e })) if (x.has_more) throw new Error(`exportação incompleta (${n}): has_more`);
  const r = confrontar({ pagamentos: a.data, saldo: b.data, estornos: c.data, comissoes: e.data, livros: f });
  console.log(JSON.stringify(r, null, 1)); process.exit(r.divergencias.length ? 1 : 0);
}

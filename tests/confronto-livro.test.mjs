// O confronto Stripe TEST × livro precisa fechar quando tudo bate e acusar cada tipo de furo.
import test from "node:test";
import assert from "node:assert/strict";
import { confrontar } from "../scripts/stripe/confronto_livro.mjs";
const base = () => ({
  pagamentos: [{ id: "pi_1", status: "succeeded", livemode: false, amount_received: 1990, latest_charge: "py_1", metadata: { charge_id: "f1" } }, { id: "pi_x", status: "requires_payment_method", livemode: false, metadata: {} }],
  saldo: [{ source: "py_1", fee: 24 }, { source: "pyr_1", fee: 40 }], estornos: [{ id: "pyr_1", status: "succeeded", amount: 1244, payment_intent: "pi_1" }],
  comissoes: [{ charge: "ch_1", amount: 4, amount_refunded: 0, livemode: false }],
  livros: { charges: [{ id: "f1", st: "paga", paid: 1990, led: { receita: 1990, taxa_provedor: 24, estorno: 1244 } }], reemb: [{ provider_ref: "pyr_1", amount_cents: 1244, status: "concluido" }], tarifas_estorno: { pyr_1: 40 }, pays: [{ id: "p1", ch: "ch_1", fee: 4, led: { bruto: 100, plataforma: 4, casa: 96 } }] },
});
test("tudo batendo: zero divergência", () => assert.deepEqual(confrontar(base()).divergencias, []));
test("cada furo é acusado", () => {
  const casos = { tarifa_do_pagamento: (x) => { delete x.livros.charges[0].led.taxa_provedor; }, tarifa_do_estorno: (x) => { x.livros.tarifas_estorno = {}; }, receita: (x) => { x.livros.charges[0].led.receita = 1; }, total_estornado: (x) => { x.livros.charges[0].led.estorno = 0; },
    reembolso_registrado: (x) => { x.livros.reemb = []; }, pago_sem_fatura: (x) => { x.pagamentos[0].metadata = {}; }, fatura_paga_duas_vezes: (x) => { x.pagamentos.push({ ...x.pagamentos[0], id: "pi_2" }); }, fatura_paga_sem_pagamento: (x) => { x.pagamentos = []; },
    comissao_sem_pagamento: (x) => { x.comissoes.push({ charge: "ch_9", amount: 4, amount_refunded: 0, livemode: false }); }, comissao_liquida: (x) => { x.comissoes[0].amount_refunded = 4; }, bruto_menos_comissao_e_casa: (x) => { x.livros.pays[0].led.casa = 95; }, pagamento_sem_comissao: (x) => { x.comissoes = []; } };
  for (const [tipo, f] of Object.entries(casos)) { const x = base(); f(x); assert.ok(confrontar(x).divergencias.some((d) => d.tipo === tipo), tipo); }
});
test("exportação fora do modo TESTE é recusada", () => { const x = base(); x.pagamentos[0].livemode = true; assert.throws(() => confrontar(x), /TESTE/); });

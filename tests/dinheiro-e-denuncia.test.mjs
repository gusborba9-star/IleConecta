import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { day, fromLedger, months, readStatement, receiptCode, statementCsv, totals } from "../src/lib/statementCore.js";
import { CONTENT_REASONS, asSupportCase, validateContentReport } from "../src/lib/contentReportsCore.js";
import { validateReport } from "../src/lib/supportCore.js";
import { houseMessage } from "../src/lib/moderationCore.js";

const P = "aaaaaaaa-0000-4000-8000-000000000001", Q = "bbbbbbbb-0000-4000-8000-000000000002", T = "2026-12-20T15:00:00Z";
const l = (payment_id, entry_type, amount_cents, created_at = T, note = null) => ({ payment_id, entry_type, amount_cents, created_at, note });
const livro = [l(P, "bruto", 10000, T, "Vaga em ritual"), l(P, "plataforma", 1500), l(P, "casa", 8500), l(P, "taxa_provedor", 438), l(Q, "bruto", 20000, "2026-12-21T15:00:00Z"), l(Q, "plataforma", 800), l(Q, "casa", 19200)];
test("extrato pelo livro: bruto, comissão, tarifa e líquido; tarifa ainda desconhecida fica pendente, nunca zero", () => {
  const r = fromLedger(livro); assert.deepEqual(r.map((x) => x.id), [Q, P]); assert.deepEqual([r[1].gross, r[1].fee, r[1].provider, r[1].net, r[1].title], [10000, 1500, 438, 8062, "Vaga em ritual"]); assert.equal(r[0].provider, null);
  assert.deepEqual(totals(r), { count: 2, gross: 30000, fee: 2300, provider: 438, refunded: 0, net: 27262, pending: 1 });
});
test("devolução inteira e parcial", () => {
  const d = fromLedger([...livro, l(P, "bruto", -10000), l(P, "plataforma", -1500), l(P, "casa", -8500), l(Q, "bruto", -5000), l(Q, "plataforma", -200), l(Q, "casa", -4800)]), p = d.find((x) => x.id === P), q = d.find((x) => x.id === Q);
  assert.deepEqual([p.status, p.refunded, p.fee, p.net], ["devolvido", 10000, 0, -438]); assert.deepEqual([q.status, q.refunded, q.net], ["devolvido_em_parte", 5000, 14400]);
});
test("linhas malformadas não quebram nem inventam venda", () => { assert.deepEqual(fromLedger(null), []); assert.deepEqual(fromLedger([{}, l(P, "bruto", "x"), l(null, "bruto", 5), l(P, "casa", 5)]), []); assert.deepEqual(readStatement([null, { payment_id: P }, 3]), []); assert.equal(readStatement([{ payment_id: P, gross_cents: 1, kind: "__proto__x", status: "zzz" }])[0].kind, "venda"); });
test("planilha: vírgula decimal, fórmula neutralizada, aspas e ponto e vírgula protegidos", () => {
  const csv = statementCsv(readStatement([{ payment_id: P, kind: "servico", title: '=HYPERLINK("x")', person: "Ana; \"Bia\"", paid_at: T, gross_cents: 10050, platform_fee_cents: 402, provider_fee_cents: null, refunded_cents: 0, net_cents: 9648, method: "pix", status: "recebido" }]));
  assert.ok(csv.startsWith("\uFEFFData;")); const linha = csv.split("\r\n")[1]; assert.match(linha, /^20\/12\/2026;Serviço;"'=HYPERLINK\(""x""\)";"Ana; ""Bia""";Pix;100,50;4,02;a confirmar;0,00;96,48;Recebido;AAAAAAAA$/);
});
test("meses de Brasília, virada do ano e fevereiro bissexto", () => { const m = months(new Date("2028-03-01T02:00:00Z")); assert.deepEqual([m[0].id, m[0].from, m[0].to], ["2028-02", "2028-02-01", "2028-02-29"]); assert.equal(m[11].id, "2027-03"); assert.equal(day("2026-12-20T02:30:00Z"), "19/12/2026"); assert.equal(day("x"), ""); });
test("código é igual para casa e cliente", () => assert.equal(receiptCode(P), "AAAAAAAA"));
test("denúncia: motivo obrigatório e 'outro' pede explicação", () => { assert.match(validateContentReport({ reason: "", details: "" }), /motivo/); assert.match(validateContentReport({ reason: "outro", details: "curto" }), /10 letras/); assert.equal(validateContentReport({ reason: "odio", details: "" }), null); assert.match(validateContentReport({ reason: "golpe", details: "x".repeat(501) }), /500/); });
test("antes da 0245, toda denúncia vira um chamado que o suporte aceita, com o endereço do conteúdo", () => {
  for (const r of CONTENT_REASONS) for (const table of ["posts", "post_comments", "services", "events", "houses"]) { const c = asSupportCase({ table, id: P, reason: r.id, details: "x".repeat(500), excerpt: "y".repeat(5000), path: `/comunidade?post=${P}` }); assert.equal(validateReport({ ...c, consent: true }), null, `${table} ${r.id}`); assert.ok(c.description.includes(`/comunidade?post=${P}`)); }
});
test("motivos da tela e do banco são os mesmos", () => { const m = readFileSync("supabase/migrations/0245_denuncia_e_retirada_de_conteudo.sql", "utf8").match(/reason text not null check \(reason in \(([^)]*)\)/)[1]; assert.deepEqual(m.match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1)).sort(), CONTENT_REASONS.map((r) => r.id).sort()); });
test("conteúdo retirado: a casa lê o motivo e o prazo de contestação, sem falar em prazo de ajuste", () => { const t = houseMessage({ status: "ocultada", reason: "denuncia", target_table: "posts", admin_note: "Ofende outra religião." }).join(" "); assert.match(t, /Motivo: Ofende outra religião\./); assert.match(t, /7 dias/); assert.doesNotMatch(t, /ajustar/); });

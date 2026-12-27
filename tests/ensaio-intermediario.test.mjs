// O intermediário do ensaio financeiro é o único que conhece a chave de teste: recusa por padrão.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chaveValida, conferirIdentidade, criarIntermediario, mascarar } from "./ensaio/intermediario.mjs";
const S = `sk_test_${"a1B2".repeat(12)}`, OK = { "/v1/account": { id: "acct_1sandboxV1", settings: { dashboard: { display_name: "V1 isolada" } } }, "/v1/balance": { livemode: false }, "/v1/webhook_endpoints": { data: [], has_more: false }, "/v2/core/event_destinations": { data: [], next_page_url: null }, "/v2/core/accounts": { id: "acct_1ensaio", livemode: false } };
function novo(extra = {}, mais = {}) { const saidas = [], abortos = []; const i = criarIntermediario({ ...mais, segredo: S, abortar: (m) => abortos.push(m), fetchImpl: async (u, o) => { const c = new URL(u); saidas.push({ u, ...o }); const r = { ...OK, ...extra }[c.pathname] ?? { id: "x_1", livemode: false }; return { status: 200, json: async () => r }; } }); return { i, saidas, abortos }; }
const conta = { "stripe-account": "acct_1ensaio" };
async function pronto(extra) { const x = novo(extra); assert.equal((await x.i.conferirIsolamento()).ok, true); assert.equal((await x.i.atender("/v2/core/accounts", "POST", "{}", {}, "funcao"))[0], 200); x.saidas.length = 0; return x; }

test("só aceita chave de TESTE", () => { for (const k of ["", undefined, "sk_live_" + "a".repeat(40), "rk_test_" + "a".repeat(40), "sk_test_curta"]) { assert.equal(chaveValida(k), false); assert.throws(() => criarIntermediario({ segredo: k })); } assert.ok(chaveValida(S)); });
test("a chave nunca aparece em texto", () => { const t = mascarar(`erro ${S} e rk_live_abc123`, S); assert.ok(!t.includes(S) && !t.includes("abc123")); assert.equal(mascarar("em acct_1SandboxV1abcd/x", S), "em acct_…abcd/x"); });
test("sem isolamento comprovado, nada é escrito", async () => { const { i, saidas } = novo(); assert.equal((await i.atender("/v2/core/accounts", "POST", "{}", {}, "funcao"))[0], 403); assert.equal(saidas.length, 0); });
test("destino de avisos ligado, ou lista que não pôde ser lida, reprova o isolamento", async () => { for (const l of [{ data: [{ id: "we_1", livemode: false, status: "enabled", enabled_events: ["*"] }], has_more: false }, { error: {} }]) { const { i } = novo({ "/v1/webhook_endpoints": l }); assert.equal((await i.conferirIsolamento()).ok, false); assert.equal((await i.atender("/v2/core/accounts", "POST", "{}", {}, "funcao"))[0], 403); } });
test("modo LIVE em qualquer resposta encerra tudo", async () => { const { i, abortos, saidas } = await pronto({ "/v1/charges/ch_1": { id: "ch_1", livemode: true } }); assert.equal((await i.atender("/v1/charges/ch_1", "GET", "", conta, "funcao"))[0], 503); assert.equal(abortos.length, 1); saidas.length = 0; assert.equal((await i.atender("/v1/balance", "GET", "", {}, "funcao"))[0], 503); assert.equal(saidas.length, 0); });
test("escrita só na conta desta execução, só no previsto, e uma conta por execução", async () => {
  const { i, saidas } = await pronto(), nega = async (c, m, corpo, h, q = "funcao") => assert.equal((await i.atender(c, m, corpo, h, q))[0], 403, `${m} ${c}`);
  await nega("/v2/core/accounts", "POST", "{}", {}); await nega("/v1/refunds", "POST", "", {}); await nega("/v1/refunds", "POST", "", { "stripe-account": "acct_outra" }); await nega("/v1/charges/ch_1", "GET", "", { "stripe-account": "acct_outra" });
  await nega("/v1/transfers", "POST", "", conta); await nega("/v1/payouts", "POST", "", conta); await nega("/v1/webhook_endpoints", "POST", "", {}); await nega("/v1/customers/cus_1", "DELETE", "", conta); await nega("/v1/accounts/acct_outra", "POST", "", {}); await nega("/v2/core/account_links", "POST", '{"account":"acct_outra"}', {});
  await nega("/v1/../v1/refunds", "POST", "", conta); await nega("/v1/payment_methods", "POST", "", conta); await nega("/v1/disputes/dp_1", "POST", "", conta); assert.equal(saidas.length, 0, "nada recusado chega à rede");
  assert.equal((await i.atender("/v1/refunds", "POST", "a=1", { ...conta, "idempotency-key": "k", authorization: "Bearer sk_test_bancada" }, "funcao"))[0], 200); assert.equal(saidas[0].headers.Authorization, `Bearer ${S}`); assert.equal(saidas[0].headers["Idempotency-Key"], "k"); assert.ok(saidas[0].u.startsWith("https://api.stripe.com/")); assert.equal(saidas[0].redirect, "error");
  assert.equal((await i.atender("/v1/disputes/dp_1", "POST", "", conta, "roteiro"))[0], 200);
});
test("resposta perdida: o Stripe recebeu, quem pediu não fica sabendo, uma vez só", async () => { const { i, saidas } = await pronto(); i.perder("/v1/refunds$"); assert.equal((await i.atender("/v1/refunds", "POST", "", conta, "funcao"))[0], 0); assert.equal(saidas.length, 1); assert.equal((await i.atender("/v1/refunds", "POST", "", conta, "funcao"))[0], 200); });
test("só a sandbox V1 isolada passa: outro nome, a conta do app publicado, a Área restrita ou conta ilegível reprovam e nada é escrito", async () => {
  const c = (id, nome) => ({ id, settings: { dashboard: { display_name: nome } } });
  assert.equal(conferirIdentidade(c("acct_1sandboxV1", " v1  Isolada ")).ok, true);
  for (const x of [c("acct_1sandboxV1", "Ilê Conecta"), c("acct_1UVKl2BJ38OHLLDv", "V1 isolada"), c("acct_1UVKlSBgdF2GsAze", "V1 isolada"), c("acct_1sandboxV1", ""), {}, null]) {
    assert.equal(conferirIdentidade(x).ok, false, JSON.stringify(x)); const { i } = novo({ "/v1/account": x ?? {} }), r = await i.conferirIsolamento(); assert.equal(r.ok, false); assert.match(r.motivo, /sandbox "V1 isolada"/); assert.equal((await i.atender("/v2/core/accounts", "POST", "{}", {}, "funcao"))[0], 403);
  }
});
test("conferência: só leitura de verdade; a primeira escrita encerra tudo sem chegar à rede", async () => {
  const { i, abortos, saidas } = novo({}, { soLeitura: true }); assert.equal((await i.conferirIsolamento()).ok, true); assert.ok(i.contagem.leituras >= 4); assert.equal(i.contagem.escritas, 0); saidas.length = 0;
  assert.equal((await i.atender("/v2/core/accounts", "POST", "{}", {}, "funcao"))[0], 503); assert.equal(abortos.length, 1); assert.equal(saidas.length, 0); assert.equal(i.contagem.escritas, 0); assert.equal((await i.atender("/v1/balance", "GET", "", {}, "funcao"))[0], 503);
});

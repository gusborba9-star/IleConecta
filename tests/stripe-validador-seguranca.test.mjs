// Segurança do validador da cobrança automática no Stripe TESTE (sem rede: fetch substituído por pré-carga).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = "scripts/stripe/validar_cobranca_automatica_teste.mjs";
function run({ key, mode = "test", args = [], destinos = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "stp-")); const logf = join(dir, "calls.jsonl"); writeFileSync(logf, "");
  const r = spawnSync(process.execPath, ["--import", "./tests/helpers/stripe_fetch_preload.mjs", SCRIPT, ...args], { env: { PATH: process.env.PATH, STRIPE_TEST_SECRET: key, STRIPE_FAKE_MODE: mode, STRIPE_FAKE_LOG: logf, STRIPE_FAKE_DESTINOS: JSON.stringify(destinos) }, encoding: "utf8", timeout: 60000 });
  const calls = existsSync(logf) ? readFileSync(logf, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { ...r, calls, out: `${r.stdout}${r.stderr}` };
}
const KEY = "sk_test_ABCDEF1234567890";

test("recusa chave de produção, restrita ou vazia, sem nenhuma chamada de rede", () => {
  for (const key of ["sk_live_ABCDEF1234567890", "rk_test_ABCDEF1234567890", "rk_live_ABCDEF1234567890", "", "sk_test_", "pk_test_ABCDEF1234567890"]) {
    const r = run({ key }); assert.equal(r.status, 2, key); assert.equal(r.calls.length, 0, key);
    assert.ok(!r.out.includes("ABCDEF1234567890"), "não ecoa a chave");
  }
});
test("conta em modo produção: aborta (3) ANTES de qualquer escrita", () => {
  const r = run({ key: KEY, mode: "live" }); assert.equal(r.status, 3);
  assert.deepEqual(r.calls.map((c) => c.method), ["GET"]);
});
test("conta sem livemode explícito não é aceita como teste", () => {
  const r = run({ key: KEY, mode: "unknown" }); assert.equal(r.status, 3); assert.ok(r.calls.every((c) => c.method === "GET"));
});
test("o segredo é mascarado mesmo quando vaza numa mensagem de erro", () => {
  const r = run({ key: KEY, mode: "leak" }); assert.equal(r.status, 1);
  assert.ok(!r.out.includes(KEY) && !r.out.includes("ABCDEF1234567890"), r.out); assert.ok(r.out.includes("***"));
});
const so = (r) => r.calls.map((c) => `${c.method} ${c.path}`);
const W = (eventos, o = {}) => ({ id: "we_1", status: "enabled", livemode: false, enabled_events: eventos, url: "https://exemplo.invalid/f", ...o });
const v1 = (...pags) => ({ v1: pags }), pag = (data, has_more = false) => ({ object: "list", data, has_more }), pag2 = (data, next_page_url = null) => ({ data, next_page_url });
/** Recusa = sai com 4, só com leituras, em TODAS as ações. */
const recusa = (nome, destinos, texto) => { for (const args of [[], ["--conferir"], ["--cleanup"]]) { const r = run({ key: KEY, args, destinos }); assert.equal(r.status, 4, `${nome} ${args}: ${r.out}`); assert.ok(r.calls.every((c) => c.method === "GET"), `${nome}: escreveu`); assert.match(r.out, /Nada foi criado/); if (texto) assert.match(r.out, texto, nome); } };

test("webhook ativo é recusado, evento por evento, nas três ações", () => {
  for (const e of ["checkout.session.completed", "checkout.session.expired", "payment_intent.succeeded", "payment_intent.canceled", "charge.succeeded", "charge.refunded", "charge.dispute.created", "refund.created", "refund.failed", "customer.created", "customer.deleted", "payment_method.attached", "*"])
    recusa(e, v1(pag([W([e])])), new RegExp(`ouve ${e.replace(/[.*]/g, "\\$&")}`));
});
test("o cenário antes chamado de livre (checkout, estorno e contestação) é recusado", () => recusa("livre", v1(pag([W(["checkout.session.completed", "charge.refunded", "charge.dispute.created"])])), /charge\.dispute\.created/));
test("evento futuro, desconhecido, aparentemente inofensivo ou ausente: na dúvida, recusa", () => {
  for (const ev of [["evento.que.ainda.nao.existe"], ["product.created"], [], undefined, null]) recusa(String(ev), v1(pag([W(ev)])), /na dúvida, recusado/);
});
test("só o estado disabled explícito conta como desligado", () => {
  for (const status of ["enabled", "paused", "", null, undefined]) recusa(String(status), v1(pag([W(["*"], { status })])));
  const r = run({ key: KEY, args: ["--conferir"], destinos: { v1: [pag([W(["*"], { status: "disabled" }), W(["checkout.session.completed"], { id: "we_2", status: "disabled" })])], v2: [pag2([W(["*"], { status: "disabled" })])] } });
  assert.equal(r.status, 0, r.out);
  recusa("um desligado e um ativo", v1(pag([W(["*"], { status: "disabled" }), W(["charge.refunded"], { id: "we_2" })])));
});
test("destinos que não são webhook clássico (EventBridge, Azure) e listas que discordam: recusa", () => {
  for (const type of ["amazon_eventbridge", "azure_event_grid", "tipo_novo"]) recusa(type, { v2: [pag2([W(["v1.payment_intent.succeeded"], { id: "ed_1", type })])] }, /ed_1/);
  recusa("desligado numa lista, ativo na outra", { v1: [pag([W(["*"], { status: "disabled" })])], v2: [pag2([W(["*"])])] });
});
test("paginação: percorre até o fim nas duas listas e acha o ativo da última página", () => {
  const off = (id) => W(["*"], { id, status: "disabled" });
  recusa("v1 página 3", v1(pag([off("we_1")], true), pag([off("we_2")], true), pag([W(["charge.refunded"], { id: "we_3" })])), /we_3/);
  const P = "https://api.stripe.com/v2/core/event_destinations?page=abc";
  recusa("v2 página 2", { v2: [pag2([off("ed_1")], P), pag2([W(["*"], { id: "ed_2" })])] }, /ed_2/);
  const r = run({ key: KEY, args: ["--conferir"], destinos: { v1: [pag([off("we_1")], true), pag([off("we_2")])], v2: [pag2([off("ed_1")], "/v2/core/event_destinations?page=abc"), pag2([off("ed_2")])] } });
  assert.equal(r.status, 0, r.out); assert.deepEqual(r.calls.slice(1).map((c) => c.path + c.busca), ["/v1/webhook_endpoints?limit=100", "/v1/webhook_endpoints?limit=100&starting_after=we_1", "/v2/core/event_destinations?limit=20", "/v2/core/event_destinations?page=abc"]);
});
test("lista que não pode ser examinada por inteiro: recusa", () => {
  const off = W(["*"], { status: "disabled" });
  const casos = { "mais páginas, mas vazia": v1(pag([], true)), "repete a mesma página": v1(pag([off], true)), "sem has_more": v1({ data: [] }), "has_more não booleano": v1({ data: [], has_more: "não" }), "sem lista": v1({ has_more: false }), "item sem id": v1(pag([{ status: "disabled", livemode: false }])), "item nulo": v1(pag([null])), "item de produção": v1(pag([{ ...off, livemode: true }])), "sem permissão v1": v1({ http: 403, error: { code: "forbidden" } }), "erro do Stripe": v1({ http: 500 }),
    "sem permissão v2": { v2: [{ http: 403, error: { code: "forbidden" } }] }, "v2 sem próxima página declarada": { v2: [{ data: [] }] }, "v2 para outro site": { v2: [pag2([off], "https://exemplo.invalid/v2/core/event_destinations")] }, "v2 para outro caminho": { v2: [pag2([off], "/v1/customers")] }, "v2 mais páginas, mas vazia": { v2: [pag2([], "/v2/core/event_destinations?page=a")] }, "v2 repete": { v2: [pag2([off], "/v2/core/event_destinations?page=a")] } };
  for (const [n, d] of Object.entries(casos)) recusa(n, d, /não foi possível comprovar o isolamento/);
});
test("--conferir em conta sem nenhum destino: aprova só com três leituras; opção errada ou combinada não executa nada", () => {
  const r = run({ key: KEY, args: ["--conferir"] }); assert.equal(r.status, 0, r.out); assert.deepEqual(so(r), ["GET /v1/balance", "GET /v1/webhook_endpoints", "GET /v2/core/event_destinations"]);
  for (const args of [["--conferri"], ["conferir"], ["--conferir", "--cleanup"], ["--conferir", "--keep"], ["--conferir", "--selftest"]]) { const x = run({ key: KEY, args }); assert.equal(x.status, 2, args.join()); assert.equal(x.calls.length, 0); }
});
test("--conferir não consegue escrever nem se o código mudar: trava no ponto único de saída", () => {
  const s = readFileSync(SCRIPT, "utf8"), g = s.slice(s.indexOf("const guardedFetch"), s.indexOf("async function api"));
  assert.match(g, /CHECK_ONLY && \(opts\?\.method \?\? "GET"\) !== "GET"/); assert.ok(g.indexOf("CHECK_ONLY") < g.indexOf("rawFetch("));
  assert.equal((s.match(/rawFetch\(/g) ?? []).length, 1, "nenhuma saída fora da guarda");
});
test("webhook ligado durante o teste: para antes do próximo cenário, sem apagar nem criar mais nada", () => {
  const r = run({ key: KEY, destinos: v1(pag([]), pag([]), pag([W(["*"])])) }); assert.equal(r.status, 4, r.out);
  assert.match(r.out, /NÃO apagados.*cus_novo/); assert.deepEqual(so(r).filter((x) => !x.startsWith("GET")), ["POST /v1/customers", "POST /v1/payment_methods/pm_card_visa/attach"]);
});
test("--cleanup só apaga objeto com a marca do script e só fala com api.stripe.com", () => {
  const r = run({ key: KEY, args: ["--cleanup"] }); assert.equal(r.status, 0, r.out);
  const del = r.calls.filter((c) => c.method === "DELETE").map((c) => c.path);
  assert.deepEqual(del, ["/v1/customers/cus_ok"]);
  assert.ok(r.calls.every((c) => c.host === "api.stripe.com"));
  assert.ok(r.calls.every((c) => c.auth === `Bearer ${KEY}`));
});
test("workflow: só manual, sem permissões, só na main, segredo só no passo que o usa", () => {
  const y = readFileSync(".github/workflows/stripe-teste-idempotencia.yml", "utf8");
  assert.match(y, /^on:\s*\n\s+workflow_dispatch:/m);
  assert.ok(!/pull_request|push:|schedule:|workflow_run|issue_comment/.test(y));
  assert.match(y, /^permissions: \{\}/m);
  assert.match(y, /github\.ref == 'refs\/heads\/main'/);
  assert.equal((y.match(/secrets\.STRIPE_TEST_SECRET/g) ?? []).length, 1);
  assert.match(y, /environment: stripe-teste/); assert.match(y, /default: conferir/); assert.match(y, /conferir\) node \S+ --conferir ;;/);
  assert.match(y, /persist-credentials: false/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { createCoalescingFetch, isCoalescible } from "../src/lib/coalesceFetchCore.js";

const mk = () => {
  const calls = [];
  const gates = [];
  const base = (url, init) => { calls.push([url, init?.method ?? "GET"]); return new Promise((r) => gates.push(() => r(new Response(JSON.stringify({ n: calls.length }), { status: 200 })))); };
  return { calls, gates, f: createCoalescingFetch(base) };
};
const U = "http://sb.test/rest/v1/";

test("leituras idênticas em andamento viram um pedido só e cada uma recebe a sua resposta", async () => {
  const { calls, gates, f } = mk();
  const a = f(U + "houses?select=*", { headers: { authorization: "Bearer x" } });
  const b = f(U + "houses?select=*", { headers: { authorization: "Bearer x" } });
  gates[0]();
  const [ra, rb] = await Promise.all([a, b]);
  assert.equal(calls.length, 1);
  assert.deepEqual(await ra.json(), await rb.json());
});

test("pessoa diferente (cabeçalho diferente) ou consulta diferente nunca se mistura", async () => {
  const { calls, gates, f } = mk();
  const ps = [f(U + "houses?a=1", { headers: { authorization: "Bearer x" } }), f(U + "houses?a=1", { headers: { authorization: "Bearer y" } }), f(U + "houses?a=2", { headers: { authorization: "Bearer x" } })];
  gates.forEach((g) => g());
  await Promise.all(ps);
  assert.equal(calls.length, 3);
});

test("depois de terminada, a mesma leitura vai de novo (nada de cache)", async () => {
  const { calls, gates, f } = mk();
  const a = f(U + "houses", {}); gates[0](); await a;
  const b = f(U + "houses", {}); gates[1](); await b;
  assert.equal(calls.length, 2);
});

test("função de leitura da lista é juntada; função de escrita nunca", async () => {
  const { calls, gates, f } = mk();
  const body = JSON.stringify({ p: 1 });
  const r = [f(U + "rpc/my_memberships", { method: "POST", body }), f(U + "rpc/my_memberships", { method: "POST", body })];
  const w = [f(U + "rpc/record_consent", { method: "POST", body }), f(U + "rpc/record_consent", { method: "POST", body })];
  gates.forEach((g) => g());
  await Promise.all([...r, ...w]);
  assert.equal(calls.length, 3, "1 leitura juntada + 2 escritas separadas");
});

test("uma escrita esvazia a lista: leitura feita depois não recebe resposta velha", async () => {
  const { calls, gates, f } = mk();
  const antes = f(U + "houses", {});
  const escrita = f(U + "houses", { method: "PATCH", body: "{}" });
  const depois = f(U + "houses", {});
  gates.forEach((g) => g());
  await Promise.all([antes, escrita, depois]);
  assert.equal(calls.length, 3);
});

test("só o que é do banco é juntado", () => {
  assert.equal(isCoalescible("GET", "https://x.test/outra"), false);
  assert.equal(isCoalescible("DELETE", U + "houses"), false);
  assert.equal(isCoalescible("POST", U + "rpc/qualquer_escrita"), false);
  assert.equal(isCoalescible("POST", U + "rpc/is_admin"), true);
});

test("pedido com cancelamento próprio não é juntado (cancelar um não pode derrubar o outro)", async () => {
  const { calls, gates, f } = mk();
  const c = new AbortController();
  const ps = [f(U + "houses", { signal: c.signal }), f(U + "houses", { signal: c.signal })];
  gates.forEach((g) => g());
  await Promise.all(ps);
  assert.equal(calls.length, 2);
});

import { readFileSync } from "node:fs";
test("brand.ts e institutional.ts têm o mesmo nome da marca (o rodapé usa o arquivo pequeno)", () => {
  const re = /export const BRAND = "([^"]+)"/;
  assert.equal(re.exec(readFileSync("src/content/brand.ts", "utf8"))[1], re.exec(readFileSync("src/content/institutional.ts", "utf8"))[1]);
});

test("sem sessão, a chamada que exige conta não sai do aparelho; com sessão, sai; as demais nunca são barradas", async () => {
  const idas = []; const f = createCoalescingFetch(async (u) => { idas.push(u); return new Response("[]", { status: 200 }); }, "chave-publica");
  const rpc = (n) => `https://x.supabase.co/rest/v1/rpc/${n}`, pede = (n, auth) => f(rpc(n), { method: "POST", body: "{}", headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
  for (const auth of ["chave-publica", null]) for (const n of ["touch_presence", "mark_delivered", "vitrine_hidden_house_ids", "house_follow_summary", "review_summary", "video_bank"]) {
    const r = await pede(n, auth); assert.equal(r.status, 401); assert.equal((await r.json()).code, "42501");
  }
  assert.equal(idas.length, 0);
  assert.equal((await pede("mark_delivered", "sessao-da-pessoa")).status, 200); assert.equal((await pede("house_calendar", "chave-publica")).status, 200); assert.equal(idas.length, 2);
  const semChave = createCoalescingFetch(async () => new Response("[]"), undefined); assert.equal((await semChave(rpc("review_summary"), { method: "POST" })).status, 200);
});
test("leitura travada na rede não prende as próximas: passado o prazo de junção, o pedido igual vai de novo e responde", async () => {
  const URL_ = "https://x.supabase.co/rest/v1/messages?select=id"; let n = 0;
  const f = createCoalescingFetch(async () => (++n === 1 ? new Promise(() => {}) : new Response("[2]")), "", { shareMs: 30 });
  void f(URL_); void f(URL_); assert.equal(n, 1, "ao mesmo tempo: um pedido só"); await new Promise((r) => setTimeout(r, 60));
  assert.equal(await (await f(URL_)).text(), "[2]"); assert.equal(n, 2);
});
test("leitura que nunca responde vira falha no prazo; escrita não tem prazo", async () => {
  const pendura = (i, o) => new Promise((_, no) => o?.signal?.addEventListener("abort", () => no(o.signal.reason))), f = createCoalescingFetch(pendura, "", { timeoutMs: 30 });
  const vivo = setInterval(() => {}, 1000); try { // no Node o prazo do AbortSignal não segura o processo
    await assert.rejects(f("https://x.supabase.co/rest/v1/posts?select=id"), { name: "TimeoutError" });
    let sinal = "x"; await createCoalescingFetch(async (i, o) => { sinal = o?.signal; return new Response("{}"); })("https://x.supabase.co/rest/v1/posts", { method: "POST", body: "{}" }); assert.equal(sinal, undefined);
  } finally { clearInterval(vivo); }
});

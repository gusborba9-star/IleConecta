import { test } from "node:test";
import assert from "node:assert/strict";
import { avaliar, criarApi, executar, PROJETO, TIME } from "../scripts/vercel/isolamento.mjs";
const KEY = "sb_publishable_SEGREDO_DE_TESTE_123", URLP = "https://filsjhnfrpnqukedlkhf.supabase.co";
const estado = () => ({ envs: [{ id: "e1", key: "VITE_SUPABASE_URL", value: URLP, target: ["production", "preview", "development"] }, { id: "e2", key: "VITE_SUPABASE_ANON_KEY", value: KEY, target: ["production", "preview", "development"] }], sso: null });
function fakeVercel(s) {
  const chamadas = [];
  const fetchImpl = async (url, o) => { const u = new URL(url); chamadas.push(`${o.method} ${u.pathname}`); if (u.searchParams.get("teamId") !== TIME) return { ok: false, status: 400, text: async () => "" }; if (!/^Bearer tok/.test(o.headers.Authorization)) return { ok: false, status: 401, text: async () => "" };
    const body = o.body ? JSON.parse(o.body) : null; let out = {};
    if (o.method === "GET" && u.pathname.endsWith("/env")) out = { envs: s.envs.map((e) => ({ ...e })) };
    else if (o.method === "GET") out = { ssoProtection: s.sso };
    else if (o.method === "PATCH" && /\/env\//.test(u.pathname)) s.envs.find((e) => e.id === u.pathname.split("/").pop()).target = body.target;
    else if (o.method === "PATCH") s.sso = body.ssoProtection;
    return { ok: true, status: 200, text: async () => JSON.stringify(out) }; };
  return { fetchImpl, chamadas };
}
const roda = async (s, args) => { const f = fakeVercel(s); const logs = []; const api = criarApi({ token: "tok123", fetchImpl: f.fetchImpl }); const code = await executar({ ...args, api, log: (x) => logs.push(x), gravar: (p, c) => (f.snap = [p, c]), ler: () => f.snapTxt }); return { code, logs: logs.join("\n"), f }; };
test("a configuração OBSERVADA em 23/12 (3 alvos, sem proteção) é reprovada com as duas causas", () => {
  const r = avaliar(estado().envs, { ssoProtection: { enabled: false, deploymentType: null } });
  assert.equal(r.isolado, false); assert.ok(r.problemas.some((p) => /preview/.test(p))); assert.ok(r.problemas.some((p) => /development/.test(p))); assert.ok(r.problemas.some((p) => /Authentication desativada/.test(p)));
});
test("verificar só lê, mostra host e nunca o valor da chave nem o token", async () => {
  const { code, logs, f } = await roda(estado(), { modo: "verificar" });
  assert.equal(code, 3); assert.match(logs, /host=filsjhnfrpnqukedlkhf\.supabase\.co/); assert.doesNotMatch(logs, /SEGREDO_DE_TESTE|tok123/); assert.ok(f.chamadas.every((c) => c.startsWith("GET")));
});
test("aplicar sem --confirmo ou sem autorização é RECUSADO e não faz nenhuma chamada", async () => {
  for (const extra of [{ confirmo: false, autorizado: true }, { confirmo: true, autorizado: false }]) { const { code, f } = await roda(estado(), { modo: "aplicar", passo: 1, ...extra }); assert.equal(code, 4); assert.equal(f.chamadas.length, 0); }
});
test("passo 1 confirmado: grava snapshot, restringe as 2 variáveis a production e a verificação passa nessa parte", async () => {
  const s = estado(); const { code, f, logs } = await roda(s, { modo: "aplicar", passo: 1, confirmo: true, autorizado: true });
  assert.equal(code, 0); assert.deepEqual(s.envs.map((e) => e.target), [["production"], ["production"]]); assert.equal(f.chamadas.filter((c) => c.startsWith("PATCH")).length, 2); assert.ok(f.snap[1].includes("e1")); assert.doesNotMatch(logs + f.snap[1], /SEGREDO_DE_TESTE|tok123/);
});
test("passo 1 recusa estado inesperado (não deixa a produção sem backend)", async () => {
  const s = estado(); s.envs[0].target = ["preview"]; const { code, f } = await roda(s, { modo: "aplicar", passo: 1, confirmo: true, autorizado: true });
  assert.equal(code, 5); assert.equal(f.chamadas.filter((c) => c.startsWith("PATCH")).length, 0);
  const s2 = estado(); s2.envs.pop(); assert.equal((await roda(s2, { modo: "aplicar", passo: 1, confirmo: true, autorizado: true })).code, 5);
});
test("passo 2 ativa a Standard Protection e a reversão do passo 1 devolve os alvos", async () => {
  const s = estado(); let r = await roda(s, { modo: "aplicar", passo: 2, confirmo: true, autorizado: true }); assert.equal(r.code, 0); assert.equal(s.sso.deploymentType, "all_except_custom_domains");
  r = await roda(s, { modo: "aplicar", passo: 1, confirmo: true, autorizado: true }); const snapTxt = r.f.snap[1];
  assert.equal((await roda(s, { modo: "verificar" })).code, 0, "isolado depois dos dois passos");
  const f2 = fakeVercel(s); const logs = []; const code = await executar({ modo: "reverter", confirmo: true, autorizado: true, arquivo: "x", api: criarApi({ token: "tok123", fetchImpl: f2.fetchImpl }), log: (x) => logs.push(x), ler: () => snapTxt });
  assert.equal(code, 0); assert.deepEqual(s.envs.map((e) => e.target.sort()), [["development", "preview", "production"], ["development", "preview", "production"]]);
});
test("erro da API não vaza o corpo da resposta", async () => {
  const api = criarApi({ token: "tok123", fetchImpl: async () => ({ ok: false, status: 403, text: async () => `{"value":"${KEY}"}` }) });
  await assert.rejects(api.envs(), (e) => /403/.test(e.message) && !e.message.includes("SEGREDO_DE_TESTE"));
});
test("plano roda sem rede e cita o projeto", async () => { const logs = []; assert.equal(await executar({ modo: "plano", log: (x) => logs.push(x) }), 0); assert.match(logs.join("\n"), new RegExp(PROJETO)); });

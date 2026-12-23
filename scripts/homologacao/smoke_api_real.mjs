// Fumaça da API REAL (PostgREST + GoTrue) de um Supabase LOCAL (`supabase start`) com as migrations do repositório. NUNCA aponte para o projeto de produção:
// a trava abaixo só aceita 127.0.0.1/localhost. Cobre o que o ambiente simulado não prova: JWT de verdade, papéis anon/authenticated reais, RLS via PostgREST.
// Uso (na máquina com Docker):  SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<anon key do `supabase status`> node scripts/homologacao/smoke_api_real.mjs
//        Autoteste da lógica do script (servidor falso, sem Docker): node scripts/homologacao/smoke_api_real.mjs --selftest
import http from "node:http";
const SELF = process.argv.includes("--selftest");
let base = process.env.SUPABASE_URL ?? "", key = process.env.SUPABASE_ANON_KEY ?? "";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 160) : ""}`); if (!c) bad++; };
let srv;
if (SELF) { srv = await fakeServer(); base = `http://127.0.0.1:${srv.address().port}`; key = "anon-fake"; }
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) { console.error("Recusado: SUPABASE_URL deve ser local (127.0.0.1 ou localhost). Este teste nunca roda contra produção."); process.exit(2); }
if (!key) { console.error("Informe SUPABASE_ANON_KEY (a chave anon do ambiente LOCAL)."); process.exit(2); }

const call = async (path, { method = "GET", token, body, headers = {} } = {}) => {
  const r = await fetch(base + path, { method, headers: { apikey: key, Authorization: `Bearer ${token ?? key}`, "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch { /* sem corpo */ }
  return { status: r.status, json: j };
};
const stamp = Date.now().toString(36);
async function signup(tag) {
  const email = `smoke-${tag}-${stamp}@example.test`, password = `Smoke-${stamp}-Aa1!`;
  const r = await call("/auth/v1/signup", { method: "POST", body: { email, password } });
  return { token: r.json?.access_token ?? null, id: r.json?.user?.id ?? null, status: r.status };
}

// 1) visitante (JWT anon real)
const cfg = await call("/rest/v1/platform_settings?select=key");
ok("anon lê platform_settings pela API real", cfg.status === 200 && Array.isArray(cfg.json), cfg.status);
ok("anon NÃO vê a chave 'video'", Array.isArray(cfg.json) && !cfg.json.some((r) => r.key === "video"));
const pay = await call("/rest/v1/payments?select=id");
ok("anon não lê pagamentos (lista vazia ou negado)", (pay.status === 200 && Array.isArray(pay.json) && pay.json.length === 0) || [401, 403].includes(pay.status), pay.status);
const ins = await call("/rest/v1/events", { method: "POST", body: { title: "x" }, headers: { Prefer: "return=minimal" } });
ok("anon NÃO cria evento", ins.status >= 400, ins.status);
const rpc = await call("/rest/v1/rpc/member_owns_due", { method: "POST", body: { p_due: "00000000-0000-0000-0000-000000000000" } });
ok("anon não executa member_owns_due (0237: negado ou inexistente antes da 0237)", rpc.status >= 400 && rpc.status !== 500, rpc.status);

// 2) pessoa autenticada de verdade (GoTrue)
const u = await signup("a");
ok("GoTrue real cria usuário e devolve JWT", !!u.token, u.status);
if (u.token) {
  const mine = await call("/rest/v1/payments?select=id", { token: u.token });
  ok("autenticado sem compras vê 0 pagamentos", mine.status === 200 && Array.isArray(mine.json) && mine.json.length === 0, mine.status);
  const video = await call("/rest/v1/platform_settings?select=key", { token: u.token });
  ok("autenticado comum NÃO vê a chave 'video'", video.status === 200 && !video.json.some((r) => r.key === "video"), video.status);
  const own = await call("/rest/v1/rpc/member_owns_due", { method: "POST", token: u.token, body: { p_due: "00000000-0000-0000-0000-000000000000" } });
  ok("autenticado: member_owns_due de mensalidade inexistente = false (só existe após a 0237; 404 antes)", (own.status === 200 && own.json === false) || own.status === 404, `${own.status} ${JSON.stringify(own.json)}`);
  const evIns = await call("/rest/v1/events", { method: "POST", token: u.token, body: { title: "x" }, headers: { Prefer: "return=minimal" } });
  ok("autenticado sem casa NÃO cria evento", evIns.status >= 400, evIns.status);
}
console.log(`\n${total - bad}/${total} verificações passaram${SELF ? " (autoteste com servidor FALSO — não prova a API real)" : " (API real local)"}`);
srv?.close(); process.exit(bad ? 1 : 0);

async function fakeServer() {
  const s = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
      const auth = req.headers.authorization ?? "", user = auth.includes("tok-user");
      const send = (st, j) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(j)); };
      if (req.url.startsWith("/auth/v1/signup")) return send(200, { access_token: "tok-user", user: { id: "u1" } });
      if (req.url.startsWith("/rest/v1/platform_settings")) return send(200, [{ key: "features" }]);
      if (req.url.startsWith("/rest/v1/payments")) return send(200, []);
      if (req.url.startsWith("/rest/v1/rpc/member_owns_due")) return user ? send(200, false) : send(401, { message: "permission denied" });
      if (req.url.startsWith("/rest/v1/events") && req.method === "POST") return send(user ? 403 : 401, { message: "rls" });
      send(404, {});
    });
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r)); return s;
}

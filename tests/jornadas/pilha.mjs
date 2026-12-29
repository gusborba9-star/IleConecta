// Bancada das jornadas: o app REAL no navegador, login REAL (GoTrue), API REAL (PostgREST, com RLS), PostgreSQL com todas as migrations menos a 0233,
// e as Edge Functions REAIS no Deno. Simulados: fornecedores externos (simulador.mjs), Storage (só o contrato usado, com a RLS real de storage.objects) e tempo real (sem push).
// Descartável, só em 127.0.0.1. Uso: node tests/jornadas/pilha.mjs [banco] — fica de pé até ser encerrada; o playwright.jornadas.config.mjs a sobe sozinho.
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import pg from "pg";
import { STUBS, admin, connect } from "../../supabase/verify/pgbase.mjs";
import { criarSimulador, SEGREDOS } from "./simulador.mjs";
import { criarIntermediario, mascarar } from "../ensaio/intermediario.mjs";

pg.types.setTypeParser(20, Number); pg.types.setTypeParser(1700, Number);
// Portas fora da faixa que o Linux distribui para conexões de saída (32768 a 60999): dentro dela, uma conexão qualquer podia ocupar a porta antes de o serviço subir (falha de 29/12/2026).
const DB = process.argv[2] ?? "jornadas", BASE = 24331, PORTAS = { gotrue: 24332, rest: 24333 }, BIN = process.env.JORNADA_BIN ?? "/tmp/jornada-bin", DENO = process.env.DENO_BIN ?? "deno";
const ATE = Number(process.env.JORNADA_ATE ?? 9999); // 230 = o banco como está hoje em produção
// Estado entre janelas: JORNADA_FORA = migrations ainda não aplicadas ("0241,0242"); JORNADA_FUNCOES = pasta com o código das funções hospedadas hoje (a que faltar vem do repositório).
const FORA = ["0233", ...(process.env.JORNADA_FORA ?? "").split(",").filter(Boolean)], ANTIGAS = process.env.JORNADA_FUNCOES;
const FUNCOES = ["account-recovery", "assistant-chat", "conecta", "payments", "platform-billing", "purge-files", "push-notify", "send-email", "support-admin", "video"];
const APP = process.env.JORNADA_APP ?? "http://127.0.0.1:4175", URL_ = `http://127.0.0.1:${BASE}`, JWT = "segredo-local-da-bancada-das-jornadas-0123456789";
const jwt = (c) => { const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), h = `${b({ alg: "HS256", typ: "JWT" })}.${b(c)}`; return `${h}.${createHmac("sha256", JWT).update(h).digest("base64url")}`; };
export const ANON = jwt({ role: "anon", iss: "bancada", iat: 1700000000, exp: 4000000000 }), SERVICO = jwt({ role: "service_role", iss: "bancada", iat: 1700000000, exp: 4000000000 });
// Ensaio financeiro (tests/ensaio): com ENSAIO_STRIPE=real, as chamadas de `payments` vão ao Stripe de TESTE pelo intermediário. A chave sai do ambiente antes de qualquer filho nascer.
const SEGREDO = process.env.STRIPE_TEST_SECRET ?? ""; delete process.env.STRIPE_TEST_SECRET;
const REAL = process.env.ENSAIO_STRIPE === "real" ? criarIntermediario({ segredo: SEGREDO, soLeitura: process.env.ENSAIO_SO_LEITURA === "1", abortar: (m) => { console.error(m); setTimeout(() => sair(3), 50); } }) : null;
if (REAL) for (const k of ["log", "error"]) { const o = console[k].bind(console); console[k] = (...a) => o(...a.map((x) => mascarar(x?.stack ?? (typeof x === "string" ? x : JSON.stringify(x)), SEGREDO))); }
const filhos = []; const sair = (c) => { for (const f of filhos) f.kill("SIGTERM"); process.exit(c); };
process.on("SIGTERM", () => sair(0)); process.on("SIGINT", () => sair(0));
// Falha ao subir também encerra os filhos: um serviço órfão atenderia a próxima bancada com o banco velho.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.error(e); sair(1); });
function filho(nome, cmd, args, env, pronto) {
  const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }); filhos.push(p); let out = "";
  const log = (d) => { out += d; if (process.env.JORNADA_LOG || /error|FAIL|Uncaught/i.test(String(d))) process.stderr.write(`[${nome}] ${String(d).slice(0, 600)}\n`); };
  p.stdout.on("data", log); p.stderr.on("data", log);
  return new Promise((ok, no) => { const t = setInterval(async () => { if (p.exitCode !== null) { clearInterval(t); no(new Error(`${nome} saiu: ${out.slice(-1500)}`)); } else if (await pronto(out)) { clearInterval(t); ok(p); } }, 150); });
}
const responde = (u) => () => fetch(u).then((r) => r.status < 500).catch(() => false);

async function banco() {
  const a = await admin();
  await a.query(`drop database if exists ${DB} with (force)`); await a.query(`create database ${DB}`);
  await a.query(`do $$ begin if not exists (select 1 from pg_roles where rolname='authenticator') then create role authenticator login noinherit; end if; end $$`);
  await a.end();
  const c = await connect(DB); await c.query("create schema if not exists auth");
  for (const r of ["anon", "authenticated", "service_role"]) await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname='${r}') then create role ${r}; end if; end $$`);
  const env = { DATABASE_URL: `postgres://postgres@127.0.0.1:5544/${DB}?sslmode=disable&search_path=auth`, GOTRUE_DB_DRIVER: "postgres", DB_NAMESPACE: "auth", GOTRUE_DB_MIGRATIONS_PATH: `${BIN}/migrations`, GOTRUE_JWT_SECRET: JWT, GOTRUE_JWT_EXP: "3600", GOTRUE_JWT_AUD: "authenticated", GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated", GOTRUE_JWT_ADMIN_ROLES: "service_role,supabase_admin",
    GOTRUE_SITE_URL: APP, GOTRUE_URI_ALLOW_LIST: `${APP}/**`, API_EXTERNAL_URL: `${URL_}/auth/v1`, GOTRUE_API_HOST: "127.0.0.1", PORT: String(PORTAS.gotrue), GOTRUE_MAILER_AUTOCONFIRM: "true", GOTRUE_EXTERNAL_EMAIL_ENABLED: "true", GOTRUE_DISABLE_SIGNUP: "false", GOTRUE_MFA_TOTP_ENROLL_ENABLED: "true", GOTRUE_MFA_TOTP_VERIFY_ENABLED: "true", GOTRUE_RATE_LIMIT_EMAIL_SENT: "100000", GOTRUE_PASSWORD_MIN_LENGTH: "8", GOTRUE_LOG_LEVEL: "warn" };
  const m = spawnSync(`${BIN}/auth`, ["migrate"], { env: { ...process.env, ...env }, encoding: "utf8" }); if (m.status !== 0) throw new Error(`GoTrue migrate: ${m.stdout}${m.stderr}`.slice(-1500));
  // O auth é o do GoTrue; do harness ficam só storage, vault, cron e net.
  // Como no Supabase: pgcrypto e uuid-ossp moram no schema extensions (função que chama digest() sem o schema quebra aqui também).
  await c.query("create schema if not exists extensions; create extension if not exists pgcrypto schema extensions; create extension if not exists \"uuid-ossp\" schema extensions");
  await c.query(`alter database ${DB} set search_path = "$user", public, extensions; set search_path = "$user", public, extensions`);
  await c.query(STUBS.split("\n").filter((l) => !/^create (table|function) auth\./.test(l) && !/^create function extensions\.gen_random_bytes/.test(l)).join("\n"));
  await c.query(`create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb $$;
    alter role service_role bypassrls; grant anon, authenticated, service_role to authenticator; grant usage on schema public, auth, storage, extensions to anon, authenticated, service_role;
    grant select, insert, update, delete on storage.objects to anon, authenticated, service_role; grant select on storage.buckets to anon, authenticated, service_role; alter table storage.objects enable row level security;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role; alter default privileges in schema public grant all on functions to anon, authenticated, service_role; alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    insert into vault.secrets(name, secret) select n, 'segredo-da-bancada-' || n || '-0123456789' from unnest(array['cron_secret','tax_id_key','push_webhook_secret','recovery_cron_secret','video_cron_secret','platform_billing_cron_secret','vapid_private']) n;`);
  // pg_cron no catálogo (só o registro): as migrations agendam as rotinas de verdade em cron.job, e os testes as executam quando querem (ctl "rotinas").
  await c.query("insert into pg_extension(oid,extname,extowner,extnamespace,extrelocatable,extversion) values (900001,'pg_cron',10,11,false,'1.6')");
  const dir = new URL("../../supabase/migrations/", import.meta.url).pathname, falhas = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql") && !FORA.includes(f.slice(0, 4)) && Number(f.slice(0, 4)) <= ATE).sort())
    try { await c.query(readFileSync(dir + f, "utf8").replace(/create extension[^;]*(pg_cron|pg_net|supabase_vault)[^;]*;/gi, "")); } catch (e) { falhas.push(`${f}: ${e.message}`); }
  if (falhas.length) throw new Error(`migrations: ${falhas.join(" | ")}`);
  // Banco de hoje (antes da 0234): os endereços das rotinas ainda não têm tabela; a bancada guarda os mesmos fora do esquema público.
  if (ATE < 234) {
    const linhas = readFileSync(dir + "0234_rotinas_de_funcoes_robustas.sql", "utf8").match(/insert into public\.cron_edge_calls \(job, url, header_name, secret_name, body\) values[\s\S]*?;/)[0];
    await c.query("create table extensions.cron_edge_calls (job text primary key, url text, header_name text, secret_name text, body jsonb)");
    await c.query(linhas.replace("public.cron_edge_calls", "extensions.cron_edge_calls"));
  }
  // Chaves de liberação e de cobrança iguais às de produção (lidas em 26/12/2026); sem casas-piloto.
  const liga = Object.fromEntries(["boost", "reviews", "calendar", "payments", "referral", "assistant", "highlight"].map((k) => [k, { state: "on", beta_houses: [] }]));
  await c.query("insert into platform_settings(key, value) values ('features', $1) on conflict (key) do update set value = excluded.value", [{ ...liga, ritual_video: { state: "off", beta_houses: [] } }]);
  await c.query("update platform_settings set value = value || $1 where key='billing_config'", [{ enabled: true, notice_days: 7, pix_discount: { pct: 5, enabled: false, ends_days_before: 1 }, total_block_days: 30 }]);
  await c.query("notify pgrst, 'reload schema'");
  return { c, env };
}

const { c, env } = await banco();
await filho("gotrue", `${BIN}/auth`, ["serve"], env, responde(`http://127.0.0.1:${PORTAS.gotrue}/health`));
await filho("postgrest", `${BIN}/postgrest`, [], { PGRST_DB_URI: `postgres://authenticator@127.0.0.1:5544/${DB}`, PGRST_DB_SCHEMAS: "public", PGRST_DB_EXTRA_SEARCH_PATH: "public,extensions", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: JWT, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(PORTAS.rest), PGRST_DB_MAX_ROWS: "1000", PGRST_LOG_LEVEL: "error" }, responde(`http://127.0.0.1:${PORTAS.rest}/`));
const portaFn = Object.fromEntries(FUNCOES.map((f, i) => [f, 24340 + i]));
const sim = criarSimulador({ funcoes: Object.fromEntries(FUNCOES.map((f) => [f, `http://127.0.0.1:${portaFn[f]}`])) });
const arquivos = new Map(); let perder = null;

/** Storage: só o contrato usado pelo app. Quem manda é a RLS de verdade de storage.objects, avaliada como a pessoa. */
async function como(claims, fn) {
  const k = await connect(DB); try { await k.query("begin"); await k.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]); await k.query(`set local role ${["anon", "authenticated", "service_role"].includes(claims.role) ? claims.role : "anon"}`); const r = await fn(k); await k.query("commit"); return r; } finally { await k.end(); }
}
async function storage(req, url, corpo) {
  const p = url.pathname.replace("/storage/v1", ""), tk = (req.headers.authorization ?? "").replace(/^Bearer /, ""); let claims = { role: "anon" }; try { claims = JSON.parse(Buffer.from(tk.split(".")[1], "base64url")); } catch { /* anônimo */ }
  let m; const dono = claims.sub ?? null;
  if ((m = p.match(/^\/object\/(?:public|sign)\/([^/]+)\/(.+)$/)) && req.method === "GET") { const f = arquivos.get(`${m[1]}/${decodeURIComponent(m[2])}`); return f ? [200, f.buf, f.tipo] : [404, { message: "Object not found" }]; }
  try {
    if ((m = p.match(/^\/object\/sign\/([^/]+)\/(.+)$/))) { const nome = decodeURIComponent(m[2]); const r = await como(claims, (k) => k.query("select 1 from storage.objects where bucket_id=$1 and name=$2", [m[1], nome])); return r.rowCount ? [200, { signedURL: `/object/sign/${m[1]}/${m[2]}?token=t` }] : [400, { error: "not_found", message: "Object not found" }]; }
    if ((m = p.match(/^\/object\/([^/]+)$/)) && req.method === "DELETE") { const nomes = JSON.parse(corpo).prefixes; const r = await como(claims, (k) => k.query("delete from storage.objects where bucket_id=$1 and name = any($2) returning name", [m[1], nomes])); for (const x of r.rows) arquivos.delete(`${m[1]}/${x.name}`); return [200, r.rows]; }
    if ((m = p.match(/^\/object\/([^/]+)\/(.+)$/)) && ["POST", "PUT"].includes(req.method)) {
      const nome = decodeURIComponent(m[2]), b = (await c.query("select * from storage.buckets where id=$1", [m[1]])).rows[0]; if (!b) return [400, { message: "Bucket not found" }];
      let buf = corpo, tipo = req.headers["content-type"] ?? "application/octet-stream";
      if (tipo.startsWith("multipart/")) { const arq = [...(await new Response(corpo, { headers: { "content-type": tipo } }).formData()).values()].find((v) => typeof v !== "string"); buf = Buffer.from(await arq.arrayBuffer()); tipo = arq.type; }
      if (b.allowed_mime_types && !b.allowed_mime_types.includes(tipo.split(";")[0])) return [415, { error: "invalid_mime_type", message: `mime type ${tipo} is not supported` }];
      if (b.file_size_limit && buf.length > Number(b.file_size_limit)) return [413, { message: "The object exceeded the maximum allowed size" }];
      await como(claims, (k) => k.query("insert into storage.objects(bucket_id,name,owner,metadata) values ($1,$2,$3,$4)", [m[1], nome, dono, { size: buf.length, mimetype: tipo }]));
      arquivos.set(`${m[1]}/${nome}`, { buf, tipo }); return [200, { Id: "x", Key: `${m[1]}/${nome}` }];
    }
  } catch (e) { return [403, { statusCode: "403", error: "Unauthorized", message: e.message }]; }
  return [404, { message: "sem rota" }];
}
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization, apikey, content-type, x-client-info, prefer, range, accept-profile, content-profile, x-upsert, x-supabase-api-version, cache-control", "access-control-allow-methods": "*, GET, POST, PATCH, PUT, DELETE, HEAD", "access-control-expose-headers": "content-range, x-total-count, x-supabase-api-version" };
const recusas = []; // toda resposta 4xx/5xx da API: as jornadas conferem que não sobrou nenhuma inesperada
const servidor = createServer(async (req, res) => {
  const ps = []; for await (const x of req) ps.push(x); const corpo = Buffer.concat(ps), url = new URL(req.url, URL_);
  const json = (s, o) => { res.writeHead(s, { ...CORS, "content-type": "application/json" }); res.end(JSON.stringify(o)); };
  if (req.method === "OPTIONS") { res.writeHead(200, CORS); return res.end("ok"); }
  try {
    if (url.pathname === "/pronto") return json(200, { ok: true });
    if (REAL && url.pathname.startsWith("/sim/stripe/")) {
      if (!/^Bearer sk_test_bancada$/.test(req.headers.authorization ?? "")) return json(403, { error: { message: "intermediário: só a função payments participa do ensaio" } });
      const [s, o] = await REAL.atender(url.pathname.slice(11) + url.search, req.method, corpo.toString(), req.headers, "funcao"); return s ? json(s, o) : json(504, {});
    }
    if (url.pathname.startsWith("/sim/stripe/") && perder && req.method === "POST" && perder.test(url.pathname)) { perder = null; await sim.atender(url.pathname.slice(4), req.method, url.searchParams, corpo.toString(), req.headers); return json(504, {}); }
    if (url.pathname.startsWith("/sim/")) { const r = await sim.atender(url.pathname.slice(4), req.method, url.searchParams, corpo.toString(), req.headers); return json(...r); }
    if (url.pathname.startsWith("/ctl/")) { // controle da bancada (os testes): SQL como dono, pagar, e-mails, IA, rotinas
      const b = corpo.length ? JSON.parse(corpo) : {}, a = url.pathname.slice(5);
      if (a === "sql") return json(200, (await c.query(b.sql, b.p ?? [])).rows ?? []);
      if (a === "concluir") return json(200, await sim.concluir(b.cs, b) ?? {});
      if (a === "stripe") { // o roteiro do ensaio age como o cliente que paga e como a casa no painel do Stripe
        const u = new URL(b.caminho, "http://x"), h = { ...(b.conta ? { "stripe-account": b.conta } : {}), "content-type": "application/x-www-form-urlencoded" }, form = b.form ? new URLSearchParams(b.form).toString() : "";
        const [s, o] = REAL ? await REAL.atender(b.caminho, b.metodo ?? "GET", form, h, "roteiro") : await sim.atender(`/stripe${u.pathname}`, b.metodo ?? "GET", u.searchParams, form, h); return json(200, { status: s, corpo: o });
      }
      if (a === "avisar") return json(200, await sim.aviso("payments", b.evento));
      if (a === "isolamento") return json(200, REAL ? await REAL.conferirIsolamento() : { ok: true, motivo: "" });
      if (a === "perder") { if (REAL) REAL.perder(b.rota); else perder = new RegExp(b.rota); return json(200, {}); }
      if (a === "objetos") return json(200, { real: Boolean(REAL), objetos: REAL?.objetos ?? [], contagem: REAL?.contagem ?? null });
      if (a === "cartao") { sim.st.recusarCartao = b.recusar === true; return json(200, {}); }
      if (a === "conta") { sim.st.contas.set(b.conta, "ativa"); return json(200, {}); }
      if (a === "ia") { if (b.fila) sim.st.ia.fila.push(...b.fila); if (b.padrao) sim.st.ia.padrao = b.padrao; return json(200, sim.st.ia); }
      if (a === "estado") return json(200, { emails: sim.st.emails, estornos: sim.st.estornos, comissoes: sim.st.comissoes, sessoes: [...sim.st.sessoes.values()], recusas });
      if (a === "limpar") { recusas.length = 0; return json(200, {}); }
      if (a === "rotina") { // dispara a rotina como o cron faria: mesmo endereço, cabeçalho, segredo do cofre e corpo gravados em cron_edge_calls
        const r = (await c.query("select k.url, k.header_name, k.body, s.secret from cron_edge_calls k left join vault.secrets s on s.name = k.secret_name where k.job = $1", [b.job])).rows[0]; if (!r) return json(404, { message: `rotina ${b.job} não existe` });
        const f = r.url.split("/").pop(), x = await fetch(`http://127.0.0.1:${portaFn[f]}`, { method: "POST", headers: { "content-type": "application/json", [r.header_name]: r.secret ?? "" }, body: JSON.stringify(r.body) }); return json(200, { status: x.status, corpo: await x.text() });
      }
      if (a === "rotinas") { const out = {}; for (const j of (await c.query("select jobname, command from cron.job where active order by jobid")).rows) try { await c.query(j.command); } catch (e) { out[j.jobname] = e.message; } return json(200, out); }
      return json(404, {});
    }
    if (url.pathname.startsWith("/storage/v1/")) { const [s, o, tipo] = await storage(req, url, corpo); if (s >= 400) recusas.push({ s, m: req.method, u: url.pathname, r: o }); if (tipo) { res.writeHead(s, { ...CORS, "content-type": tipo }); return res.end(o); } return json(s, o); }
    let porta, caminho; const fn = url.pathname.match(/^\/functions\/v1\/([a-z-]+)/)?.[1];
    if (url.pathname.startsWith("/auth/v1")) { porta = PORTAS.gotrue; caminho = url.pathname.slice(8); } else if (url.pathname.startsWith("/rest/v1")) { porta = PORTAS.rest; caminho = url.pathname.slice(8) || "/"; } else if (portaFn[fn]) { porta = portaFn[fn]; caminho = "/"; } else return json(404, {});
    const h = { ...req.headers, host: `127.0.0.1:${porta}` }; if (!h.authorization && h.apikey) h.authorization = `Bearer ${h.apikey}`; delete h["accept-encoding"];
    if (porta === PORTAS.rest) delete h.origin;
    const r = httpRequest({ host: "127.0.0.1", port: porta, method: req.method, path: caminho + url.search, headers: h }, (s) => {
      const bs = []; s.on("data", (x) => bs.push(x)); s.on("end", () => { const b = Buffer.concat(bs); if (s.statusCode >= 400) recusas.push({ s: s.statusCode, m: req.method, u: url.pathname + url.search, r: b.toString().slice(0, 400), c: corpo.toString().slice(0, 300) });
        const hs = Object.fromEntries(Object.entries(s.headers).filter(([k]) => !k.startsWith("access-control") && k !== "transfer-encoding")); res.writeHead(s.statusCode, { ...hs, ...CORS }); res.end(b); }); });
    r.on("error", (e) => json(502, { message: e.message })); r.end(corpo);
  } catch (e) { json(500, { message: e.message }); }
});
servidor.on("upgrade", (_q, s) => s.destroy());
await new Promise((r) => servidor.listen(BASE, "127.0.0.1", r));
const CA = process.env.DENO_CERT ?? "/root/.ccr/ca-bundle.crt";
await Promise.all(FUNCOES.map((f) => filho(f, DENO, ["run", "-A", "--node-modules-dir=none", new URL("./entrada.ts", import.meta.url).pathname], {
  ...(existsSync(CA) ? { DENO_CERT: CA } : {}), SUPABASE_URL: URL_, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICO, APP_URL: APP, SIMULADOR_URL: `${URL_}/sim`, PORT: String(portaFn[f]), INDEX_URL: ANTIGAS && existsSync(`${ANTIGAS}/${f}/index.ts`) ? new URL(`file://${ANTIGAS}/${f}/index.ts`).href : new URL(`../../supabase/functions/${f}/index.ts`, import.meta.url).href,
  STRIPE_SECRET_KEY: "sk_test_bancada", STRIPE_WEBHOOK_SECRET: SEGREDOS.payments, PLATFORM_STRIPE_SECRET_KEY: "sk_test_bancadapb", PLATFORM_STRIPE_WEBHOOK_SECRET: SEGREDOS["platform-billing"], OPENROUTER_API_KEY: "k", RESEND_API_KEY: "k", DAILY_API_KEY: "k",
}, async (o) => o.includes("READY"))));
const pronto = createServer((_q, r) => r.end("ok")); await new Promise((r) => pronto.listen(24339, "127.0.0.1", r));
console.log("BANCADA PRONTA", URL_);

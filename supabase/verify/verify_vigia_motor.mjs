// A vigia no MOTOR REAL da Cloudflare (workerd), com GitHub, B2 e e-mail simulados. Os testes em Node não pegam o que só o motor recusa:
// em 29/12/2026 o arquivo principal exportava números e o Worker nem iniciaria. Uso: node supabase/verify/verify_vigia_motor.mjs (precisa de `npm ci --prefix scripts/backup`)
import { spawn } from "node:child_process"; import { createServer } from "node:http"; import { mkdtempSync, readFileSync, readdirSync, writeFileSync, copyFileSync, rmSync, existsSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
let bad = 0, n = 0; const ok = (t, c, d = "") => { n++; if (!c) bad++; console.log(`${c ? "PASS" : "FAIL"} ${t}${c || !d ? "" : ` — ${String(typeof d === "string" ? d : JSON.stringify(d)).slice(0, 900)}`}`); };
const raiz = new URL("../../", import.meta.url).pathname, V = join(raiz, "infra/vigia"), toml = readFileSync(join(V, "wrangler.toml"), "utf8"), principal = toml.match(/^main = "([^"]+)"/m)[1], motor = join(raiz, "scripts/backup/node_modules/@cloudflare", `workerd-linux-${process.arch === "arm64" ? "arm64" : "64"}`, "bin/workerd");
if (!existsSync(motor)) { console.log("FAIL motor da Cloudflare não instalado: npm ci --prefix scripts/backup --ignore-scripts"); process.exit(1); }
const pasta = mkdtempSync(join(tmpdir(), "vigia-")), FORA = 23711, PORTA = 23712, idas = [], guardado = new Map(); let foraDoAr = false;
const fora = createServer(async (q, r) => { let c = ""; for await (const x of q) c += x; const h = q.headers.host, u = new URL(q.url, `http://${h}`); idas.push({ m: q.method, h, p: u.pathname, c, a: String(q.headers.authorization ?? "") });
  if (!h.startsWith("127.")) { r.statusCode = 204; return r.end(); } if (foraDoAr) { r.statusCode = 403; return r.end(); }
  if (u.searchParams.has("list-type")) return r.end(`<ListBucketResult>${[...guardado.keys()].filter((k) => k.startsWith(`/ev/${u.searchParams.get("prefix")}`)).map((k) => `<Key>${k.slice(4)}</Key>`).join("")}</ListBucketResult>`);
  if (q.method === "PUT") { guardado.set(u.pathname, c); return r.end(); } if (guardado.has(u.pathname)) return r.end(guardado.get(u.pathname)); r.statusCode = 404; r.end("<Error><Code>NoSuchKey</Code></Error>"); });
await new Promise((o) => fora.listen(FORA, "127.0.0.1", o));
const mods = [principal, ...readdirSync(V).filter((f) => f.endsWith(".js") && f !== principal)]; for (const f of mods) copyFileSync(join(V, f), join(pasta, f));
writeFileSync(join(pasta, "teste.js"), "export default { async fetch(q, env) { const u = new URL(q.url); if (u.pathname !== '/cron') return env.VIGIA.fetch(q); const r = await env.VIGIA.scheduled({ scheduledTime: new Date(Number(u.searchParams.get('t'))), cron: '7,15,30,45 * * * *' }); return Response.json({ outcome: r.outcome }); } };");
const data = toml.match(/^compatibility_date = "([^"]+)"/m)[1], vars = { LIGADA: "sim", REPOSITORIO: "x/y", AVISO_DE: "a", AVISO_PARA: "b", TOKEN_GITHUB: "TKG", CHAVE_EMAIL: "TKE", EVIDENCIA_BUCKET: "ev", EVIDENCIA_ENDPOINT: `http://127.0.0.1:${FORA}`, EVIDENCIA_ACCESS_KEY_ID: "id", EVIDENCIA_SECRET_ACCESS_KEY: "segredo" };
writeFileSync(join(pasta, "c.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = ( services = [
  (name = "fora", external = (address = "127.0.0.1:${FORA}", http = ())),
  (name = "vigia", worker = (modules = [${mods.map((f) => `(name = "${f}", esModule = embed "${f}")`).join(", ")}], compatibilityDate = "${data}", globalOutbound = "fora", bindings = [${Object.entries(vars).map(([k, v]) => `(name = "${k}", text = "${v}")`).join(", ")}])),
  (name = "teste", worker = (modules = [(name = "teste.js", esModule = embed "teste.js")], compatibilityDate = "${data}", compatibilityFlags = ["service_binding_extra_handlers"], bindings = [(name = "VIGIA", service = "vigia")])) ],
  sockets = [(name = "http", address = "127.0.0.1:${PORTA}", http = (), service = "teste")] );`);
let log = ""; const p = spawn(motor, ["serve", "--experimental", join(pasta, "c.capnp")], { stdio: ["ignore", "pipe", "pipe"] }); p.stdout.on("data", (d) => { log += d; }); p.stderr.on("data", (d) => { log += d; });
const url = `http://127.0.0.1:${PORTA}`; let st = 0; for (let i = 0; i < 60 && !st && p.exitCode === null; i++) { st = await fetch(url).then((r) => r.status, () => 0); if (!st) await new Promise((o) => setTimeout(o, 200)); }
ok(`a vigia inicia no motor da Cloudflare (principal: ${principal}, data ${data}) e responde 404 a visitas`, st === 404 && !/Uncaught/.test(log), `${st} ${log}`);
const cron = async (iso) => { idas.length = 0; const r = await fetch(`${url}/cron?t=${Date.parse(iso)}`).then((x) => x.json(), (e) => ({ outcome: e.message })); await new Promise((o) => setTimeout(o, 700)); return r.outcome; }, para = (h, re = /./) => idas.filter((x) => x.h === h && re.test(x.p));
if (st) {
  let r = await cron("2027-01-04T12:07:00Z"); ok("horário de cópia: aciona a cópia com o token certo e guarda a memória no B2", r === "ok" && para("api.github.com", /backup-horario/).length === 1 && para("api.github.com").every((x) => x.a === "Bearer TKG") && guardado.has("/ev/estado/vigia.json"), [r, idas, log.slice(-300)]);
  ok("sem cópia registrada: avisa por e-mail", para("api.resend.com").some((x) => /Não existe nenhuma cópia/.test(x.c)), idas); ok("assina os pedidos ao B2 e nunca manda o segredo", idas.filter((x) => x.h.startsWith("127.")).every((x) => x.a.startsWith("AWS4-HMAC-SHA256 ")) && !JSON.stringify(idas).includes("segredo"));
  guardado.set("/ev/estado/ultimo.json", JSON.stringify({ quando: "2027-01-04T12:10:00Z", completa: true, alertas: 0 })); r = await cron("2027-01-04T12:15:00Z"); ok("cópia chegou: não aciona de novo e avisa que normalizou", r === "ok" && !para("api.github.com", /backup-horario/).length && para("api.resend.com").some((x) => /voltaram ao normal/.test(x.c)), idas);
  foraDoAr = true; r = await cron("2027-01-04T18:07:00Z"); ok("B2 recusando: fica cega, aciona a cópia mesmo assim e avisa", r === "ok" && para("api.github.com", /backup-horario/).length === 1 && para("api.resend.com").some((x) => /não conseguiu ler/.test(x.c)), idas);
}
p.kill(); fora.close(); rmSync(pasta, { recursive: true, force: true }); console.log(`vigia no motor real: ${n - bad}/${n} ok`); process.exit(bad ? 1 : 0);

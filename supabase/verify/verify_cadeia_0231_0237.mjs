// Verificação LOCAL da CADEIA de migrations 0231–0237 sobre a main final: independência, ordem, reversão encadeada e compatibilidade com o schema 0230 hospedado.
// (1) cada migration aplicada SOZINHA sobre 0001–0230 (é o que o hospedado tem hoje); (2) todas em ordem inversa; (3) ordem crescente completa;
// (4) reversão encadeada 0237→0231 devolve o schema ao de 0230 (impressão digital por objeto); (5) reaplicar tudo é seguro (idempotente).
// Uso: node supabase/verify/verify_cadeia_0231_0237.mjs   (PG em 127.0.0.1:5544)
import { readFileSync, readdirSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 300) : ""}`); if (!c) bad++; };
const MIG = new URL("../migrations/", import.meta.url).pathname, ROLL = new URL("../rollback/", import.meta.url).pathname;
const NUMS = ["0231", "0232", "0233", "0234", "0235", "0236", "0237"];
const mig = (n) => readFileSync(MIG + readdirSync(MIG).find((f) => f.startsWith(n + "_")), "utf8").replace(/create extension[^;]*(pg_cron|pg_net|supabase_vault)[^;]*;/gi, "");
const rb = (n) => readFileSync(ROLL + readdirSync(ROLL).find((f) => f.startsWith(n + "_")), "utf8");
const FP = readFileSync(new URL("./fingerprint.sql", import.meta.url), "utf8");
const opts = { with64: true, supabaseDefaults: true, cronExtension: true, max: 230 };
async function fp(c) { const r = await c.query(FP); return new Map(r.rows.map((x) => [`${x.kind}:${x.name}`, x.h])); }
const diff = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
const tryApply = async (c, sql) => { try { await c.query(sql); return null; } catch (e) { return e.message; } };

const { c: base, failed } = await freshDb("vfcad0", opts);
ok("base 0001–0230 aplicada sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join("|"));
const F0 = await fp(base); await base.end();

// (1) cada uma sozinha sobre 0230
for (const n of NUMS) {
  const { c } = await freshDb("vfcad1", opts);
  const e = await tryApply(c, mig(n));
  const e2 = await tryApply(c, mig(n)); // repetir
  const d = diff(F0, await fp(c));
  ok(`${n} sozinha sobre 0230: aplica${e ? " (ERRO)" : ""}, repetir é seguro, altera ${d.length} objeto(s)`, !e && !e2 && d.length > 0, e ?? e2 ?? "");
  const r = await tryApply(c, rb(n));
  const back = diff(F0, await fp(c));
  ok(`${n} sozinha: reversão devolve o schema ao de 0230`, !r && back.length === 0, r ?? back.slice(0, 5).join(","));
  await c.end();
}
// (2) ordem inversa e (3) crescente, com reversão encadeada
for (const [label, order] of [["crescente", NUMS], ["inversa", [...NUMS].reverse()]]) {
  const { c } = await freshDb("vfcad2", opts);
  const errs = []; for (const n of order) { const e = await tryApply(c, mig(n)); if (e) errs.push(`${n}: ${e}`); }
  ok(`todas em ordem ${label}: sem erro`, errs.length === 0, errs.join(" | "));
  const full = await fp(c);
  for (const n of NUMS) { const e = await tryApply(c, mig(n)); if (e) errs.push(`reapl ${n}: ${e}`); }
  ok(`todas em ordem ${label}: reaplicar tudo é seguro e não muda nada`, errs.length === 0 && diff(full, await fp(c)).length === 0, errs.join(" | "));
  const rerr = []; for (const n of [...NUMS].reverse()) { const e = await tryApply(c, rb(n)); if (e) rerr.push(`${n}: ${e}`); }
  const back = diff(F0, await fp(c));
  ok(`todas em ordem ${label}: reversão encadeada 0237→0231 devolve o schema ao de 0230`, rerr.length === 0 && back.length === 0, rerr.join(" | ") || back.slice(0, 6).join(","));
  await c.end();
}
console.log(`\n${total - bad}/${total} verificações passaram`); process.exit(bad ? 1 : 0);

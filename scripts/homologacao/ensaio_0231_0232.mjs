// Ensaio reproduzível das migrations 0231 e 0232 — SOMENTE no Postgres local (127.0.0.1:5544, fixo no harness).
// Sequência: base = migrations 0001–0230 + seed sintético → impressão digital F0 → aplica 0231 e 0232 → F1 (só as 2 funções podem mudar)
// → verificações de comportamento → rollback das duas → F2 deve ser IGUAL a F0. A mesma sequência vale na homologação (via guarda.mjs).
import { freshDb } from "../../supabase/verify/pgbase.mjs";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const rd = (p) => readFileSync(new URL(`../../supabase/${p}`, import.meta.url), "utf8");
const fp = async (c) => Object.fromEntries((await c.query(rd("verify/fingerprint.sql"))).rows.map((r) => [`${r.kind}|${r.name}`, r.h]));
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
let bad = 0; const ok = (n, c, x = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  -> " + x : ""}`); if (!c) bad++; };

const { c, failed } = await freshDb("ensaio_hml", { with64: true, max: 230, supabaseDefaults: true });
ok("base 0001–0230 sem erro", failed.length === 0, failed.join("; "));
await c.query(rd("homologacao/seed_sintetico.sql"));
const F0 = await fp(c);
ok("impressão digital da base coletada", Object.keys(F0).length > 3000, String(Object.keys(F0).length));

await c.query(rd("migrations/0231_casa_excluida_some_da_rede.sql"));
await c.query(rd("migrations/0232_indicacao_limite_mensal_sem_corrida.sql"));
const F1 = await fp(c);
const d1 = diff(F0, F1);
ok("0231+0232 mudam exatamente 2 funções (e nada mais)", d1.join() === "funcao|house_is_hidden(uuid),funcao|referral_on_first_login()", d1.join(", "));

// comportamento com dados representativos (seed + conta excluída + indicação pendente)
await c.query("update public.profiles set deleted_at = now() where id = '00000000-0000-4000-8000-0000000000a2'");
const hid = async (h) => (await c.query("select public.house_is_hidden($1) v", [h])).rows[0].v;
ok("casa de conta excluída fica oculta (0231)", (await hid("10000000-0000-4000-8000-000000000002")) === true);
ok("casa de conta ativa continua visível", (await hid("10000000-0000-4000-8000-000000000001")) === false);

await c.query(rd("rollback/0232_rollback.sql")); await c.query(rd("rollback/0231_rollback.sql"));
const F2 = await fp(c);
ok("rollback devolve a impressão digital da base (F2 == F0)", diff(F0, F2).length === 0, diff(F0, F2).join(", "));
await c.end();

for (const v of ["verify_0231.mjs", "verify_0232.mjs"]) {
  try { const out = execFileSync("node", [new URL(`../../supabase/verify/${v}`, import.meta.url).pathname], { encoding: "utf8" }); ok(`${v}`, !/FAIL/.test(out), out.trim().split("\n").slice(-1)[0]); }
  catch (e) { ok(`${v}`, false, String(e.stdout || e.message).slice(-200)); }
}
console.log(bad ? `\n${bad} FALHA(S)` : "\nENSAIO OK"); process.exit(bad ? 1 : 0);

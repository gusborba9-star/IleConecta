// Homologação LOCAL da cadeia COMPLETA 0231–0242 (a #424 + a #425) sobre o schema 0230 (o do hospedado): aplica em sequência, reaplica,
// reverte encadeado 0242→0231 (o schema volta ao de 0230; só sobram as tabelas ARQUIVADAS com o histórico) e reaplica restaurando o histórico.
// Uso: node supabase/verify/verify_cadeia_0231_0242.mjs   (PG em 127.0.0.1:5544)
import { readFileSync, readdirSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 3000) : ""}`); if (!c) bad++; };
const MIG = new URL("../migrations/", import.meta.url).pathname, ROLL = new URL("../rollback/", import.meta.url).pathname;
const NUMS = Array.from({ length: 12 }, (_, i) => String(231 + i).padStart(4, "0"));
const find = (d, n) => readdirSync(d).find((f) => f.startsWith(n + "_"));
const mig = (n) => readFileSync(MIG + find(MIG, n), "utf8").replace(/create extension[^;]*(pg_cron|pg_net|supabase_vault)[^;]*;/gi, "");
const rb = (n) => readFileSync(ROLL + find(ROLL, n), "utf8");
const FP = readFileSync(new URL("./fingerprint.sql", import.meta.url), "utf8");
const opts = { with64: true, supabaseDefaults: true, cronExtension: true, max: 230 };
const fp = async (c) => new Map((await c.query(FP)).rows.map((x) => [`${x.kind}:${x.name}`, x.h]));
// sobras ESPERADAS da reversão: as tabelas arquivadas (e os índices delas) e as colunas/vínculo aditivos de referência dos dois livros (sem nenhuma linha tocada)
const arq = (k) => /arquivo_|cron_edge_runs_|ledger_divergencias_|mfa_enforcement_|mfa_recovery_|payment_disputes_|payment_reconcile_state_|^tabela:(platform_)?ledger_entries$|corrects_entry_id_fkey/.test(k);
const diff = (a, b, skipArq = false) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => !(skipArq && arq(k)) && a.get(k) !== b.get(k));
const tryApply = async (c, sql) => { try { await c.query(sql); return null; } catch (e) { return e.message; } };

ok("a cadeia tem migration e reversão para cada número 0231–0242", NUMS.every((n) => find(MIG, n) && find(ROLL, n)));
const { c: base, failed } = await freshDb("vfcad9", opts); ok("base 0001–0230 aplicada sem erro", failed.filter((f) => !f.startsWith("0068")).length === 0, failed.join("|"));
const F0 = await fp(base); await base.end();
const { c } = await freshDb("vfcad9b", opts);
const errs = []; for (const n of NUMS) { const e = await tryApply(c, mig(n)); if (e) errs.push(`${n}: ${e}`); }
ok("0231→0242 em sequência: aplica sem erro", errs.length === 0, errs.join(" | "));
const full = await fp(c);
for (const n of NUMS) { const e = await tryApply(c, mig(n)); if (e) errs.push(`reapl ${n}: ${e}`); }
ok("reaplicar toda a cadeia é seguro e não muda o schema", errs.length === 0 && diff(full, await fp(c)).length === 0, errs.join(" | "));
// histórico semeado antes da reversão (o que a reversão NÃO pode apagar)
await c.query("set session_replication_role = replica");
await c.query("select ledger_divergence_record('payments','test','x_cad','kind_cad',1,2,'{}'::jsonb)");
await c.query("set session_replication_role = origin");
const hist = async () => (await c.query("select (select count(*)::int from ledger_divergencias) d, (select count(*)::int from cron_edge_runs) r")).rows[0];
const h0 = await hist();
const rerr = []; for (const n of [...NUMS].reverse()) { const e = await tryApply(c, rb(n)); if (e) rerr.push(`${n}: ${e}`); }
ok("reversão encadeada 0242→0231 sem erro", rerr.length === 0, rerr.join(" | "));
const back = diff(F0, await fp(c), true);
ok("depois da reversão o schema é o de 0230 (sobram só as tabelas arquivadas e as colunas aditivas dos livros)", back.length === 0, back.join(","));
const archived = (await c.query("select count(*)::int n from pg_class where relname like '%arquivo\\_02%' and relkind='r'")).rows[0].n;
ok("o histórico foi ARQUIVADO, não apagado", archived >= 4, `${archived} tabelas arquivadas`);
const ra = []; for (const n of NUMS) { const e = await tryApply(c, mig(n)); if (e) ra.push(`${n}: ${e}`); }
ok("reaplicar a cadeia depois da reversão funciona", ra.length === 0, ra.join(" | "));
ok("e devolve exatamente o schema completo de antes", diff(full, await fp(c)).length === 0, diff(full, await fp(c)).slice(0, 8).join(","));
const h1 = await hist(); ok("histórico restaurado sem perda (divergências e execuções)", h1.d === h0.d && h1.r === h0.r, JSON.stringify([h0, h1]));
console.log(`\n${total - bad}/${total} verificações passaram`); await c.end(); process.exit(bad ? 1 : 0);

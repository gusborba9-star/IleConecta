// Rotina reproduzível de validação 100% local (sem rede, sem Supabase hospedado).
// Etapas: 1) Postgres local de pé  2) reconstrução completa do banco (0001–última) + seed sintético + fingerprint
//         3) unitários  4) verificações de banco (supabase/verify/verify_*.mjs, cada uma reconstrói o próprio banco)
//         5) E2E das funções de borda no Deno (se DENO_BIN)  6) ensaio das migrations 0231/0232
// Uso: node scripts/local/rotina_completa.mjs [--rapida]   (--rapida pula as verificações de banco antigas e o E2E)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { freshDb } from "../../supabase/verify/pgbase.mjs";
const root = new URL("../../", import.meta.url).pathname;
const rapida = process.argv.includes("--rapida");
const res = []; const t0 = Date.now();
// Verificações históricas superadas, com motivo (não são removidas do repositório): o estado hospedado hoje é provado por fingerprint, objeto a objeto.
const SUPERADAS = { "verify_rollout_99.mjs": "espera passos de produção 100–108, que nunca existiram no repositório (o passo 99 é o único da faixa); o rollout já aplicado é provado pelo fingerprint hospedado × migrations" };
const run = (nome, cmd, args, env = {}) => {
  const t = Date.now(); const r = spawnSync(cmd, args, { cwd: root, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 1 << 28 });
  const ok = r.status === 0; res.push({ nome, ok, s: Math.round((Date.now() - t) / 1000), cauda: ok ? "" : [...(r.stdout ?? "").split("\n").filter((l) => /^(FAIL|not ok)/.test(l.trim())).slice(0, 8).map((l) => l.slice(0, 500)), (r.stdout + r.stderr).slice(-400)].join("\n") });
  console.log(`${ok ? "PASS" : "FAIL"}  ${nome}  (${res.at(-1).s}s)`); return ok;
};
// 2) reconstrução completa + seed + fingerprint
{
  const t = Date.now();
  const { c, failed } = await freshDb("rotina_completa", { with64: true, supabaseDefaults: true });
  await c.query(readFileSync(root + "supabase/homologacao/seed_sintetico.sql", "utf8"));
  const fp = (await c.query(readFileSync(root + "supabase/verify/fingerprint.sql", "utf8"))).rows;
  writeFileSync("/tmp/fingerprint_local.json", JSON.stringify(fp)); await c.end();
  const ok = failed.length === 0 && fp.length > 3000;
  res.push({ nome: "reconstrução completa + seed + fingerprint", ok, s: Math.round((Date.now() - t) / 1000), cauda: failed.join("; ") });
  console.log(`${ok ? "PASS" : "FAIL"}  reconstrução completa do banco (${fp.length} objetos)  (${res.at(-1).s}s)`);
}
run("testes unitários (tests/*.test.mjs)", "node", ["--test", ...readdirSync(root + "tests").filter((f) => f.endsWith(".test.mjs")).map((f) => `tests/${f}`)]);
if (!rapida) {
  for (const f of readdirSync(root + "supabase/verify").filter((f) => /^verify_.*\.mjs$/.test(f)).sort()) { if (SUPERADAS[f]) { console.log(`SUPERADA  ${f} — ${SUPERADAS[f]}`); continue; } run(f, "node", [`supabase/verify/${f}`]); }
  if (process.env.DENO_BIN) { run("E2E pagamentos (Edge Function real no Deno)", "node", ["supabase/verify/e2e/run_e2e.mjs"]); run("E2E assistente (Edge Function real no Deno)", "node", ["supabase/verify/e2e/run_assistant_e2e.mjs"]); }
  else if (process.env.CI) { res.push({ nome: "E2E das funções de borda", ok: false, s: 0, cauda: "DENO_BIN ausente no CI: o E2E não pode ser pulado" }); console.log("FAIL  E2E das funções de borda (DENO_BIN ausente no CI)"); }
  else console.log("PULADO  E2E das funções de borda (defina DENO_BIN; o Deno vem de `npm i deno`)");
}
if (!rapida) {
  run("backup → restauração em banco descartável", "node", ["scripts/backup/backup_restore_local.mjs"]);
  run("limpeza do dia do lançamento no esquema hospedado hoje (0230)", "node", ["supabase/verify/verify_limpeza.mjs"], { MAX_MIGRATION: "230" });
}
run("backup horário: autoteste", "node", ["scripts/backup/backup_horario.mjs", "--selftest"]);
run("Stripe TEST (V1): autoteste do validador", "node", ["scripts/stripe/validar_cobranca_automatica_teste.mjs", "--selftest"]);
run("auditoria de segurança do banco (RLS, anon, SECURITY DEFINER, políticas)", "node", ["scripts/seguranca/auditoria_banco.mjs"]);
run("ensaio das migrations 0231/0232", "node", ["scripts/homologacao/ensaio_0231_0232.mjs"]);
const bad = res.filter((r) => !r.ok);
console.log(`\n${res.length - bad.length}/${res.length} etapas ok em ${Math.round((Date.now() - t0) / 1000)}s`);
for (const b of bad) console.log(`--- ${b.nome}\n${b.cauda}`);
process.exit(bad.length ? 1 : 0);

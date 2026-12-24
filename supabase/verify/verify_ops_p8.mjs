// Prova que os SQL de pré/pós-check do P8 (supabase/ops) são SOMENTE LEITURA e dão o veredito certo antes e depois da janela.
import { readFileSync } from "node:fs";
import { freshDb } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 240) : ""}`); if (!c) bad++; };
const pre = readFileSync(new URL("../ops/p8_precheck.sql", import.meta.url), "utf8"), pos = readFileSync(new URL("../ops/p8_poscheck.sql", import.meta.url), "utf8"), h2 = readFileSync(new URL("../ops/h2_conferencia.sql", import.meta.url), "utf8"), p2 = readFileSync(new URL("../ops/p2_baseline.sql", import.meta.url), "utf8");
const semComentario = (t) => t.replace(/--[^\n]*/g, "");
for (const [n, t] of [["pré-check", pre], ["pós-check", pos], ["conferência H2", h2], ["linha de base P2", p2]]) ok(`${n}: só SELECT (nenhum comando que altere dados, estrutura ou permissões)`, !/\b(insert|update|delete|truncate|alter|create|drop|grant|revoke|perform|execute|call|do)\b/i.test(semComentario(t).replace(/'[^']*'/g, "''")) && /^\s*select/i.test(semComentario(t).trim()));
const falhas = (rows) => rows.filter((r) => r.ok !== true).map((r) => r.verificacao);
// P2: linha de base sobre um banco no estado 0230 (o do hospedado); o registro de migrations é simulado com 77 linhas
{
  const { c } = await freshDb("vfops0", { with64: true, supabaseDefaults: true, cronExtension: true, max: 230, vaultSecret: "segredo-cron" });
  await c.query("create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, name text)");
  await c.query("insert into supabase_migrations.schema_migrations(version, name) select '2026' || lpad(g::text, 10, '0'), case when g = 77 then '0230_admin_consumo_de_video_por_casa' else 'm' || g end from generate_series(1, 77) g");
  const r = (await c.query(p2)).rows; const f = falhas(r);
  const det = (nome) => r.find((x) => x.verificacao.startsWith(nome))?.detalhe;
  ok("P2 baseline: sem o segredo edge_base_url, o detalhe diz 'ausente' e a linha está ok", det("segredo edge_base_url") === "ausente" && !f.some((x) => /edge_base_url/.test(x)), det("segredo edge_base_url"));
  ok("P2 baseline: 77 migrations, última 0230; objetos 0234–0242 ausentes; health_cron antiga", !f.some((x) => /77 migrations|objetos das migrations|health_cron/.test(x)), JSON.stringify(f));
  await c.query("insert into vault.secrets(name, secret) values ('edge_base_url', 'https://filsjhnfrpnqukedlkhf.supabase.co')");
  ok("P2 baseline: depois de criar o segredo correto, o detalhe passa a 'válido'", (await c.query(p2)).rows.find((x) => x.verificacao.startsWith("segredo edge_base_url")).detalhe === "válido");
  await c.query("update vault.secrets set secret='https://x.example.com' where name='edge_base_url'");
  ok("P2 baseline: segredo malformado reprova", falhas((await c.query(p2)).rows).some((x) => /edge_base_url/.test(x)));
  await c.query("update vault.secrets set secret='https://filsjhnfrpnqukedlkhf.supabase.co' where name='edge_base_url'; insert into vault.secrets(name, secret) values ('edge_base_url', 'https://filsjhnfrpnqukedlkhf.supabase.co')");
  ok("P2 baseline: segredo duplicado reprova", falhas((await c.query(p2)).rows).some((x) => /edge_base_url/.test(x)));
  console.log("   (linhas que reprovam só pela diferença local × hospedado:", JSON.stringify(f.filter((x) => !/edge_base_url|77 migrations|objetos das migrations|health_cron/.test(x))), ")");
  await c.end();
}
// estado "depois de P7": migrations até 0240 (0241/0242 ainda não)
{
  const { c, failed } = await freshDb("vfops1", { with64: true, supabaseDefaults: true, cronExtension: true, max: 240, vaultSecret: "segredo-cron" });
  const r0 = (await c.query(pre)).rows;
  ok("pré-check SEM o segredo edge_base_url: reprova exatamente por ele", falhas(r0).length === 1 && /edge_base_url/.test(falhas(r0)[0]), JSON.stringify(falhas(r0)));
  await c.query("insert into vault.secrets(name, secret) values ('edge_base_url', 'https://filsjhnfrpnqukedlkhf.supabase.co')");
  const r1 = (await c.query(pre)).rows; ok("pré-check com o estado correto: todas as verificações ok", falhas(r1).length === 0, JSON.stringify(falhas(r1)));
  await c.query("update vault.secrets set secret='http://localhost:54321' where name='edge_base_url'");
  ok("pré-check com segredo malformado: reprova", falhas((await c.query(pre)).rows).some((x) => /edge_base_url/.test(x)));
  await c.end();
}
// estado "depois de P8": todas as migrations
{
  const { c } = await freshDb("vfops2", { with64: true, supabaseDefaults: true, cronExtension: true, max: 242, vaultSecret: "segredo-cron" });
  const r = (await c.query(pos)).rows; ok("pós-check após 0241+0242: todas as verificações ok", falhas(r).length === 0, JSON.stringify(falhas(r)));
  await c.query("insert into cron_edge_runs(job, scheduled_for, outcome) values ('payments-reconcile', now(), 'erro_envio')");
  const rh = (await c.query(h2)).rows; ok("conferência H2 num banco sem movimento: só reprova a conciliação diária (ainda não rodou)", falhas(rh).length === 1 && /conciliação diária/.test(falhas(rh)[0]), JSON.stringify(falhas(rh)));
  ok("pós-check reprova rotina com erro_envio recente", falhas((await c.query(pos)).rows).some((x) => /erro_envio/.test(x)));
  await c.end();
}
console.log(`\n${total - bad}/${total} verificações passaram`); process.exit(bad ? 1 : 0);

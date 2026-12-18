// Uso (somente leitura; o Postgres local precisa estar de pé — ver REGRAS_DE_TRABALHO_DO_EXECUTOR §6):
//   node scripts/nivelamento/comparar.mjs banco <fingerprint_hospedado.json>
//     (o JSON vem de supabase/verify/fingerprint.sql rodado no Supabase hospedado; o do repositório é gerado aqui, aplicando as migrations 0001..N)
//   node scripts/nivelamento/comparar.mjs funcao <slug> <funcao_hospedada.json>   (resultado de get_edge_function)
import { readFileSync } from "node:fs";
import { parseRows, diffFingerprints, diffFunction } from "./core.mjs";
const [, , modo, a, b] = process.argv;
const ACEITAS = JSON.parse(readFileSync(new URL("../../supabase/verify/nivelamento_aceitas.json", import.meta.url)));
if (modo === "banco") {
  const { freshDb } = await import("../../supabase/verify/pgbase.mjs");
  const max = Number(process.env.MAX_MIGRATION || 9999);
  const { c, failed } = await freshDb("nivelamento_repo", { with64: true, max, supabaseDefaults: true });
  if (failed.length) console.log("AVISO: migrations com erro no harness:", failed);
  const repo = (await c.query(readFileSync(new URL("../../supabase/verify/fingerprint.sql", import.meta.url), "utf8"))).rows;
  await c.end();
  const kinds = process.env.KINDS ? process.env.KINDS.split(",") : null; // restringe a comparação a alguns tipos (ex.: KINDS=funcao)
  const only = (rows) => (kinds ? rows.filter((x) => kinds.includes(x.kind)) : rows);
  const r = diffFingerprints(only(parseRows(readFileSync(a, "utf8"))), only(repo), ACEITAS);
  console.log(JSON.stringify(r, null, 1));
  process.exit(r.sincronizado ? 0 : 1);
} else if (modo === "funcao") {
  const j = JSON.parse(readFileSync(b, "utf8"));
  const { readdirSync } = await import("node:fs");
  const dir = new URL(`../../supabase/functions/${a}/`, import.meta.url);
  const repo = Object.fromEntries(readdirSync(dir).filter((f) => /\.(ts|js)$/.test(f)).map((f) => [f, readFileSync(new URL(f, dir), "utf8")]));
  const r = diffFunction(j.files, repo);
  console.log(a, "v" + j.version, JSON.stringify(r));
  process.exit(r.diferentes.length || r.semArquivoNoRepositorio.length ? 1 : 0);
} else { console.log("modo: banco | funcao"); process.exit(2); }

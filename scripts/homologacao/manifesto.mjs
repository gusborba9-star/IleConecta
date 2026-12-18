// Manifesto do que a homologação precisa receber: migrations em ordem + hash de cada uma + seed sintético.
// Somente leitura de arquivos locais; não conecta em nada. Uso: node scripts/homologacao/manifesto.mjs [maxMigration]
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
export function manifesto(dir, max = Infinity) {
  const files = readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) <= max).sort();
  const itens = files.map((f) => { const t = readFileSync(new URL(f, dir)); return { arquivo: f, sha256: createHash("sha256").update(t).digest("hex"), linhas: t.toString().split("\n").length }; });
  const seen = new Set(); for (const f of files) { const n = f.slice(0, 4); if (seen.has(n)) throw new Error(`número de migration repetido: ${n}`); seen.add(n); }
  return { total: itens.length, migrations: itens };
}
if (process.argv[1]?.endsWith("manifesto.mjs")) {
  const m = manifesto(new URL("../../supabase/migrations/", import.meta.url), Number(process.argv[2]) || Infinity);
  console.log(JSON.stringify({ total: m.total, primeira: m.migrations[0]?.arquivo, ultima: m.migrations.at(-1)?.arquivo, sha256_do_conjunto: createHash("sha256").update(m.migrations.map((x) => x.sha256).join("")).digest("hex") }, null, 1));
}

// O plano único de promoção cita o hash de cada migration e reversão: este teste impede que o documento fique defasado em relação aos arquivos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const doc = readFileSync("docs/governanca/PLANO_PROMOCAO_UNICO_0231_0237.md", "utf8");
const h = (p) => createHash("sha256").update(readFileSync(p)).digest("hex").slice(0, 16);
test("hash de cada migration 0231–0237 e de cada reversão no plano único confere com o arquivo", () => {
  for (const n of ["0231", "0232", "0233", "0234", "0235", "0236", "0237"]) {
    const m = readdirSync("supabase/migrations").find((f) => f.startsWith(n + "_"));
    const r = readdirSync("supabase/rollback").find((f) => f.startsWith(n + "_"));
    const row = doc.split("\n").find((l) => new RegExp(`^\\| ${n} \\| \`[0-9a-f]{16}\` \\|`).test(l));
    assert.ok(row, `linha de hash da ${n}`);
    assert.ok(row.includes(h(`supabase/migrations/${m}`)), `hash da migration ${n} defasado`);
    assert.ok(row.includes(h(`supabase/rollback/${r}`)), `hash da reversão ${n} defasado`);
  }
});
test("cada função citada tem o hash do conjunto de arquivos conferido", () => {
  const fns = { "account-recovery": "e54df5a1", "platform-billing": "7744dda8", "purge-files": "96fee48c", "support-admin": "0b75855c", "push-notify": "0798aef5", "assistant-chat": "dfd68723", conecta: "f635f9ad" };
  for (const [slug, pre] of Object.entries(fns)) {
    const files = []; const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(`${d}/${e.name}`) : files.push(`${d}/${e.name}`); };
    walk(`supabase/functions/${slug}`);
    const lines = files.map((f) => f.replace(`supabase/functions/${slug}/`, "./")).sort().map((rel) => `${createHash("sha256").update(readFileSync(`supabase/functions/${slug}/${rel.slice(2)}`)).digest("hex")}  ${rel}`).join("\n") + "\n";
    const got = createHash("sha256").update(lines).digest("hex").slice(0, 8);
    assert.equal(got, pre, `${slug}: o hash do conjunto mudou (função alterada depois do plano) — atualize o plano e a tabela`);
    assert.ok(doc.includes(`\`${pre}`), `${slug} citada no plano`);
  }
});

// O plano único de promoção cita o hash de cada migration e reversão: este teste impede que o documento fique defasado em relação aos arquivos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const doc = readFileSync("docs/governanca/PLANO_PROMOCAO_UNICO_0231_0237.md", "utf8");
const h = (p) => createHash("sha256").update(readFileSync(p)).digest("hex").slice(0, 16);
test("hash de cada migration 0231–0262 e de cada reversão no plano único confere com o arquivo", () => {
  for (const n of ["0231", "0232", "0233", "0234", "0235", "0236", "0237", "0238", "0239", "0240", "0241", "0242", "0243", "0244", "0245", "0246", "0247", "0248", "0249", "0250", "0251", "0252", "0253", "0254", "0255", "0256", "0257", "0258", "0259", "0260", "0261", "0262"]) {
    const m = readdirSync("supabase/migrations").find((f) => f.startsWith(n + "_"));
    const r = readdirSync("supabase/rollback").find((f) => f.startsWith(n + "_"));
    const row = doc.split("\n").find((l) => new RegExp(`^\\| ${n} \\| \`[0-9a-f]{16}\` \\|`).test(l));
    assert.ok(row, `linha de hash da ${n}`);
    assert.ok(row.includes(h(`supabase/migrations/${m}`)), `hash da migration ${n} defasado`);
    assert.ok(row.includes(h(`supabase/rollback/${r}`)), `hash da reversão ${n} defasado`);
  }
});
test("cada função citada tem o hash do conjunto de arquivos conferido", () => {
  const fns = { payments: "1ba491d2", video: "f35e8d04", "account-recovery": "1aab49d9", "platform-billing": "39ea6da5", "purge-files": "cf92cf7e", "support-admin": "02c64f89", "push-notify": "98e7c324", "assistant-chat": "3d2403d3", conecta: "c6725434" };
  for (const [slug, pre] of Object.entries(fns)) {
    const files = []; const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(`${d}/${e.name}`) : files.push(`${d}/${e.name}`); };
    walk(`supabase/functions/${slug}`);
    const lines = files.map((f) => f.replace(`supabase/functions/${slug}/`, "./")).sort().map((rel) => `${createHash("sha256").update(readFileSync(`supabase/functions/${slug}/${rel.slice(2)}`)).digest("hex")}  ${rel}`).join("\n") + "\n";
    const got = createHash("sha256").update(lines).digest("hex").slice(0, 8);
    assert.equal(got, pre, `${slug}: o hash do conjunto mudou (função alterada depois do plano) — atualize o plano e a tabela`);
    assert.ok(doc.includes(`\`${pre}`), `${slug} citada no plano`);
  }
});
test("a lista branca do pacote P2 traz o hash atual de cada migration e nunca a 0233", () => {
  const pac = readFileSync("docs/governanca/PACOTE_OPERACIONAL_P2.md", "utf8"), linhas = pac.split("\n").filter((l) => /^\| P\d+ \| `0\d{3}_/.test(l)), citadas = [...new Set(linhas.flatMap((l) => l.match(/0\d{3}(?=_[a-z0-9_]+\.sql)/g) ?? []))];
  assert.deepEqual([...citadas].sort(), ["0231", "0232", "0234", "0235", "0236", "0237", "0238", "0239", "0240", "0241", "0242", "0243", "0244", "0245", "0246", "0247", "0248", "0249", "0250", "0251", "0252", "0253", "0254", "0255", "0256", "0257", "0258", "0259", "0260", "0261", "0262"]);
  for (const n of citadas) { const f = readdirSync("supabase/migrations").find((x) => x.startsWith(n + "_")); assert.ok(linhas.some((l) => l.includes(h(`supabase/migrations/${f}`))), `hash da ${n} defasado no pacote P2`); }
});
test("toda função de borda usa versão exata das bibliotecas (nada flutuante na publicação)", () => {
  for (const slug of readdirSync("supabase/functions")) for (const [, v] of readFileSync(`supabase/functions/${slug}/index.ts`, "utf8").matchAll(/from "npm:(?:@[^/]+\/)?[^@"]+@?([^"]*)"/g)) assert.match(v, /^\d+\.\d+\.\d+$/, `${slug}: ${v || "sem versão"}`);
});

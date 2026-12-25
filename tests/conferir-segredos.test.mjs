// Conferência dos segredos do P2: acusa o erro certo, nunca mostra o valor e nunca toca no banco.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { conferirFormato, conferirAlcance, NOMES } from "../scripts/backup/nuvem/conferir_segredos.mjs";
const a = (c) => `age1${c.repeat(58)}`;
const B = () => ({ BACKUP_DB_URL: `postgresql://backup_leitura.filsjhnfrpnqukedlkhf:${"s".repeat(43)}@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`, BACKUP_AGE_RECIPIENT: `${a("q")} ${a("p")}`, BACKUP_DEST_ENDPOINT: `https://${"a1".repeat(16)}.r2.cloudflarestorage.com`, BACKUP_DEST_ACCESS_KEY_ID: "k1", BACKUP_DEST_SECRET_ACCESS_KEY: "s1", BACKUP_S3_ACCESS_KEY_ID: "k2", BACKUP_S3_SECRET_ACCESS_KEY: "s2", EVIDENCIA_ACCESS_KEY_ID: "k3", EVIDENCIA_SECRET_ACCESS_KEY: "s3" });
const maus = (amb, E) => conferirFormato(amb, E).filter((x) => !x.ok);
test("conjunto certo passa; vazio acusa todos os nomes", () => {
  assert.deepEqual(maus("backup", B()), []);
  assert.deepEqual(maus("restauracao", B()), []); assert.deepEqual(maus("chave", { BACKUP_AGE_KEY: `AGE-SECRET-KEY-1${"Q".repeat(58)}`, ENSAIO_TAX_ID_KEY: "0a".repeat(32) }), []);
  assert.equal(maus("chave", { BACKUP_AGE_KEY: a("q"), ENSAIO_TAX_ID_KEY: "curta" }).length, 2);
  for (const k of Object.keys(NOMES)) assert.deepEqual(maus(k, {}).map((x) => x.nome), NOMES[k]);
});
test("enganos comuns no celular são acusados sem ecoar o valor", () => {
  const casos = [["BACKUP_DB_URL", (v) => v.replace(":5432", ":6543")], ["BACKUP_DB_URL", (v) => v.replace("backup_leitura.", "postgres.")], ["BACKUP_DB_URL", (v) => v.replace(/@.*pooler/, "@db.filsjhnfrpnqukedlkhf")], ["BACKUP_AGE_RECIPIENT", () => a("q")], ["BACKUP_AGE_RECIPIENT", () => `${a("q")} ${a("q")}`], ["BACKUP_AGE_RECIPIENT", () => `AGE-SECRET-KEY-1${"Q".repeat(58)}`], ["BACKUP_DEST_ENDPOINT", (v) => `${v}/ileconecta-backup`], ["BACKUP_DEST_SECRET_ACCESS_KEY", (v) => `${v}\n`], ["EVIDENCIA_ACCESS_KEY_ID", () => "k1"], ["BACKUP_S3_ACCESS_KEY_ID", () => "k1"]];
  for (const [k, f] of casos) { const E = B(); E[k] = f(E[k]); const m = maus("backup", E); assert.equal(m.length, 1, k); assert.ok(m[0].nome.includes(k)); assert.ok(!JSON.stringify(m).includes(E[k].trim()) || E[k].length < 4, "não ecoa"); }
});
test("alcance: token largo demais, recusado ou com erro reprova", async () => {
  const certo = (c, b) => (c === "storage" ? true : (c === "copia") === (b === "ileconecta-backup"));
  assert.ok((await conferirAlcance("backup", certo)).every((x) => x.ok)); assert.equal((await conferirAlcance("backup", certo)).length, 5); assert.equal((await conferirAlcance("restauracao", certo)).length, 4);
  assert.equal((await conferirAlcance("backup", () => true)).filter((x) => !x.ok).length, 2);
  assert.equal((await conferirAlcance("backup", () => false)).filter((x) => !x.ok).length, 3);
  assert.match((await conferirAlcance("backup", () => "NoSuchBucket"))[0].motivo, /NoSuchBucket/);
});
test("workflow: manual, só main, só leitura, ações fixadas, cada job só com os segredos do próprio ambiente", () => {
  const y = readFileSync(".github/workflows/conferir-segredos.yml", "utf8").replace(/^\s*#.*$/gm, "");
  assert.ok(!/pull_request|push:|schedule:|upload-artifact|cache:/.test(y)); assert.equal((y.match(/github\.ref == 'refs\/heads\/main'/g) ?? []).length, 2);
  for (const [, u] of y.matchAll(/uses: (\S+)/g)) assert.match(u, /@[0-9a-f]{40}$/);
  const [, jb, jr] = y.split(/environment: /); const nomes = (t) => [...t.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(nomes(jb), [...NOMES.backup].sort()); assert.deepEqual(nomes(jr), [...NOMES.restauracao, ...NOMES.chave].sort());
  const p = jr.split(/\n\s+- /), ci = p.findIndex((x) => x.includes("npm ci")); p.forEach((x, k) => { if (/secrets\.(BACKUP_AGE_KEY|ENSAIO_TAX_ID_KEY)/.test(x)) { assert.ok(k < ci, "chave só antes das bibliotecas"); assert.doesNotMatch(x, /BACKUP_DEST|EVIDENCIA/); } });
  const s = readFileSync("scripts/backup/nuvem/conferir_segredos.mjs", "utf8"); assert.ok(!/psql|PutObject|DeleteObject/.test(s));
});
test("modo chave roda sem nenhuma biblioteca instalada e não imprime a chave", () => {
  const E = { PATH: process.env.PATH, BACKUP_AGE_KEY: `AGE-SECRET-KEY-1${"Q".repeat(58)}`, ENSAIO_TAX_ID_KEY: "0a".repeat(32) };
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", 'import { register } from "node:module"; register("data:text/javascript," + encodeURIComponent("export async function resolve(s,c,n){ if(s.startsWith(\'@aws-sdk\')) throw new Error(\'biblioteca\'); return n(s,c); }")); process.argv = ["node", "conferir_segredos.mjs", "chave"]; await import("./scripts/backup/nuvem/conferir_segredos.mjs");'], { env: E, encoding: "utf8" });
  const out = r.stdout + r.stderr; assert.match(out, /PASS BACKUP_AGE_KEY/); assert.match(out, /o banco não foi acessado/); assert.ok(!out.includes(E.BACKUP_AGE_KEY) && !out.includes(E.ENSAIO_TAX_ID_KEY)); assert.equal(r.status, 1, "chave inventada: o age recusa");
});

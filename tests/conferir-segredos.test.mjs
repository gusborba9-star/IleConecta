// Conferência dos segredos do P2: acusa o erro certo, nunca mostra o valor e nunca toca no banco.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { emulador, configPadrao } from "../scripts/backup/emulador_b2.mjs";
import { entrar } from "../scripts/backup/b2.mjs";
import { conferirFormato, conferirAlcance, NOMES } from "../scripts/backup/nuvem/conferir_segredos.mjs";
const a = (c) => `age1${c.repeat(58)}`;
const B = () => ({ BACKUP_DB_URL: `postgresql://backup_leitura.filsjhnfrpnqukedlkhf:${"s".repeat(43)}@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`, BACKUP_AGE_RECIPIENT: `${a("q")} ${a("p")}`, BACKUP_DEST_ENDPOINT: "https://s3.us-west-004.backblazeb2.com", BACKUP_DEST_ACCESS_KEY_ID: "k1", BACKUP_DEST_SECRET_ACCESS_KEY: "s1", BACKUP_S3_ACCESS_KEY_ID: "k2", BACKUP_S3_SECRET_ACCESS_KEY: "s2", EVIDENCIA_ACCESS_KEY_ID: "k3", EVIDENCIA_SECRET_ACCESS_KEY: "s3" });
const maus = (amb, E) => conferirFormato(amb, E).filter((x) => !x.ok);
test("conjunto certo passa; vazio acusa todos os nomes", () => {
  assert.deepEqual(maus("backup", B()), []);
  assert.deepEqual(maus("restauracao", B()), []); assert.deepEqual(maus("chave", { BACKUP_AGE_KEY: `AGE-SECRET-KEY-1${"Q".repeat(58)}`, ENSAIO_TAX_ID_KEY: "0a".repeat(32) }), []);
  assert.equal(maus("chave", { BACKUP_AGE_KEY: a("q"), ENSAIO_TAX_ID_KEY: "curta" }).length, 2);
  // sem os DOIS segredos das evidências: dispensáveis; só um deles: engano, acusa o outro
  for (const k of Object.keys(NOMES)) assert.deepEqual(maus(k, {}).map((x) => x.nome), NOMES[k].filter((n) => !n.startsWith("EVIDENCIA_")));
  for (const k of ["backup", "restauracao"]) assert.deepEqual(maus(k, { ...B(), EVIDENCIA_SECRET_ACCESS_KEY: "" }).map((x) => x.nome), ["EVIDENCIA_SECRET_ACCESS_KEY"]);
});
test("enganos comuns no celular são acusados sem ecoar o valor", () => {
  const casos = [["BACKUP_DB_URL", (v) => v.replace(":5432", ":6543")], ["BACKUP_DB_URL", (v) => v.replace("backup_leitura.", "postgres.")], ["BACKUP_DB_URL", (v) => v.replace(/@.*pooler/, "@db.filsjhnfrpnqukedlkhf")], ["BACKUP_AGE_RECIPIENT", () => a("q")], ["BACKUP_AGE_RECIPIENT", () => `${a("q")} ${a("q")}`], ["BACKUP_AGE_RECIPIENT", () => `AGE-SECRET-KEY-1${"Q".repeat(58)}`], ["BACKUP_DEST_ENDPOINT", (v) => `${v}/ileconectabackup2026`], ["BACKUP_DEST_ENDPOINT", (v) => v.replace(".backblazeb2.com", ".backblazeb2.com.exemplo.com")], ["BACKUP_DEST_ENDPOINT", () => `https://${"a1".repeat(16)}.r2.cloudflarestorage.com`], ["BACKUP_DEST_ACCESS_KEY_ID", () => "0123456789ab"], ["BACKUP_DEST_SECRET_ACCESS_KEY", (v) => `${v}\n`], ["EVIDENCIA_ACCESS_KEY_ID", () => "k1"], ["BACKUP_S3_ACCESS_KEY_ID", () => "k1"]];
  for (const [k, f] of casos) { const E = B(); E[k] = f(E[k]); const m = maus("backup", E); assert.equal(m.length, 1, k); assert.ok(m[0].nome.includes(k)); assert.ok(!JSON.stringify(m).includes(E[k].trim()) || E[k].length < 4, "não ecoa"); }
});
test("alcance: a chave é julgada pelas permissões reais; larga demais, trocada, sem trava ou vencida reprova", async () => {
  const e = await emulador(0, configPadrao({ copia: "ileconectabackup2026", evidencias: "ileconectaevidencias2026" })), C = structuredClone(e.est.chaves), Bk = structuredClone({ ...e.est.buckets["ileconectabackup2026"], v: null });
  const roda = async (amb = "backup", troca = {}, storage = true) => (await conferirAlcance(amb, { endpoint: e.url, storage: async () => storage, sessao: (c) => { const id = troca[c] ?? (c === "copia" ? (amb === "backup" ? "id-copia" : "id-leitura") : "id-evidencia"); return entrar({ endpoint: e.url, id, segredo: C[id]?.segredo ?? "x" }, { base: 1 }); } })).filter((x) => !x.ok).map((x) => `${x.nome}: ${x.motivo}`);
  try {
    assert.deepEqual(await roda(), []); assert.deepEqual(await roda("restauracao"), []);
    for (const c of ["deleteFiles", "bypassGovernance", "writeBucketRetentions", "writeBuckets", "writeKeys", "shareFiles"]) { e.est.chaves["id-copia"].caps = [...C["id-copia"].caps, c]; const r = await roda(); assert.equal(r.length, 1, c); assert.match(r[0], new RegExp(`permissão a mais: ${c}`)); }
    e.est.chaves["id-copia"].caps = C["id-copia"].caps.filter((c) => c !== "writeFileRetentions"); assert.match((await roda()).join(), /falta permissão: writeFileRetentions/); e.est.chaves["id-copia"].caps = C["id-copia"].caps;
    e.est.chaves["id-copia"].buckets = []; assert.match((await roda()).join(), /todos os buckets da conta/); e.est.chaves["id-copia"].buckets = ["ileconectabackup2026"];
    assert.match((await roda("backup", { copia: "id-evidencia" })).join(), /falta permissão.*não está restrita/s); assert.match((await roda("restauracao", { copia: "id-copia" })).join(), /permissão a mais: writeFileRetentions, writeFiles/);
    assert.match((await roda("backup", { copia: "inexistente" })).join(), /aceita pelo B2: chave recusada/); assert.match((await roda("backup", {}, false)).join(), /recusada: gere outra/); assert.match((await roda("backup", {}, "NoSuchBucket")).join(), /NoSuchBucket/);
    e.est.chaves["id-copia"].expira = Date.now() + 3 * 86400000; assert.match((await roda()).join(), /vence em [23] dia/); delete e.est.chaves["id-copia"].expira;
    e.est.buckets["ileconectabackup2026"].trava = { isFileLockEnabled: false }; assert.match((await roda()).join(), /sem a trava/); e.est.buckets["ileconectabackup2026"].trava = Bk.trava;
    e.est.s3Falso = "https://s3.eu-central-003.backblazeb2.com"; assert.equal((await roda()).filter((x) => /outra região/.test(x)).length, 2); delete e.est.s3Falso;
    e.est.limite = true; assert.match((await roda()).join(), /limite diário/); e.est.limite = false; assert.deepEqual(await roda(), []);
    assert.ok(e.est.pedidos.every((p) => /^b2_(authorize_account|list_buckets)$/.test(p.op)), "nada é gravado, escondido nem lido");
  } finally { await e.fechar(); }
});
test("workflow: manual, só main, só o balde altera algo, ações fixadas, cada job só com os segredos do próprio ambiente", () => {
  const y = readFileSync(".github/workflows/conferir-segredos.yml", "utf8").replace(/^\s*#.*$/gm, "");
  assert.ok(!/pull_request|push:|schedule:|upload-artifact|cache:/.test(y)); assert.equal((y.match(/github\.ref == 'refs\/heads\/main'/g) ?? []).length, 3);
  for (const [, u] of y.matchAll(/uses: (\S+)/g)) assert.match(u, /@[0-9a-f]{40}$/);
  const [, jp, jb, jr] = y.split(/environment: /); assert.match(jb, /BACKUP_CHAVE_DO_PAINEL: "true"/); assert.ok(!/preparar_balde/.test(jb + jr)); const nomes = (t) => [...t.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]).sort();
  const sem = (l) => l.filter((n) => n !== "BACKUP_DEST_ENDPOINT").sort(); assert.deepEqual(nomes(jp), ["BACKUP_DEST_ACCESS_KEY_ID", "BACKUP_DEST_SECRET_ACCESS_KEY"]); assert.deepEqual(nomes(jb), sem([...NOMES.backup])); assert.deepEqual(nomes(jr), sem([...NOMES.restauracao, ...NOMES.chave]));
  const p = jr.split(/\n\s+- /), ci = p.findIndex((x) => x.includes("npm ci")); p.forEach((x, k) => { if (/secrets\.(BACKUP_AGE_KEY|ENSAIO_TAX_ID_KEY)/.test(x)) { assert.ok(k < ci, "chave só antes das bibliotecas"); assert.doesNotMatch(x, /BACKUP_DEST|EVIDENCIA/); } });
  const s = readFileSync("scripts/backup/nuvem/conferir_segredos.mjs", "utf8"); assert.ok(!/psql|PutObject|DeleteObject/.test(s));
});
test("modo chave roda sem nenhuma biblioteca instalada e não imprime a chave", () => {
  const E = { PATH: process.env.PATH, BACKUP_AGE_KEY: `AGE-SECRET-KEY-1${"Q".repeat(58)}`, ENSAIO_TAX_ID_KEY: "0a".repeat(32) };
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", 'import { register } from "node:module"; register("data:text/javascript," + encodeURIComponent("export async function resolve(s,c,n){ if(s.startsWith(\'@aws-sdk\')) throw new Error(\'biblioteca\'); return n(s,c); }")); process.argv = ["node", "conferir_segredos.mjs", "chave"]; await import("./scripts/backup/nuvem/conferir_segredos.mjs");'], { env: E, encoding: "utf8" });
  const out = r.stdout + r.stderr; assert.match(out, /PASS BACKUP_AGE_KEY/); assert.match(out, /o banco não foi acessado/); assert.ok(!out.includes(E.BACKUP_AGE_KEY) && !out.includes(E.ENSAIO_TAX_ID_KEY)); assert.equal(r.status, 1, "chave inventada: o age recusa");
});

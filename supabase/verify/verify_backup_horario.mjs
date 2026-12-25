// Ensaio de ponta a ponta do backup horário: pg_dump REAL de um banco descartável com as migrations 0001–0242, cifra `age` real,
// destino SIMULADO (rclone de mentira que grava numa pasta) e restauração do que foi enviado. Nada toca no Supabase hospedado.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, chmodSync, existsSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { freshDb } from "./pgbase.mjs";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 200) : ""}`); if (!c) bad++; };
const { c } = await freshDb("vfbackup", { with64: true, supabaseDefaults: true, cronExtension: true, max: 242 });
await c.query("insert into supabase_migrations.schema_migrations(version,name) values ('20261206012755','0230_x'); insert into vault.secrets(name,secret) values ('cron_secret','VALOR-SECRETO-DO-COFRE')"); await c.end();
const base = mkdtempSync(join(tmpdir(), "bkv-")), dest = join(base, "dest"), bin = join(base, "bin"); mkdirSync(dest); mkdirSync(bin);
// rclone de mentira: lsjson/copyto/copy/deletefile sobre pastas locais (o remoto "d:" = pasta dest)
writeFileSync(join(bin, "rclone"), `#!/usr/bin/env node
const fs=require("fs"),path=require("path");const a=process.argv.slice(2);const map=(p)=>p.replace(/^d:/,${JSON.stringify(dest)}+"/");
const walk=(d)=>fs.existsSync(d)?fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]):[];
if(a[0]==="lsjson"){const root=map(a[a.length-1]);console.log(JSON.stringify(walk(root).map(f=>({Path:path.relative(root,f),ModTime:new Date(fs.statSync(f).mtimeMs).toISOString()}))));}
else if(a[0]==="copyto"){const t=map(a[2]);fs.mkdirSync(path.dirname(t),{recursive:true});fs.copyFileSync(a[1],t);}
else if(a[0]==="deletefile"){fs.rmSync(map(a[1]),{force:true});}
else {process.exit(2);}
`); chmodSync(join(bin, "rclone"), 0o755);
const k = spawnSync("age-keygen", [], { encoding: "utf8" }); const pub = /public key: (age1\S+)/.exec(k.stdout + k.stderr)?.[1]; const priv = /(AGE-SECRET-KEY-\S+)/.exec(k.stdout)?.[1];
writeFileSync(join(base, "k.txt"), priv + "\n");
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, BACKUP_DB_URL: "postgresql://postgres@127.0.0.1:5544/vfbackup", BACKUP_AGE_RECIPIENT: pub, BACKUP_RCLONE_REMOTE: "d:" };
const go = (e = {}) => spawnSync("node", ["scripts/backup/backup_horario.mjs"], { env: { ...env, ...e }, encoding: "utf8" });
const files = () => readdirSync(dest, { recursive: true }).filter((f) => statSync(join(dest, f)).isFile());
let r = go();
ok("primeira execução conclui (exit 0)", r.status === 0, r.stdout + r.stderr);
const f = files();
ok("enviou dump cifrado, esquema cifrado e manifesto", f.some((x) => /^db\/.*\.dump\.age$/.test(x)) && f.some((x) => /^schema\/.*\.sql\.age$/.test(x)) && f.some((x) => /^manifest\/.*\.json$/.test(x)), f.join(","));
ok("nada em texto puro no destino (dump e esquema só cifrados)", !f.some((x) => /\.(dump|sql)$/.test(x)) && !readFileSync(join(dest, f.find((x) => x.startsWith("db/")))).includes("PGDMP"));
ok("a senha/URL do banco não aparece na saída", !/postgresql:\/\/postgres/.test(r.stdout + r.stderr));
const dumpEnc = join(dest, f.find((x) => x.startsWith("db/"))), dec = join(base, "r.dump");
const d = spawnSync("age", ["-d", "-i", join(base, "k.txt"), "-o", dec, dumpEnc]); ok("a chave privada abre o dump", d.status === 0);
const lst = spawnSync("pg_restore", ["-l", dec], { encoding: "utf8" }).stdout;
ok("o dump contém public, auth e metadados do storage", /SCHEMA - public/.test(lst) && /SCHEMA - auth/.test(lst) && /TABLE public ledger_entries/.test(lst) && /TABLE storage objects/.test(lst), lst.split("\n").length + " itens");
const compEnc = f.find((x) => x.startsWith("complementos/")), compDec = join(base, "c.sql");
ok("complementos cifrados foram enviados", !!compEnc && /\.sql\.age$/.test(compEnc) && spawnSync("age", ["-d", "-i", join(base, "k.txt"), "-o", compDec, join(dest, compEnc)]).status === 0);
const comp = readFileSync(compDec, "utf8");
ok("complementos levam os gatilhos de auth.users, as políticas do Storage, as rotinas (desligadas), o Realtime e o histórico", ["on_auth_user_created", "on_auth_user_password_changed"].every((t) => comp.includes(t)) && (comp.match(/^create policy|; create policy/gm) ?? []).length >= 20 && (comp.match(/cron\.schedule\(/g) ?? []).length >= 38 && !/active := true/.test(comp) && comp.includes("20261206012755"));
ok("complementos levam os privilégios padrão endurecidos (visitante sem escrita em tabela nova)", /revoke all on tables from anon;/.test(comp) && !/grant [A-Z, ]*(INSERT|UPDATE|DELETE|TRUNCATE)[A-Z, ]* on tables to anon;/.test(comp) && /grant [A-Z, ]*INSERT[A-Z, ]* on tables to service_role;/.test(comp));
ok("complementos citam só o NOME do segredo do cofre, nunca o valor", /recriar no cofre.*: cron_secret/.test(comp) && !comp.includes("VALOR-SECRETO-DO-COFRE"));
const man = JSON.parse(readFileSync(join(dest, f.find((x) => x.startsWith("manifest/"))), "utf8")); ok("manifesto com hash do dump e dos complementos", /^[0-9a-f]{64}$/.test(man.dump_sha256) && /^[0-9a-f]{64}$/.test(man.complementos_sha256) && man.dump_bytes > 10000);
ok("sem as variáveis do Storage: avisa que os arquivos (bytes) NÃO foram copiados", /Bytes do Storage NÃO copiados/.test(r.stdout));
{ const t = new Date(Date.now() - 200 * 60000).toISOString(); for (const x of readdirSync(join(dest, "manifest"))) rmSync(join(dest, "manifest", x), { recursive: true }); mkdirSync(join(dest, "manifest", t.slice(0, 10)), { recursive: true }); writeFileSync(join(dest, "manifest", t.slice(0, 10), `${t.slice(11, 19).replace(/:/g, "")}-${"a".repeat(16)}.json`), "{}"); }
r = go();
ok("cópia anterior com 200 min: refaz o backup MAS falha (exit 1) e acusa RPO violado", r.status === 1 && /RPO de 1 h foi violado/.test(r.stdout) && /backup concluído/.test(r.stdout), r.stdout.slice(-200));
r = go({ BACKUP_DB_URL: "postgresql://postgres:SENHA_SECRETA_123@127.0.0.1:5544/naoexiste" });
ok("banco inacessível: falha (exit 1) com erro claro e sem vazar a senha", r.status === 1 && /Backup falhou/.test(r.stdout) && !/SENHA_SECRETA_123/.test(r.stdout + r.stderr), r.stdout.slice(-160));
r = go({ BACKUP_AGE_RECIPIENT: "" }); ok("sem chave pública: não faz nada e diz o que falta", r.status === 0 && /NAO_CONFIGURADO/.test(r.stdout) && /BACKUP_AGE_RECIPIENT/.test(r.stdout));
rmSync(base, { recursive: true, force: true });
console.log(`\n${total - bad}/${total} verificações passaram`); process.exit(bad ? 1 : 0);

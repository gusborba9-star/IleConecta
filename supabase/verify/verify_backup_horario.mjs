// Ensaio de ponta a ponta do backup horário: pg_dump REAL de um banco descartável com as migrations 0001–0242, cifra `age` real,
// destino B2 EMULADO (versões, trava, permissões; scripts/backup/emulador_b2.mjs) e restauração do que foi enviado. Nada toca no Supabase hospedado.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { freshDb } from "./pgbase.mjs";
import { LIMITE_MIN } from "../../infra/vigia/ritmo.js";
let bad = 0, total = 0; const ok = (n, c, d = "") => { total++; console.log(`${c ? "PASS" : "FAIL"} ${n}${d ? " — " + String(d).slice(0, 200) : ""}`); if (!c) bad++; };
const { c } = await freshDb("vfbackup", { with64: true, supabaseDefaults: true, cronExtension: true, max: 242 });
await c.query("insert into supabase_migrations.schema_migrations(version,name) values ('20261206012755','0230_x'); insert into vault.secrets(name,secret) values ('cron_secret','VALOR-SECRETO-DO-COFRE')"); await c.end();
const base = mkdtempSync(join(tmpdir(), "bkv-")), dest = join(base, "dest"); mkdirSync(dest);
const porta = 17812, srv = spawn("node", ["scripts/backup/emulador_b2.mjs", String(porta)], { stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => srv.stdout.once("data", r)); process.on("exit", () => srv.kill());
const ctl = async (c) => (await fetch(`http://127.0.0.1:${porta}/__ctl`, { method: "POST", body: JSON.stringify(c) })).json();
/** Traz para uma pasta o que está à vista no destino, com a chave só de leitura. */
const { criarCliente } = await import("../../scripts/backup/storage_bytes.mjs"), { GetObjectCommand, PutObjectCommand } = await import("../../scripts/backup/node_modules/@aws-sdk/client-s3/dist-cjs/index.js"), s3 = (c) => criarCliente({ endpoint: `http://127.0.0.1:${porta}`, accessKeyId: `id-${c}`, secretAccessKey: `segredo-${c}` });
const puxar = async () => { rmSync(dest, { recursive: true, force: true }); mkdirSync(dest); const l = await ctl({ visiveis: ["bkp"] }); for (const k of l) { const r = await s3("leitura").send(new GetObjectCommand({ Bucket: "bkp", Key: k })), ps = []; for await (const c of r.Body) ps.push(c); mkdirSync(dirname(join(dest, k)), { recursive: true }); writeFileSync(join(dest, k), Buffer.concat(ps)); } return l; };
const k = spawnSync("age-keygen", [], { encoding: "utf8" }); const pub = /public key: (age1\S+)/.exec(k.stdout + k.stderr)?.[1]; const priv = /(AGE-SECRET-KEY-\S+)/.exec(k.stdout)?.[1];
writeFileSync(join(base, "k.txt"), priv + "\n");
const env = { ...process.env, BACKUP_DB_URL: "postgresql://postgres@127.0.0.1:5544/vfbackup", BACKUP_AGE_RECIPIENT: pub, BACKUP_RCLONE_REMOTE: "DEST:bkp", BACKUP_DEST_ENDPOINT: `http://127.0.0.1:${porta}`, BACKUP_DEST_ACCESS_KEY_ID: "id-copia", BACKUP_DEST_SECRET_ACCESS_KEY: "segredo-copia", BACKUP_RESUMO_FILE: join(base, "resumo.json") };
const go = (e = {}) => spawnSync("node", ["scripts/backup/backup_horario.mjs"], { env: { ...env, ...e }, encoding: "utf8" });
let r = go({ BACKUP_ORIGEM: "agendada" });
ok("primeira execução conclui (exit 0)", r.status === 0, r.stdout + r.stderr);
const f = await puxar(); ok("dump, esquema, complementos e selo travados em COMPLIANCE", (await ctl({ versoes: ["bkp"] })).filter((v) => v.modo === "COMPLIANCE").length === 4);
{ const x = JSON.parse(readFileSync(join(base, "resumo.json"), "utf8")); ok("resumo para a evidência leva o hash do selo e zero alertas", /^[0-9a-f]{64}$/.test(x.selo_sha256) && x.alertas === 0, JSON.stringify(x)); }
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
await ctl({ avancar: 0 }); srv.kill(); await new Promise((r) => srv.once("exit", r)); let srv2; process.on("exit", () => srv2.kill());
// destino novo, só com um selo além do limite: uma vez para a cópia manual, outra para a agendada
const atrasada = async () => { if (srv2) { srv2.kill(); await new Promise((r) => srv2.once("exit", r)); } srv2 = spawn("node", ["scripts/backup/emulador_b2.mjs", String(porta)], { stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => srv2.stdout.once("data", r));
  const t = new Date(Date.now() - (LIMITE_MIN + 20) * 60000).toISOString(); await s3("copia").send(new PutObjectCommand({ Bucket: "bkp", Key: `manifest/${t.slice(0, 10)}/${t.slice(11, 19).replace(/:/g, "")}-${"a".repeat(16)}.json`, Body: "{}" })); };
await atrasada(); r = go({ BACKUP_ORIGEM: "manual" }); ok("cópia MANUAL depois de muito tempo: conclui verde e só avisa", r.status === 0 && /::warning::a cópia anterior tinha/.test(r.stdout) && !/::error::/.test(r.stdout) && /backup concluído/.test(r.stdout), r.stdout.slice(-300));
await atrasada();
r = go({ BACKUP_ORIGEM: "agendada" });
ok("cópia anterior além do limite: refaz o backup MAS falha (exit 1) e acusa o atraso", r.status === 1 && /ritmo combinado foi violado/.test(r.stdout) && /backup concluído/.test(r.stdout), r.stdout.slice(-200));
{ const id = (await ctl({ visiveis: ["bkp", "db/"] }))[0]; await s3("copia").send(new PutObjectCommand({ Bucket: "bkp", Key: id, Body: "lixo" })); const x = go(); ok("alguém gravou por cima de uma cópia: o backup conclui, sela e termina VERMELHO com alerta de segurança", x.status === 1 && /ALERTA DE SEGURANÇA: 0 arquivo\(s\) escondido\(s\) e 1 gravado/.test(x.stdout) && /backup concluído/.test(x.stdout) && !x.stdout.includes(id), x.stdout.slice(-300)); }
{ const n = (await ctl({ visiveis: ["bkp"] })).length; await ctl({ falhas: [{ op: "PutObject", chave: "manifest/", status: 403, codigo: "AccessDenied" }] }); const x = go(); await ctl({ falhas: [] }); ok("selo recusado pelo destino: reprova e nada é selado", x.status === 1 && /envio \(manifest\)/.test(x.stdout) && (await ctl({ visiveis: ["bkp"] })).length === n + 3, x.stdout.slice(-200)); await ctl({ limite: true }); const y = go({ BACKUP_DB_URL: "postgresql://postgres@127.0.0.1:1/x" }); await ctl({ limite: false }); ok("limite diário atingido: reprova antes de tocar no banco e diz o motivo", y.status === 1 && /limite diário/.test(y.stdout) && !/psql|pg_dump/.test(y.stdout), y.stdout.slice(-200)); }
r = go({ BACKUP_DB_URL: "postgresql://postgres:SENHA_SECRETA_123@127.0.0.1:5544/naoexiste" });
ok("banco inacessível: falha (exit 1) com erro claro e sem vazar a senha", r.status === 1 && /Backup falhou/.test(r.stdout) && !/SENHA_SECRETA_123/.test(r.stdout + r.stderr), r.stdout.slice(-160));
r = go({ BACKUP_AGE_RECIPIENT: "" }); ok("sem chave pública: não faz nada e diz o que falta", r.status === 0 && /NAO_CONFIGURADO/.test(r.stdout) && /BACKUP_AGE_RECIPIENT/.test(r.stdout));
rmSync(base, { recursive: true, force: true });
console.log(`\n${total - bad}/${total} verificações passaram`); process.exit(bad ? 1 : 0);
